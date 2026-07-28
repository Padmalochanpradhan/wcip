const https = require('https');

/*
  Lambda: WCGetCommunityBenchmarks-prod
  Input:  {}
  Output: { data: CommunityBenchmarks }

  Powers the "Community context — public data benchmarks" section of the
  Community Intelligence Brief (/admin/brief). Three sources are queried
  live; two have no public API and stay static, cited reference figures:

    - census : U.S. Census Bureau ACS 2022 5-Year Estimates (live, needs CENSUS_API_KEY).
               5 metrics vs. the national average: poverty rate, median
               household income, uninsured rate, households cost-burdened
               (blended owner+renter, 30%+ of income on housing), and
               unemployment rate. Each DC/US pair costs 2 Census API calls
               (subject + profile tables), 4 total per Lambda invocation.
    - brfss  : CDC BRFSS Prevalence Data, DC + national comparison, 2022 (live, no key required).
               5 metrics: obesity, diabetes, current asthma, mental health
               (14+ poor days), no routine checkup in 12mo. NOTE: this data
               source has no "ever told high blood pressure" question, so
               diabetes stands in as the 2nd chronic-condition metric rather
               than fabricating a hypertension figure — labeled "Diabetes",
               never "Hypertension".
    - eji    : CDC/ATSDR Environmental Justice Index 2022, DC tracts (live, no key required).
               3 metrics: overall EJI burden, social vulnerability, housing
               burden index — all population-weighted percentile ranks
               (0.0-1.0) vs. the ~0.50 national average implied by the
               ranking methodology itself. No "air pollution burden" or
               "heat island exposure" with ward-level breakdowns — those
               would need a tract-to-ward crosswalk this project doesn't
               have, and this dataset has no heat-island field at all.
    - ncqa   : NCQA State of Health Care Quality MY 2023 (static — no public API;
               figures sourced from the wcip.netlify.app reference design)
    - samhsa : SAMHSA 2023 NSDUH / DC Behavioral Health Barometer (static — no public API;
               figures sourced from the wcip.netlify.app reference design)

  DEPLOYMENT NOTE: this function must NOT be attached to the same VPC as the
  DB-touching Lambdas. It needs open internet egress to reach api.census.gov,
  data.cdc.gov, and onemap.cdc.gov — a VPC-attached Lambda only gets that
  through a NAT Gateway, which most of this project's Lambdas don't have.

  Requires one Lambda environment variable:
    CENSUS_API_KEY — free, instant signup at https://api.census.gov/data/key_signup.html
*/

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json'
};

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'WellCentricPulse-CommunityBrief/1.0' } }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`${url} responded ${res.statusCode}: ${body.slice(0, 200)}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(new Error(`Failed to parse response from ${url}: ${err.message}`));
        }
      });
    }).on('error', reject);
  });
}

// SMOCAPI/GRAPI cost-burden ("30% or more of household income on housing")
// has no single combined Census variable — it's tracked separately for
// owners-with-mortgage, owners-without-mortgage, and renters. This sums the
// "30.0-34.9%" + "35.0%+" buckets across all three tenure groups and divides
// by their combined total, i.e. a population-weighted blended rate.
const CENSUS_SUBJECT_VARS = ['S1701_C03_001E', 'S2701_C05_001E', 'S2301_C04_001E']; // poverty rate, uninsured rate, unemployment rate
const CENSUS_PROFILE_VARS = [
  'DP03_0062E', // median household income
  'DP04_0110E', 'DP04_0114E', 'DP04_0115E', // owner w/ mortgage: total, 30-34.9%, 35%+
  'DP04_0117E', 'DP04_0123E', 'DP04_0124E', // owner w/o mortgage: total, 30-34.9%, 35%+
  'DP04_0136E', 'DP04_0141E', 'DP04_0142E', // renter: total, 30-34.9%, 35%+
];

async function fetchCensusGeo(forClause) {
  const subjectUrl = `https://api.census.gov/data/2022/acs/acs5/subject?get=${CENSUS_SUBJECT_VARS.join(',')}&for=${forClause}&key=${process.env.CENSUS_API_KEY}`;
  const profileUrl = `https://api.census.gov/data/2022/acs/acs5/profile?get=${CENSUS_PROFILE_VARS.join(',')}&for=${forClause}&key=${process.env.CENSUS_API_KEY}`;
  const [subjectRows, profileRows] = await Promise.all([getJson(subjectUrl), getJson(profileUrl)]);

  const [povertyPct, uninsuredPct, unemploymentPct] = subjectRows[1];
  const [
    medianIncome,
    mortTotal, mort3034, mort35,
    noMortTotal, noMort3034, noMort35,
    rentTotal, rent3034, rent35,
  ] = profileRows[1];

  const burdenedUnits = [mort3034, mort35, noMort3034, noMort35, rent3034, rent35]
    .reduce((sum, v) => sum + Number(v), 0);
  const totalUnits = [mortTotal, noMortTotal, rentTotal]
    .reduce((sum, v) => sum + Number(v), 0);

  return {
    povertyPct: Number(povertyPct),
    uninsuredPct: Number(uninsuredPct),
    unemploymentPct: Number(unemploymentPct),
    medianIncome: Number(medianIncome),
    costBurdenedPct: totalUnits > 0 ? (burdenedUnits / totalUnits * 100) : null,
  };
}

async function fetchCensus() {
  if (!process.env.CENSUS_API_KEY) throw new Error('CENSUS_API_KEY is not configured');

  const [dc, us] = await Promise.all([
    fetchCensusGeo('state:11'), // District of Columbia
    fetchCensusGeo('us:1'),     // national comparison
  ]);

  // "worse" drives the reference design's red-triangle emphasis: shown only
  // when DC is behind the national average on a metric where higher is bad
  // (poverty/uninsured/cost-burden/unemployment). Median income has no
  // "worse" styling — it's not a red-flag metric even when DC trails the US.
  const pctMetric = (label, dcVal, usVal) => ({
    label,
    value: `${dcVal.toFixed(1)}%`,
    usValue: `US: ${usVal.toFixed(1)}%`,
    worse: dcVal > usVal,
    badge: 'US',
  });

  return {
    title: 'US Census ACS',
    subtitle: '2022 5-Year Estimates',
    source: 'U.S. Census Bureau ACS 2022 5-Year Estimates',
    citation: 'Verify at data.census.gov',
    live: true,
    metrics: [
      pctMetric('Poverty rate', dc.povertyPct, us.povertyPct),
      {
        label: 'Median household income',
        value: `$${Math.round(dc.medianIncome).toLocaleString('en-US')}`,
        usValue: `US: $${Math.round(us.medianIncome).toLocaleString('en-US')}`,
        worse: false,
      },
      pctMetric('Uninsured rate', dc.uninsuredPct, us.uninsuredPct),
      pctMetric('Households cost-burdened', dc.costBurdenedPct, us.costBurdenedPct),
      pctMetric('Unemployment rate', dc.unemploymentPct, us.unemploymentPct),
    ],
  };
}

const BRFSS_BASE = 'https://data.cdc.gov/resource/dttw-5yxu.json';

function brfssUrl(locationabbr, topic, response, question) {
  let url = `${BRFSS_BASE}?locationabbr=${locationabbr}&year=2022&break_out=Overall`
    + `&topic=${encodeURIComponent(topic)}&response=${encodeURIComponent(response)}&$limit=1`;
  if (question) url += `&question=${encodeURIComponent(question)}`;
  return url;
}

// locationabbr=US on this dataset returns a real row: the median across all
// states, DC, and territories (locationdesc: "All States, DC and Territories
// (median)") — a legitimate national comparison point, not a placeholder.
async function fetchBrfssMetric(topic, response, question) {
  const [dcRows, usRows] = await Promise.all([
    getJson(brfssUrl('DC', topic, response, question)),
    getJson(brfssUrl('US', topic, response, question)),
  ]);
  const dcVal = Number(dcRows?.[0]?.data_value);
  const usVal = Number(usRows?.[0]?.data_value);
  if (Number.isNaN(dcVal) || Number.isNaN(usVal)) {
    throw new Error(`BRFSS "${topic}" / "${response}" returned no data_value for DC or US`);
  }
  return { dcVal, usVal };
}

async function fetchBrfss() {
  // NOTE: this CDC dataset (dttw-5yxu) has no "ever told high blood
  // pressure" question — it covers heart disease/heart attack/stroke under
  // "Cardiovascular Disease" but not hypertension itself. Diabetes is
  // substituted as the 2nd chronic-condition metric instead of inventing a
  // hypertension figure that doesn't exist in this data source. Labeled
  // explicitly as "Diabetes", never as hypertension.
  const [obesity, diabetes, asthma, mentalHealth, checkupWithinYear] = await Promise.all([
    fetchBrfssMetric('BMI Categories', 'Obese (BMI 30.0 - 99.8)'),
    fetchBrfssMetric('Diabetes', 'Yes'),
    fetchBrfssMetric('Asthma', 'Yes', 'Adults who have been told they currently have asthma (variable calculated from one or more BRFSS questions)'),
    fetchBrfssMetric('Healthy Days', '14+ days when mental health not good'),
    fetchBrfssMetric('Last Checkup', 'Within the past year'),
  ]);

  const pctMetric = (label, dcVal, usVal) => ({
    label,
    value: `${dcVal.toFixed(1)}%`,
    usValue: `US: ${usVal.toFixed(1)}%`,
    worse: dcVal > usVal,
    badge: 'US',
  });

  // "No routine checkup (12 mo)" is the complement of "checked up within the past year"
  const noCheckupDc = 100 - checkupWithinYear.dcVal;
  const noCheckupUs = 100 - checkupWithinYear.usVal;

  return {
    title: 'CDC BRFSS',
    subtitle: '2022 Behavioral Risk Factor Survey',
    source: 'CDC BRFSS 2022',
    citation: 'Figures are DC estimates; verify at cdc.gov/brfss for current data',
    live: true,
    metrics: [
      pctMetric('Obesity', obesity.dcVal, obesity.usVal),
      pctMetric('Diabetes (told by a doctor)', diabetes.dcVal, diabetes.usVal),
      pctMetric('Asthma (current)', asthma.dcVal, asthma.usVal),
      pctMetric('Mental health (poor 14+ days)', mentalHealth.dcVal, mentalHealth.usVal),
      pctMetric('No routine checkup (12 mo)', noCheckupDc, noCheckupUs),
    ],
  };
}

// RPL_EJI (overall), RPL_SVM (Social Vulnerability Module), and EPL_HOUBDN
// (Housing Burden, an Environmental Burden Module component) are pulled —
// three domains that map unambiguously onto fields the live service actually
// returns. Ward-level breakdowns (which the reference design shows, e.g.
// "elevated in Wards 7 & 8") would require a census-tract-to-DC-ward
// crosswalk this project doesn't have, and this dataset has no heat-island /
// land-surface-temperature field at all — fabricating either would mean
// presenting invented numbers as real EJI data, so both are left out rather
// than guessed.
async function fetchEji() {
  const url = 'https://onemap.cdc.gov/OneMapServices/rest/services/EJI/SDE_EJI_Final_Ranks_spatial_upload/MapServer/2/query'
    + '?where=' + encodeURIComponent("StateAbbr='DC'")
    + '&outFields=E_TOTPOP,RPL_EJI,RPL_SVM,EPL_HOUBDN'
    + '&returnGeometry=false&resultRecordCount=1000&f=json';
  const res = await getJson(url);
  const tracts = (res.features || [])
    .map(f => f.attributes)
    .filter(a => a && a.RPL_EJI != null && a.RPL_SVM != null && a.EPL_HOUBDN != null && a.E_TOTPOP != null);
  if (!tracts.length) throw new Error('No DC tracts returned by EJI service');

  const totalPop = tracts.reduce((sum, t) => sum + t.E_TOTPOP, 0);
  const weightedAvg = (field) => tracts.reduce((sum, t) => sum + t[field] * t.E_TOTPOP, 0) / totalPop;

  // RPL_*/EPL_* fields are national percentile ranks (0.0-1.0) by
  // construction, so the true national average across all US tracts is
  // ~0.50 by definition — no separate live "US" query is needed for this
  // comparison, unlike census/BRFSS.
  const scoreMetric = (label, dcVal) => ({
    label,
    value: dcVal.toFixed(2),
    usValue: 'US avg: 0.50',
    worse: dcVal > 0.50,
    badge: 'US',
  });

  return {
    title: 'CDC Env. Justice Index',
    subtitle: '2022 EJI Release',
    source: 'CDC/ATSDR Environmental Justice Index 2022',
    citation: 'Verify at atsdr.cdc.gov/placeandhealth/eji',
    live: true,
    metrics: [
      scoreMetric('Overall EJI burden (DC avg)', weightedAvg('RPL_EJI')),
      scoreMetric('Social vulnerability (SVI)', weightedAvg('RPL_SVM')),
      scoreMetric('Housing burden index', weightedAvg('EPL_HOUBDN')),
    ],
  };
}

// NCQA has no public API, so these are static figures. Sourced from the
// wcip.netlify.app reference design (the source of truth for this rebuild),
// NOT independently re-verified against the primary NCQA report — a direct
// fetch of ncqa.org's HEDIS pages returned no machine-readable benchmark
// numbers. Re-check against ncqa.org before treating these as current.
function staticNcqa() {
  return {
    title: 'NCQA HEDIS Performance',
    subtitle: 'MY 2023 National Benchmarks',
    source: 'NCQA State of Health Care Quality MY 2023',
    citation: 'ncqa.org/hedis · National Medicaid averages; verify current benchmarks at ncqa.org',
    live: false,
    metrics: [
      { label: 'Controlling High Blood Pressure (CBP)', value: '~60%', usValue: 'Target: 80%+', worse: true, badge: 'gap' },
      { label: 'Well-Child Visits, Medicaid avg', value: '~55–65%', usValue: 'Target: 75%+', worse: true, badge: 'gap' },
      { label: 'Kidney Health Evaluation for Diabetes (KED)', value: '~55%', usValue: 'Target: 80%+', worse: true, badge: 'gap' },
      { label: 'Eye Exam for Diabetes (EED)', value: '~55%', usValue: 'Target: 75%+', worse: true, badge: 'gap' },
      { label: 'HbA1c Control for Diabetes (HBD)', value: '~50%', usValue: 'Target: 75%+', worse: true, badge: 'gap' },
      { label: 'Follow-Up After MH Hospitalization (7-day)', value: '~40–50%', usValue: 'Target: 65%+', worse: true, badge: 'gap' },
      { label: 'Social Need Screening (SNS-E)', value: 'Required 2024', usValue: 'Most plans below 50%' },
    ],
  };
}

// SAMHSA has no public API, so these are static figures. Sourced from the
// wcip.netlify.app reference design, NOT independently re-verified — the
// DC Behavioral Health Barometer PDF returned a 403 when fetched directly
// in this environment. Re-check against samhsa.gov before treating as current.
function staticSamhsa() {
  return {
    title: 'SAMHSA NSDUH',
    subtitle: '2023 National Survey on Drug Use & Health',
    source: 'SAMHSA 2023 NSDUH',
    citation: 'samhsa.gov/data · DC Behavioral Health Barometer: samhsa.gov/data/data-we-collect/nsduh/state-reports-barometers',
    live: false,
    metrics: [
      { label: 'Adults with serious mental illness (US)', value: '6.7%', usValue: '~17.1M people' },
      { label: 'Adults needing but not receiving SUD treatment', value: '85.4%', usValue: '~41.1M people' },
    ],
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  const [census, brfss, eji] = await Promise.allSettled([fetchCensus(), fetchBrfss(), fetchEji()]);

  const settle = (result, label, fallback) => {
    if (result.status === 'fulfilled') return result.value;
    console.error(`WCGetCommunityBenchmarks: ${label} failed:`, result.reason);
    return { ...fallback, live: false, error: result.reason.message };
  };

  const data = {
    census: settle(census, 'census', { title: 'US Census ACS', subtitle: '2022 5-Year Estimates', source: 'U.S. Census Bureau ACS 2022 5-Year Estimates', citation: 'Verify at data.census.gov', metrics: [] }),
    brfss:  settle(brfss,  'brfss',  { title: 'CDC BRFSS', subtitle: '2022 Behavioral Risk Factor Survey', source: 'CDC BRFSS 2022', citation: 'Figures are DC estimates; verify at cdc.gov/brfss for current data', metrics: [] }),
    eji:    settle(eji,    'eji',    { title: 'CDC Env. Justice Index', subtitle: '2022 EJI Release', source: 'CDC/ATSDR Environmental Justice Index 2022', citation: 'Verify at atsdr.cdc.gov/placeandhealth/eji', metrics: [] }),
    ncqa:   staticNcqa(),
    samhsa: staticSamhsa(),
  };

  return {
    statusCode: 200,
    headers: CORS,
    body: JSON.stringify({ data })
  };
};
