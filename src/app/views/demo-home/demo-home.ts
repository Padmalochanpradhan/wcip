import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DemoInfo, DemoService, DemoSurvey, TrialNotice } from '../../services/demo.service';
import { HeaderService } from '../../services/header.service';
import { UserDataService } from '../../services/user-data-service';

@Component({
  selector: 'app-demo-home',
  standalone: true,
  imports: [CommonModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './demo-home.html',
  styleUrl: './demo-home.css',
})
export class DemoHome implements OnInit {
  info: DemoInfo | null = null;
  notice: TrialNotice | null = null;
  isLoading = true;
  loadError = '';

  constructor(
    private readonly demo: DemoService,
    private readonly userData: UserDataService,
    private readonly header: HeaderService,
    private readonly router: Router,
    private readonly cdr: ChangeDetectorRef,
  ) {}

  async ngOnInit(): Promise<void> {
    this.header.setTitle('DEMO HOME');
    this.info = this.demo.getDemoInfo();
    this.notice = this.demo.trialNotice(this.info);
    try {
      // Fresh trial info (an admin may have extended or changed it since login).
      const fresh = await this.demo.me();
      if (fresh?.is_demo) {
        const user = this.userData.getUser<any>();
        if (user) { user.demo = fresh; this.userData.setUser(user); }
        this.info = fresh;
        this.notice = this.demo.trialNotice(fresh);
      }
    } catch (err: any) {
      // Expired/deactivated → the interceptor already ended the session.
      if (!this.info) this.loadError = err?.message || 'Could not load your demo account.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  fmt(d?: string): string {
    return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
  }

  readonly intro = 'Capture a field observation exactly as WellCentricPulse field staff do — including the AI summary, sentiment and themes.';

  // Same survey icons as the bottom navigation (survey-layout).
  private readonly iconMap: Record<string, string> = {
    pencil: 'edit_note', target: 'track_changes', scan: 'gps_fixed', leaf: 'eco',
    building: 'domain', map: 'map', camera: 'camera_alt', heart: 'favorite',
  };

  /** Assigned surveys; sessions saved before multi-survey support only carry the first one. */
  get surveys(): DemoSurvey[] {
    if (this.info?.demo_surveys?.length) return this.info.demo_surveys;
    return this.info?.demo_survey_id
      ? [{ id: this.info.demo_survey_id, title: this.info.demo_survey_title || 'Demo survey' }]
      : [];
  }

  iconFor(icon?: string | null): string {
    return (icon && this.iconMap[icon]) || 'assignment';
  }

  startSurvey(id: number): void {
    this.router.navigate(['/survey', id]);
  }
}
