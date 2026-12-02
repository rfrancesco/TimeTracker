import { useMemo, useState } from 'react';
import { IonLabel, IonSegment, IonSegmentButton } from '@ionic/react';
import type { AreaView } from '../hooks';
import { dayShares, type Trend, type TrendBucket, type TrendUnit } from '../report';
import { readPref, writePref } from '../prefs';
import { UNITS, bucketName, dur, sign, xLabel } from '../trendFormat';

type Mode = 'day' | 'lines';
interface Row {
  area: AreaView;
  trend: Trend;
}
const DAY = 24 * 3600_000;
const MAX_FOCUS = 4;

/** Which x labels to show under the charts (all days; a few weeks / months). */
const labelled = (unit: TrendUnit, n: number) => (unit === 'day' ? [...Array(n).keys()] : unit === 'week' ? [0, 4, 8, n - 1] : [0, 3, 6, 9, n - 1]);

/**
 * "All areas" in Reports → Trends: how the areas share the day over time.
 * - Day: each bar is the average day of its week (or that day, or month): areas stacked
 *   in area order, then untracked, together 24 h = 100 % of the time with data (a running
 *   bucket counts only what has passed). Tap a bar for its breakdown vs the current one.
 * - Lines: every area as a faint line, up to 4 picked ones in their colour.
 */
export default function AllAreas({ buckets, unit, rows }: { buckets: TrendBucket[]; unit: TrendUnit; rows: Row[] }) {
  const [mode, setMode] = useState<Mode>(() => (readPref('trends.all') === 'lines' ? 'lines' : 'day'));
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <section className="all-areas">
      <div className="all-head">
        <h2>All areas</h2>
        <IonSegment
          value={mode}
          className="all-mode"
          onIonChange={(e) => {
            const m = e.detail.value as Mode;
            setMode(m);
            writePref('trends.all', m);
          }}
        >
          <IonSegmentButton value="day"><IonLabel>Day</IonLabel></IonSegmentButton>
          <IonSegmentButton value="lines"><IonLabel>Lines</IonLabel></IonSegmentButton>
        </IonSegment>
      </div>
      {mode === 'day' ? (
        <DayChart buckets={buckets} unit={unit} rows={rows} selected={selected} onSelect={setSelected} />
      ) : (
        <LinesChart buckets={buckets} unit={unit} rows={rows} />
      )}
    </section>
  );
}

function DayChart({ buckets, unit, rows, selected, onSelect }: { buckets: TrendBucket[]; unit: TrendUnit; rows: Row[]; selected: number | null; onSelect: (i: number | null) => void }) {
  const W = 380, H = 170, L = 34, R = 38, GAP = 4;
  const n = buckets.length;
  const bw = (W - L - R - GAP * (n - 1)) / n;
  const y = (share: number) => H - share * (H - 6);
  const shares = useMemo(() => buckets.map(dayShares), [buckets]);
  const marks = labelled(unit, n);
  const sel = selected !== null && selected < n ? selected : null;
  const last = n - 1;
  const hm = (share: number) => dur(share * DAY);
  const pct = (share: number) => `${Math.round(share * 100)}%`;

  return (
    <>
      <p className="all-cap">{UNITS[unit].perDay ? `Average day · last ${n} ${UNITS[unit].word}s` : `Each day · last ${n} days`}</p>
      <svg className="trend-chart all-day" viewBox={`0 0 ${W} ${H + 22}`} width="100%" role="img" aria-label={buckets.map((b, i) => `${xLabel(buckets, i, unit)}: ${shares[i] ? rows.map((r) => `${r.area.name} ${pct(shares[i]!.byArea.get(r.area.id) ?? 0)}`).join(', ') + `, untracked ${pct(shares[i]!.untracked)}` : 'no data'}`).join('; ')}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" className="tick">{t * 24}h</text>
            <text x={W - R + 6} y={y(t) + 4} className="tick">{t * 100}%</text>
          </g>
        ))}
        {buckets.map((_, i) => {
          const x = L + i * (bw + GAP);
          const s = shares[i];
          let acc = 0;
          return (
            <g key={i} className="trend-bar" onClick={() => onSelect(sel === i ? null : i)}>
              <rect x={x - GAP / 2} y={0} width={bw + GAP} height={H} fill="transparent" />
              {s &&
                rows.map((r) => {
                  const v = s.byArea.get(r.area.id) ?? 0;
                  if (v <= 0) return null;
                  const y0 = y(acc), y1 = y(acc + v);
                  acc += v;
                  // 1.5 px of surface between segments
                  return <rect key={r.area.id} x={x} y={y1} width={bw} height={Math.max(0, y0 - y1 - 1.5)} fill={r.area.color} />;
                })}
              {s && s.untracked > 0 && <rect x={x} y={y(1)} width={bw} height={Math.max(0, y(acc) - y(1) - 1.5)} rx={3} className="untracked-fill" />}
              {sel === i && <rect x={x - 1.5} y={1} width={bw + 3} height={H - 1} rx={4} className="bar-outline" />}
              {marks.includes(i) && (
                <text x={unit === 'day' ? x + bw / 2 : i === last ? x + bw : i === 0 ? x : x + bw / 2} y={H + 16} textAnchor={unit === 'day' ? 'middle' : i === last ? 'end' : i === 0 ? 'start' : 'middle'} className="tick">
                  {xLabel(buckets, i, unit)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {sel === null || !shares[sel] ? (
        <div className="all-legend">
          {rows.map((r) => (
            <span key={r.area.id}>
              <i style={{ background: r.area.color }} />
              {r.area.name}
            </span>
          ))}
          <span>
            <i className="untracked-dot" />
            Untracked
          </span>
          {sel !== null && <span className="all-note">{bucketName(buckets[sel], unit)}: before tracking</span>}
        </div>
      ) : (
        <>
          <p className="all-cap all-pick">
            <b>{bucketName(buckets[sel], unit)}</b>
            {sel === last ? ' so far' : `, ${UNITS[unit].perDay ? 'average day ' : ''}→ ${UNITS[unit].current}`}
          </p>
          <div className="all-legend">
            {[...rows.map((r) => ({ id: r.area.id, name: r.area.name, color: r.area.color, cls: '', a: shares[sel]!.byArea.get(r.area.id) ?? 0, b: shares[last]?.byArea.get(r.area.id) ?? 0 })), { id: '__u', name: 'Untracked', color: '', cls: 'untracked-dot', a: shares[sel]!.untracked, b: shares[last]?.untracked ?? 0 }]
              .filter((x) => x.a > 0 || x.b > 0)
              .map((x) => (
                <span key={x.id}>
                  <i className={x.cls} style={x.color ? { background: x.color } : undefined} />
                  {x.name} {hm(x.a)} · {pct(x.a)}
                  {sel !== last && <small> → {pct(x.b)}</small>}
                </span>
              ))}
          </div>
        </>
      )}
    </>
  );
}

function LinesChart({ buckets, unit, rows }: { buckets: TrendBucket[]; unit: TrendUnit; rows: Row[] }) {
  // Picked areas, remembered; by default the three that changed most from their usual.
  const [picked, setPicked] = useState<string[]>(() => {
    try {
      const v = JSON.parse(readPref('trends.lines') ?? 'null');
      if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').slice(0, MAX_FOCUS);
    } catch {
      /* fall through to the default */
    }
    return [];
  });
  const fallback = useMemo(
    () =>
      [...rows]
        .filter((r) => r.trend.current !== null && r.trend.usual !== null)
        .sort((a, b) => Math.abs(b.trend.current! - b.trend.usual!) - Math.abs(a.trend.current! - a.trend.usual!))
        .slice(0, 3)
        .map((r) => r.area.id),
    [rows],
  );
  // Remembered picks can name areas not shown in this range (no time in it, archived):
  // they don't count. With none of them shown, the default applies.
  const shown = (ids: string[]) => ids.filter((id) => rows.some((r) => r.area.id === id));
  const focus = shown(picked).length ? shown(picked) : fallback;
  const toggle = (id: string) => {
    const next = focus.includes(id) ? focus.filter((x) => x !== id) : focus.length >= MAX_FOCUS ? focus : [...focus, id];
    setPicked(next);
    writePref('trends.lines', JSON.stringify(next));
  };

  const W = 380, H = 170, L = 50, R = 10;
  const n = buckets.length;
  const x = (i: number) => L + (i * (W - L - R)) / (n - 1);
  const focused = rows.filter((r) => focus.includes(r.area.id));
  const maxMin = Math.max(1, ...focused.flatMap((r) => r.trend.perDay.map((v) => (v ?? 0) / 60_000)));
  const stepMin = [5, 10, 15, 30, 60, 90, 120, 180, 240, 360].find((s) => maxMin / s <= 4) ?? 480;
  const top = Math.ceil(maxMin / stepMin) * stepMin;
  const y = (min: number) => H - (min / top) * (H - 6);
  const ticks = Array.from({ length: top / stepMin + 1 }, (_, i) => i * stepMin);
  const tick = (m: number) => (m === 0 ? '0' : m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
  // Areas far above the picked ones would only be clipped: they are left out (and named).
  const fits = (r: Row) => Math.max(...r.trend.perDay.map((v) => (v ?? 0) / 60_000)) <= top * 1.1;
  const offScale = rows.filter((r) => !focus.includes(r.area.id) && !fits(r));
  /** Path through the buckets with data (gaps before tracking); the unfinished last step dashed. */
  const paths = (r: Row) => {
    const pts = r.trend.perDay.map((v, i) => (v === null ? null : ([x(i), y(v / 60_000)] as const)));
    const solid = pts.slice(0, -1).reduce((d, p, i) => (p ? `${d}${i && pts[i - 1] ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : d), '');
    const a = pts[n - 2], b = pts[n - 1];
    return { solid, last: a && b ? `M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}` : '', end: b };
  };
  const marks = labelled(unit, n);

  return (
    <>
      <p className="all-cap">{UNITS[unit].perDay ? `Per day · last ${n} ${UNITS[unit].word}s` : `Each day · last ${n} days`}</p>
      <svg className="trend-chart all-lines" viewBox={`0 0 ${W} ${H + 22}`} width="100%" role="img" aria-label={focused.map((r) => `${r.area.name}: ${r.trend.perDay.map((v) => (v === null ? 'no data' : dur(v))).join(', ')}`).join('; ')}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" className="tick">{tick(t)}</text>
          </g>
        ))}
        {rows
          .filter((r) => !focus.includes(r.area.id) && fits(r))
          .map((r) => {
            const p = paths(r);
            return <path key={r.area.id} d={p.solid + p.last} className="context-line" />;
          })}
        {focused.map((r) => {
          const p = paths(r);
          return (
            <g key={r.area.id}>
              <path d={p.solid} fill="none" stroke={r.area.color} strokeWidth={2.5} strokeLinejoin="round" />
              {p.last && <path d={p.last} fill="none" stroke={r.area.color} strokeWidth={2.5} strokeDasharray="4 3" />}
              {p.end && <circle cx={p.end[0]} cy={p.end[1]} r={4.5} fill={r.area.color} className="end-dot" />}
            </g>
          );
        })}
        {marks.map((i) => (
          <text key={i} x={x(i)} y={H + 16} textAnchor={unit === 'day' ? 'middle' : i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'} className="tick">
            {xLabel(buckets, i, unit)}
          </text>
        ))}
      </svg>
      <div className="all-chips" role="group" aria-label="Areas to compare">
        {rows.map((r) => {
          const on = focus.includes(r.area.id);
          return (
            <button
              key={r.area.id}
              className={`all-chip${on ? ' on' : ''}`}
              style={on ? { background: r.area.color, color: r.area.onColor } : undefined}
              aria-pressed={on}
              disabled={!on && focus.length >= MAX_FOCUS}
              onClick={() => toggle(r.area.id)}
            >
              {r.area.name}
              {on && r.trend.direction ? ` ${sign(r.trend.direction)}` : ''}
            </button>
          );
        })}
      </div>
      <p className="all-cap">
        Pick up to {MAX_FOCUS} areas; the others are faint lines.
        {offScale.length > 0 && ` Off this scale: ${offScale.map((r) => r.area.name).join(', ')}.`}
      </p>
    </>
  );
}
