import { ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { DemoApiError, DemoService } from '../../../services/demo.service';
import { DEMO_TERMS_VERSION } from '../demo-terms/demo-terms';
import { emailError, formatUsPhone, normalizeEmail, usPhoneDigits, usPhoneError } from '../../../utilities/contact-format';

type Step = 'form' | 'verify' | 'done';

const PASSWORD_RULES: { re: RegExp; label: string }[] = [
  { re: /.{8,}/, label: 'At least 8 characters' },
  { re: /[A-Z]/, label: 'An uppercase letter' },
  { re: /[a-z]/, label: 'A lowercase letter' },
  { re: /[0-9]/, label: 'A number' },
  { re: /[^A-Za-z0-9]/, label: 'A symbol' },
];
const RESEND_COOLDOWN_S = 60;

@Component({
  selector: 'app-demo-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatCardModule, MatFormFieldModule, MatInputModule,
    MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatCheckboxModule],
  templateUrl: './demo-register.html',
  styleUrl: './demo-register.css',
})
export class DemoRegister implements OnInit, OnDestroy {
  @ViewChild('codeInput') codeInput?: ElementRef<HTMLInputElement>;
  @ViewChild('alertBox') alertBox?: ElementRef<HTMLElement>;

  step: Step = 'form';
  form = { user_name: '', phone: '', email: '', company_name: '', company_address: '', password: '', confirm: '' };
  fieldErrors: Record<string, string> = {};
  touched: Record<string, boolean> = {};
  showPassword = false;
  acceptTerms = false; // Register stays disabled until the Terms & Conditions are accepted
  code = '';
  isLoading = false;
  errorMessage = '';
  infoMessage = '';
  /** infoMessage split around the registered contact's email, so it can be shown as a link. */
  infoParts: { before: string; email: string; after: string } | null = null;
  successMessage = '';
  trialExpiresAt = '';
  resendIn = 0;
  readonly passwordRules = PASSWORD_RULES;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly demo: DemoService,
    private readonly router: Router,
    private readonly title: Title,
    private readonly cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.title.setTitle('WellCentricPulse : Request a demo account');
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- validation
  ruleMet(re: RegExp): boolean {
    return re.test(this.form.password);
  }

  private validate(): Record<string, string> {
    const f = this.form;
    const e: Record<string, string> = {};
    const minLen = (v: string, min: number, label: string, short: string) =>
      !v.trim() ? `${label} is required.` : v.trim().length < min ? short : '';
    const nameErr = minLen(f.user_name, 2, 'Your name', 'Enter your full name (at least 2 characters).');
    if (nameErr) e['user_name'] = nameErr;
    const phoneErr = usPhoneError(f.phone);
    if (phoneErr) e['phone'] = phoneErr;
    const email = f.email.trim();
    const emailErr = email ? emailError(email) : 'Business email is required.';
    if (emailErr) e['email'] = emailErr;
    else if (this.demo.isPersonalEmail(email)) e['email'] = 'Personal email addresses (Gmail, Yahoo, Outlook, etc.) are not accepted. Please use your business email.';
    const coErr = minLen(f.company_name, 2, 'Company name', 'Company name must be at least 2 characters.');
    if (coErr) e['company_name'] = coErr;
    const addrErr = minLen(f.company_address, 5, 'Company address', 'Enter the full company address (at least 5 characters).');
    if (addrErr) e['company_address'] = addrErr;
    if (PASSWORD_RULES.some((r) => !r.re.test(f.password))) e['password'] = 'Password does not meet all the requirements below.';
    if (f.confirm !== f.password) e['confirm'] = 'Passwords do not match.';
    return e;
  }

  /** Formats the phone as the user types — (202) 555-0143 — keeping the caret after the same digit. */
  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    // Digits before the caret, ignoring a leading country code "1" the formatter drops.
    let digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
    if (raw.replace(/\D/g, '').startsWith('1') && digitsBefore > 0) digitsBefore--;
    const formatted = formatUsPhone(raw);
    this.form.phone = formatted;
    input.value = formatted;
    let pos = 0;
    for (let seen = 0; pos < formatted.length && seen < digitsBefore; pos++) {
      if (/\d/.test(formatted[pos])) seen++;
    }
    if (digitsBefore === 0) pos = formatted.startsWith('(') ? 1 : 0;
    input.setSelectionRange(pos, pos);
    // Clear a stale error as soon as the number becomes valid.
    if (this.fieldErrors['phone'] && !usPhoneError(formatted)) this.onBlur('phone');
  }

  onEmailBlur(): void {
    this.form.email = normalizeEmail(this.form.email);
    this.onBlur('email');
  }

  /** True once every field passes validation — Register is enabled only then (and with the terms accepted). */
  get formValid(): boolean {
    return Object.keys(this.validate()).length === 0;
  }

  /** Why Register is still disabled; '' when it can be clicked. */
  get registerHint(): string {
    if (!this.formValid) {
      const n = Object.keys(this.validate()).length;
      return `Complete ${n === 1 ? 'the remaining field' : `all ${n} remaining fields`} with valid details to enable Register.`;
    }
    if (!this.acceptTerms) return 'Accept the Terms & Conditions to enable Register.';
    return '';
  }

  onBlur(field: string): void {
    this.touched[field] = true;
    const e = this.validate();
    this.fieldErrors = Object.fromEntries(Object.entries(e).filter(([k]) => this.touched[k]));
  }

  // ---------------------------------------------------------------- register
  async submit(ngForm?: NgForm): Promise<void> {
    this.errorMessage = '';
    this.infoMessage = '';
    this.infoParts = null;
    if (!this.acceptTerms) {
      this.errorMessage = 'Please accept the Terms & Conditions to register.';
      this.revealAlert();
      return;
    }
    Object.keys(this.form).forEach((k) => (this.touched[k] = true));
    this.fieldErrors = this.validate();
    if (Object.keys(this.fieldErrors).length) {
      this.errorMessage = 'Please correct the highlighted fields.';
      this.revealAlert();
      return;
    }

    this.isLoading = true;
    try {
      const { confirm, ...payload } = this.form;
      const res = await this.demo.register({
        ...payload,
        email: normalizeEmail(payload.email),
        phone: `+1 ${formatUsPhone(usPhoneDigits(payload.phone))}`,
        accept_terms: true,
        terms_version: DEMO_TERMS_VERSION,
      });
      this.form.email = res.email;
      this.successMessage = res.message;
      this.goToVerify();
    } catch (err) {
      const e = err as DemoApiError;
      this.fieldErrors = e.fieldErrors || {};
      if (e.status === 409 && e.data?.registered_email) {
        // One demo account per company — show who to contact instead of an error.
        this.infoMessage = e.message;
        this.infoParts = this.splitAroundEmail(e.message, String(e.data.registered_email));
      } else {
        this.errorMessage = e.message || 'Registration failed. Please try again.';
      }
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
    if (this.step === 'form' && (this.errorMessage || this.infoMessage)) this.revealAlert();
  }

  private splitAroundEmail(message: string, email: string) {
    const i = email ? message.indexOf(email) : -1;
    return i < 0 ? null : { before: message.slice(0, i), email, after: message.slice(i + email.length) };
  }

  /**
   * The banner sits above the form, so after clicking Register (at the bottom) it is usually
   * off-screen. Scroll it into view, move focus to it (screen readers announce it) and flash it.
   */
  private revealAlert(): void {
    this.cdr.detectChanges();
    const el = this.alertBox?.nativeElement;
    if (!el) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.remove('attention');
    void el.offsetWidth; // restart the animation if the same message appears again
    el.classList.add('attention');
  }

  private goToVerify(): void {
    this.step = 'verify';
    this.code = '';
    this.startCooldown();
    setTimeout(() => this.codeInput?.nativeElement?.focus(), 0);
  }

  // ---------------------------------------------------------------- verify
  onCodeInput(value: string): void {
    this.errorMessage = '';
    this.code = value.replace(/\D/g, '').slice(0, 6);
    if (this.code.length === 6 && !this.isLoading) this.verify();
  }

  async verify(): Promise<void> {
    if (!/^\d{6}$/.test(this.code)) {
      this.errorMessage = 'Enter the 6-digit code from your email.';
      return;
    }
    this.isLoading = true;
    this.errorMessage = '';
    try {
      const res = await this.demo.verify(this.form.email, this.code);
      this.trialExpiresAt = res.trial_expires_at;
      this.step = 'done';
    } catch (err) {
      this.errorMessage = (err as DemoApiError).message || 'Verification failed. Please try again.';
      this.code = '';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  async resend(): Promise<void> {
    if (this.resendIn > 0) return;
    this.errorMessage = '';
    this.successMessage = '';
    try {
      const res = await this.demo.resendCode(this.form.email);
      this.successMessage = res.message;
      this.startCooldown();
    } catch (err) {
      this.errorMessage = (err as DemoApiError).message;
    } finally {
      this.cdr.detectChanges();
    }
  }

  private startCooldown(): void {
    this.resendIn = RESEND_COOLDOWN_S;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.resendIn = Math.max(0, this.resendIn - 1);
      if (!this.resendIn && this.timer) clearInterval(this.timer);
      this.cdr.detectChanges();
    }, 1000);
  }

  backToForm(): void {
    this.step = 'form';
    this.errorMessage = '';
    this.successMessage = '';
  }

  // ---------------------------------------------------------------- done
  get trialDateText(): string {
    return this.trialExpiresAt
      ? new Date(this.trialExpiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      : '';
  }

  goToLogin(): void {
    this.router.navigate(['/login'], {
      state: {
        email: this.form.email,
        successMessage: 'Your demo account is active. Sign in to set up your authenticator app and start the demo survey.',
      },
    });
  }
}
