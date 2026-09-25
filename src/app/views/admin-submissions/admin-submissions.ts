import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AdminStateService } from '../../services/admin-state.service';
import { HeaderService } from '../../services/header.service';

@Component({
  selector: 'app-admin-submissions',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './admin-submissions.html',
  styleUrl: './admin-submissions.css'
})
export class AdminSubmissions implements OnInit {

  /* ── Quick filter chips ── */
  quickFilter = 'all';

  /* ── Free-text search box (before Advanced Search, same pattern as Manage Users) ── */
  searchQuery = '';

  /* ── Local search filters (survey, user) ── */
  showSearch     = false;
  filterSurvey   = '';
  filterUser     = '';

  /* ── Pagination — render 25 at a time instead of the full (possibly 1000+) list ── */
  readonly PAGE_SIZE = 25;
  displayLimit = this.PAGE_SIZE;

  /* ── Ward + date filters delegate to shared state (synced with sidebar) ── */
  get filterWard(): string         { return this.state.filterWard; }
  set filterWard(v: string)        { this.state.setFilter(v); this.resetPaging(); }

  get filterDateFrom(): string     { return this.state.filterDateFrom; }
  set filterDateFrom(v: string)    { this.state.setDateFilter(v, this.state.filterDateTo); this.resetPaging(); }

  get filterDateTo(): string       { return this.state.filterDateTo; }
  set filterDateTo(v: string)      { this.state.setDateFilter(this.state.filterDateFrom, v); this.resetPaging(); }

  constructor(
    private readonly router: Router,
    readonly state: AdminStateService,
    private readonly headerService: HeaderService
  ) {
    // Read via getCurrentNavigation() in the constructor, not window.history.state in
    // ngOnInit — history.state's update and this component's creation aren't reliably
    // ordered, so reading it in ngOnInit can see stale state. getCurrentNavigation() is
    // Angular's documented race-free way to read NavigationExtras.state for the
    // component being routed to.
    const navState = this.router.getCurrentNavigation()?.extras?.state as any;
    // Arriving from the Overview page's "Urgent Flags" tile pre-selects the Urgent chip.
    if (navState?.quickFilter) this.quickFilter = navState.quickFilter;
    // Arriving back from a submission detail page (via openDetail -> goBack) restores
    // whatever local filters were active before the user drilled in — otherwise this
    // component gets destroyed/recreated on that round trip (submissions and
    // submissions/:id are sibling routes, not nested) and silently resets to defaults.
    const returnFilters = navState?.returnFilters;
    if (returnFilters) {
      if (returnFilters.quickFilter   !== undefined) this.quickFilter   = returnFilters.quickFilter;
      if (returnFilters.searchQuery   !== undefined) this.searchQuery   = returnFilters.searchQuery;
      if (returnFilters.filterSurvey  !== undefined) this.filterSurvey  = returnFilters.filterSurvey;
      if (returnFilters.filterUser    !== undefined) this.filterUser    = returnFilters.filterUser;
    }
  }

  ngOnInit() {
    this.headerService.setTitle('ADMIN SUBMISSIONS');
  }

  get isLoading() { return this.state.isLoading; }
  get loadError()  { return this.state.loadError; }

  /* ── Filter options derived from all submissions ── */
  get surveyOptions(): string[] {
    return [...new Set(this.state.submissions.map(s => s.survey_title || 'Field Scan').filter(Boolean))].sort();
  }

  get userOptions(): string[] {
    return [...new Set(this.state.submissions.map(s => s.staff_name || '').filter(Boolean))].sort();
  }

  get wardOptions(): string[] { return this.state.allWards; }

  /* ── Survey chips derived from loaded submissions ── */
  get surveyChips(): { title: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const s of this.state.submissions) {
      const t = s.survey_title || 'Field Scan';
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  /* ── Filtered list ── */
  get filteredSubmissions() {
    const q = this.searchQuery.toLowerCase().trim();

    return this.state.submissions.filter(s => {
      // Free-text search box
      if (q) {
        const haystack = [
          s.staff_name,
          s.ward_name,
          s.location_text,
          s.survey_title,
          s.ai_analysis?.summary,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      // Quick filter chips
      if (this.quickFilter === 'urgent') {
        if (!this.state.isUrgent(s)) return false;
      } else if (this.quickFilter === 'lowtrust') {
        if (this.state.trust(s) !== 'low') return false;
      } else if (this.quickFilter !== 'all') {
        if ((s.survey_title || 'Field Scan') !== this.quickFilter) return false;
      }

      // Advanced search filters
      const dateStr = (s.submitted_at || s.created_at || '').slice(0, 10);
      if (this.filterDateFrom && dateStr < this.filterDateFrom) return false;
      if (this.filterDateTo   && dateStr > this.filterDateTo)   return false;
      if (this.filterSurvey && (s.survey_title || 'Field Scan') !== this.filterSurvey) return false;
      if (this.filterUser   && (s.staff_name  || '') !== this.filterUser)              return false;
      if (this.filterWard   && (s.ward_name   || '') !== this.filterWard)              return false;
      return true;
    });
  }

  onSearch(event: Event) {
    this.searchQuery = (event.target as HTMLInputElement).value;
    this.resetPaging();
  }

  /* ── Paged slice actually rendered ── */
  get visibleSubmissions() {
    return this.filteredSubmissions.slice(0, this.displayLimit);
  }

  get remainingCount(): number {
    return Math.max(0, this.filteredSubmissions.length - this.displayLimit);
  }

  get hasMore(): boolean {
    return this.remainingCount > 0;
  }

  get nextBatchSize(): number {
    return Math.min(this.PAGE_SIZE, this.remainingCount);
  }

  resetPaging() { this.displayLimit = this.PAGE_SIZE; }
  loadMore()    { this.displayLimit += this.PAGE_SIZE; }
  showAll()     { this.displayLimit = this.filteredSubmissions.length; }

  get urgentCount() { return this.state.submissions.filter(s => this.state.isUrgent(s)).length; }
  get lowTrustCount() { return this.state.submissions.filter(s => this.state.trust(s) === 'low').length; }

  get hasActiveFilters(): boolean {
    return !!(this.searchQuery || this.filterDateFrom || this.filterDateTo || this.filterSurvey || this.filterUser || this.filterWard);
  }

  toggleSearch() { this.showSearch = !this.showSearch; }

  selectQuickFilter(value: string) {
    this.quickFilter = value;
    this.resetPaging();
  }

  onSurveyOrUserFilterChange() {
    this.resetPaging();
  }

  clearFilters() {
    this.searchQuery    = '';
    this.filterSurvey   = '';
    this.filterUser     = '';
    this.state.setFilter('');
    this.state.setDateFilter('', '');
    this.resetPaging();
  }

  openDetail(id: number) {
    this.router.navigate(['/admin/submissions', id], {
      state: {
        returnFilters: {
          quickFilter: this.quickFilter,
          searchQuery: this.searchQuery,
          filterSurvey: this.filterSurvey,
          filterUser: this.filterUser,
        }
      }
    });
  }
  goBack()               { this.router.navigate(['/admin']); }

  formatDate(iso: string): string {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /* ── CSV export — client requested downloadable QC logs matching the
     original Airtable "Narrative Inputs" / "Environmental Scans" grid
     exports (timestamp, staff member, what was entered). Two separate
     files, one per survey type, each matching that reference column
     layout — built client-side from data already loaded on this page, so
     each exports exactly whatever the current filters/search show.

     "Staff Roster" (present in both reference files) has no direct
     equivalent in our data model — the closest identifying field we have
     is the staff member's email, so it's populated from staff_email. ── */
  private formatTimestamp(iso: string): string {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit'
    });
  }

  private csvCell(value: unknown): string {
    const s = (value ?? '').toString();
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  private downloadCsv(filename: string, headers: string[], rows: string[][]): void {
    const lines = [headers, ...rows].map(row => row.map(c => this.csvCell(c)).join(','));
    // Leading BOM so Excel opens the file as UTF-8 instead of guessing ANSI
    // and mangling any special characters in staff/ward/free-text fields.
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  get isNarrative()  { return (s: { survey_title?: string }) => (s.survey_title || '').toLowerCase().includes('narrative'); }

  get narrativeSubmissions() { return this.filteredSubmissions.filter(s => this.isNarrative(s)); }
  get envScanSubmissions()   { return this.filteredSubmissions.filter(s => !this.isNarrative(s)); }

  exportNarrativeCsv(): void {
    const headers = [
      'Staff Name', 'Ward', 'Input Type', 'Topic', 'Engagement Tone', 'Trust Observed',
      'Field Notes', 'AI Themes', 'AI Sentiment', 'AI Sentiment Note', 'AI Trust Signal',
      'AI Summary', 'Submitted At', 'Staff Roster', 'Location',
    ];

    const rows = this.narrativeSubmissions.map(s => {
      const ai = s.ai_analysis;
      // Case-insensitive, and each field checks every label wording the live
      // Narrative Inputs survey has used over time — the question labels
      // were edited in Admin > Manage Surveys at some point (confirmed by
      // comparing pre/post ~Aug 21, 2026 submissions): "Input Type" / "Topic
      // Area" / "Engagement Tone" / "Trust Observed" (older) became "Input
      // type" / "Topic area" / "Engagement tone" / "Institutional trust
      // observed" (current). Matching only one casing/wording meant every
      // submission made after that edit silently fell through to blank
      // columns, even though the data was present under the new label.
      const noteAny = (...labels: string[]) => {
        const wanted = labels.map(l => l.toLowerCase());
        return ai?.field_notes?.find(fn => wanted.includes(fn.label.toLowerCase()))?.note || '';
      };
      const fieldNotesText = noteAny('Field Notes', 'Field notes')
        || (ai?.field_notes ?? []).map(fn => `${fn.label}: ${fn.note}`).join(' | ');
      // Imports store the broad category as ai_analysis.category (from the
      // Airtable "Topic" column); the live Narrative Inputs survey instead
      // asks a "Topic Area" question, landing in field_notes like Input
      // Type and Field Notes. Check both so the column is populated either way.
      const topic = ai?.category || noteAny('Topic Area', 'Topic area');
      return [
        s.staff_name || '',
        s.ward_name || '',
        noteAny('Input Type', 'Input type'),
        topic,
        noteAny('Engagement Tone', 'Engagement tone'),
        noteAny('Trust Observed', 'Institutional Trust Observed', 'Institutional trust observed'),
        fieldNotesText,
        (ai?.themes ?? []).join(', '),
        ai?.sentiment || '',
        ai?.sentiment_note || '',
        ai?.trust_signal || '',
        ai?.summary || '',
        this.formatTimestamp(s.submitted_at || s.created_at),
        s.staff_email || '',
        s.location_text || '',
      ];
    });

    this.downloadCsv(`Narrative Inputs ${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  }

  exportEnvScanCsv(): void {
    const headers = [
      'Staff Name', 'Ward', 'Location', 'Raw Scan Data', 'AI Scores',
      'AI Themes', 'AI Summary', 'Submitted At', 'Staff Roster',
    ];

    const rows = this.envScanSubmissions.map(s => {
      const ai = s.ai_analysis;
      // Reconstructs the original "Raw Scan Data" grid text as closely as our
      // stored ai_analysis.field_notes allows. Imported rows keep their
      // original per-section grouping; live (non-imported) submissions store
      // one note per question with no section grouping, so those come back
      // as a flat "Label: value" list instead of bracketed sections.
      const rawScanData = (ai?.field_notes ?? [])
        .map(fn => `[${fn.label}]\n${fn.note}`)
        .join('\n');
      const aiScores = (ai?.scores ?? [])
        .map(sc => `${sc.label}: ${sc.value ?? ''}`)
        .join(' | ');

      return [
        s.staff_name || '',
        s.ward_name || '',
        s.location_text || '',
        rawScanData,
        aiScores,
        (ai?.themes ?? []).join(', '),
        ai?.summary || '',
        this.formatTimestamp(s.submitted_at || s.created_at),
        s.staff_email || '',
      ];
    });

    this.downloadCsv(`Environmental Scans ${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  }
}
