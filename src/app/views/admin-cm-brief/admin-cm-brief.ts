import { Component, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AdminStateService } from '../../services/admin-state.service';
import { SurveyService } from '../../services/survey.service';
import { CommunityBenchmarks, SurveySubmission } from '../../models/survey.models';

interface SdohDomainDef {
  key: string;
  label: string;
  ncqa: string;
  hedis: string;
  zcode: string;
  keywords: string[];
}

interface SdohDomain extends SdohDomainDef {
  count: number;
  urgent: number;
  level: string;
  cls: string;
  desc: string;
  pct: number;
}

interface WardRiskRow {
  ward: string;
  total: number;
  urgent: number;
  topTopic: string;
  trust: 'High' | 'Moderate' | 'Low';
  riskCls: string;
  hedisSignal: string;
  zcode: string;
}

interface ImplicationCard {
  icon: string;
  iconCls: string;
  title: string;
  standard: string;
  items: string[];
}

interface HedisCrosswalkRow {
  measure: string;
  signal: string;
  action: string;
  alert: boolean;
}

// 7 SDOH domains, ported from the reference WCIP CM Brief's client-side
// classification logic — keyword lists, NCQA/HEDIS tags, and Z-codes are all
// taken verbatim from that page so this brief's numbers match it exactly.
// Domains are NOT mutually exclusive: one submission's combined topic + field
// notes text can match multiple domains' keywords, so percentages across all
// 7 cards can sum past 100% — that's expected, not a bug.
const SDOH_DOMAINS: SdohDomainDef[] = [
  { key: 'housing', label: 'Housing', ncqa: 'CM Assessment', hedis: 'SNS-E Housing', zcode: 'Z59.0-Z59.9', keywords: ['Housing', 'housing'] },
  { key: 'food', label: 'Food Access', ncqa: 'CM Assessment', hedis: 'SNS-E Food', zcode: 'Z59.41 Food insecurity', keywords: ['Food', 'nutrition', 'grocery', 'food access'] },
  { key: 'transportation', label: 'Transportation', ncqa: 'CM Assessment', hedis: 'SNS-E Transportation', zcode: 'Z59.82 Transport insecurity', keywords: ['Transportation', 'transit', 'bus'] },
  { key: 'workforce', label: 'Workforce / Economic', ncqa: 'CCM Social Risk', hedis: 'SNS-E Financial strain', zcode: 'Z56.0-Z56.9 Employment', keywords: ['Workforce', 'Jobs', 'employment', 'economic'] },
  { key: 'safety', label: 'Safety', ncqa: 'CM Care Monitoring', hedis: 'SNS-E Interpersonal safety', zcode: 'Z91.41 Risk of harm', keywords: ['safety', 'crime', 'violence', 'loitering'] },
  { key: 'health', label: 'Health & Wellness', ncqa: 'CCM Complex identification', hedis: 'Multiple measures', zcode: 'Z71.89 Health counseling', keywords: ['Health', 'Wellness', 'mental', 'behavioral'] },
  { key: 'environment', label: 'Built Environment', ncqa: 'CM Population assessment', hedis: 'Air/environment', zcode: 'Z77.098 Environmental exposure', keywords: ['Environmental', 'environment', 'abandoned', 'infrastructure'] },
];

// Ward table / signal feed only tag these 5 topics (Food Access & Safety
// intentionally have no entry here — matches the reference exactly).
const WARD_ZCODE_MAP: Record<string, string> = {
  'Housing': 'Z59.0-Z59.9',
  'Transportation': 'Z59.82',
  'Workforce & Jobs': 'Z56.0-Z56.9',
  'Health & Wellness': 'Z71.89',
  'Environmental': 'Z77.098',
};
const WARD_HEDIS_MAP: Record<string, string> = {
  'Housing': 'SNS-E Housing, FUH/FUM',
  'Transportation': 'SNS-E Transport, Appointment adherence',
  'Workforce & Jobs': 'SNS-E Financial strain, Medication adherence',
  'Health & Wellness': 'FUH/FUM, CBP, CCS',
  'Environmental': 'SNS-E, Asthma measures',
};
const SIGNAL_TAG_MAP: Record<string, { label: string; zcode: string; colorVar: string }> = {
  'Housing': { label: 'Housing instability', zcode: 'Z59.x', colorVar: 'var(--cmb-amber)' },
  'Transportation': { label: 'Transport barrier', zcode: 'Z59.82', colorVar: 'var(--cmb-blue)' },
  'Workforce & Jobs': { label: 'Economic instability', zcode: 'Z56.x', colorVar: 'var(--cmb-purple)' },
  'Health & Wellness': { label: 'Health/behavioral need', zcode: 'Z71.89', colorVar: 'var(--cmb-teal-mid)' },
  'Environmental': { label: 'Environmental burden', zcode: 'Z77.098', colorVar: 'var(--cmb-teal-dark)' },
};

@Component({
  selector: 'app-admin-cm-brief',
  standalone: true,
  imports: [MatIconModule, MatProgressSpinnerModule],
  templateUrl: './admin-cm-brief.html',
  styleUrl: './admin-cm-brief.css'
})
export class AdminCmBrief implements OnInit {
  readonly today = new Date();

  benchmarks: CommunityBenchmarks | null = null;
  benchmarksLoading = false;
  benchmarksError = '';

  selectedWard = 'all';

  guidanceGenerating = false;
  guidanceSummary: string | null = null;
  guidanceError = '';

  constructor(
    readonly state: AdminStateService,
    private readonly surveyService: SurveyService,
    private readonly titleService: Title
  ) {}

  async ngOnInit() {
    this.titleService.setTitle('WellCentricPulse : CASE MANAGER BRIEF');
    await Promise.all([this.state.load(), this.loadBenchmarks()]);
  }

  async loadBenchmarks() {
    this.benchmarksLoading = true;
    this.benchmarksError = '';
    try {
      this.benchmarks = await this.surveyService.getCommunityBenchmarks();
    } catch (err: any) {
      this.benchmarksError = err?.message || 'Failed to load community benchmarks.';
    } finally {
      this.benchmarksLoading = false;
    }
  }

  async refresh() {
    await Promise.all([this.state.load(), this.loadBenchmarks()]);
  }

  // ── Ward filter ──────────────────────────────────────────────────────

  get activeWards(): string[] {
    return [...new Set(this.state.filtered.map(s => s.ward_name || '').filter(Boolean))].sort();
  }

  // Layers this page's own ward pill on top of the sidebar's shared ward/date
  // filters (state.filtered), so both the left-menu filters and the in-page
  // ward pill affect what's shown here.
  get filteredSubs(): SurveySubmission[] {
    return this.selectedWard === 'all'
      ? this.state.filtered
      : this.state.filtered.filter(s => s.ward_name === this.selectedWard);
  }

  selectWard(ward: string) {
    this.selectedWard = ward;
    this.guidanceSummary = null;
    this.guidanceError = '';
  }

  get metaWardCount(): number {
    return new Set(this.filteredSubs.map(s => s.ward_name || '').filter(Boolean)).size;
  }

  // ── Topic classification (ported from the reference's getTopic()) ──────
  // Prefers the AI-assigned category; falls back to keyword matching against
  // field notes + AI summary for rows with no/blank/"other" category.

  getTopic(sub: SurveySubmission): string | null {
    const existing = (sub.ai_analysis?.category || '').trim();
    if (existing && existing.toLowerCase() !== 'other') return existing;
    const text = (this.state.headline(sub) + ' ' + (sub.ai_analysis?.summary || '')).toLowerCase();
    if (/housing|evict|homeless|rent|shelter|displace|affordable/.test(text)) return 'Housing';
    if (/food|grocery|hungry|nutrition|safeway|walmart|food bank|pantry|desert/.test(text)) return 'Food Access';
    if (/transport|bus|metro|uber|lyft|ride|transit|commute/.test(text)) return 'Transportation';
    if (/job|work|employ|income|wage|career|unemploy|laid off/.test(text)) return 'Workforce & Jobs';
    if (/safe|unsafe|crime|shooting|loiter|violence|gang/.test(text)) return 'Safety';
    if (/health|wellness|mental|behavioral|substance|stress|anxiet|depress/.test(text)) return 'Health & Wellness';
    if (/environment|abandon|vacant|trash|pollution|infrastructure|sidewalk/.test(text)) return 'Environmental';
    return null;
  }

  // Reference keys urgency off AI Sentiment === 'Urgent' alone (narrower than
  // state.isUrgent()) — matched here for parity with the reference's counts.
  isUrgentSub(sub: SurveySubmission): boolean {
    return (sub.ai_analysis?.sentiment || '').toLowerCase() === 'urgent';
  }

  trustLabel(sub: SurveySubmission): 'High' | 'Moderate' | 'Low' {
    const t = this.state.trust(sub);
    return t === 'high' ? 'High' : t === 'low' ? 'Low' : 'Moderate';
  }

  subType(sub: SurveySubmission): 'Narrative' | 'Scan' {
    return sub.survey_title?.toLowerCase().includes('narrative') ? 'Narrative' : 'Scan';
  }

  // ── SDOH domain signals ─────────────────────────────────────────────

  private sdohLevel(count: number, total: number): { level: string; cls: string; desc: string } {
    const pct = total ? count / total : 0;
    if (pct >= 0.3) return { level: 'Critical', cls: 'critical', desc: 'High volume of field signals — immediate care planning attention required' };
    if (pct >= 0.15) return { level: 'Elevated', cls: 'elevated', desc: 'Elevated signals — document in care plan and monitor closely' };
    if (pct >= 0.05) return { level: 'Moderate', cls: 'moderate', desc: 'Moderate signals — assess and address in next member touchpoint' };
    return { level: 'Low signal', cls: 'low', desc: 'Limited field signals in this domain for selected wards' };
  }

  get sdohGrid(): SdohDomain[] {
    const total = this.filteredSubs.length || 1;
    const domains: SdohDomain[] = SDOH_DOMAINS.map(d => ({ ...d, count: 0, urgent: 0, level: '', cls: '', desc: '', pct: 0 }));
    for (const sub of this.filteredSubs) {
      const topic = (this.getTopic(sub) || '').toLowerCase();
      const notes = this.state.headline(sub).toLowerCase();
      const combined = topic + ' ' + notes;
      const urgent = this.isUrgentSub(sub);
      for (const d of domains) {
        if (d.keywords.some(k => combined.includes(k.toLowerCase()))) {
          d.count++;
          if (urgent) d.urgent++;
        }
      }
    }
    for (const d of domains) {
      const lv = this.sdohLevel(d.count, total);
      d.level = lv.level; d.cls = lv.cls; d.desc = lv.desc;
      d.pct = Math.round((d.count / total) * 100);
    }
    return domains;
  }

  // ── NCQA care planning implications ─────────────────────────────────

  get implicationCards(): ImplicationCard[] {
    const recs = this.filteredSubs;
    const lowTrust = recs.filter(r => this.trustLabel(r) === 'Low').length;
    const urgent = recs.filter(r => this.isUrgentSub(r)).length;
    const housing = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('housing')).length;
    const transport = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('transportation')).length;
    const workforce = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('workforce')).length;

    return [
      {
        icon: 'balance', iconCls: 'purple', title: 'NCQA Assessment Requirements', standard: 'CM Standard: Identification & Assessment',
        items: [
          `Document SDOH findings from all ${this.metaWardCount} active wards in member assessments`,
          housing > 0 ? `Housing instability observed in field (${housing} signals) — screen using AHC-HRSN or PRAPARE tool` : 'Housing signals low — validate with member self-report',
          transport > 0 ? `Transportation barriers documented (${transport} signals) — assess impact on appointment adherence` : 'Transportation signals low for selected area',
          lowTrust > 0 ? `Low institutional trust observed in ${lowTrust} submissions — use motivational interviewing approach` : 'Community trust moderate to high — leverage for engagement',
        ]
      },
      {
        icon: 'assignment', iconCls: 'blue', title: 'Care Plan Documentation', standard: 'CM Standard: Care Planning',
        items: [
          'Include SDOH findings as social risk factors in the person-centered care plan per NCQA CM standards',
          urgent > 0 ? `${urgent} urgent community flags — consider for complex case management (CCM) escalation criteria` : 'No urgent flags — continue standard CM monitoring',
          workforce > 0 ? `Economic instability signals (${workforce}) — document financial barriers to medication adherence and follow-up` : 'Economic signals low for selected area',
          'NCQA requires documented conclusion, not just raw data — note community context as evidence basis',
        ]
      },
      {
        icon: 'insert_chart', iconCls: 'amber', title: 'HEDIS Quality Opportunities', standard: 'HEDIS SNS-E MY2024 + Chronic Disease Measures',
        items: [
          'SNS-E screening required for food, housing, transportation, interpersonal safety, and utilities',
          'Housing instability now ICD-10 CC/MCC — document Z59 codes to support accurate risk stratification',
          'Community hypertension burden (DC 37.4% vs US 33.5%) — validate BP control for members in high-signal wards',
          'Mental health signals in field data — screen for depression (PHQ-2/9) and refer; supports HEDIS FUH/FUM',
        ]
      },
      {
        icon: 'sync_alt', iconCls: 'teal', title: 'Care Transitions & Monitoring', standard: 'CM Standard: Care Monitoring & Transitions',
        items: [
          'Low trust wards require more frequent outreach touchpoints — adjust contact cadence in care plan',
          'Safety concerns documented in Ward 2, 6, 7, 8 — assess impact on member ability to keep appointments',
          'Built environment barriers (abandoned properties, poor walkability) may limit access to community resources',
          'Environmental scan data supports documenting Z77.098 (environmental exposure) when clinically relevant',
        ]
      }
    ];
  }

  // ── Ward-level risk summary ──────────────────────────────────────────

  get wardRiskRows(): WardRiskRow[] {
    interface Acc { total: number; urgent: number; topics: Map<string, number>; trust: { High: number; Moderate: number; Low: number }; }
    const map = new Map<string, Acc>();
    for (const sub of this.filteredSubs) {
      const ward = sub.ward_name || 'Unknown';
      if (!map.has(ward)) map.set(ward, { total: 0, urgent: 0, topics: new Map(), trust: { High: 0, Moderate: 0, Low: 0 } });
      const acc = map.get(ward)!;
      acc.total++;
      if (this.isUrgentSub(sub)) acc.urgent++;
      const t = this.getTopic(sub);
      if (t) acc.topics.set(t, (acc.topics.get(t) || 0) + 1);
      acc.trust[this.trustLabel(sub)]++;
    }
    const rows: WardRiskRow[] = [];
    for (const [ward, acc] of [...map.entries()].sort((a, b) => b[1].total - a[1].total)) {
      const topTopic = [...acc.topics.entries()].filter(([k]) => !!k).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Review field notes';
      const dominantTrust = (Object.entries(acc.trust).sort((a, b) => b[1] - a[1])[0]?.[0] as 'High' | 'Moderate' | 'Low') || 'Moderate';
      const urgentPct = acc.total ? Math.round((acc.urgent / acc.total) * 100) : 0;
      const riskCls = urgentPct >= 30 ? 'risk-critical' : urgentPct >= 15 ? 'risk-elevated' : urgentPct >= 5 ? 'risk-moderate' : 'risk-low';
      rows.push({
        ward, total: acc.total, urgent: acc.urgent, topTopic,
        trust: dominantTrust, riskCls,
        hedisSignal: WARD_HEDIS_MAP[topTopic] || 'SNS-E screening',
        zcode: WARD_ZCODE_MAP[topTopic] || 'Z59.9',
      });
    }
    return rows;
  }

  // ── HEDIS measure crosswalk ──────────────────────────────────────────

  get hedisCrosswalkRows(): HedisCrosswalkRow[] {
    const recs = this.filteredSubs;
    const total = recs.length || 1;
    const housing = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('housing')).length;
    const transport = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('transportation')).length;
    const workforce = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('workforce')).length;
    const health = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('health')).length;
    const env = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('environmental')).length;
    const food = recs.filter(r => (this.getTopic(r) || '').toLowerCase().includes('food')).length;

    return [
      { measure: 'SNS-E (Social Needs Screening)', signal: `Housing instability: ${housing} of ${total} submissions flagged housing signals (${Math.round((housing / total) * 100)}%)`, action: 'Screen using AHC-HRSN or PRAPARE; document Z59 codes for housing instability', alert: housing > 3 },
      { measure: 'SNS-E Transportation', signal: `Transportation barriers: ${transport} signals documented across field submissions`, action: 'Screen for transportation insecurity; connect to DC Medicaid non-emergency medical transport', alert: transport > 2 },
      { measure: 'SNS-E Financial Strain', signal: `Workforce/economic signals: ${workforce} of ${total} submissions`, action: 'Screen for financial insecurity; refer to DC financial navigation resources', alert: workforce > 2 },
      { measure: 'FUH/FUM (Follow-Up after Mental Health)', signal: `Mental health & wellness signals: ${health} submissions; DC mental health burden elevated (16.8% vs US 14.4%)`, action: 'Ensure follow-up within 7/30 days post-discharge; screen PHQ-2/9 at next contact', alert: health > 2 },
      { measure: 'CBP (Controlling High Blood Pressure)', signal: 'DC hypertension rate 37.4% vs US 33.5% — elevated community burden', action: 'Validate BP measurement in last 12 months; address housing/safety stressors as BP contributors', alert: true },
      { measure: 'Air Quality / Asthma Measures', signal: `Environmental burden: ${env} signals; EJI burden 0.68 vs US avg 0.50 in DC`, action: 'Assess asthma control for members in high-burden wards (5, 7, 8); document Z77.098', alert: env > 1 },
      { measure: 'WCB / W30 (Well-Child Visits)', signal: 'Community centers and schools noted as assets in Ward 1, 4, 7 — leverage point for closing the WCB/W30 gap among 13-20 year olds, who have the lowest completion rates citywide', action: 'Leverage community center relationships to support outreach for preventive visit completion; prioritize the 13-20 age band where completion rates are lowest', alert: false },
      { measure: 'KED (Kidney Health Evaluation — Diabetes)', signal: `Food insecurity and housing instability field signals are co-occurring risk factors for missed annual kidney function tests; ${food} food-related signals documented across wards`, action: 'Ensure annual kidney function test for members with diabetes; connect food desert ward signals to food resource referrals alongside KED care gap outreach', alert: food > 2 },
      { measure: 'EED (Eye Exam for Patients with Diabetes)', signal: `Transportation barrier signals in field data map directly to missed specialist appointments; retinal exams require travel to an eye care specialist; ${transport} transport signals documented`, action: 'Coordinate transportation benefit for diabetic members needing specialist visits; note ward-level transport signals when scheduling retinal exams', alert: transport > 2 },
      { measure: 'HBD (HbA1c Control for Patients with Diabetes)', signal: `Food environment field data — food desert and limited access ratings — connects directly to A1c control challenges for members with diabetes; ${food} food signals across wards`, action: 'Screen for food insecurity using SNS-E in members with uncontrolled HbA1c; document Z59.41 and connect to food resources in care plan', alert: food > 1 },
    ];
  }

  // ── Recent field signals (case manager view) ─────────────────────────

  // Last 10 submissions overall (not just urgent-flagged), newest first —
  // matches the Community Intelligence Brief page's Recent field signals.
  get cmSignalSubs(): SurveySubmission[] {
    return [...this.filteredSubs]
      .sort((a, b) => (b.submitted_at || b.created_at) > (a.submitted_at || a.created_at) ? 1 : -1)
      .slice(0, 10);
  }

  sdohTagFor(sub: SurveySubmission): { label: string; zcode: string; colorVar: string } | null {
    const topic = this.getTopic(sub);
    return topic ? (SIGNAL_TAG_MAP[topic] || null) : null;
  }

  // ── AI care management guidance ──────────────────────────────────────

  async generateGuidance() {
    this.guidanceGenerating = true;
    this.guidanceError = '';
    this.guidanceSummary = null;
    try {
      this.guidanceSummary = await this.surveyService.generateCareManagementGuidance(this.wardFilterLabel, this.buildGuidanceSummary());
    } catch (err: any) {
      this.guidanceError = err?.message || 'Failed to generate care management guidance.';
    } finally {
      this.guidanceGenerating = false;
    }
  }

  private get wardFilterLabel(): string {
    return this.selectedWard !== 'all'
      ? `Focus ward: ${this.selectedWard}.`
      : `All DC wards: ${this.activeWards.join(', ')}.`;
  }

  private buildGuidanceSummary(): string {
    const recs = this.filteredSubs;
    const urgent = recs.filter(r => this.isUrgentSub(r)).length;
    const lowTrust = recs.filter(r => this.trustLabel(r) === 'Low').length;
    const topicCounts = new Map<string, number>();
    for (const r of recs) {
      const t = this.getTopic(r);
      if (t) topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
    }
    const topTopics = [...topicCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, c]) => `${t} (${c})`).join(', ');
    const notes = recs.slice(0, 8)
      .map(r => this.state.headline(r) || r.ai_analysis?.summary)
      .filter((n): n is string => !!n)
      .join(' | ');

    const lines: string[] = [
      this.wardFilterLabel,
      `Total submissions: ${recs.length}.`,
      `Urgent flags: ${urgent}.`,
      `Low trust signals: ${lowTrust}.`,
      `Top topics: ${topTopics || 'none recorded'}.`,
    ];
    if (notes) lines.push(`Sample notes: ${notes.slice(0, 900)}`);
    return lines.join('\n');
  }

  fmtLong(iso: string): string {
    return new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  fmtTime(iso: string): string {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  print() {
    window.print();
  }
}
