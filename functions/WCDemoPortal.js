/**
 * Lambda: WCDemoPortal-dev / WCDemoPortal-prod   (behind WCApiAuthorizer)
 *
 * Everything a demo user can do, scoped to the caller identified by the
 * authorizer (event.requestContext.authorizer) — never by ids in the body.
 *
 * Actions (body.action):
 *   me       any logged-in user. { is_demo:false } for staff; for demo users the
 *            trial info + assigned survey. body.event === 'login' records a
 *            login entry in demo_audit_log.
 *   surveys  demo only. [assigned survey] in WCgetSurveys row shape (nav list).
 *   survey   demo only. Assigned survey with sections/questions/options, same
 *            shape as WCgetSurveyDetail. Any other body.id → 403.
 *   submit   demo only. Inserts survey_submissions (+ answers, answer options,
 *            themes) for the assigned survey as the caller. Question/option ids
 *            are checked against the survey; nothing else can be written.
 *
 * Env:  DB_SECRET_ID      Layer: wcip-common
 */

const { getDbConnection, corsHeaders, parseBody } = require('wcip-common');

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

const SENTIMENTS = new Set(['Positive', 'Mixed', 'Negative', 'Urgent']);
const str = (v, max) => (v === undefined || v === null ? null : String(v).slice(0, max));

async function loadDemo(db, ctx) {
  if (ctx.isDemo !== '1') return null;
  const [[d]] = await db.execute(
    `SELECT da.id, da.user_name, da.email, da.company_name, da.status, da.trial_start, da.trial_expires_at,
            COALESCE(da.demo_survey_id, NULLIF(ds.setting_value, '')) AS survey_id,
            GREATEST(0, CEIL(TIMESTAMPDIFF(SECOND, NOW(), da.trial_expires_at) / 86400)) AS days_remaining
       FROM demo_accounts da
       LEFT JOIN demo_settings ds ON ds.setting_key = 'demo_survey_id'
      WHERE da.staff_roster_id = ? LIMIT 1`,
    [Number(ctx.userId)]
  );
  return d || null;
}

function requireDemo(demo) {
  if (!demo) throw new HttpError(403, 'This feature is only available to demo accounts.');
  if (!demo.survey_id) throw new HttpError(404, 'The demo survey has not been set up yet. Please contact the administrator.');
  return Number(demo.survey_id);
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
  const surveyId = requireDemo(demo);
  const sub = body.submission || {};
  if (body.survey_id !== undefined && Number(body.survey_id) !== surveyId) {
    throw new HttpError(403, 'Demo accounts can only submit the demo survey.');
  }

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
        let surveyTitle = null;
        if (demo.survey_id) {
          const [[s]] = await db.execute('SELECT title FROM surveys WHERE id = ?', [Number(demo.survey_id)]);
          surveyTitle = s?.title || null;
        }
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
          demo_survey_id: demo.survey_id ? Number(demo.survey_id) : null,
          demo_survey_title: surveyTitle,
        };
        break;
      }
      case 'survey': {
        const id = requireDemo(demo);
        if (body.id !== undefined && body.id !== null && Number(body.id) !== id) {
          throw new HttpError(403, 'Demo accounts can only open the demo survey.');
        }
        result = await surveyDetail(db, id);
        break;
      }
      case 'surveys': {
        const id = requireDemo(demo);
        const [[s]] = await db.execute(
          `SELECT id, title, short_title, slug, description, icon, survey_type, daily_prompt, status, location_id
             FROM surveys WHERE id = ? AND status <> 'archived'`, [id]);
        result = { data: s ? [{ ...s, status: 'active' }] : [] };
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
