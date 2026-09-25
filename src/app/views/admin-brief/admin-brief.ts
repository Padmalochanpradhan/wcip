import { Component, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AdminStateService } from '../../services/admin-state.service';
import { SurveyService } from '../../services/survey.service';
import { CommunityBenchmark, CommunityBenchmarks, SurveySubmission } from '../../models/survey.models';

type BriefAudience = 'Health Plan' | 'DC Government' | 'Both';

@Component({
  selector: 'app-admin-brief',
  standalone: true,
  imports: [MatIconModule, MatProgressSpinnerModule],
  templateUrl: './admin-brief.html',
  styleUrl: './admin-brief.css'
})
export class AdminBrief implements OnInit {
  readonly today = new Date();

  benchmarks: CommunityBenchmarks | null = null;
  benchmarksLoading = false;
  benchmarksError = '';

  selectedAudience: BriefAudience = 'Health Plan';
  briefGenerating = false;
  briefSummary: string | null = null;
  briefError = '';

  constructor(
    readonly state: AdminStateService,
    private readonly surveyService: SurveyService,
    private readonly titleService: Title
  ) {}

  async ngOnInit() {
    this.titleService.setTitle('WellCentricPulse : COMMUNITY INTELLIGENCE BRIEF');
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

  // Fixed 3-column layout: Census + NCQA, BRFSS + SAMHSA, then EJI alone.
  get benchColumns(): CommunityBenchmark[][] {
    if (!this.benchmarks) return [];
    return [
      [this.benchmarks.census, this.benchmarks.ncqa],
      [this.benchmarks.brfss, this.benchmarks.samhsa],
      [this.benchmarks.eji],
    ];
  }

  // Last 10 submissions overall (not just urgent-flagged), newest first.
  get recentSubs(): SurveySubmission[] {
    return [...this.state.submissions]
      .sort((a, b) => (b.submitted_at || b.created_at) > (a.submitted_at || a.created_at) ? 1 : -1)
      .slice(0, 10);
  }

  async generateBrief() {
    this.briefGenerating = true;
    this.briefError = '';
    this.briefSummary = null;
    try {
      const raw = await this.surveyService.generateIntelligenceBrief(this.selectedAudience, this.buildBriefDataSummary());
      this.briefSummary = this.stripBriefHeaderLines(raw);
    } catch (err: any) {
      this.briefError = err?.message || 'Failed to generate intelligence summary.';
    } finally {
      this.briefGenerating = false;
    }
  }

  // Strips any "Prepared for:", "Reference Period:", "Prepared by:" (etc.)
  // header lines the model may still emit despite the prompt instruction
  // not to, so the PDF never shows this metadata block.
  private stripBriefHeaderLines(text: string): string {
    return text
      .split('\n')
      .filter(line => !/^\s*\**\s*(prepared for|prepared by|reference period)\s*[:\-]/i.test(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Plain-text digest of everything on this page — field-submission stats,
  // real verbatim field notes, and the live public data benchmarks — handed
  // to Claude as grounding context so the brief cites only numbers and
  // observations that are actually on screen, nothing invented.
  private buildBriefDataSummary(): string {
    const s = this.state;
    const lines: string[] = [];

    lines.push(`Reference date: ${this.fmtLong(this.today.toISOString())}`);
    lines.push(`Total field submissions: ${s.total} (${s.totalNarratives} narratives, ${s.totalScans} environmental scans)`);
    lines.push(`Active wards: ${s.allWards.join(', ') || 'none recorded'}`);
    lines.push(`Urgent flags: ${s.urgentFlags} submissions marked urgent`);
    lines.push(`Staff reporting: ${s.staffReporting}`);

    if (s.topThemes.length) {
      lines.push(`Top themes: ${s.topThemes.map(t => `${t.label} (${t.count})`).join(', ')}`);
    }

    if (s.wardStats.length) {
      lines.push('Ward breakdown (submissions, urgent flags, top themes per ward):');
      for (const w of s.wardStats) {
        lines.push(`- ${w.name}: ${w.count} submissions, ${w.urgent} urgent, themes: ${w.themes.join(', ') || 'none recorded'}`);
      }
    }

    const sampleNotes = s.urgentSubs
      .map(sub => s.headline(sub) || sub.ai_analysis?.summary)
      .filter((note): note is string => !!note)
      .slice(0, 5);
    if (sampleNotes.length) {
      lines.push('Sample field notes (verbatim, from urgent-flagged submissions):');
      for (const note of sampleNotes) lines.push(`- "${note}"`);
    }

    if (this.benchmarks) {
      lines.push('Public data context (reference where relevant — these validate field observations with population-level evidence):');
      for (const b of [this.benchmarks.census, this.benchmarks.brfss, this.benchmarks.eji, this.benchmarks.ncqa, this.benchmarks.samhsa]) {
        if (b.error || !b.metrics?.length) continue;
        const metricsStr = b.metrics.map(m => `${m.label} ${m.value}${m.usValue ? ` (${m.usValue})` : ''}`).join(', ');
        lines.push(`- ${b.title}: ${metricsStr}`);
      }
    }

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
