import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { IonContent, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonModal, IonNote, IonSegment, IonSegmentButton } from '@ionic/react';
import { trendingUpOutline } from 'ionicons/icons';
import { db, intervalsOverlapping } from '../db';
import { useActive, useAreas, useSubAreas, type AreaView } from '../hooks';
import { iconFor } from '../icons';
import { buildTrends, trendOf, trendRanges, type Direction, type Trend, type TrendBucket } from '../report';
import { formatDuration } from '../timer';
import { readPref, writePref } from '../prefs';

type Unit = 'week' | 'month';
const COUNT = 12;
const dur = (ms: number) => formatDuration(ms, false);
const arrow = (t: Trend) =>
  t.direction === null || t.current === null || t.usual === null
    ? ''
    : t.direction === 'same'
      ? '≈ usual'
      : `${t.direction === 'up' ? '↑' : '↓'} ${dur(Math.abs(t.current - t.usual))}`;
const sign = (d: Direction | null) => (d === 'up' ? '↑' : d === 'down' ? '↓' : d === 'same' ? '≈' : '');
const monthShort = (t: number) => new Date(t).toLocaleDateString([], { month: 'short' });

/** One small bar chart per area: its own scale; the last (unfinished) bucket is pale; no bar before tracking. */
function Sparkline({ values, color, label }: { values: (number | null)[]; color: string; label: string }) {
  const W = 116, H = 34, GAP = 2;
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

/** Month names above the sparklines, where a new month starts (weeks) or as initials (months). */
function Axis({ buckets, unit }: { buckets: TrendBucket[]; unit: Unit }) {
  const W = 116, step = W / buckets.length;
  return (
    <div className="trend-axis" style={{ width: W }} aria-hidden>
      {buckets.map((b, i) => {
        const m = new Date(b.range.start).getMonth();
        const starts = i === 0 || new Date(buckets[i - 1].range.start).getMonth() !== m;
        // Weeks: a month's name where it starts, unless the next month starts right after (no room).
        const next = buckets.findIndex((x, j) => j > i && new Date(x.range.start).getMonth() !== m);
        const show = unit === 'month' || (starts && (next === -1 || next - i >= 2));
        if (!show) return null;
        const text = unit === 'month' ? monthShort(b.range.start).charAt(0).toUpperCase() : monthShort(b.range.start);
        return (
          <span key={i} style={{ left: unit === 'month' ? i * step + step / 2 : i * step, transform: unit === 'month' ? 'translateX(-50%)' : undefined }}>
            {text}
          </span>
        );
      })}
    </div>
  );
}

/** "30m", "1h", "1h 30m" for axis ticks. */
const tickLabel = (min: number) => (min === 0 ? '0' : min < 60 ? `${min}m` : min % 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min / 60}h`);

/** The detail chart: one bar per bucket, the usual level as a dashed line; tap a bar for its value. */
function DetailChart({ trend, buckets, color, unit, selected, onSelect }: { trend: Trend; buckets: TrendBucket[]; color: string; unit: Unit; selected: number | null; onSelect: (i: number | null) => void }) {
  const W = 360, H = 170, L = 50, GAP = 4;
  const n = buckets.length;
  const bw = (W - L - GAP * (n - 1)) / n;
  const maxMin = Math.max(1, ...trend.perDay.map((v) => (v ?? 0) / 60_000), (trend.usual ?? 0) / 60_000);
  const stepMin = [5, 10, 15, 30, 60, 90, 120, 180, 240, 360].find((s) => maxMin / s <= 3) ?? 480;
  const top = Math.ceil(maxMin / stepMin) * stepMin;
  const y = (min: number) => H - (min / top) * (H - 12);
  const ticks = Array.from({ length: top / stepMin + 1 }, (_, i) => i * stepMin);
  const xLabel = (i: number) =>
    i === n - 1 ? (unit === 'week' ? 'This wk' : 'This mo') : new Date(buckets[i].range.start).toLocaleDateString([], unit === 'week' ? { day: 'numeric', month: 'short' } : { month: 'short' });
  const labelled = unit === 'week' ? [0, 4, 8, n - 1] : [0, 3, 6, 9, n - 1];
  return (
    <svg className="trend-chart" viewBox={`0 0 ${W} ${H + 22}`} width="100%" role="img" aria-label={trend.perDay.map((v, i) => `${xLabel(i)}: ${v === null ? 'no data' : dur(v) + ' per day'}`).join(', ')}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" className="tick">{tickLabel(t)}</text>
        </g>
      ))}
      {trend.perDay.map((v, i) => {
        const x = L + i * (bw + GAP);
        const min = (v ?? 0) / 60_000;
        return (
          <g key={i} onClick={() => onSelect(selected === i ? null : i)} className="trend-bar">
            {/* Tall invisible hit target: easier to tap than the bar itself. */}
            <rect x={x - GAP / 2} y={0} width={bw + GAP} height={H} fill="transparent" />
            {v !== null && v > 0 && <rect x={x} y={y(min)} width={bw} height={H - y(min)} rx={4} fill={color} opacity={i === n - 1 ? 0.45 : selected === null || selected === i ? 1 : 0.5} />}
            {labelled.includes(i) && (
              <text x={i === n - 1 ? x + bw : i === 0 ? x : x + bw / 2} y={H + 16} textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'} className="tick">
                {xLabel(i)}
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

/** Reports → Trends: how the time per area changes over the last 12 weeks or months. */
export default function Trends({ now }: { now: number }) {
  const [unit, setUnit] = useState<Unit>(() => (readPref('trends.unit') === 'month' ? 'month' : 'week'));
  const [detail, setDetail] = useState<string | null>(null);
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const areas = useAreas(true);
  const subAreas = useSubAreas();
  const active = useActive();
  const ranges = useMemo(() => trendRanges(unit, now, COUNT), [unit, now]);
  const from = new Date(ranges[0].start).toISOString();
  const to = new Date(ranges[ranges.length - 1].end).toISOString();
  const intervals = useLiveQuery(() => intervalsOverlapping(from, to), [from, to]);
  const first = useLiveQuery(() => db.intervals.orderBy('start').first());
  const firstEver = Math.min(first ? Date.parse(first.start) : Infinity, active ? Date.parse(active.start) : Infinity);
  const buckets = useMemo(
    () => (intervals ? buildTrends(ranges, intervals, active, now, Number.isFinite(firstEver) ? firstEver : null) : null),
    [ranges, intervals, active, now, firstEver],
  );

  // Areas with time in the range, in the user's area order (a stable order, like the stacking in reports).
  const rows = useMemo(() => {
    if (!buckets) return [];
    const used = new Set(buckets.flatMap((b) => [...b.byArea.keys()]));
    return areas.filter((a) => used.has(a.id)).map((a) => ({ area: a, trend: trendOf(buckets, (b) => b.byArea.get(a.id) ?? 0) }));
  }, [buckets, areas]);

  const unitWord = unit === 'week' ? 'week' : 'month';
  const open = rows.find((r) => r.area.id === detail);
  const subs = useMemo(() => {
    if (!open || !buckets) return [];
    const ids = new Set(buckets.flatMap((b) => [...(b.bySub.get(open.area.id)?.keys() ?? [])]));
    if (ids.size < 2 && ids.has(null)) return [];
    return [...ids]
      .map((sid) => ({ sid, name: sid ? (subAreas.find((s) => s.id === sid)?.name ?? 'Deleted') : 'No sub-area', trend: trendOf(buckets, (b) => b.bySub.get(open.area.id)?.get(sid) ?? 0) }))
      .sort((a, b) => b.trend.total - a.trend.total);
  }, [open, buckets, subAreas]);

  return (
    <div className="trends">
      <div className="trend-head">
        <h2>Average per day</h2>
        <IonSegment
          value={unit}
          className="trend-unit"
          onIonChange={(e) => {
            const u = e.detail.value as Unit;
            setUnit(u);
            writePref('trends.unit', u);
          }}
        >
          <IonSegmentButton value="week"><IonLabel>Weeks</IonLabel></IonSegmentButton>
          <IonSegmentButton value="month"><IonLabel>Months</IonLabel></IonSegmentButton>
        </IonSegment>
      </div>

      {buckets && rows.length === 0 ? (
        <div className="empty-state report-empty">
          <IonIcon icon={trendingUpOutline} />
          <p>Nothing tracked in the last {COUNT} {unitWord}s.</p>
        </div>
      ) : (
        buckets && (
          <>
            <Axis buckets={buckets} unit={unit} />
            <div className="trend-rows">
              {rows.map(({ area, trend }) => (
                <TrendRow key={area.id} area={area} trend={trend} unit={unit} onOpen={() => (setDetail(area.id), setSelectedBar(null))} />
              ))}
            </div>
            <p className="trend-note">
              Each bar is a {unitWord}: time per day, counting only days since you started tracking. The pale bar is this {unitWord} so far; ↑ ↓ compare it with the {COUNT - 1} {unitWord}s before.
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
                  Average per day, by {unitWord} <IonNote>· last {COUNT} {unitWord}s</IonNote>
                </span>
              </div>
              <DetailChart trend={open.trend} buckets={buckets} color={open.area.color} unit={unit} selected={selectedBar} onSelect={setSelectedBar} />
              <p className="trend-pick">
                {selectedBar === null
                  ? 'Tap a bar for its value.'
                  : `${
                      unit === 'week'
                        ? `Week of ${new Date(buckets[selectedBar].range.start).toLocaleDateString([], { day: 'numeric', month: 'long' })}`
                        : new Date(buckets[selectedBar].range.start).toLocaleDateString([], { month: 'long', year: 'numeric' })
                    } · ${open.trend.perDay[selectedBar] === null ? 'before tracking' : `${dur(open.trend.perDay[selectedBar]!)} per day`}${selectedBar === COUNT - 1 ? ' so far' : ''}`}
              </p>
              <div className="trend-tiles">
                <div className="trend-tile">
                  <strong>
                    {open.trend.current === null ? '–' : dur(open.trend.current)}
                    {open.trend.direction ? ` ${sign(open.trend.direction)}` : ''}
                  </strong>
                  <span>per day this {unitWord}</span>
                </div>
                <div className="trend-tile">
                  <strong>{open.trend.usual === null ? '–' : dur(open.trend.usual)}</strong>
                  <span>usual: the {COUNT - 1} {unitWord}s before</span>
                </div>
                <div className="trend-tile">
                  <strong>{dur(open.trend.total)}</strong>
                  <span>in {COUNT} {unitWord}s</span>
                </div>
              </div>
              {subs.length > 0 && (
                <IonList>
                  <IonListHeader>
                    <IonLabel>Sub-areas, last {COUNT} {unitWord}s</IonLabel>
                  </IonListHeader>
                  {subs.map((s) => (
                    <IonItem key={s.sid ?? 'none'} lines="none">
                      <IonLabel>{s.name}</IonLabel>
                      <IonNote slot="end">
                        {dur(s.trend.total)}
                        {s.trend.direction ? ` · ${sign(s.trend.direction)}` : ''}
                      </IonNote>
                    </IonItem>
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

function TrendRow({ area, trend, unit, onOpen }: { area: AreaView; trend: Trend; unit: Unit; onOpen: () => void }) {
  const line = [trend.current === null ? null : `${dur(trend.current)}/day`, arrow(trend)].filter(Boolean).join(' · ');
  return (
    <button className="report-row trend-row" onClick={onOpen}>
      <span className="dot" style={{ background: area.color, color: area.onColor }}>
        <IonIcon icon={iconFor(area.icon)} />
      </span>
      <span className="row-main">
        <span className="row-top">
          <span className="name">{area.name}</span>
        </span>
        <span className="trend-sub">{line}</span>
      </span>
      <Sparkline values={trend.perDay} color={area.color} label={`${area.name}, per day by ${unit}: ${trend.perDay.map((v) => (v === null ? 'no data' : dur(v))).join(', ')}`} />
    </button>
  );
}
