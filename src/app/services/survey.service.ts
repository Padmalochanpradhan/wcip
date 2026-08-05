import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom, BehaviorSubject } from 'rxjs';
import { AppEnvService } from './app-env.service';
import { withTimeout } from '../utilities/with-timeout';
import { Survey, SurveyDetail, Ward, Location, SubmissionPayload, SurveySubmission, AirtableRow, AirtableImportResult, CommunityBenchmarks } from '../models/survey.models';

@Injectable({ providedIn: 'root' })
export class SurveyService {

  private readonly _todayCount$ = new BehaviorSubject<number>(0);
  readonly todayCount$ = this._todayCount$.asObservable();

  private readonly headers = new HttpHeaders({ 'Content-Type': 'application/json' });

  constructor(
    private readonly http: HttpClient,
    private readonly env: AppEnvService
  ) {}

  private url(name: string): string {
    return `${this.env.endpointUrl()}${name}-${this.env.envType()}`;
  }

  async getSurveys(): Promise<Survey[]> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetSurveys'), '{}', { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return data ?? [];
  }

  async getSurveyDetail(id: number): Promise<SurveyDetail> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetSurveyDetail'), JSON.stringify({ id }), { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    return typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
  }

  async getWards(): Promise<Ward[]> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetWards'), '{}', { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return data ?? [];
  }

  async getLocations(): Promise<Location[]> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetLocations'), '{}', { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return data ?? [];
  }

  async getTodayCount(userId: number): Promise<number> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetTodayCount'), JSON.stringify({ user_id: userId }), { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    const count = unwrapped?.count ?? data?.count ?? data?.[0]?.count ?? 0;
    this._todayCount$.next(count);
    return count;
  }

  incrementTodayCount(): void {
    this._todayCount$.next(this._todayCount$.value + 1);
  }

  async submitSurvey(payload: SubmissionPayload): Promise<any> {
    return firstValueFrom(
      this.http.post<any>(this.url('survey-submit'), JSON.stringify(payload), { headers: this.headers }).pipe(withTimeout(60000))
    );
  }

  async manageSurvey(payload: any): Promise<any> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCmanageSurveys'), JSON.stringify(payload), { headers: this.headers }).pipe(withTimeout(30000))
    );
    return this.unwrapLambda(res);
  }

  async getAllSubmissions(): Promise<SurveySubmission[]> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetAllSubmissions'), '{}', { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return (data ?? []).map((s: any) => ({
      ...s,
      ai_analysis: typeof s.ai_analysis === 'string' ? JSON.parse(s.ai_analysis) : s.ai_analysis
    }));
  }

  async getSubmissions(userId: number): Promise<SurveySubmission[]> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetSubmissions'), JSON.stringify({ user_id: userId }), { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return (data ?? []).map((s: any) => ({
      ...s,
      ai_analysis: typeof s.ai_analysis === 'string' ? JSON.parse(s.ai_analysis) : s.ai_analysis
    }));
  }

  async getCommunityBenchmarks(): Promise<CommunityBenchmarks | null> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCGetCommunityBenchmarks'), '{}', { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    return data ?? null;
  }

  async getSubmissionDetail(id: number): Promise<SurveySubmission> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCgetSubmissionDetail'), JSON.stringify({ id }), { headers: this.headers }).pipe(withTimeout(30000))
    );
    const unwrapped = this.unwrapLambda(res);
    const data = typeof unwrapped?.data === 'string' ? JSON.parse(unwrapped.data) : unwrapped?.data;
    if (!data) throw new Error('Submission not found');
    return {
      ...data,
      ai_analysis: typeof data.ai_analysis === 'string' ? JSON.parse(data.ai_analysis) : data.ai_analysis
    };
  }

  private unwrapLambda(res: any): any {
    if (res?.data != null) return res;                        // already unwrapped
    if (typeof res?.body === 'string') return JSON.parse(res.body); // proxy string body
    if (res?.body != null) return res.body;                   // proxy object body
    return res;
  }

  async flagSubmission(id: number): Promise<void> {
    await firstValueFrom(
      this.http.post<any>(this.url('WCupdateSubmissionStatus'), JSON.stringify({ id, status: 'flagged' }), { headers: this.headers }).pipe(withTimeout(15000))
    );
  }

  async analyzeEnvScan(
    envData: string,
    ward: string,
    location: string,
    staffName: string
  ): Promise<{ summary: string; scores: { label: string; value: string }[]; themes: string[]; sentiment?: string; trust_signal?: string }> {
    const payload = {
      action: 'analyze',
      system: `You are the WellCentricPulse environmental AI for Washington DC. Respond ONLY with valid JSON, no markdown: {"summary":"3-4 sentence plain-language intelligence summary. Be specific and actionable.","scores":[{"label":"Built environment","value":"Good|Fair|Poor|Critical"},{"label":"Environmental burden","value":"Low|Moderate|High|Critical"},{"label":"Food access","value":"Good|Limited|Poor|Desert"},{"label":"Safety","value":"High|Moderate|Low|Critical"}],"themes":["theme1","theme2","theme3"],"sentiment":"Positive|Mixed|Negative|Urgent","trust_signal":"High|Moderate|Low|Erosion"}`,
      messages: [{
        role: 'user',
        content: `Ward: ${ward}\nLocation: ${location}\nStaff: ${staffName}\nDate: ${new Date().toLocaleDateString()}\n\n${envData}`
      }]
    };
    const res = await firstValueFrom(
      this.http.post<any>(this.env.fieldApiUrl(), JSON.stringify(payload), { headers: this.headers }).pipe(withTimeout(60000))
    );
    // Unwrap Lambda proxy response ({ statusCode, body: "..." }) or use direct Claude message
    const message = res?.content
      ? res
      : typeof res?.body === 'string'
        ? JSON.parse(res.body)
        : res?.body;
    return JSON.parse(message.content[0].text);
  }

  async analyzeNarrative(
    narrativeData: string,
    ward: string,
    location: string,
    staffName: string
  ): Promise<{ summary: string; themes: string[]; urgency: string; urgency_label: string; trust_signal: string; trust_label: string }> {
    const payload = {
      action: 'analyze',
      system: `You are the WellCentricPulse narrative AI for Washington DC. Analyze community field notes and respond ONLY with valid JSON, no markdown: {"summary":"3-4 sentence plain-language intelligence summary focused on community concerns and recommended action.","themes":["theme1","theme2","theme3"],"urgency":"Urgent|High|Moderate|Low","urgency_label":"one sentence describing the urgency level observed","trust_signal":"Erosion|Low|Moderate|High","trust_label":"one sentence describing the institutional trust level observed"}`,
      messages: [{
        role: 'user',
        content: `Ward: ${ward}\nLocation: ${location}\nStaff: ${staffName}\nDate: ${new Date().toLocaleDateString()}\n\n${narrativeData}`
      }]
    };
    const res = await firstValueFrom(
      this.http.post<any>(this.env.fieldApiUrl(), JSON.stringify(payload), { headers: this.headers }).pipe(withTimeout(60000))
    );
    const message = res?.content
      ? res
      : typeof res?.body === 'string'
        ? JSON.parse(res.body)
        : res?.body;
    return JSON.parse(message.content[0].text);
  }

  async generateIntelligenceBrief(audience: 'Health Plan' | 'DC Government' | 'Both', dataSummary: string): Promise<string> {
    const audienceFraming: Record<'Health Plan' | 'DC Government' | 'Both', string> = {
      'Health Plan': 'Medicaid and commercial health plan medical directors and care management leadership.',
      'DC Government': 'DC government public health and social services leadership.',
      'Both': 'a joint audience of health plan medical directors and DC government public health leadership.',
    };
    const paragraph3ByAudience: Record<'Health Plan' | 'DC Government' | 'Both', string> = {
      'Health Plan': 'Recommend 2 specific, actionable interventions for a health plan — focus on care management opportunities, HEDIS/Star Ratings implications, member outreach strategies, value-based care levers, and network adequacy considerations. Reference DC HEDIS diabetes priority measures (KED — Kidney Health Evaluation for Patients with Diabetes; EED — Eye Exam for Patients with Diabetes; HBD — Hemoglobin A1c Control for Patients with Diabetes) where food access or transportation signals appear in the field data, since these connect directly to those signals. Note that WellCentricPulse supports NCQA Community Focused Care accreditation requirements by providing documented community intelligence at the ward level.',
      'DC Government': 'Recommend 2 specific, actionable interventions for DC government leadership — focus on cross-agency coordination, infrastructure and resource-allocation opportunities, and policy levers. Cite the specific wards where the case for investment is strongest.',
      'Both': 'Recommend 2 specific, actionable interventions that span both audiences — one clinical/care-management lever for a health plan and one public infrastructure/policy lever for DC government — and note where the two could coordinate jointly.',
    };
    const payload = {
      action: 'analyze',
      max_tokens: 1500,
      system: `You are a senior intelligence analyst for WellCentric Health Group DC, a community health consulting firm operating in Washington DC. Based on the real field data and public benchmark data provided below, write an executive intelligence brief tailored for ${audienceFraming[audience]}

Open with a title, then a short header block naming the audience and reference period, then exactly 3 paragraphs:

Paragraph 1: Summarize what the field team observed across DC wards — the human conditions on the ground.
Paragraph 2: Identify the 2-3 most critical patterns and their direct implications for health outcomes and community wellbeing. Where field observations align with or exceed the public data benchmarks provided, call that out explicitly — it validates the field observations with population-level evidence.
Paragraph 3: ${paragraph3ByAudience[audience]}

Write in authoritative, clear prose — no bullet points. Cite specific wards where relevant. This should read like it came from a senior advisor who has been on the ground.

REQUIRED DISPLAY RULE: when citing a field-data statistic, ground it in the underlying counts provided (state the count and total, and a ward comparison, rather than a bare percentage) wherever the data below supports it. Do not invent statistics beyond what is provided below.`,
      messages: [{ role: 'user', content: dataSummary }],
    };
    const res = await firstValueFrom(
      this.http.post<any>(this.env.fieldApiUrl(), JSON.stringify(payload), { headers: this.headers }).pipe(withTimeout(90000))
    );
    const message = res?.content
      ? res
      : typeof res?.body === 'string'
        ? JSON.parse(res.body)
        : res?.body;
    return message.content[0].text;
  }

  async importAirtableData(rows: AirtableRow[]): Promise<AirtableImportResult> {
    const res = await firstValueFrom(
      this.http.post<any>(this.url('WCimportSurveyData'), JSON.stringify({ rows }), { headers: this.headers }).pipe(withTimeout(60000))
    );
    return this.unwrapLambda(res);
  }

  async saveEnvScanToAirtable(fields: Record<string, string>): Promise<void> {
    await firstValueFrom(
      this.http.post<any>(
        this.env.fieldApiUrl(),
        JSON.stringify({ action: 'save', fields }),
        { headers: this.headers }
      ).pipe(withTimeout(30000))
    );
  }
}
