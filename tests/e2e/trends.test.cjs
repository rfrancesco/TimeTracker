process.env.TZ = 'Europe/Rome'; // local dates below are built in the same zone as the page
const lib = require('./lib.cjs');
// Reports → Trends: per-area average per day over 12 weeks/months, the "usual" level
// and direction, buckets before tracking, the unfinished last bucket, the detail sheet.
// Plus the pure helpers (ranges across DST, direction thresholds).
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();

  // ---- Pure helpers ----
  const u = await b.newPage();
  await u.goto(lib.DEV); await u.waitForTimeout(1500);
  const unit = await u.evaluate(async () => {
    const R = await import('/src/report.ts');
    const now = new Date(2026, 10, 19, 21, 30).getTime();
    const w = R.trendRanges('week', now, 12), m = R.trendRanges('month', now, 12);
    const contiguous = (rs) => rs.every((r, i) => i === 0 || r.start === rs[i - 1].end);
    const dstWeek = w.find((r) => r.start <= new Date(2026, 9, 25, 12).getTime() && new Date(2026, 9, 25, 12).getTime() < r.end);
    const mk = (usual, current) => R.trendOf([{ range: w[0], days: 7, byArea: new Map(), bySub: new Map() }, { range: w[1], days: 7, byArea: new Map(), bySub: new Map() }], (b) => (b === undefined ? 0 : b.range === w[0] ? usual * 7 * 60000 : current * 7 * 60000));
    return {
      weeks: w.length === 12 && contiguous(w) && w.every((r) => r.days.length === 7) && w[11].start <= now && now < w[11].end && new Date(w[0].start).getDay() === 1,
      dst: dstWeek && dstWeek.end - dstWeek.start === 7 * 24 * 3600000 + 3600000,
      months: m.length === 12 && contiguous(m) && m.every((r) => new Date(r.start).getDate() === 1) && new Date(m[0].start).getMonth() === 11,
      same: mk(100, 109).direction, up: mk(100, 111).direction, floor: mk(10, 11.9).direction, down: mk(100, 80).direction,
    };
  });
  lib.report('12 weekly ranges: Monday-based, contiguous, ending with this week', unit.weeks);
  lib.report('the week with the DST change is 7 local days (169 h)', unit.dst);
  lib.report('12 monthly ranges: contiguous, from December last year', unit.months);
  lib.report('direction: within 10 % (or 2 min) = same, else up/down', unit.same === 'same' && unit.up === 'up' && unit.floor === 'same' && unit.down === 'down', JSON.stringify(unit));
  await u.close();

  // ---- The tab ----
  const p = await (await b.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', colorScheme: process.env.SCHEME || 'dark' })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.clock.install({ time: new Date('2026-11-19T21:30:00+01:00') });
  await p.goto(lib.BASE); await p.waitForSelector('.area-pill-btn');
  // Weeks k = 0 … 11 (11 = this week, Mon–Thu so far). Tracking began in week 4.
  // Guitar 20 + 5k min/day (Songs on even days, Technique on odd), Reading 60 − 3k, Work 300.
  const intervals = [];
  for (let k = 4; k <= 11; k++) {
    for (let d = 0; d < (k === 11 ? 4 : 7); d++) {
      const day = (h, m) => new Date(2026, 10, 16 - 7 * (11 - k) + d, h, m);
      const add = (area, sub, h, mins) => intervals.push({ area, sub, start: day(h, 0).toISOString(), end: new Date(+day(h, 0) + mins * 60000).toISOString() });
      add('Work', null, 9, 300); add('Guitar', d % 2 ? 'Technique' : 'Songs', 18, 20 + 5 * k); add('Reading', null, 21, 60 - 3 * k);
    }
  }
  await lib.seed(p, { intervals });
  await p.reload(); await p.waitForSelector('.area-pill-btn');
  await p.locator('ion-tab-button[tab="reports"]').click(); await p.waitForTimeout(800);
  await p.locator('.ion-page:not(.ion-page-hidden) ion-segment-button', { hasText: 'Trends' }).click(); await p.waitForTimeout(1200);
  // Raw IndexedDB writes bypass Dexie's live queries: reopen the app afterwards.
  const reopenTrends = async () => {
    await p.goto(lib.BASE); await p.waitForSelector('.area-pill-btn');
    await p.locator('ion-tab-button[tab="reports"]').click(); await p.waitForTimeout(600);
    await p.locator('.ion-page:not(.ion-page-hidden) ion-segment-button', { hasText: 'Trends' }).click(); await p.waitForTimeout(1000);
  };
  const row = (name) => p.locator('.trend-row', { has: p.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
  const sub = async (name) => (await row(name).locator('.trend-sub').innerText()).trim();

  lib.report('one row per area with time, in area order', (await p.locator('.trend-row .name').allInnerTexts()).join(',') === 'Work,Guitar,Reading', (await p.locator('.trend-row .name').allInnerTexts()).join(','));
  lib.report('Guitar: 1h 15m/day this week, ↑ 20m over its usual 55m', (await sub('Guitar')) === '1h 15m/day · ↑ 20m', await sub('Guitar'));
  lib.report('Reading: 27m/day, ↓ 12m', (await sub('Reading')) === '27m/day · ↓ 12m', await sub('Reading'));
  lib.report('Work: steady → “≈ usual”', (await sub('Work')) === '5h 00m/day · ≈ usual', await sub('Work'));
  const bars = await row('Guitar').locator('svg rect').evaluateAll((es) => es.map((e) => [+e.getAttribute('height'), e.getAttribute('opacity')]));
  lib.report('sparkline: no bars before tracking (8 of 12), heights rising, the current one pale', bars.length === 8 && bars.slice(0, 7).every((x, i) => i === 0 || x[0] > bars[i - 1][0]) && bars[7][1] === '0.45' && bars.slice(0, 7).every((x) => x[1] === '1'), JSON.stringify(bars));
  lib.report('month labels above the sparklines', (await p.locator('.trend-axis span').allInnerTexts()).length >= 3, (await p.locator('.trend-axis span').allInnerTexts()).join(','));
  await p.screenshot({ path: `${lib.OUT}/trends.png` });

  // ---- All areas: Day (areas + untracked = the whole day) ----
  const dayBars = p.locator('.all-day .trend-bar');
  lib.report('All areas: Day view by default, 12 bars', (await dayBars.count()) === 12 && (await p.locator('.all-mode ion-segment-button.segment-button-checked').innerText()).trim().toLowerCase() === 'day');
  lib.report('weeks before tracking have no stack', (await dayBars.nth(1).locator('rect').count()) === 1 && (await dayBars.nth(5).locator('rect').count()) === 5, `${await dayBars.nth(1).locator('rect').count()} / ${await dayBars.nth(5).locator('rect').count()}`);
  const stackHeight = await dayBars.nth(10).locator('rect:not([fill="transparent"])').evaluateAll((es) => es.reduce((s, e) => s + +e.getAttribute('height'), 0) + 1.5 * es.length);
  lib.report('each stack (areas + untracked) fills the whole day', Math.abs(stackHeight - 164) < 0.5, String(stackHeight));
  lib.report('legend: every area plus Untracked', (await p.locator('.all-legend span').allInnerTexts()).join(',') === 'Work,Guitar,Reading,Untracked', (await p.locator('.all-legend span').allInnerTexts()).join(','));
  await dayBars.nth(10).click(); await p.waitForTimeout(300);
  const pick = await p.locator('.all-pick').innerText();
  const items = await p.locator('.all-legend span').allInnerTexts();
  lib.report('tap a week: its average day vs this week (hours · % → %)', /Week of (November 9|9 November), average day → this week/.test(pick) && items.includes('Work 5h 00m · 21% → 21%') && items.includes('Guitar 1h 10m · 5% → 5%') && items.includes('Untracked 17h 20m · 72% → 71%'), `${pick} | ${items.join(' / ')}`);
  await p.screenshot({ path: `${lib.OUT}/trends-all-day.png` });
  await dayBars.nth(11).click(); await p.waitForTimeout(300);
  lib.report('this week: “so far”, only the time that has passed (untracked 71 %)', /so far$/.test(await p.locator('.all-pick').innerText()) && (await p.locator('.all-legend span').allInnerTexts()).some((t) => /^Untracked 17h 0[5-9]m · 71%$/.test(t)), (await p.locator('.all-legend span').allInnerTexts()).join(' / '));
  await dayBars.nth(2).click(); await p.waitForTimeout(300);
  lib.report('a week before tracking says so', /before tracking/.test(await p.locator('.all-legend').innerText()));

  // ---- All areas: Lines ----
  await p.locator('.all-mode ion-segment-button', { hasText: 'Lines' }).click(); await p.waitForTimeout(500);
  const chipsOn = () => p.locator('.all-chip.on').allInnerTexts();
  lib.report('Lines: by default the areas that changed most are picked (Guitar ↑, Reading ↓, Work ≈)', (await chipsOn()).join(',') === 'Work ≈,Guitar ↑,Reading ↓', (await chipsOn()).join(','));
  lib.report('…one coloured line each, with a dashed unfinished last step', (await p.locator('.all-lines path[stroke-dasharray]').count()) === 3);
  await p.locator('.all-chip', { hasText: 'Work' }).click(); await p.waitForTimeout(300);
  lib.report('unpick Work: two lines; Work is now off the scale and named', (await chipsOn()).length === 2 && /Off this scale: Work/.test(await p.locator('.all-cap').last().innerText()) && (await p.locator('.all-lines .context-line').count()) === 0, await p.locator('.all-cap').last().innerText());
  await p.screenshot({ path: `${lib.OUT}/trends-all-lines.png` });
  await reopenTrends();
  lib.report('Lines and the picked areas are remembered', (await chipsOn()).join(',') === 'Guitar ↑,Reading ↓', (await chipsOn()).join(','));
  // Remembered picks that aren't shown in this range (no time, archived) don't count toward the 4.
  await p.evaluate(async () => {
    const ids = await new Promise((r) => { const q = indexedDB.open('timetracker'); q.onsuccess = () => { q.result.transaction('areas').objectStore('areas').getAll().onsuccess = (e) => r(Object.fromEntries(e.target.result.map((a) => [a.name, a.id]))); }; });
    localStorage.setItem('trends.lines', JSON.stringify([ids.Sleep, ids.Cinema, ids.Hobby, ids.Guitar]));
  });
  await reopenTrends();
  lib.report('stale picks (areas without time here) are ignored: only Guitar shown picked', (await chipsOn()).join(',') === 'Guitar ↑', (await chipsOn()).join(','));
  await p.locator('.all-chip', { hasText: 'Work' }).click(); await p.waitForTimeout(200);
  await p.locator('.all-chip', { hasText: 'Reading' }).click(); await p.waitForTimeout(200);
  lib.report('…so the other areas can still be picked (the limit counts only what is shown)', (await chipsOn()).join(',') === 'Work ≈,Guitar ↑,Reading ↓', (await chipsOn()).join(','));
  await p.locator('.all-mode ion-segment-button', { hasText: 'Day' }).click(); await p.waitForTimeout(400);

  // Detail
  await row('Guitar').click(); await p.waitForSelector('ion-modal.trend-sheet .sheet-title'); await p.waitForTimeout(600);
  const tiles = await p.locator('ion-modal.trend-sheet .trend-tile strong').allInnerTexts();
  lib.report('detail: this week 1h 15m · usual 55m · 49h 55m in 12 weeks', tiles.join('|') === '1h 15m ↑|55m|49h 55m', tiles.join('|'));
  lib.report('…the usual level is drawn and labelled', (await p.locator('ion-modal.trend-sheet .usual-label').textContent()) === 'usual 55m');
  const barsInSheet = p.locator('ion-modal.trend-sheet .trend-bar');
  await barsInSheet.nth(5).click(); await p.waitForTimeout(300);
  lib.report('tap a bar: its week and value', /Week of (October 5|5 October) · 45m per day/.test(await p.locator('ion-modal.trend-sheet .trend-pick').innerText()), await p.locator('ion-modal.trend-sheet .trend-pick').innerText());
  await barsInSheet.nth(1).click(); await p.waitForTimeout(300);
  lib.report('…a week before tracking says so', /before tracking/.test(await p.locator('ion-modal.trend-sheet .trend-pick').innerText()));
  await barsInSheet.nth(11).click(); await p.waitForTimeout(300);
  lib.report('…this week says “so far”', /so far$/.test(await p.locator('ion-modal.trend-sheet .trend-pick').innerText()));
  const subs = await p.locator('ion-modal.trend-sheet .trend-sub-row').allInnerTexts();
  lib.report('sub-areas with their totals, direction and sparkline', subs.length === 2 && subs.every((s) => /\dh \d\dm · [↑↓≈]/.test(s)) && (await p.locator('ion-modal.trend-sheet .trend-sub-row svg').count()) === 2 && subs.some((s) => /Songs/.test(s)) && subs.some((s) => /Technique/.test(s)), subs.join(' / '));
  await p.screenshot({ path: `${lib.OUT}/trends-detail.png` });
  await p.keyboard.press('Escape'); await p.waitForTimeout(600);

  // Sub-areas inside the list: Guitar expands, Work has nothing to expand
  lib.report('only areas with sub-areas can expand', (await row('Guitar').locator('xpath=..').locator('button.trend-expand').count()) === 1 && (await row('Work').locator('xpath=..').locator('button.trend-expand').count()) === 0);
  await row('Guitar').locator('xpath=..').locator('button.trend-expand').click(); await p.waitForTimeout(300);
  const subRows = await p.locator('.trend-subs .trend-sub-row').allInnerTexts();
  lib.report('expanded: Songs and Technique, each with its summary and sparkline', subRows.length === 2 && subRows.every((t) => /\/day/.test(t)) && (await p.locator('.trend-subs svg').count()) === 2, subRows.join(' / '));
  await p.screenshot({ path: `${lib.OUT}/trends-subs.png` });

  // Days: the last 7 days, each day's total
  await p.locator('.trend-unit ion-segment-button', { hasText: 'Days' }).click(); await p.waitForTimeout(800);
  lib.report('days: “Each area · time per day”, 7 bars', /time per day/.test(await p.locator('.each-head').innerText()) && (await p.locator('.all-cap').first().innerText()) === 'Each day · last 7 days' && (await row('Guitar').locator('svg rect').count()) === 7);
  lib.report('…Guitar today 1h 15m, about as usual (72m over the 6 days before)', (await sub('Guitar')) === '1h 15m today · ≈ usual', await sub('Guitar'));
  lib.report('…header: first weekday … Today', (await p.locator('.trend-axis span').allInnerTexts()).join(',') === 'Fri,Today', (await p.locator('.trend-axis span').allInnerTexts()).join(','));
  await row('Guitar').click(); await p.waitForSelector('ion-modal.trend-sheet .sheet-title'); await p.waitForTimeout(600);
  await p.locator('ion-modal.trend-sheet .trend-bar').nth(6).click(); await p.waitForTimeout(300);
  lib.report('…detail: a label under every day, tap today → its date and total so far', (await p.locator('ion-modal.trend-sheet .tick').evaluateAll((es) => es.filter((e) => /Today|Mon|Tue|Wed|Thu|Fri|Sat|Sun/.test(e.textContent)).length)) === 7 && /Thursday.*19.* · 1h 15m so far/.test(await p.locator('ion-modal.trend-sheet .trend-pick').innerText()), await p.locator('ion-modal.trend-sheet .trend-pick').innerText());
  await p.screenshot({ path: `${lib.OUT}/trends-days-detail.png` });
  await p.keyboard.press('Escape'); await p.waitForTimeout(600);

  // Months, remembered
  await p.locator('.trend-unit ion-segment-button', { hasText: 'Months' }).click(); await p.waitForTimeout(800);
  const mBars = await row('Guitar').locator('svg rect').count();
  lib.report('months: Guitar has bars for Sep/Oct/Nov only (tracking began in September)', mBars === 3, String(mBars));
  lib.report('…the header only marks both ends (Dec … Nov)', (await p.locator('.trend-axis span').allInnerTexts()).join(',') === 'Dec,Nov', (await p.locator('.trend-axis span').allInnerTexts()).join(','));
  await p.locator('.ion-page:not(.ion-page-hidden) ion-segment-button', { hasText: 'Week' }).first().click(); await p.waitForTimeout(500);
  lib.report('back on Week: the period report is shown again', (await p.locator('.ion-page:not(.ion-page-hidden) .report-hero').count()) === 1);
  await p.goto(lib.BASE); await p.waitForSelector('.area-pill-btn');
  await p.locator('ion-tab-button[tab="reports"]').click(); await p.waitForTimeout(600);
  await p.locator('.ion-page:not(.ion-page-hidden) ion-segment-button', { hasText: 'Trends' }).click(); await p.waitForTimeout(1000);
  lib.report('Weeks/Months choice is remembered', (await row('Guitar').locator('svg rect').count()) === 3);

  // Archived areas keep their trend; nothing tracked = empty state
  await p.evaluate(() => new Promise((r) => { const q = indexedDB.open('timetracker'); q.onsuccess = () => { const t = q.result.transaction('areas', 'readwrite'); const st = t.objectStore('areas'); st.getAll().onsuccess = (e) => { const g = e.target.result.find((a) => a.name === 'Reading'); g.archived = true; st.put(g); }; t.oncomplete = r; }; }));
  await reopenTrends();
  lib.report('an archived area still has its trend row', (await row('Reading').count()) === 1);
  await p.evaluate(() => new Promise((r) => { const q = indexedDB.open('timetracker'); q.onsuccess = () => { const t = q.result.transaction('intervals', 'readwrite'); t.objectStore('intervals').clear(); t.oncomplete = r; }; }));
  await reopenTrends();
  lib.report('nothing tracked: an empty state', /Nothing tracked in the last 12 months/.test(await p.locator('.trends').innerText()));

  lib.report('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
})();
