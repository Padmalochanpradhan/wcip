import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';

import { AdminBrief } from './admin-brief';
import { AdminStateService } from '../../services/admin-state.service';
import { SurveyService } from '../../services/survey.service';
import { SurveySubmission, CommunityBenchmarks } from '../../models/survey.models';

function makeBenchmarks(overrides: Partial<CommunityBenchmarks> = {}): CommunityBenchmarks {
  const live = (title: string, subtitle: string, source: string, citation: string, metrics: CommunityBenchmarks['census']['metrics']) =>
    ({ title, subtitle, source, citation, live: true, metrics });
  const stat = (title: string, subtitle: string, source: string, citation: string, metrics: CommunityBenchmarks['census']['metrics']) =>
    ({ title, subtitle, source, citation, live: false, metrics });
  return {
    census: live('US Census ACS', '2022 5-Year Estimates', 'U.S. Census Bureau ACS 2022 5-Year Estimates', 'Verify at data.census.gov', [
      { label: 'Poverty rate', value: '13.5%', usValue: 'US: 12.6%', worse: true, badge: 'US' },
      { label: 'Median household income', value: '$101,722', usValue: 'US: $74,755', worse: false },
      { label: 'Uninsured rate', value: '5.0%', usValue: 'US: 9.2%', worse: false },
    ]),
    brfss:  live('CDC BRFSS', '2022 Behavioral Risk Factor Survey', 'CDC BRFSS 2022', 'Figures are DC estimates; verify at cdc.gov/brfss for current data', [{ label: 'Obesity', value: '31.2%', usValue: 'US: 30.3%', worse: true, badge: 'US' }]),
    eji:    live('CDC Env. Justice Index', '2022 EJI Release', 'CDC/ATSDR Environmental Justice Index 2022', 'Verify at atsdr.cdc.gov/placeandhealth/eji', [{ label: 'Overall EJI burden', value: '0.68', usValue: 'US avg: 0.50', worse: true, badge: 'US' }]),
    ncqa:   stat('NCQA HEDIS Performance', 'MY 2023 National Benchmarks', 'NCQA State of Health Care Quality MY 2023', 'ncqa.org/hedis', [{ label: 'Controlling High Blood Pressure (CBP)', value: '~60%', usValue: 'Target: 80%+', worse: true, badge: 'gap' }]),
    samhsa: stat('SAMHSA NSDUH', '2023 National Survey', 'SAMHSA 2023 NSDUH', 'samhsa.gov/data', [{ label: 'Adults with serious mental illness (US)', value: '6.7%' }]),
    ...overrides,
  };
}

function makeSubmission(overrides: Partial<SurveySubmission> = {}): SurveySubmission {
  return {
    id: 1,
    survey_id: 1,
    survey_title: 'Environmental Scan',
    user_id: 1,
    ward_id: 1,
    ward_name: 'Ward 1',
    location_text: 'Main St',
    status: 'submitted',
    ai_analysis: null,
    submitted_at: '2026-06-15T12:00:00.000Z',
    created_at: '2026-06-15T12:00:00.000Z',
    staff_name: 'Jane Doe',
    ...overrides,
  };
}

describe('AdminBrief', () => {
  let component: AdminBrief;
  let fixture: ComponentFixture<AdminBrief>;
  let state: AdminStateService;
  let titleSpy: jasmine.Spy;
  let surveyServiceSpy: jasmine.SpyObj<Pick<SurveyService, 'getAllSubmissions' | 'getCommunityBenchmarks'>>;

  beforeEach(async () => {
    titleSpy = jasmine.createSpy('setTitle');
    surveyServiceSpy = jasmine.createSpyObj('SurveyService', ['getAllSubmissions', 'getCommunityBenchmarks']);
    surveyServiceSpy.getAllSubmissions.and.resolveTo([]);
    surveyServiceSpy.getCommunityBenchmarks.and.resolveTo(makeBenchmarks());

    await TestBed.configureTestingModule({
      imports: [AdminBrief],
      providers: [
        { provide: Title, useValue: { setTitle: titleSpy } },
        { provide: SurveyService, useValue: surveyServiceSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminBrief);
    component = fixture.componentInstance;
    state = TestBed.inject(AdminStateService);
  });

  it('should create', () => {
    fixture.detectChanges();
    expect(component).toBeTruthy();
  });

  it('sets the browser tab title on init', () => {
    fixture.detectChanges();
    expect(titleSpy).toHaveBeenCalledWith('WellCentricPulse : COMMUNITY INTELLIGENCE BRIEF');
  });

  it('loads submissions via AdminStateService on init', () => {
    fixture.detectChanges();
    expect(surveyServiceSpy.getAllSubmissions).toHaveBeenCalled();
  });

  it('exposes the shared AdminStateService as `state` for the template to read stats from', () => {
    fixture.detectChanges();
    expect(component.state).toBe(state);
  });

  describe('refresh()', () => {
    it('reloads data through AdminStateService', async () => {
      fixture.detectChanges();
      surveyServiceSpy.getAllSubmissions.calls.reset();
      await component.refresh();
      expect(surveyServiceSpy.getAllSubmissions).toHaveBeenCalledTimes(1);
    });

    it('also reloads community benchmarks', async () => {
      fixture.detectChanges();
      surveyServiceSpy.getCommunityBenchmarks.calls.reset();
      await component.refresh();
      expect(surveyServiceSpy.getCommunityBenchmarks).toHaveBeenCalledTimes(1);
    });
  });

  describe('print()', () => {
    it('invokes window.print', () => {
      const printSpy = spyOn(window, 'print');
      component.print();
      expect(printSpy).toHaveBeenCalled();
    });
  });

  describe('rendered stats (delegated to AdminStateService)', () => {
    beforeEach(() => {
      // ngOnInit's own state.load() is async and would otherwise race with
      // (and clobber) the state this describe block sets up synchronously.
      spyOn(state, 'load').and.resolveTo(undefined);
    });

    it('reflects state.total once submissions are computed', () => {
      state.submissions = [
        makeSubmission({ id: 1 }),
        makeSubmission({ id: 2 }),
      ];
      state.compute();
      fixture.detectChanges();

      expect(component.state.total).toBe(2);
    });

    it('shows the urgent flags stat card only when there are urgent flags', () => {
      state.submissions = [makeSubmission({ id: 1, status: 'submitted' })];
      state.compute();
      fixture.detectChanges();

      let card = fixture.nativeElement.querySelector('.acb-stat-urgent');
      expect(card).toBeNull();

      state.submissions = [makeSubmission({ id: 1, status: 'flagged' })];
      state.compute();
      fixture.detectChanges();

      card = fixture.nativeElement.querySelector('.acb-stat-urgent');
      expect(card).not.toBeNull();
    });

    it('renders one theme row per topThemes entry', () => {
      state.submissions = [
        makeSubmission({ id: 1, ai_analysis: { summary: '', scores: [], themes: [], category: 'Housing' } }),
        makeSubmission({ id: 2, ai_analysis: { summary: '', scores: [], themes: [], category: 'Housing' } }),
        makeSubmission({ id: 3, ai_analysis: { summary: '', scores: [], themes: [], category: 'Safety' } }),
      ];
      state.compute();
      fixture.detectChanges();

      const rows = fixture.nativeElement.querySelectorAll('.acb-theme-row');
      expect(rows.length).toBe(state.topThemes.length);
      expect(rows.length).toBe(2);
    });

    it('renders one signal card per urgent submission', () => {
      state.submissions = [
        makeSubmission({ id: 1, status: 'flagged' }),
        makeSubmission({ id: 2, status: 'submitted' }),
      ];
      state.compute();
      fixture.detectChanges();

      const cards = fixture.nativeElement.querySelectorAll('.acb-signal-card');
      expect(cards.length).toBe(state.urgentSubs.length);
      expect(cards.length).toBe(1);
    });
  });

  describe('Community context — public data benchmarks', () => {
    it('shows a spinner while benchmarks are loading', () => {
      // Keep state.isLoading resolved false so the outer @if that gates the
      // whole page body doesn't itself hide the benchmarks card during this
      // synchronous (never-awaited) assertion.
      spyOn(state, 'load').and.resolveTo(undefined);
      surveyServiceSpy.getCommunityBenchmarks.and.returnValue(new Promise(() => {})); // never resolves
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.acb-bench-loader')).not.toBeNull();
    });

    it('renders one card per benchmark source once loaded', async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const cards = fixture.nativeElement.querySelectorAll('.acb-bench-card');
      expect(cards.length).toBe(5);
    });

    it('gives static (non-live) sources the distinct static card styling, live sources the default', async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const allCards = fixture.nativeElement.querySelectorAll('.acb-bench-card');
      const staticCards = fixture.nativeElement.querySelectorAll('.acb-bench-card-static');
      expect(allCards.length).toBe(5);
      expect(staticCards.length).toBe(2); // ncqa, samhsa
    });

    it('shows a red triangle and the US comparison for a metric where DC trails the national average', async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const text = fixture.nativeElement.textContent;
      expect(text).toContain('US: 12.6%'); // poverty rate — worse: true
      // 3 "worse" metrics across the fixture: census poverty rate, brfss
      // obesity, and eji overall burden all have worse: true.
      expect(fixture.nativeElement.querySelectorAll('.acb-bench-worse-icon').length).toBe(3);
    });

    it('does not show a worse-triangle for a metric where DC is ahead of the national average', async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const values = Array.from(fixture.nativeElement.querySelectorAll('.acb-bench-value')) as HTMLElement[];
      const uninsuredValue = values.find(el => el.textContent?.trim() === '5.0%');
      expect(uninsuredValue?.classList.contains('acb-bench-worse')).toBeFalse();
    });

    it('shows an "Unavailable" note for a source whose live fetch failed', async () => {
      surveyServiceSpy.getCommunityBenchmarks.and.resolveTo(makeBenchmarks({
        eji: {
          title: 'CDC Env. Justice Index',
          subtitle: '2022 EJI Release',
          source: 'CDC/ATSDR Environmental Justice Index 2022',
          citation: 'Verify at atsdr.cdc.gov/placeandhealth/eji',
          live: false,
          error: 'onemap.cdc.gov timed out',
          metrics: [],
        },
      }));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Unavailable');
    });

    it('shows the benchmarks error message when the whole call fails', async () => {
      surveyServiceSpy.getCommunityBenchmarks.and.rejectWith(new Error('Network error'));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const err = fixture.nativeElement.querySelector('.acb-bench-error');
      expect(err).not.toBeNull();
      expect(err.textContent).toContain('Network error');
    });
  });

  describe('loading / error states', () => {
    beforeEach(() => {
      // Same rationale as the "rendered stats" block above — prevent ngOnInit's
      // own load() from racing with (and overwriting) these directly-set states.
      spyOn(state, 'load').and.resolveTo(undefined);
    });

    it('shows a spinner while isLoading is true', () => {
      state.isLoading = true;
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.acb-loader')).not.toBeNull();
    });

    it('shows the error banner when loadError is set', () => {
      state.isLoading = false;
      state.loadError = 'Network error';
      fixture.detectChanges();
      const err = fixture.nativeElement.querySelector('.acb-error');
      expect(err).not.toBeNull();
      expect(err.textContent).toContain('Network error');
    });
  });
});
