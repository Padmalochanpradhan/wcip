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
import { DemoApiError, DemoService } from '../../../services/demo.service';

type Step = 'form' | 'verify' | 'done';

const PASSWORD_RULES: { re: RegExp; label: string }[] = [
  { re: /.{8,}/, label: 'At least 8 characters' },
  { re: /[A-Z]/, label: 'An uppercase letter' },
  { re: /[a-z]/, label: 'A lowercase letter' },
  { re: /[0-9]/, label: 'A number' },
  { re: /[^A-Za-z0-9]/, label: 'A symbol' },
];
const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const RESEND_COOLDOWN_S = 60;

@Component({
  selector: 'app-demo-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatCardModule, MatFormFieldModule, MatInputModule,
    MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './demo-register.html',
  styleUrl: './demo-register.css',
})
export class DemoRegister implements OnInit, OnDestroy {
  @ViewChild('codeInput') codeInput?: ElementRef<HTMLInputElement>;

  step: Step = 'form';
  form = { user_name: '', phone: '', email: '', company_name: '', company_address: '', password: '', confirm: '' };
  fieldErrors: Record<string, string> = {};
  touched: Record<string, boolean> = {};
  showPassword = false;
  code = '';
  isLoading = false;
  errorMessage = '';
  infoMessage = '';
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
    if (f.user_name.trim().length < 2) e['user_name'] = 'Name is required.';
    const digits = f.phone.replace(/\D/g, '');
    if (!f.phone.trim()) e['phone'] = 'Phone number is required.';
    else if (!/^\+?[0-9\s\-().]+$/.test(f.phone.trim()) || digits.length < 7 || digits.length > 15) e['phone'] = 'Enter a valid phone number.';
    const email = f.email.trim();
    if (!email) e['email'] = 'Business email is required.';
    else if (!EMAIL_RE.test(email)) e['email'] = 'Enter a valid email address.';
    else if (this.demo.isPersonalEmail(email)) e['email'] = 'Personal email addresses (Gmail, Yahoo, Outlook, etc.) are not accepted. Please use your business email.';
    if (f.company_name.trim().length < 2) e['company_name'] = 'Company name is required.';
    if (f.company_address.trim().length < 5) e['company_address'] = 'Company address is required.';
    if (PASSWORD_RULES.some((r) => !r.re.test(f.password))) e['password'] = 'Password does not meet all the requirements below.';
    if (f.confirm !== f.password) e['confirm'] = 'Passwords do not match.';
    return e;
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
    Object.keys(this.form).forEach((k) => (this.touched[k] = true));
    this.fieldErrors = this.validate();
    if (Object.keys(this.fieldErrors).length) {
      this.errorMessage = 'Please correct the highlighted fields.';
      return;
    }

    this.isLoading = true;
    try {
      const { confirm, ...payload } = this.form;
      const res = await this.demo.register({ ...payload, email: payload.email.trim().toLowerCase() });
      this.form.email = res.email;
      this.successMessage = res.message;
      this.goToVerify();
    } catch (err) {
      const e = err as DemoApiError;
      this.fieldErrors = e.fieldErrors || {};
      if (e.status === 409 && e.data?.registered_email) {
        // One demo account per company — show who to contact instead of an error.
        this.infoMessage = e.message;
      } else {
        this.errorMessage = e.message || 'Registration failed. Please try again.';
      }
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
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
