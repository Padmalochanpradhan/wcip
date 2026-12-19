/**
 * Lambda: WCDemoPortal-dev / WCDemoPortal-prod   (behind WCApiAuthorizer)
 *
 * Everything a demo user can do, scoped to the caller identified by the
 * authorizer (event.requestContext.authorizer) — never by ids in the body.
 *
 * Actions (body.action):
 * The surveys a demo user may use are demo_accounts.demo_survey_ids — the
 * Demo settings list copied at activation (archived surveys are dropped).
 *
 *   me       any logged-in user. { is_demo:false } for staff; for demo users the
 *            trial info + demo_surveys [{id,title,...}]. body.event === 'login'
 *            records a login entry in demo_audit_log.
 *   surveys  demo only. Assigned surveys in WCgetSurveys row shape (nav list).
 *   survey   demo only. { id } one of the assigned surveys with sections/
 *            questions/options, same shape as WCgetSurveyDetail. Other id → 403.
 *   submit   demo only. { survey_id, ... } inserts survey_submissions (+ answers,
 *            answer options, themes) for that assigned survey as the caller.
 *            Question/option ids are checked against the survey; nothing else
 *            can be written.
 *
 * Env:  DB_SECRET_ID      Layer: wcip-common
 */

const { getDbConnection, corsHeaders, parseBody } = require('wcip-common');

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

const SENTIMENTS = new Set(['Positive', 'Mixed', 'Negative', 'Urgent']);
const str = (v, max) => (v === undefined || v === null ? null : String(v).slice(0, max));

/** Parses a JSON array of ids (or a single id) into unique positive integers, keeping order. */
function idList(value) {
  if (value === null || value === undefined || value === '') return [];
  let v = value;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return []; } }
  if (!Array.isArray(v)) v = [v];
  return [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

async function loadDemo(db, ctx) {
  if (ctx.isDemo !== '1') return null;
  const [[d]] = await db.execute(
    `SELECT da.id, da.user_name, da.email, da.company_name, da.status, da.trial_start, da.trial_expires_at,
            da.demo_survey_ids, da.demo_survey_id,
            (SELECT setting_value FROM demo_settings WHERE setting_key = 'demo_survey_ids') AS setting_ids,
            (SELECT setting_value FROM demo_settings WHERE setting_key = 'demo_survey_id')  AS setting_id,
            GREATEST(0, CEIL(TIMESTAMPDIFF(SECOND, NOW(), da.trial_expires_at) / 86400)) AS days_remaining
       FROM demo_accounts da
      WHERE da.staff_roster_id = ? LIMIT 1`,
    [Number(ctx.userId)]
  );
  if (!d) return null;

  // The surveys copied to the account at activation. Accounts activated before any survey was
  // configured fall back to the current Demo settings.
  let ids = idList(d.demo_survey_ids);
  if (!ids.length) ids = idList(d.demo_survey_id);
  if (!ids.length) ids = idList(d.setting_ids);
  if (!ids.length) ids = idList(d.setting_id);

  // Archived surveys are dropped; the rest keep the admin's order.
  d.surveys = [];
  if (ids.length) {
    const [rows] = await db.query(
      `SELECT id, title, short_title, slug, description, icon, survey_type, daily_prompt, status, location_id
         FROM surveys WHERE id IN (?) AND status <> 'archived'`, [ids]);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    d.surveys = ids.filter((id) => byId.has(id)).map((id) => byId.get(id));
  }
  d.surveyIds = d.surveys.map((s) => Number(s.id));
  return d;
}

function requireDemo(demo) {
  if (!demo) throw new HttpError(403, 'This feature is only available to demo accounts.');
  if (!demo.surveyIds.length) throw new HttpError(404, 'The demo survey has not been set up yet. Please contact the administrator.');
  return demo.surveyIds;
}

/**
 * The survey a request is about: it must be one of the account's demo surveys. Callers that
 * send no id (the single-survey frontend) get the account's only survey.
 */
function pickSurvey(demo, requested) {
  const ids = requireDemo(demo);
  if (requested === undefined || requested === null || requested === '') {
    if (ids.length === 1) return ids[0];
    throw new HttpError(400, 'Choose one of your demo surveys.');
  }
  const id = Number(requested);
  if (!ids.includes(id)) throw new HttpError(403, 'Demo accounts can only use the demo surveys assigned to them.');
  return id;
}

async function surveyDetail(db, id) {
  const [[survey]] = await db.execute(
    `SELECT id, title, slug, description, icon, survey_type, daily_prompt, status FROM surveys WHERE id = ?`, [id]);
  if (!survey || survey.status === 'archived') throw new HttpError(404, 'The demo survey is not available. Please contact the administrator.');
  // The demo survey can be kept as 'draft' so field staff never see it; for the
  // demo user it is always presented as active.
  survey.status = 'active';

  const [sections] = await db.execute(
    `SELECT id, title, subtitle, icon, badge_label, is_collapsible, is_required, display_order
       FROM survey_sections WHERE survey_id = ? ORDER BY display_order`, [id]);
  const [questions] = await db.execute(
    `SELECT qb.id, qm.id AS map_id, qb.code,
            COALESCE(qm.label_override, qb.label) AS label,
            COALESCE(qm.helper_override, qb.helper_text) AS helper_text,
            qb.placeholder, qb.question_type,
            COALESCE(qm.is_required_override, qb.default_required) AS is_required,
            qm.display_order, qm.section_id
       FROM survey_question_map qm JOIN questions_bank qb ON qb.id = qm.question_id
      WHERE qm.survey_id = ? ORDER BY qm.section_id, qm.display_order`, [id]);
  const [options] = await db.execute(
    `SELECT qo.id, qo.question_id, qo.label, qo.value, qo.color_variant, qo.display_order
       FROM question_options qo JOIN survey_question_map qm ON qm.question_id = qo.question_id
      WHERE qm.survey_id = ? AND qo.is_active = 1 ORDER BY qo.question_id, qo.display_order`, [id]);

  const optsByQ = {};
  for (const o of options) (optsByQ[o.question_id] ||= []).push(o);
  const qsBySec = {};
  for (const q of questions) (qsBySec[q.section_id] ||= []).push({ ...q, is_required: !!q.is_required, options: optsByQ[q.id] || [] });
  return {
    ...survey,
    sections: sections.map((s) => ({ ...s, is_collapsible: !!s.is_collapsible, is_required: !!s.is_required, questions: qsBySec[s.id] || [] })),
    pageAccess: [],
  };
}

async function submit(db, demo, ctx, body) {
  const surveyId = pickSurvey(demo, body.survey_id);
  const sub = body.submission || {};

  // Allowed question ids / option ids for this survey only.
  const [qrows] = await db.execute(
    `SELECT qm.question_id FROM survey_question_map qm WHERE qm.survey_id = ?`, [surveyId]);
  const allowedQ = new Set(qrows.map((r) => Number(r.question_id)));
  const [orows] = await db.execute(
    `SELECT qo.id, qo.question_id FROM question_options qo
       JOIN survey_question_map qm ON qm.question_id = qo.question_id WHERE qm.survey_id = ?`, [surveyId]);
  const optionQ = new Map(orows.map((r) => [Number(r.id), Number(r.question_id)]));

  const answers = Array.isArray(body.answers) ? body.answers.slice(0, 500) : [];
  for (const a of answers) {
    if (!allowedQ.has(Number(a.question_id))) throw new HttpError(400, 'Answer refers to a question outside the demo survey.');
    for (const o of a.options || []) {
      if (optionQ.get(Number(o.id)) !== Number(a.question_id)) throw new HttpError(400, 'Answer refers to an option outside the demo survey.');
    }
  }

  let wardId = sub.ward_id === null || sub.ward_id === undefined || sub.ward_id === '' ? null : Number(sub.ward_id);
  if (wardId !== null) {
    const [[w]] = await db.execute('SELECT id FROM wards WHERE id = ?', [wardId]);
    if (!w) wardId = null;
  }
  const status = sub.status === 'flagged' ? 'flagged' : 'submitted';
  const sentiment = SENTIMENTS.has(sub.ai_sentiment) ? sub.ai_sentiment : null;
  let aiAnalysis = null;
  if (sub.ai_analysis !== undefined && sub.ai_analysis !== null) {
    const obj = typeof sub.ai_analysis === 'string' ? JSON.parse(sub.ai_analysis) : sub.ai_analysis;
    aiAnalysis = JSON.stringify(obj).slice(0, 60000);
  }

  await db.beginTransaction();
  try {
    const [ins] = await db.execute(
      `INSERT INTO survey_submissions
         (survey_id, user_id, ward_id, location_text, status, ai_analysis, ai_sentiment, ai_sentiment_note, ai_summary, ai_summary_original, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [surveyId, Number(ctx.userId), wardId, str(sub.location_text, 255), status, aiAnalysis, sentiment,
       str(sub.ai_sentiment_note, 5000), str(sub.ai_summary, 20000), str(sub.ai_summary_original, 20000)]
    );
    const submissionId = ins.insertId;

    for (const a of answers) {
      const [ar] = await db.execute(
        `INSERT INTO submission_answers (submission_id, question_id, question_label, question_type, answer_text)
         VALUES (?, ?, ?, ?, ?)`,
        [submissionId, Number(a.question_id), str(a.label, 255) || '', str(a.type, 30) || '', str(a.answer_text, 20000)]
      );
      for (const o of a.options || []) {
        await db.execute(
          `INSERT INTO submission_answer_options (submission_answer_id, question_option_id, option_label) VALUES (?, ?, ?)`,
          [ar.insertId, Number(o.id), str(o.label, 255) || '']
        );
      }
    }
    const themes = Array.isArray(body.themes) ? body.themes.slice(0, 50) : [];
    for (const t of themes) {
      if (t) await db.execute('INSERT INTO submission_themes (submission_id, theme) VALUES (?, ?)', [submissionId, str(t, 255)]);
    }
    await db.commit();

    await db.execute(
      `INSERT INTO demo_audit_log (demo_account_id, email, action, details, actor_type, actor_id)
       VALUES (?, ?, 'survey_submitted', ?, 'user', ?)`,
      [demo.id, demo.email, `Submission ${submissionId} for survey ${surveyId}`, Number(ctx.userId)]
    );
    return { submission_id: submissionId };
  } catch (err) {
    await db.rollback();
    throw err;
  }
}

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  const ctx = event?.requestContext?.authorizer || {};
  const body = parseBody(event);

  let db;
  try {
    if (!ctx.userId) throw new HttpError(401, 'Not signed in.');
    db = await getDbConnection();
    const demo = await loadDemo(db, ctx);
    let result;

    switch (body.action) {
      case 'me': {
        if (!demo) { result = { is_demo: false }; break; }
        if (body.event === 'login') {
          await db.execute(
            `INSERT INTO demo_audit_log (demo_account_id, email, action, actor_type, actor_id, ip_address)
             VALUES (?, ?, 'login', 'user', ?, ?)`,
            [demo.id, demo.email, Number(ctx.userId), event?.requestContext?.identity?.sourceIp || null]
          );
        }
        result = {
          is_demo: true,
          status: demo.status,
          user_name: demo.user_name,
          company_name: demo.company_name,
          trial_start: demo.trial_start,
          trial_expires_at: demo.trial_expires_at,
          days_remaining: Number(demo.days_remaining),
          demo_surveys: demo.surveys.map((s) => ({ id: Number(s.id), title: s.title, short_title: s.short_title, description: s.description, icon: s.icon })),
          // First survey, for clients that only know a single demo survey.
          demo_survey_id: demo.surveyIds[0] ?? null,
          demo_survey_title: demo.surveys[0]?.title ?? null,
        };
        break;
      }
      case 'survey': {
        result = await surveyDetail(db, pickSurvey(demo, body.id));
        break;
      }
      case 'surveys': {
        requireDemo(demo);
        // Drafts are kept hidden from field staff, but are active for the demo user.
        result = { data: demo.surveys.map((s) => ({ ...s, status: 'active' })) };
        break;
      }
      case 'submit':
        result = await submit(db, demo, ctx, body);
        break;
      default:
        throw new HttpError(400, 'Unknown action.');
    }
    return { statusCode: 200, headers, body: JSON.stringify(result) };
  } catch (err) {
    if (err instanceof HttpError) return { statusCode: err.statusCode, headers, body: JSON.stringify({ message: err.message }) };
    console.error('WCDemoPortal error:', err);
    return { statusCode: 500, headers, body: JSON.stringify({ message: 'Something went wrong. Please try again.' }) };
  } finally {
    if (db) await db.end();
  }
};
