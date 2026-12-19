import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AppEnvService } from './app-env.service';
import { UserDataService } from './user-data-service';
import { withTimeout } from '../utilities/with-timeout';

/**
 * Demo accounts — registration, the demo user's own portal, and admin management.
 *
 * Lambda mapping:
 *   WCDemoRegister  (public)       register / resend / verify
 *   WCDemoPortal    (signed in)    me / surveys / survey / submit — scoped to the caller by the API authorizer
 *   WCDemoAdmin     (Admin role)   list / detail / activate / deactivate / extend / getSettings / saveSettings
 */

export interface DemoInfo {
  is_demo: boolean;
  status?: 'pending' | 'active' | 'disabled' | 'expired';
  user_name?: string;
  company_name?: string;
  trial_start?: string;
  trial_expires_at?: string;
  days_remaining?: number;
  /** Surveys this account may take (Demo settings at the time of registration). */
  demo_surveys?: DemoSurvey[];
  /** First of demo_surveys — kept for sessions stored before multi-survey support. */
  demo_survey_id?: number | null;
  demo_survey_title?: string | null;
}

export interface DemoSurvey {
  id: number;
  title: string;
  short_title?: string | null;
  description?: string | null;
  icon?: string | null;
}

export interface TrialNotice {
  level: 'info' | 'warning' | 'urgent' | 'expired';
  text: string;
}

/** Error carrying the server's message and per-field errors (registration form). */
export class DemoApiError extends Error {
  constructor(message: string, readonly status: number, readonly fieldErrors: Record<string, string> = {}, readonly data: any = null) {
    super(message);
  }
}

// Client-side copy for instant feedback only — the server's configurable list is authoritative.
const COMMON_PERSONAL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'msn.com', 'rediffmail.com', 'rediff.com',
  'aol.com', 'icloud.com', 'me.com', 'mac.com', 'protonmail.com', 'proton.me', 'zoho.com', 'gmx.com',
  'mail.com', 'yandex.com', 'qq.com', '163.com',
];

@Injectable({ providedIn: 'root' })
export class DemoService {
  private readonly headers = new HttpHeaders({ 'Content-Type': 'application/json' });

  constructor(
    private readonly http: HttpClient,
    private readonly env: AppEnvService,
    private readonly userData: UserDataService,
  ) {}

  // ------------------------------------------------------------------ http
  private async call<T = any>(lambda: string, body: any, timeoutMs = 30000): Promise<T> {
    const url = `${this.env.endpointUrl()}${lambda}-${this.env.envType()}`;
    try {
      return await firstValueFrom(this.http.post<T>(url, JSON.stringify(body), { headers: this.headers }).pipe(withTimeout(timeoutMs)));
    } catch (err: any) {
      if (err instanceof HttpErrorResponse) {
        const msg = err.error?.message
          || (err.status === 0 ? 'Unable to reach the server. Please check your connection and try again.' : 'Something went wrong. Please try again.');
        throw new DemoApiError(msg, err.status, err.error?.errors || {}, err.error);
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------ registration (public)
  register(form: {
    user_name: string; phone: string; email: string; company_name: string; company_address: string; password: string;
    accept_terms: boolean; terms_version: string;
  }) {
    return this.call<{ status: string; email: string; message: string }>('WCDemoRegister', { action: 'register', ...form });
  }
  resendCode(email: string) {
    return this.call<{ message: string }>('WCDemoRegister', { action: 'resend', email });
  }
  verify(email: string, code: string) {
    return this.call<{ status: string; trial_expires_at: string; message: string }>('WCDemoRegister', { action: 'verify', email, code });
  }

  isPersonalEmail(email: string): boolean {
    const domain = (email.split('@')[1] || '').toLowerCase().trim();
    return !!domain && COMMON_PERSONAL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
  }

  // ------------------------------------------------------------------ demo portal (signed in)
  me(event?: 'login') {
    return this.call<DemoInfo>('WCDemoPortal', { action: 'me', ...(event ? { event } : {}) });
  }
  getSurveys() {
    return this.call<{ data: any[] }>('WCDemoPortal', { action: 'surveys' }).then((r) => r.data || []);
  }
  getSurveyDetail(id?: number) {
    return this.call<any>('WCDemoPortal', { action: 'survey', ...(id ? { id } : {}) });
  }
  submit(payload: { survey_id: number; submission: any; answers: any[]; themes: string[] }) {
    return this.call<{ submission_id: number }>('WCDemoPortal', { action: 'submit', ...payload }, 60000);
  }

  // ------------------------------------------------------------------ admin
  adminList() { return this.call<{ data: any[] }>('WCDemoAdmin', { action: 'list' }).then((r) => r.data || []); }
  adminDetail(id: number) { return this.call<{ data: any; history: any[]; submissions?: any[] }>('WCDemoAdmin', { action: 'detail', id }); }
  adminActivate(id: number, extend_days?: number) { return this.call('WCDemoAdmin', { action: 'activate', id, ...(extend_days ? { extend_days } : {}) }); }
  adminDeactivate(id: number) { return this.call('WCDemoAdmin', { action: 'deactivate', id }); }
  adminExtend(id: number, days: number) { return this.call<{ trial_expires_at: string }>('WCDemoAdmin', { action: 'extend', id, days }); }
  adminGetSettings() { return this.call<{ trial_days: number; demo_survey_ids: number[]; blocked_email_domains: string[]; surveys: any[] }>('WCDemoAdmin', { action: 'getSettings' }); }
  adminSaveSettings(s: { trial_days: number; demo_survey_ids: number[]; blocked_email_domains: string[] }) {
    return this.call('WCDemoAdmin', { action: 'saveSettings', ...s });
  }

  // ------------------------------------------------------------------ session helpers
  /** Demo info stored on the signed-in user at login (null for staff). */
  getDemoInfo(): DemoInfo | null {
    const u = this.userData.getUser<any>();
    return u?.is_demo ? (u.demo as DemoInfo) : null;
  }

  /** Ids of the surveys the signed-in demo user may open. */
  demoSurveyIds(info: DemoInfo | null = this.getDemoInfo()): number[] {
    if (info?.demo_surveys?.length) return info.demo_surveys.map((s) => Number(s.id));
    return info?.demo_survey_id ? [Number(info.demo_survey_id)] : [];
  }

  isDemoUser(): boolean {
    return !!this.userData.getUser<any>()?.is_demo;
  }

  /** Home route for the signed-in user. */
  homeRoute(): string {
    const u = this.userData.getUser<any>();
    if (u?.is_demo) return '/demo';
    return u?.role_id === 2 ? '/admin' : '/field-home';
  }

  isTrialOver(info: DemoInfo | null = this.getDemoInfo()): boolean {
    return !!info?.trial_expires_at && new Date(info.trial_expires_at).getTime() <= Date.now();
  }

  /** Dashboard alert text for the trial, per the agreed wording. */
  trialNotice(info: DemoInfo | null = this.getDemoInfo()): TrialNotice | null {
    if (!info?.trial_expires_at) return null;
    const expires = new Date(info.trial_expires_at);
    const ms = expires.getTime() - Date.now();
    if (ms <= 0) return { level: 'expired', text: 'Your demo account has expired. Please contact the administrator to continue.' };

    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const daysLeft = Math.round((startOfDay(expires) - startOfDay(new Date())) / 86_400_000);
    const dateText = expires.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

    if (daysLeft <= 0) return { level: 'urgent', text: `Your demo account expires today at ${expires.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` };
    if (daysLeft === 1) return { level: 'urgent', text: 'Your demo account will expire tomorrow.' };
    if (daysLeft <= 7) return { level: 'warning', text: `Your demo account will expire in ${daysLeft} days (${dateText}).` };
    return { level: 'info', text: `Your demo account is valid until ${dateText}.` };
  }
}
