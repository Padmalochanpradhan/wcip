import { Component, OnInit, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { SurveyService } from '../../services/survey.service';
import { UserDataService } from '../../services/user-data-service';
import { DemoService } from '../../services/demo.service';
import { ConfigService } from '../../services/api.service';
import { SurveyDetail, SurveyQuestion, Ward } from '../../models/survey.models';
import { FLAGGING_ENABLED } from '../../config/feature-flags';

@Component({
  selector: 'app-survey-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './survey-form.html',
  styleUrl: './survey-form.css'
})
export class SurveyForm implements OnInit, OnDestroy {
  private routeSub!: Subscription;
  survey: SurveyDetail | null = null;
  wards: Ward[] = [];
  isLoading = true;
  loadError = '';

  selectedWardId: number | null = null;
  locationText = '';

  optionAnswers: Record<number, number[]> = {};
  textAnswers:   Record<number, string>   = {};
  dropdownAnswers: Record<number, number | null> = {};
  expanded: Record<number, boolean> = {};

  /* ── Analyze state ── */
  isAnalyzing    = false;
  analyzeError   = '';
  showAiResult   = false;
  aiSummary      = '';
  aiSummaryOriginal = '';
  isEditingSummary  = false;
  aiScores: { label: string; value: string; cls: string }[] = [];
  aiThemes: string[] = [];
  aiSentiment    = '';
  aiTrustSignal  = '';
  /* narrative-specific */
  aiUrgency      = '';
  aiUrgencyLabel = '';
  aiTrustLabel   = '';
  aiSentimentNote = '';

  /* ── Submit state ── */
  isSubmitting  = false;
  submitError   = '';
  submitSuccess = false;

  readonly sectionIconMap: Record<string, string> = {
    building:    '🏗️',
    house:       '🏠',
    environment: '🌫️',
    exposure:    '🌫️',
    safety:      '🔒',
    transport:   '🚚',
    food:        '🛒',
    green:       '🌳',
    leaf:        '🌿',
    climate:     '🌡️',
    experience:  '💬',
    narrative:   '💬',
    pencil:      '✏️',
    default:     '📋',
  };

  constructor(
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly surveyService: SurveyService,
    private readonly userData: UserDataService,
    private readonly apiService: ConfigService,
    private readonly demo: DemoService
  ) {}

  ngOnInit() {
    this.routeSub = this.route.paramMap.subscribe(params => {
      this.loadSurvey(Number(params.get('id')));
    });
  }

  ngOnDestroy() {
    this.routeSub?.unsubscribe();
  }

  private async loadSurvey(id: number) {
    this.survey        = null;
    this.isLoading     = true;
    this.loadError     = '';
    this.optionAnswers  = {};
    this.textAnswers    = {};
    this.dropdownAnswers = {};
    this.expanded       = {};
    this.selectedWardId = null;
    this.locationText   = '';
    this.showAiResult   = false;
    this.submitSuccess  = false;
    this.analyzeError   = '';
    this.submitError    = '';

    try {
      [this.survey, this.wards] = await Promise.all([
        this.surveyService.getSurveyDetail(id),
        this.surveyService.getWards()
      ]);

      // Field users can only take active surveys. A draft/archived survey
      // reached via direct URL is never shown — bounce back to field-home.
      if (this.survey?.status !== 'active') {
        this.survey = null;
        this.isLoading = false;
        this.router.navigate([this.demo.homeRoute()]);
        return;
      }

      const first = this.survey?.sections?.find(s => s.is_collapsible);
      if (first) this.expanded[first.id] = true;
    } catch (err: any) {
      this.loadError = err?.message || 'Failed to load survey.';
    } finally {
      this.isLoading = false;
    }
  }

  /* ── Section toggle ── */
  toggleSection(sectionId: number) {
    this.expanded[sectionId] = !this.expanded[sectionId];
  }

  isSectionVisible(sectionId: number, isCollapsible: boolean): boolean {
    return !isCollapsible || !!this.expanded[sectionId];
  }

  /* ── Chip helpers ── */
  isSelected(questionId: number, optionId: number): boolean {
    return (this.optionAnswers[questionId] || []).includes(optionId);
  }

  selectSingle(questionId: number, optionId: number) {
    const cur = this.optionAnswers[questionId] || [];
    this.optionAnswers[questionId] = cur.length === 1 && cur[0] === optionId ? [] : [optionId];
  }

  toggleMulti(questionId: number, optionId: number) {
    const cur = this.optionAnswers[questionId] || [];
    const idx = cur.indexOf(optionId);
    this.optionAnswers[questionId] = idx > -1
      ? cur.filter((_, i) => i !== idx)
      : [...cur, optionId];
  }

  setBool(questionId: number, value: 'YES' | 'NO') {
    this.textAnswers[questionId] = this.textAnswers[questionId] === value ? '' : value;
  }

  setRating(questionId: number, star: number) {
    this.textAnswers[questionId] = this.textAnswers[questionId] === star.toString() ? '' : star.toString();
  }

  /* ── Icon helper ── */
  getSectionIcon(icon: string | null): string {
    if (!icon) return this.sectionIconMap['default'];
    const key = Object.keys(this.sectionIconMap).find(k => icon.toLowerCase().includes(k));
    return key ? this.sectionIconMap[key] : this.sectionIconMap['default'];
  }

  /* ── Build plain-text summary of all answers for AI ── */
  private buildEnvDataString(): string {
    if (!this.survey) return '';
    let result = '';
    for (const section of this.survey.sections) {
      let sectionData = '';
      for (const q of section.questions) {
        if (['textarea', 'text', 'number', 'date', 'datetime', 'boolean', 'rating'].includes(q.question_type)) {
          const val = this.textAnswers[q.id];
          if (val?.trim()) sectionData += `  ${q.label}: ${val.trim()}\n`;
        } else if (q.question_type === 'single_chip' || q.question_type === 'multi_chip') {
          const ids = this.optionAnswers[q.id] || [];
          if (ids.length) {
            const labels = ids.map(id => q.options.find(o => o.id === id)?.label || '').filter(Boolean);
            sectionData += `  ${q.label}: ${labels.join(', ')}\n`;
          }
        } else if (q.question_type === 'dropdown') {
          const val = this.dropdownAnswers[q.id];
          if (val != null) {
            const label = q.options.find(o => o.id === val)?.label;
            if (label) sectionData += `  ${q.label}: ${label}\n`;
          }
        }
      }
      if (sectionData) result += `[${section.title}]\n${sectionData}`;
    }
    return result;
  }

  private isQuestionAnswered(q: SurveyQuestion): boolean {
    if (q.question_type === 'single_chip' || q.question_type === 'multi_chip') {
      return (this.optionAnswers[q.id] || []).length > 0;
    }
    if (q.question_type === 'dropdown') {
      return this.dropdownAnswers[q.id] != null;
    }
    return !!this.textAnswers[q.id]?.trim();
  }

  /* First unanswered required question, across all sections, or null if none.
     Expands its section if collapsed, so the field is actually visible —
     otherwise a required question inside a collapsed section (only the first
     collapsible section auto-expands on load) would block submission with no
     way for the user to see which section to open. */
  private firstMissingRequired(): string | null {
    if (!this.survey) return null;
    for (const section of this.survey.sections) {
      for (const q of section.questions) {
        if (q.is_required && !this.isQuestionAnswered(q)) {
          if (section.is_collapsible) this.expanded[section.id] = true;
          return `"${q.label}" in "${section.title}"`;
        }
      }
    }
    return null;
  }

  /* ── Step 1: Analyze with Claude, show AI result ── */
  async analyzeAndSubmit() {
    if (!this.survey) return;

    const missingRequired = this.firstMissingRequired();
    if (missingRequired) {
      this.analyzeError = `${missingRequired} is required.`;
      return;
    }

    const envData = this.buildEnvDataString();
    if (!envData.trim()) {
      this.analyzeError = 'Please complete at least one section before submitting.';
      return;
    }

    if (!this.selectedWardId) {
      this.analyzeError = 'Ward is required.';
      return;
    }

    if (this.survey.survey_type === 'narrative' && !this.locationText.trim()) {
      this.analyzeError = 'Specific location is required.';
      return;
    }

    const ward      = this.selectedWardId
      ? (this.wards.find(w => w.id === this.selectedWardId)?.name || 'Unknown ward')
      : 'Unknown ward';
    const location  = this.locationText || 'unspecified location';

    this.isAnalyzing  = true;
    this.analyzeError = '';
    this.showAiResult = false;
    this.submitSuccess = false;
    this.isEditingSummary = false;

    try {
      if (this.survey.survey_type === 'narrative') {
        const result = await this.surveyService.analyzeNarrative(envData, ward, location);
        this.aiSummary         = result.summary || '';
        this.aiSummaryOriginal = this.aiSummary;
        this.aiThemes        = result.themes         || [];
        this.aiSentiment     = result.sentiment      || '';
        this.aiSentimentNote = result.sentiment_note || '';
        this.aiUrgency       = result.urgency        || '';
        this.aiUrgencyLabel  = result.urgency_label  || '';
        this.aiTrustSignal   = result.trust_signal   || '';
        this.aiTrustLabel    = result.trust_label    || '';
      } else {
        const result = await this.surveyService.analyzeEnvScan(envData, ward, location);
        this.aiSummary         = result.summary || '';
        this.aiSummaryOriginal = this.aiSummary;
        this.aiScores      = (result.scores || []).map((s: any) => {
          const isStr  = typeof s === 'string';
          const label: string = isStr ? String(s).split(':')[0].trim() : String(s?.label ?? '');
          const value: string = isStr ? (String(s).split(':')[1] ?? '').trim() : String(s?.value ?? '');
          return { label, value, cls: this.scoreToCls(label, value) };
        });
        this.aiThemes        = result.themes         || [];
        this.aiSentiment     = result.sentiment      || '';
        this.aiSentimentNote = result.sentiment_note || '';
        this.aiTrustSignal   = result.trust_signal   || '';
      }
      this.showAiResult = true;
    } catch (err: any) {
      this.analyzeError = err?.message || 'Analysis failed. Please try again.';
    } finally {
      this.isAnalyzing = false;
    }
  }

  /* ── Step 2: Submit answers to backend ── */
  async submit() {
    if (!this.survey) return;

    const missingRequired = this.firstMissingRequired();
    if (missingRequired) {
      this.submitError = `${missingRequired} is required.`;
      return;
    }

    if (!this.selectedWardId) {
      this.submitError = 'Ward is required.';
      return;
    }

    if (this.survey.survey_type === 'narrative' && !this.locationText.trim()) {
      this.submitError = 'Specific location is required.';
      return;
    }

    this.isSubmitting = true;
    this.submitError  = '';

    try {
      const user = this.userData.getUser<any>();
      const userId: number = Number(user?.ID || user?.id || user?.userId || user?.user_id || 0);
      if (!userId) {
        this.submitError = 'Session expired. Please log in again.';
        this.isSubmitting = false;
        return;
      }

      // Read engagement tone and institutional trust directly from chip selections
      const allQ = this.survey.sections.flatMap(s => s.questions);

      const toneQ = allQ.find(q => /engagement.?tone/i.test(q.label));
      const toneLabels = toneQ
        ? (this.optionAnswers[toneQ.id] ?? []).map(id => toneQ.options.find(o => o.id === id)?.label ?? '').filter(Boolean)
        : [];
      const urgentByTone = toneLabels.some(l => /urgent/i.test(l));

      const trustQ = allQ.find(q => /institutional.?trust|trust.?observed/i.test(q.label));
      const trustLabels = trustQ
        ? (this.optionAnswers[trustQ.id] ?? []).map(id => trustQ.options.find(o => o.id === id)?.label ?? '').filter(Boolean)
        : [];
      const trustLabel = trustLabels[0] ?? '';

      // Flag if engagement tone is Urgent, OR AI says Urgent, OR Safety/Env burden is critical
      // FLAGGING_ENABLED gates whether this actually sets status to 'flagged' below.
      const isUrgent =
        urgentByTone ||
        this.aiSentiment === 'Urgent' ||
        this.aiScores.some(sc =>
          sc.cls === 'critical' &&
          (sc.label === 'Safety' || sc.label === 'Environmental burden')
        );

      // Collect all answered questions — feeds both ai_analysis.field_notes
      // (existing, unchanged shape) and the submission_answers /
      // submission_answer_options tables (new, see answerRows below).
      const TEXT_TYPES = ['textarea', 'text', 'number', 'date', 'datetime', 'boolean', 'rating'];
      const fieldNotes: { label: string; note: string }[] = [];
      const answerRows: {
        questionId: number; label: string; type: string;
        answerText: string | null;
        selectedOptions: { id: number; label: string }[];
      }[] = [];
      for (const section of this.survey.sections) {
        for (const q of section.questions) {
          if (TEXT_TYPES.includes(q.question_type) && this.textAnswers[q.id]?.trim()) {
            const note = this.textAnswers[q.id].trim();
            fieldNotes.push({ label: q.label, note });
            answerRows.push({ questionId: q.id, label: q.label, type: q.question_type, answerText: note, selectedOptions: [] });
          } else if (q.question_type === 'single_chip' || q.question_type === 'multi_chip') {
            const ids = this.optionAnswers[q.id] || [];
            if (ids.length) {
              const selected = ids
                .map(id => q.options.find(o => o.id === id))
                .filter((o): o is NonNullable<typeof o> => !!o);
              if (selected.length) {
                fieldNotes.push({ label: q.label, note: selected.map(o => o.label).join(', ') });
                answerRows.push({ questionId: q.id, label: q.label, type: q.question_type, answerText: null, selectedOptions: selected.map(o => ({ id: o.id, label: o.label })) });
              }
            }
          } else if (q.question_type === 'dropdown') {
            const val = this.dropdownAnswers[q.id];
            if (val != null) {
              const opt = q.options.find(o => o.id === val);
              if (opt) {
                fieldNotes.push({ label: q.label, note: opt.label });
                answerRows.push({ questionId: q.id, label: q.label, type: q.question_type, answerText: null, selectedOptions: [{ id: opt.id, label: opt.label }] });
              }
            }
          }
        }
      }

      const aiAnalysis: any = {
        summary:          this.aiSummary,
        summary_ai_original: (this.aiSummaryOriginal && this.aiSummaryOriginal !== this.aiSummary) ? this.aiSummaryOriginal : undefined,
        scores:           this.aiScores,
        themes:           this.aiThemes,
        sentiment_note:   this.aiSentimentNote || undefined,
        field_notes:      fieldNotes.length ? fieldNotes : undefined,
      };

      // Sentiment: chip takes priority over AI
      if (urgentByTone)          aiAnalysis.sentiment = 'Urgent';
      else if (this.aiSentiment) aiAnalysis.sentiment = this.aiSentiment;

      // Trust signal: chip takes priority over AI
      if (trustLabel) {
        aiAnalysis.trust_signal = /erosion/i.test(trustLabel) ? 'Erosion'
          : /low/i.test(trustLabel) ? 'Low'
          : /moderate/i.test(trustLabel) ? 'Moderate' : 'High';
      } else if (this.aiTrustSignal) {
        aiAnalysis.trust_signal = this.aiTrustSignal;
      }

      // Demo accounts: one scoped call — the server pins the survey and user and
      // validates every question/option against the demo survey.
      if (this.demo.isDemoUser()) {
        await this.demo.submit({
          survey_id: this.survey.id,
          submission: {
            ward_id:             this.selectedWardId,
            location_text:       this.locationText,
            status:              (FLAGGING_ENABLED && isUrgent) ? 'flagged' : 'submitted',
            ai_analysis:         aiAnalysis,
            ai_sentiment:        aiAnalysis.sentiment,
            ai_sentiment_note:   this.aiSentimentNote || undefined,
            ai_summary:          this.aiSummary || undefined,
            ai_summary_original: aiAnalysis.summary_ai_original,
          },
          answers: answerRows.map(r => ({
            question_id: r.questionId,
            label:       r.label,
            type:        r.type,
            answer_text: r.answerText,
            options:     r.selectedOptions,
          })),
          themes: this.aiThemes,
        });
        this.showAiResult  = false;
        this.submitSuccess = true;
        setTimeout(() => this.router.navigate([this.demo.homeRoute()]), 1500);
        return;
      }

      const insertRes = await this.apiService.insert<any, any>({
        table_name: 'survey_submissions',
        insertDataArray: [{
          survey_id:         this.survey.id,
          user_id:           userId,
          ward_id:           this.selectedWardId,
          location_text:     this.locationText,
          status:            (FLAGGING_ENABLED && isUrgent) ? 'flagged' : 'submitted',
          ai_analysis:         JSON.stringify(aiAnalysis),
          ai_sentiment:        aiAnalysis.sentiment || undefined,
          ai_sentiment_note:   this.aiSentimentNote || undefined,
          ai_summary:          this.aiSummary || undefined,
          ai_summary_original: aiAnalysis.summary_ai_original,
          submitted_at:        new Date().toISOString()
        }]
      });

      // Best-effort: mirror the answers into submission_answers /
      // submission_answer_options for per-question querying. The
      // survey_submissions row above (with ai_analysis.field_notes) is
      // already the submission of record, so a failure here is logged but
      // doesn't block the user's submission from completing.
      const submissionId = insertRes?.insertedIds;
      if (submissionId && answerRows.length > 0) {
        try {
          const answersRes = await this.apiService.insert<any, any>({
            table_name: 'submission_answers',
            insertDataArray: answerRows.map(r => ({
              submission_id:  submissionId,
              question_id:    r.questionId,
              question_label: r.label,
              question_type:  r.type,
              answer_text:    r.answerText
            }))
          });

          // WCMultipleinsert only returns the max inserted id + row count,
          // not a per-row id list — but a single multi-row INSERT gets
          // contiguous auto-increment ids in MySQL, so the first row's id
          // is derivable, and row i (in the same order sent) is firstId + i.
          const firstAnswerId = answersRes.insertedIds - answersRes.totalInserted + 1;
          const optionRows: any[] = [];
          answerRows.forEach((r, i) => {
            const answerId = firstAnswerId + i;
            for (const opt of r.selectedOptions) {
              optionRows.push({
                submission_answer_id: answerId,
                question_option_id:   opt.id,
                option_label:         opt.label
              });
            }
          });

          if (optionRows.length > 0) {
            await this.apiService.insert<any, any>({
              table_name: 'submission_answer_options',
              insertDataArray: optionRows
            });
          }
        } catch (answersErr) {
          console.error('submission_answers insert failed (non-blocking):', answersErr);
        }
      }

      // Best-effort: mirror AI themes into submission_themes for per-theme
      // querying (e.g. "top themes across submissions" as a GROUP BY
      // instead of parsing ai_analysis.themes client-side for every row).
      if (submissionId && this.aiThemes.length > 0) {
        try {
          await this.apiService.insert<any, any>({
            table_name: 'submission_themes',
            insertDataArray: this.aiThemes.map(theme => ({ submission_id: submissionId, theme }))
          });
        } catch (themesErr) {
          console.error('submission_themes insert failed (non-blocking):', themesErr);
        }
      }

      this.surveyService.incrementTodayCount();
      this.showAiResult  = false;
      this.submitSuccess = true;
      setTimeout(() => this.router.navigate([this.demo.homeRoute()]), 1500);
    } catch (err: any) {
      this.submitError = err?.message || 'Submission failed. Please try again.';
    } finally {
      this.isSubmitting = false;
    }
  }

  /* ── Reset AI panel (edit scan) ── */
  resetAi() {
    this.showAiResult      = false;
    this.aiSummary         = '';
    this.aiSummaryOriginal = '';
    this.isEditingSummary  = false;
    this.aiScores       = [];
    this.aiThemes       = [];
    this.aiSentiment     = '';
    this.aiSentimentNote = '';
    this.aiTrustSignal   = '';
    this.aiUrgency       = '';
    this.aiUrgencyLabel  = '';
    this.aiTrustLabel    = '';
    this.submitError     = '';
  }

  private scoreToCls(label: string, value: string): string {
    const v = (value ?? '').toLowerCase().trim();
    if (label === 'Safety') {
      if (v === 'high')     return 'positive';
      if (v === 'moderate') return 'neutral';
      return 'critical';  // Low, Critical, Unsafe → dangerous
    }
    if (label === 'Environmental burden') {
      if (v === 'low')      return 'positive';
      if (v === 'moderate') return 'neutral';
      if (v === 'high')     return 'warning';
      return 'critical';
    }
    if (['good', 'abundant', 'full'].includes(v)) return 'positive';
    if (['fair', 'moderate', 'limited'].includes(v)) return 'neutral';
    if (['poor'].includes(v)) return 'warning';
    return 'critical';
  }

  goBack() {
    this.router.navigate([this.demo.homeRoute()]);
  }
}
