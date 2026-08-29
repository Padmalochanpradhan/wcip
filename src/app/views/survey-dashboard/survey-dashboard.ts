import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { SurveyService } from '../../services/survey.service';
import { UserDataService } from '../../services/user-data-service';
import { ConfigService } from '../../services/api.service';
import { Survey, Ward, FieldPromptAnswer } from '../../models/survey.models';
import { HeaderService } from '../../services/header.service';

@Component({
  selector: 'app-survey-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './survey-dashboard.html',
  styleUrl: './survey-dashboard.css'
})
export class SurveyDashboard implements OnInit {
  surveys: Survey[] = [];
  submittedToday = 0;
  todayPrompt = '';
  isLoading = true;

  /* ── Today's field prompt — answer flow ──
     Multiple answers per day are allowed (client confirmed), so there's no
     "already answered" gate — the Answer button stays available, and each
     submission appends to promptHistory instead of replacing a single state. */
  wards: Ward[] = [];
  answeringPrompt   = false;
  promptWardId: number | null = null;
  promptLocation    = '';
  promptAnswer      = '';
  promptSubmitting  = false;
  promptError       = '';
  promptHistory: { wardName: string; location: string; answer: string; submittedAt: Date }[] = [];
  promptPastHistory: { wardName: string; location: string; answer: string; submittedAt: Date }[] = [];
  showPastHistory = false;

  readonly iconMap: Record<string, string> = {
    pencil:   'edit_note',
    target:   'track_changes',
    scan:     'gps_fixed',
    leaf:     'eco',
    building: 'domain',
    map:      'map',
    camera:   'camera_alt',
    heart:    'favorite',
  };

  readonly iconBg: Record<string, string> = {
    pencil:   '#FFF0E0',
    target:   '#E0F4F1',
    scan:     '#E0F4F1',
    leaf:     '#E8F5E9',
    default:  '#F0F0F0',
  };

  readonly iconColor: Record<string, string> = {
    pencil:   '#E07020',
    target:   '#1d9e75',
    scan:     '#1d9e75',
    leaf:     '#388E3C',
    default:  '#666',
  };

  constructor(
    private readonly router: Router,
    private readonly titleService: Title,
    private readonly surveyService: SurveyService,
    private readonly userData: UserDataService,
    private readonly apiService: ConfigService,
    private readonly headerService: HeaderService
  ) {}

  async ngOnInit() {
    this.titleService.setTitle('WellCentricPulse : FIELD HOME');
    this.headerService.setTitle('FIELD HOME');
    try {
      const [allSurveys, wards] = await Promise.all([
        this.surveyService.getSurveys(),
        this.surveyService.getWards()
      ]);
      this.wards = wards;
      // Field users can only take active surveys — draft/archived ones never
      // render as an option here, even if the API still returns them (it's
      // also used by Manage Surveys, which needs the full list).
      this.surveys = allSurveys.filter(s => s.status === 'active');
      if (this.surveys.length) {
        this.todayPrompt = this.surveys[0].daily_prompt || '';
      }
      const user = this.userData.getUser<any>();
      this.submittedToday = await this.surveyService.getTodayCount(user?.id || user?.ID || 0);

      const userId = Number(user?.ID || user?.id || user?.userId || user?.user_id || 0);
      if (userId) {
        const answers = await this.surveyService.getFieldPromptAnswers(userId);
        this.splitPromptHistory(answers);
      }
    } catch (err) {
      console.error('Dashboard load error', err);
    } finally {
      this.isLoading = false;
    }
  }

  private splitPromptHistory(answers: FieldPromptAnswer[]) {
    const today = new Date();
    const isToday = (d: Date) =>
      d.getFullYear() === today.getFullYear() &&
      d.getMonth() === today.getMonth() &&
      d.getDate() === today.getDate();

    for (const a of answers) {
      const entry = {
        wardName: a.ward_name,
        location: a.location_text,
        answer: a.answer_text,
        submittedAt: new Date(a.submitted_at)
      };
      (isToday(entry.submittedAt) ? this.promptHistory : this.promptPastHistory).push(entry);
    }
  }

  /* ── Today's field prompt — answer flow ──
     Saves to its own field_prompt_answers table (not survey_submissions —
     these aren't full survey submissions and don't get AI analysis or
     ward/urgent/trust scoring, and mixing them into survey_submissions
     would skew every dashboard that aggregates over that table). */
  startAnswerPrompt() {
    this.promptError = '';
    this.answeringPrompt = true;
  }

  cancelAnswerPrompt() {
    this.answeringPrompt = false;
    this.promptError = '';
  }

  togglePastHistory() {
    this.showPastHistory = !this.showPastHistory;
  }

  async submitPromptAnswer() {
    this.promptError = '';
    if (!this.promptWardId || !this.promptLocation.trim() || !this.promptAnswer.trim()) {
      this.promptError = 'Please fill in ward, location, and your answer.';
      return;
    }

    const user = this.userData.getUser<any>();
    const userId = Number(user?.ID || user?.id || user?.userId || user?.user_id || 0);
    if (!userId) {
      this.promptError = 'Session expired. Please log in again.';
      return;
    }

    this.promptSubmitting = true;
    try {
      await this.apiService.insert<any, any>({
        table_name: 'field_prompt_answers',
        insertDataArray: [{
          user_id:       userId,
          ward_id:       this.promptWardId,
          location_text: this.promptLocation.trim(),
          prompt_text:   this.todayPrompt,
          answer_text:   this.promptAnswer.trim(),
          submitted_at:  new Date().toISOString()
        }]
      });
      const wardName = this.wards.find(w => w.id === this.promptWardId)?.name || 'Unknown ward';
      this.promptHistory.unshift({
        wardName,
        location: this.promptLocation.trim(),
        answer: this.promptAnswer.trim(),
        submittedAt: new Date()
      });
      this.promptWardId   = null;
      this.promptLocation = '';
      this.promptAnswer   = '';
      this.answeringPrompt = false;
    } catch (err: any) {
      this.promptError = err?.message || 'Failed to save your answer. Please try again.';
    } finally {
      this.promptSubmitting = false;
    }
  }

  formatPromptTime(d: Date): string {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  formatPromptDate(d: Date): string {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' · ' + this.formatPromptTime(d);
  }

  getIcon(icon: string): string {
    return this.iconMap[icon] || 'assignment';
  }

  getIconBg(icon: string): string {
    return this.iconBg[icon] || this.iconBg['default'];
  }

  getIconColor(icon: string): string {
    return this.iconColor[icon] || this.iconColor['default'];
  }

  openSurvey(id: number) {
    this.router.navigate(['/survey', id]);
  }

  openSubmissions() {
    this.router.navigate(['/submissions']);
  }

  openDataExplorer() {
    this.router.navigate(['/data-explorer']);
  }
}
