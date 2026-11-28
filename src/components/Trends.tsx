import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { IonContent, IonIcon, IonLabel, IonList, IonListHeader, IonModal, IonNote, IonSegment, IonSegmentButton } from '@ionic/react';
import { chevronDown, chevronUp, trendingUpOutline } from 'ionicons/icons';
import { db, intervalsOverlapping } from '../db';
import { useActive, useAreas, useSubAreas } from '../hooks';
import { iconFor } from '../icons';
import { buildTrends, trendOf, trendRanges, type Direction, type Trend, type TrendBucket, type TrendUnit } from '../report';
import { formatDuration } from '../timer';
import { readPref, writePref } from '../prefs';

/**
 * Each unit: how many buckets, and its words. Days show each day's total (the last 7
 * days); weeks and months show the average per day (over days with data).
 */
const UNITS: Record<TrendUnit, { count: number; word: string; label: string; current: string; perDay: boolean }> = {
  day: { count: 7, word: 'day', label: 'Days', current: 'today', perDay: false },
  week: { count: 12, word: 'week', label: 'Weeks', current: 'this week', perDay: true },
  month: { count: 12, word: 'month', label: 'Months', current: 'this month', perDay: true },
};
const loadUnit = (): TrendUnit => {
  const v = readPref('trends.unit');
  return v === 'day' || v === 'month' ? v : 'week';
};

const dur = (ms: number) => formatDuration(ms, false);
const arrow = (t: Trend) =>
  t.direction === null || t.current === null || t.usual === null
    ? ''
    : t.direction === 'same'
      ? '≈ usual'
      : `${t.direction === 'up' ? '↑' : '↓'} ${dur(Math.abs(t.current - t.usual))}`;
const sign = (d: Direction | null) => (d === 'up' ? '↑' : d === 'down' ? '↓' : d === 'same' ? '≈' : '');
const monthShort = (t: number) => new Date(t).toLocaleDateString([], { month: 'short' });
const weekdayShort = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short' });
/** "1h 15m/day · ↑ 20m" (weeks/months) or "1h 15m today · ↑ 20m" (days). */
const summary = (t: Trend, unit: TrendUnit) =>
  [t.current === null ? null : `${dur(t.current)}${UNITS[unit].perDay ? '/day' : ' today'}`, arrow(t)].filter(Boolean).join(' · ');

const SPARK_W = 116;

/** One small bar chart: its own scale; the last (unfinished) bucket is pale; no bar before tracking. */
function Sparkline({ values, color, label, height = 34 }: { values: (number | null)[]; color: string; label: string; height?: number }) {
  const W = SPARK_W, H = height, GAP = 2;
  const bw = (W - GAP * (values.length - 1)) / values.length;
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  return (
    <svg className="sparkline" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {values.map((v, i) => {
        if (!v) return null;
        const h = Math.max(2, (v / max) * (H - 2));
        return <rect key={i} x={i * (bw + GAP)} y={H - h} width={bw} height={h} rx={2} fill={color} opacity={i === values.length - 1 ? 0.45 : 1} />;
      })}
    </svg>
  );
}

/** Labels above the sparklines: weeks name each month where it starts; days and months just mark both ends. */
function Axis({ buckets, unit }: { buckets: TrendBucket[]; unit: TrendUnit }) {
  const step = SPARK_W / buckets.length;
  const n = buckets.length;
  const labels: Array<{ i: number; text: string; end?: boolean }> = [];
  if (unit === 'week') {
    buckets.forEach((b, i) => {
      const m = new Date(b.range.start).getMonth();
      const starts = i === 0 || new Date(buckets[i - 1].range.start).getMonth() !== m;
      // A month's name where it starts, unless the next month starts right after (no room).
      const next = buckets.findIndex((x, j) => j > i && new Date(x.range.start).getMonth() !== m);
      if (starts && (next === -1 || next - i >= 2)) labels.push({ i, text: monthShort(b.range.start) });
    });
  } else {
    labels.push({ i: 0, text: unit === 'day' ? weekdayShort(buckets[0].range.start) : monthShort(buckets[0].range.start) });
    labels.push({ i: n - 1, text: unit === 'day' ? 'Today' : monthShort(buckets[n - 1].range.start), end: true });
  }
  return (
    <div className="trend-axis" style={{ width: SPARK_W }} aria-hidden>
      {labels.map((l) => (
        <span key={l.i} style={l.end ? { right: 0 } : { left: l.i * step }}>
          {l.text}
        </span>
      ))}
    </div>
  );
}

/** "30m", "1h", "1h 30m" for axis ticks. */
const tickLabel = (min: number) => (min === 0 ? '0' : min < 60 ? `${min}m` : min % 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min / 60}h`);

/** Name of bucket `i` under the detail chart (some are left out to keep them readable). */
function xLabel(buckets: TrendBucket[], i: number, unit: TrendUnit) {
  const last = i === buckets.length - 1;
  const t = buckets[i].range.start;
  if (unit === 'day') return last ? 'Today' : weekdayShort(t);
  if (unit === 'week') return last ? 'This wk' : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return last ? 'This mo' : monthShort(t);
}

/** The detail chart: one bar per bucket, the usual level as a dashed line; tap a bar for its value. */
function DetailChart({ trend, buckets, color, unit, selected, onSelect }: { trend: Trend; buckets: TrendBucket[]; color: string; unit: TrendUnit; selected: number | null; onSelect: (i: number | null) => void }) {
  const W = 360, H = 170, L = 50, GAP = 4;
  const n = buckets.length;
  const bw = (W - L - GAP * (n - 1)) / n;
  const maxMin = Math.max(1, ...trend.perDay.map((v) => (v ?? 0) / 60_000), (trend.usual ?? 0) / 60_000);
  const stepMin = [5, 10, 15, 30, 60, 90, 120, 180, 240, 360].find((s) => maxMin / s <= 3) ?? 480;
  const top = Math.ceil(maxMin / stepMin) * stepMin;
  const y = (min: number) => H - (min / top) * (H - 12);
  const ticks = Array.from({ length: top / stepMin + 1 }, (_, i) => i * stepMin);
  const labelled = unit === 'day' ? buckets.map((_, i) => i) : unit === 'week' ? [0, 4, 8, n - 1] : [0, 3, 6, 9, n - 1];
  return (
    <svg className="trend-chart" viewBox={`0 0 ${W} ${H + 22}`} width="100%" role="img" aria-label={trend.perDay.map((v, i) => `${xLabel(buckets, i, unit)}: ${v === null ? 'no data' : dur(v)}`).join(', ')}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" className="tick">{tickLabel(t)}</text>
        </g>
      ))}
      {trend.perDay.map((v, i) => {
        const x = L + i * (bw + GAP);
        const min = (v ?? 0) / 60_000;
        const anchor = unit === 'day' ? 'middle' : i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle';
        return (
          <g key={i} onClick={() => onSelect(selected === i ? null : i)} className="trend-bar">
            {/* Tall invisible hit target: easier to tap than the bar itself. */}
            <rect x={x - GAP / 2} y={0} width={bw + GAP} height={H} fill="transparent" />
            {v !== null && v > 0 && <rect x={x} y={y(min)} width={bw} height={H - y(min)} rx={4} fill={color} opacity={i === n - 1 ? 0.45 : selected === null || selected === i ? 1 : 0.5} />}
            {labelled.includes(i) && (
              <text x={anchor === 'end' ? x + bw : anchor === 'start' ? x : x + bw / 2} y={H + 16} textAnchor={anchor} className="tick">
                {xLabel(buckets, i, unit)}
              </text>
            )}
          </g>
        );
      })}
      {trend.usual !== null && (
        <g pointerEvents="none">
          <line x1={L} x2={W} y1={y(trend.usual / 60_000)} y2={y(trend.usual / 60_000)} className="usual-line" />
          <text x={L + 4} y={y(trend.usual / 60_000) - 6} className="usual-label">usual {dur(trend.usual)}</text>
        </g>
      )}
    </svg>
  );
}

interface SubTrend {
  sid: string | null;
  name: string;
  trend: Trend;
}

/** Reports → Trends: how the time per area (and sub-area) changes over the last days, weeks or months. */
export default function Trends({ now }: { now: number }) {
  const [unit, setUnit] = useState<TrendUnit>(loadUnit);
  const [detail, setDetail] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const areas = useAreas(true);
  const subAreas = useSubAreas();
  const active = useActive();
  const u = UNITS[unit];
  const ranges = useMemo(() => trendRanges(unit, now, u.count), [unit, now, u.count]);
  const from = new Date(ranges[0].start).toISOString();
  const to = new Date(ranges[ranges.length - 1].end).toISOString();
  const intervals = useLiveQuery(() => intervalsOverlapping(from, to), [from, to]);
  const first = useLiveQuery(() => db.intervals.orderBy('start').first());
  const firstEver = Math.min(first ? Date.parse(first.start) : Infinity, active ? Date.parse(active.start) : Infinity);
  const buckets = useMemo(
    () => (intervals ? buildTrends(ranges, intervals, active, now, Number.isFinite(firstEver) ? firstEver : null) : null),
    [ranges, intervals, active, now, firstEver],
  );

  // Areas with time in the range, in the user's area order (stable, like the stacking in reports),
  // each with its sub-areas (only when it has any; "No sub-area" then counts as one of them).
  const rows = useMemo(() => {
    if (!buckets) return [];
    const used = new Set(buckets.flatMap((b) => [...b.byArea.keys()]));
    return areas
      .filter((a) => used.has(a.id))
      .map((a) => {
        const ids = new Set(buckets.flatMap((b) => [...(b.bySub.get(a.id)?.keys() ?? [])]));
        const subs: SubTrend[] = [...ids].some((id) => id !== null)
          ? [...ids]
              .map((sid) => ({
                sid,
                name: sid ? (subAreas.find((s) => s.id === sid)?.name ?? 'Deleted') : 'No sub-area',
                trend: trendOf(buckets, (b) => b.bySub.get(a.id)?.get(sid) ?? 0),
              }))
              .sort((x, y) => y.trend.total - x.trend.total)
          : [];
        return { area: a, trend: trendOf(buckets, (b) => b.byArea.get(a.id) ?? 0), subs };
      });
  }, [buckets, areas, subAreas]);
  const open = rows.find((r) => r.area.id === detail);
  const caption = (i: number) => {
    const t = buckets![i].range.start;
    const when =
      unit === 'day'
        ? new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
        : unit === 'week'
          ? `Week of ${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long' })}`
          : new Date(t).toLocaleDateString([], { month: 'long', year: 'numeric' });
    const v = open!.trend.perDay[i];
    return `${when} · ${v === null ? 'before tracking' : `${dur(v)}${u.perDay ? ' per day' : ''}`}${i === u.count - 1 ? ' so far' : ''}`;
  };

  return (
    <div className="trends">
      <div className="trend-head">
        <h2>{u.perDay ? 'Average per day' : 'Time per day'}</h2>
        <IonSegment
          value={unit}
          className="trend-unit"
          onIonChange={(e) => {
            const next = e.detail.value as TrendUnit;
            setUnit(next);
            setSelectedBar(null);
            writePref('trends.unit', next);
          }}
        >
          {(['day', 'week', 'month'] as const).map((k) => (
            <IonSegmentButton key={k} value={k}>
              <IonLabel>{UNITS[k].label}</IonLabel>
            </IonSegmentButton>
          ))}
        </IonSegment>
      </div>

      {buckets && rows.length === 0 ? (
        <div className="empty-state report-empty">
          <IonIcon icon={trendingUpOutline} />
          <p>
            Nothing tracked in the last {u.count} {u.word}s.
          </p>
        </div>
      ) : (
        buckets && (
          <>
            <Axis buckets={buckets} unit={unit} />
            <div className="trend-rows">
              {rows.map(({ area, trend, subs }) => (
                <div key={area.id} className="trend-row-wrap">
                  <div className="trend-line">
                    <button className="report-row trend-row" onClick={() => (setDetail(area.id), setSelectedBar(null))}>
                      <span className="dot" style={{ background: area.color, color: area.onColor }}>
                        <IonIcon icon={iconFor(area.icon)} />
                      </span>
                      <span className="row-main">
                        <span className="row-top">
                          <span className="name">{area.name}</span>
                        </span>
                        <span className="trend-sub">{summary(trend, unit)}</span>
                      </span>
                      <Sparkline values={trend.perDay} color={area.color} label={`${area.name}: ${trend.perDay.map((v) => (v === null ? 'no data' : dur(v))).join(', ')}`} />
                    </button>
                    {subs.length > 0 ? (
                      <button className="trend-expand" aria-label={`${expanded === area.id ? 'Hide' : 'Show'} ${area.name}’s sub-areas`} onClick={() => setExpanded(expanded === area.id ? null : area.id)}>
                        <IonIcon icon={expanded === area.id ? chevronUp : chevronDown} />
                      </button>
                    ) : (
                      <span className="trend-expand" />
                    )}
                  </div>
                  {expanded === area.id && (
                    <div className="trend-subs">
                      {subs.map((s) => (
                        <SubRow key={s.sid ?? 'none'} sub={s} unit={unit} color={area.color} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <p className="trend-note">
              {u.perDay
                ? `Each bar is a ${u.word}: time per day, counting only days since you started tracking. The pale bar is ${u.current} so far; ↑ ↓ compare it with the ${u.count - 1} ${u.word}s before.`
                : `Each bar is a day. The pale bar is today so far; ↑ ↓ compare it with the ${u.count - 1} days before.`}
            </p>
          </>
        )
      )}

      <IonModal isOpen={!!open} onDidDismiss={() => setDetail(null)} initialBreakpoint={0.85} breakpoints={[0, 0.85, 1]} className="stop-sheet trend-sheet">
        <IonContent className="ion-padding">
          {open && buckets && (
            <>
              <h2 className="sheet-title">{open.area.name}</h2>
              <div className="sheet-running">
                <span className="dot" style={{ background: open.area.color, color: open.area.onColor }}>
                  <IonIcon icon={iconFor(open.area.icon)} />
                </span>
                <span>
                  {u.perDay ? `Average per day, by ${u.word}` : 'Time per day'}{' '}
                  <IonNote>
                    · last {u.count} {u.word}s
                  </IonNote>
                </span>
              </div>
              <DetailChart trend={open.trend} buckets={buckets} color={open.area.color} unit={unit} selected={selectedBar} onSelect={setSelectedBar} />
              <p className="trend-pick">{selectedBar === null ? 'Tap a bar for its value.' : caption(selectedBar)}</p>
              <div className="trend-tiles">
                <div className="trend-tile">
                  <strong>
                    {open.trend.current === null ? '–' : dur(open.trend.current)}
                    {open.trend.direction ? ` ${sign(open.trend.direction)}` : ''}
                  </strong>
                  <span>{u.perDay ? `per day ${u.current}` : 'today'}</span>
                </div>
                <div className="trend-tile">
                  <strong>{open.trend.usual === null ? '–' : dur(open.trend.usual)}</strong>
                  <span>
                    usual: the {u.count - 1} {u.word}s before
                  </span>
                </div>
                <div className="trend-tile">
                  <strong>{dur(open.trend.total)}</strong>
                  <span>
                    in {u.count} {u.word}s
                  </span>
                </div>
              </div>
              {open.subs.length > 0 && (
                <IonList className="trend-sheet-subs">
                  <IonListHeader>
                    <IonLabel>Sub-areas</IonLabel>
                  </IonListHeader>
                  {open.subs.map((s) => (
                    <SubRow key={s.sid ?? 'none'} sub={s} unit={unit} color={open.area.color} total />
                  ))}
                </IonList>
              )}
            </>
          )}
        </IonContent>
      </IonModal>
    </div>
  );
}

/** A sub-area: name, its summary (or total over the range), and its own sparkline. */
function SubRow({ sub, unit, color, total }: { sub: SubTrend; unit: TrendUnit; color: string; total?: boolean }) {
  const line = total ? `${dur(sub.trend.total)}${sub.trend.direction ? ` · ${sign(sub.trend.direction)}` : ''}` : summary(sub.trend, unit);
  return (
    <div className="trend-sub-row">
      <span className="row-main">
        <span className="name">{sub.name}</span>
        <span className="trend-sub">{line}</span>
      </span>
      <Sparkline values={sub.trend.perDay} color={color} height={24} label={`${sub.name}: ${sub.trend.perDay.map((v) => (v === null ? 'no data' : dur(v))).join(', ')}`} />
    </div>
  );
}
