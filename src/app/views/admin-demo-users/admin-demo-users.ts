import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DemoApiError, DemoService } from '../../services/demo.service';
import { HeaderService } from '../../services/header.service';

type StatusFilter = 'all' | 'active' | 'pending' | 'expired' | 'disabled';

const ACTION_LABELS: Record<string, string> = {
  registered: 'Registered',
  code_resent: 'Verification code re-sent',
  verification_failed: 'Verification failed',
  verified: 'Email verified',
  activated: 'Activated',
  login: 'Signed in',
  survey_submitted: 'Submitted demo survey',
  expired: 'Trial expired',
  trial_extended: 'Trial extended',
  deactivated: 'Deactivated',
  duplicate_company_blocked: 'Second registration from company blocked',
  pending_replaced: 'Unverified registration replaced',
  settings_changed: 'Settings changed',
};

@Component({
  selector: 'app-admin-demo-users',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './admin-demo-users.html',
  styleUrl: './admin-demo-users.css',
})
export class AdminDemoUsers implements OnInit {
  accounts: any[] = [];
  isLoading = true;
  loadError = '';
  search = '';
  filter: StatusFilter = 'all';
  readonly filters: StatusFilter[] = ['all', 'active', 'pending', 'expired', 'disabled'];

  // detail panel
  selected: any = null;
  history: any[] = [];
  submissions: any[] = [];
  detailLoading = false;
  extendDays = 7;
  confirmDeactivate = false;
  busy = false;

  // settings
  showSettings = false;
  settingsLoading = false;
  settings: { trial_days: number; demo_survey_ids: number[]; blocked: string; surveys: any[] } =
    { trial_days: 30, demo_survey_ids: [], blocked: '', surveys: [] };
  settingsError = '';

  constructor(
    private readonly demo: DemoService,
    private readonly header: HeaderService,
    private readonly router: Router,
    private readonly snack: MatSnackBar,
    private readonly cdr: ChangeDetectorRef,
  ) {
    // Coming back from a submission opened here: reopen the same account.
    this.reopenId = (this.router.getCurrentNavigation()?.extras?.state as any)?.openDemoId ?? null;
  }

  private readonly reopenId: number | null;

  async ngOnInit(): Promise<void> {
    this.header.setTitle('DEMO USERS');
    await this.load();
    const acc = this.reopenId ? this.accounts.find((a) => a.id === this.reopenId) : null;
    if (acc) await this.open(acc);
  }

  async load(): Promise<void> {
    this.isLoading = true;
    this.loadError = '';
    try {
      this.accounts = await this.demo.adminList();
      if (this.selected) this.selected = this.accounts.find((a) => a.id === this.selected.id) || null;
    } catch (err) {
      this.loadError = (err as Error).message || 'Failed to load demo accounts.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  // ---------------------------------------------------------------- list
  count(f: StatusFilter): number {
    return f === 'all' ? this.accounts.length : this.accounts.filter((a) => a.status === f).length;
  }

  get filtered(): any[] {
    const q = this.search.trim().toLowerCase();
    return this.accounts.filter((a) =>
      (this.filter === 'all' || a.status === this.filter) &&
      (!q || [a.user_name, a.email, a.company_name, a.phone, a.company_address].some((v) => String(v || '').toLowerCase().includes(q))));
  }

  statusLabel(s: string): string {
    return ({ active: 'Active', pending: 'Pending verification', expired: 'Expired', disabled: 'Disabled' } as any)[s] || s;
  }

  fmt(d?: string | null, withTime = false): string {
    if (!d) return '—';
    const dt = new Date(d);
    return withTime
      ? dt.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  actionLabel(a: string): string {
    return ACTION_LABELS[a] || a;
  }

  // ---------------------------------------------------------------- detail
  async open(acc: any): Promise<void> {
    if (this.selected?.id === acc.id) { this.close(); return; }
    this.selected = acc;
    this.history = [];
    this.submissions = [];
    this.confirmDeactivate = false;
    this.extendDays = 7;
    this.detailLoading = true;
    try {
      const res = await this.demo.adminDetail(acc.id);
      this.selected = res.data;
      this.history = res.history || [];
      this.submissions = res.submissions || [];
    } catch (err) {
      this.snack.open((err as Error).message, 'Close', { duration: 4000 });
    } finally {
      this.detailLoading = false;
      this.cdr.detectChanges();
    }
  }

  close(): void {
    this.selected = null;
    this.history = [];
    this.submissions = [];
  }

  /** Full answers, AI analysis and themes on the existing submission page; its Back returns here. */
  openSubmission(s: any): void {
    this.router.navigate(['/admin/submissions', s.id], {
      state: { returnTo: '/admin/demo-users', returnLabel: 'demo users', returnState: { openDemoId: this.selected?.id } },
    });
  }

  sentimentClass(s?: string | null): string {
    const v = (s || '').toLowerCase();
    return v.startsWith('pos') ? 'dm-sent-pos' : v.startsWith('neg') ? 'dm-sent-neg' : 'dm-sent-neu';
  }

  private async run(fn: () => Promise<any>, ok: string): Promise<void> {
    this.busy = true;
    try {
      await fn();
      this.snack.open(ok, 'Close', { duration: 3000 });
      const id = this.selected?.id;
      await this.load();
      if (id) {
        const res = await this.demo.adminDetail(id);
        this.selected = res.data;
        this.history = res.history || [];
        this.submissions = res.submissions || [];
      }
    } catch (err) {
      this.snack.open((err as DemoApiError).message || 'Action failed.', 'Close', { duration: 5000 });
    } finally {
      this.busy = false;
      this.confirmDeactivate = false;
      this.cdr.detectChanges();
    }
  }

  validDays(): boolean {
    return Number.isInteger(+this.extendDays) && +this.extendDays >= 1 && +this.extendDays <= 365;
  }

  extend(): Promise<void> {
    if (!this.validDays()) return Promise.resolve();
    return this.run(() => this.demo.adminExtend(this.selected.id, +this.extendDays), `Trial extended by ${this.extendDays} days.`);
  }

  activate(): Promise<void> {
    const needsExtension = this.selected.status === 'expired' || this.isPast(this.selected.trial_expires_at);
    if (needsExtension && !this.validDays()) return Promise.resolve();
    return this.run(() => this.demo.adminActivate(this.selected.id, needsExtension ? +this.extendDays : undefined), 'Demo account activated.');
  }

  deactivate(): Promise<void> {
    return this.run(() => this.demo.adminDeactivate(this.selected.id), 'Demo account deactivated. The user has been signed out.');
  }

  isPast(d?: string | null): boolean {
    return !!d && new Date(d).getTime() <= Date.now();
  }

  // ---------------------------------------------------------------- settings
  async toggleSettings(): Promise<void> {
    this.showSettings = !this.showSettings;
    if (!this.showSettings) return;
    this.settingsLoading = true;
    this.settingsError = '';
    try {
      const s = await this.demo.adminGetSettings();
      this.settings = { trial_days: s.trial_days, demo_survey_ids: [...(s.demo_survey_ids || [])], blocked: s.blocked_email_domains.join('\n'), surveys: s.surveys };
    } catch (err) {
      this.settingsError = (err as Error).message;
    } finally {
      this.settingsLoading = false;
      this.cdr.detectChanges();
    }
  }

  async saveSettings(): Promise<void> {
    this.settingsError = '';
    const days = +this.settings.trial_days;
    if (!Number.isInteger(days) || days < 1 || days > 365) { this.settingsError = 'Trial period must be 1–365 days.'; return; }
    this.settingsLoading = true;
    try {
      await this.demo.adminSaveSettings({
        trial_days: days,
        demo_survey_ids: this.settings.demo_survey_ids,
        blocked_email_domains: this.settings.blocked.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean),
      });
      this.snack.open('Demo settings saved. They apply to new registrations.', 'Close', { duration: 3500 });
      this.showSettings = false;
    } catch (err) {
      this.settingsError = (err as Error).message;
    } finally {
      this.settingsLoading = false;
      this.cdr.detectChanges();
    }
  }

  isSurveyPicked(id: number): boolean {
    return this.settings.demo_survey_ids.includes(id);
  }

  /** Ticking adds to the end, so the demo home lists surveys in the order they were picked. */
  toggleSurvey(id: number): void {
    const ids = this.settings.demo_survey_ids;
    this.settings.demo_survey_ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  }

  assignedSurveys(row: any): string {
    const list: any[] = row?.demo_surveys || [];
    if (!list.length) return 'Not assigned';
    return list.map((s) => (s.status === 'archived' ? `${s.title} (archived)` : s.title)).join(', ');
  }

  goBack(): void {
    this.router.navigate(['/admin']);
  }
}
