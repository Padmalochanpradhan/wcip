const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCimportSurveyData-prod
  Input:  { rows: AirtableRow[] }
  Output: { inserted, skipped, errors }

  Imports Airtable CSV exports into survey_submissions, plus the normalized
  tables/columns added alongside the live survey-submit flow:
    - ai_sentiment / ai_sentiment_note / ai_summary columns on survey_submissions
      (ai_summary_original is left NULL — imported rows were never staff-edited)
    - submission_themes (one row per AI theme)
    - submission_answers / submission_answer_options — real per-question answers,
      matched against the live questions_bank/question_options for survey_id 1
      (Narrative Inputs) and 2 (Environmental Scan). Narrative CSV columns are
      matched via a fixed column→question-label map; Environmental Scan answers
      come from parsing each "label: value" line inside Raw Scan Data (the
      labels already match questions_bank.label exactly, e.g. "Housing quality",
      "Air quality (sensory)"). Chip/dropdown values are matched against
      question_options (exact, then substring fallback); if nothing matches,
      the raw text is kept in answer_text rather than silently dropped.
  ai_analysis JSON is still written too, so nothing that already reads it breaks.

  Handles two Airtable grid shapes:
    - Narrative Inputs   (Input Type, Topic, Engagement Tone, Trust Observed,
                           Field Notes, AI Sentiment, AI Sentiment Note, AI Trust Signal, ...)
    - Environmental Scans (Raw Scan Data, AI Scores, AI Sentiment, AI Sentiment Note, ...)
  Row shape is auto-detected per-row via presence of 'AI Scores' / 'Raw Scan Data'.
  Resolves ward_id, user_id, survey_id via live DB lookups.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret).
*/

const VALID_SENTIMENTS = new Set(['Positive', 'Mixed', 'Negative', 'Urgent']);
function normalizeSentiment(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  const titled = s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  return VALID_SENTIMENTS.has(titled) ? titled : null;
}

exports.handler = wrapHandler(async (body, db) => {
  const { rows } = body;

  if (!Array.isArray(rows) || rows.length === 0) {
    const e = new Error('rows must be a non-empty array');
    e.statusCode = 400;
    throw e;
  }

  // ── Load lookup tables ──────────────────────────────────────────────
  const [wards]   = await db.execute('SELECT id, name FROM wards');
  const [staff]   = await db.execute('SELECT id, name FROM staff_roster');

  const wardMap   = new Map(wards.map(w  => [w.name.toLowerCase().trim(),  w.id]));
  const staffMap  = new Map(staff.map(s  => [s.name.toLowerCase().trim(),  s.id]));

  // Fixed survey IDs (confirmed against the live surveys table) — every CSV row
  // belongs to exactly one of these two surveys, distinguished by isScanRow.
  const NARRATIVE_SURVEY_ID = 1;
  const ENV_SCAN_SURVEY_ID  = 2;

  function resolveWard(wardStr) {
    return wardMap.get((wardStr || '').toLowerCase().trim()) ?? null;
  }

  function resolveStaff(nameStr) {
    return staffMap.get((nameStr || '').toLowerCase().trim()) ?? null;
  }

  function resolveSurvey(isScanRow) {
    return isScanRow ? ENV_SCAN_SURVEY_ID : NARRATIVE_SURVEY_ID;
  }

  // ── Load real questions/options for both surveys (for submission_answers) ──
  const [questionRows] = await db.execute(
    `SELECT qb.id, qb.label, qb.question_type
     FROM questions_bank qb
     JOIN survey_question_map sq ON sq.question_id = qb.id
     WHERE sq.survey_id IN (?, ?)`,
    [NARRATIVE_SURVEY_ID, ENV_SCAN_SURVEY_ID]
  );
  const [optionRows] = await db.execute(
    `SELECT qo.id, qo.question_id, qo.label
     FROM question_options qo
     JOIN survey_question_map sq ON sq.question_id = qo.question_id
     WHERE sq.survey_id IN (?, ?)`,
    [NARRATIVE_SURVEY_ID, ENV_SCAN_SURVEY_ID]
  );

  // question label (lowercased/trimmed) → { id, label, question_type }
  const questionByLabel = new Map();
  for (const q of questionRows) {
    questionByLabel.set(q.label.toLowerCase().trim(), q);
  }

  // question_id → [{ id, label }]
  const optionsByQuestionId = new Map();
  for (const o of optionRows) {
    if (!optionsByQuestionId.has(o.question_id)) optionsByQuestionId.set(o.question_id, []);
    optionsByQuestionId.get(o.question_id).push(o);
  }

  const CHIP_TYPES = new Set(['single_chip', 'multi_chip', 'dropdown']);

  // Match a raw CSV value against a question's real options. Exact match first,
  // then a substring fallback (handles drift like CSV "Field observation" vs
  // the live option "Observation"). Returns null if nothing matches.
  function resolveOption(questionId, rawValue) {
    const opts = optionsByQuestionId.get(questionId);
    if (!opts || !rawValue) return null;
    const v = rawValue.toLowerCase().trim();
    let match = opts.find(o => o.label.toLowerCase() === v);
    if (match) return match;
    match = opts.find(o => v.includes(o.label.toLowerCase()) || o.label.toLowerCase().includes(v));
    return match || null;
  }

  // Narrative Input CSV columns → real questions_bank.label (survey_id=1).
  const NARRATIVE_FIELD_MAP = [
    { csvColumn: 'Input Type',     questionLabel: 'input type' },
    { csvColumn: 'Topic',          questionLabel: 'topic area' },
    { csvColumn: 'Engagement Tone', questionLabel: 'engagement tone' },
    { csvColumn: 'Trust Observed', questionLabel: 'institutional trust observed' },
    { csvColumn: 'Field Notes',    questionLabel: 'field notes' },
  ];

  // Parses "Raw Scan Data" into individual {label, value} answer pairs (as
  // opposed to parseRawScanData below, which groups them per-section for
  // ai_analysis.field_notes). Section header lines ("[Built environment]")
  // are skipped — each key already matches a questions_bank.label exactly.
  function parseRawScanAnswers(raw) {
    if (!raw) return [];
    const answers = [];
    for (const line of raw.split(/\r?\n/)) {
      if (/^\s*\[.+?\]\s*$/.test(line)) continue;
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const label = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (label && value) answers.push({ label, value });
    }
    return answers;
  }

  // Builds the list of {question, rawValue} entries to write to
  // submission_answers for a given row.
  function buildAnswerEntries(row, isScanRow) {
    const entries = [];
    if (isScanRow) {
      for (const { label, value } of parseRawScanAnswers(row['Raw Scan Data'])) {
        const q = questionByLabel.get(label.toLowerCase());
        if (q) entries.push({ question: q, rawValue: value });
      }
    } else {
      for (const { csvColumn, questionLabel } of NARRATIVE_FIELD_MAP) {
        const rawValue = (row[csvColumn] || '').trim();
        if (!rawValue) continue;
        const q = questionByLabel.get(questionLabel);
        if (q) entries.push({ question: q, rawValue });
      }
    }
    return entries;
  }

  // "AI Scores" column looks like:
  //   "Built environment: Fair | Environmental burden: Moderate | Food access: Limited | Safety: Low"
  function parseScores(scoreStr) {
    if (!scoreStr) return [];
    return scoreStr
      .split('|')
      .map(pair => {
        const [label, value] = pair.split(':').map(s => (s || '').trim());
        return { label, value };
      })
      .filter(s => s.label);
  }

  // "Raw Scan Data" column looks like:
  //   "[Built environment]\n  Housing quality: Good\n  Sidewalk condition: Good\n[Safety & perceived risk]\n  ..."
  // Parsed into one field_note per bracketed section, note = its key:value lines joined.
  function parseRawScanData(raw) {
    if (!raw) return [];
    const sections = [];
    let currentLabel = null;
    let currentLines = [];

    for (const line of raw.split(/\r?\n/)) {
      const headerMatch = line.match(/^\s*\[(.+?)\]\s*$/);
      if (headerMatch) {
        if (currentLabel) sections.push({ label: currentLabel, note: currentLines.join('; ').trim() });
        currentLabel = headerMatch[1].trim();
        currentLines = [];
      } else if (line.trim()) {
        currentLines.push(line.trim());
      }
    }
    if (currentLabel) sections.push({ label: currentLabel, note: currentLines.join('; ').trim() });

    return sections.filter(s => s.note);
  }

  function buildAiAnalysis(row, isScanRow) {
    const rawThemes = (row['AI Themes'] || '');
    const themes    = rawThemes.split(',').map(t => t.trim()).filter(Boolean);
    // 'Topic' is the broad content bucket (Environmental, Housing, Transportation,
    // Workforce & Jobs, ...) — narrative rows only, scan rows have no Topic column.
    const category  = (row['Topic'] || '').trim() || undefined;

    if (isScanRow) {
      return {
        summary:       row['AI Summary'] || '',
        scores:        parseScores(row['AI Scores']),
        themes,
        sentiment:     row['AI Sentiment']      || '',
        sentiment_note: row['AI Sentiment Note'] || '',
        trust_signal:  '',
        field_notes:   parseRawScanData(row['Raw Scan Data']),
      };
    }

    const fieldNotes = [
      { label: 'Input Type',      note: row['Input Type']       || '' },
      { label: 'Engagement Tone', note: row['Engagement Tone']  || '' },
      { label: 'Trust Observed',  note: row['Trust Observed']   || '' },
      { label: 'Field Notes',     note: row['Field Notes']      || '' },
      { label: 'Sentiment Note',  note: row['AI Sentiment Note']|| '' },
    ].filter(fn => fn.note.trim());

    return {
      summary:       row['AI Summary']       || '',
      scores:        [],
      themes,
      sentiment:     row['AI Sentiment']     || '',
      sentiment_note: row['AI Sentiment Note'] || '',
      trust_signal:  row['AI Trust Signal']  || '',
      field_notes:   fieldNotes,
      category,
    };
  }

  // ── Process rows ────────────────────────────────────────────────────
  const inserted = [];
  const skipped  = [];
  const errors   = [];

  for (const row of rows) {
    try {
      const staffName  = (row['Staff Name'] || '').trim();
      const wardName   = (row['Ward']       || '').trim();
      const topic      = (row['Topic']      || '').trim();
      const submittedAt = row['Submitted At'] || new Date().toISOString();
      const isScanRow  = ('AI Scores' in row) || ('Raw Scan Data' in row);

      const ward_id   = resolveWard(wardName);
      const user_id   = resolveStaff(staffName);
      const survey_id = resolveSurvey(isScanRow);

      // Skip rows with no usable identifiers
      if (!staffName && !wardName) {
        skipped.push({ row: staffName || '(empty)', reason: 'No staff or ward' });
        continue;
      }

      const aiAnalysis   = buildAiAnalysis(row, isScanRow);
      const location_text = (row['Location'] || '').trim();

      // Flag urgent sentiment submissions automatically
      const status = (row['AI Sentiment'] || '').toLowerCase() === 'urgent'
        ? 'flagged'
        : 'submitted';

      const [result] = await db.execute(
        `INSERT INTO survey_submissions
           (survey_id, user_id, ward_id, location_text, status, ai_analysis,
            ai_sentiment, ai_sentiment_note, ai_summary, ai_summary_original,
            submitted_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          survey_id,
          user_id,
          ward_id,
          location_text,
          status,
          JSON.stringify(aiAnalysis),
          normalizeSentiment(aiAnalysis.sentiment),
          aiAnalysis.sentiment_note || null,
          aiAnalysis.summary || null,
          null, // ai_summary_original — imported rows were never staff-edited
          submittedAt,
          submittedAt,
        ]
      );

      // Best-effort: a theme-insert failure shouldn't undo the row already inserted above.
      if (aiAnalysis.themes && aiAnalysis.themes.length) {
        try {
          for (const theme of aiAnalysis.themes) {
            await db.execute(
              'INSERT INTO submission_themes (submission_id, theme) VALUES (?, ?)',
              [result.insertId, theme]
            );
          }
        } catch (themeErr) {
          console.error('submission_themes insert failed for submission', result.insertId, themeErr);
        }
      }

      // Best-effort per answer: one bad answer shouldn't undo the submission row.
      for (const { question, rawValue } of buildAnswerEntries(row, isScanRow)) {
        try {
          let answerText = null;
          const matchedOptions = [];

          if (CHIP_TYPES.has(question.question_type)) {
            const values = question.question_type === 'multi_chip'
              ? rawValue.split(',').map(v => v.trim()).filter(Boolean)
              : [rawValue];
            for (const v of values) {
              const opt = resolveOption(question.id, v);
              if (opt) matchedOptions.push(opt);
            }
            // No option matched an unmatched chip/dropdown value — keep the raw
            // text rather than silently dropping the answer.
            if (!matchedOptions.length) answerText = rawValue;
          } else {
            answerText = rawValue;
          }

          const [ansResult] = await db.execute(
            `INSERT INTO submission_answers
               (submission_id, question_id, question_label, question_type, answer_text)
             VALUES (?, ?, ?, ?, ?)`,
            [result.insertId, question.id, question.label, question.question_type, answerText]
          );

          for (const opt of matchedOptions) {
            await db.execute(
              `INSERT INTO submission_answer_options
                 (submission_answer_id, question_option_id, option_label)
               VALUES (?, ?, ?)`,
              [ansResult.insertId, opt.id, opt.label]
            );
          }
        } catch (ansErr) {
          console.error('submission_answers insert failed for submission', result.insertId, 'question', question.id, ansErr);
        }
      }

      inserted.push({
        staff:   staffName,
        ward:    wardName,
        topic,
        ward_id_resolved:   ward_id   !== null,
        user_id_resolved:   user_id   !== null,
        survey_id_resolved: survey_id !== null,
      });
    } catch (rowErr) {
      errors.push({ row: row['Staff Name'], error: rowErr.message });
    }
  }

  return {
    inserted: inserted.length,
    skipped:  skipped.length,
    errors:   errors.length,
    details:  { inserted, skipped, errors },
  };
});
