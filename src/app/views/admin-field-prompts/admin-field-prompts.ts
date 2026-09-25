import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Subscription } from 'rxjs';
import { SurveyService } from '../../services/survey.service';
import { HeaderService } from '../../services/header.service';
import { AdminStateService } from '../../services/admin-state.service';
import { FieldPromptAnswer } from '../../models/survey.models';

@Component({
  selector: 'app-admin-field-prompts',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './admin-field-prompts.html',
  styleUrl: './admin-field-prompts.css'
})
export class AdminFieldPrompts implements OnInit, OnDestroy {
  answers: FieldPromptAnswer[] = [];
  isLoading = true;
  loadError = '';
  searchQuery = '';

  private refreshSub?: Subscription;

  constructor(
    private readonly surveyService: SurveyService,
    private readonly headerService: HeaderService,
    public readonly state: AdminStateService
  ) {}

  async ngOnInit() {
    this.headerService.setTitle('FIELD PROMPTS');
    await this.load();

    // The sidebar's "Refresh data" button only reloads AdminStateService's
    // own `submissions` — this page keeps a separate `answers` array, so it
    // would otherwise show stale data after a refresh. Re-fetch ours too.
    this.refreshSub = this.state.refreshed$.subscribe(() => this.load());
  }

  ngOnDestroy() {
    this.refreshSub?.unsubscribe();
  }

  async load() {
    this.isLoading = true;
    this.loadError = '';
    try {
      this.answers = await this.surveyService.getAllFieldPromptAnswers();
    } catch (err: any) {
      this.loadError = err?.message || 'Failed to load field prompt answers.';
    } finally {
      this.isLoading = false;
    }
  }

  get filteredAnswers(): FieldPromptAnswer[] {
    let result = this.answers;

    if (this.state.filterWard) {
      result = result.filter(a => a.ward_name === this.state.filterWard);
    }
    if (this.state.filterDateFrom) {
      const from = this.state.parseLocalDate(this.state.filterDateFrom);
      result = result.filter(a => new Date(a.submitted_at) >= from);
    }
    if (this.state.filterDateTo) {
      const to = this.state.parseLocalDate(this.state.filterDateTo);
      to.setHours(23, 59, 59, 999);
      result = result.filter(a => new Date(a.submitted_at) <= to);
    }

    const q = this.searchQuery.toLowerCase().trim();
    if (q) {
      result = result.filter(a => {
        const haystack = [a.staff_name, a.ward_name, a.location_text, a.prompt_text, a.answer_text]
          .filter(Boolean).join(' ').toLowerCase();
        return haystack.includes(q);
      });
    }

    return result;
  }

  formatDate(iso: string): string {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }
}
