import { useState } from 'react';
import { fmtLag, fmtMoney, fmtMs, fmtNum, fmtPct } from '../format';
import type { HistoryPoint } from '../sim/runner';
import { sim, useStore } from '../store';
import { useInsights } from './InsightsPanel';

interface SparkProps {
  points: HistoryPoint[];
  pick: (p: HistoryPoint) => number | null;
  format: (v: number) => string;
  /** Fixed top of the scale. Without it the scale follows the data. */
  max?: number;
  floor?: number;
  label: string;
}

const W = 100;
const H = 30;

/** Small trend line for one measure: one hue, area wash, emphasized endpoint, hover readout. */
function Sparkline({ points, pick, format, max, floor = 1, label }: SparkProps) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = points.map(pick);
  const nums = vals.filter((v): v is number => v != null);
  if (nums.length < 2) return <div className="spark is-empty" aria-hidden="true" />;
  const top = max ?? Math.max(floor, ...nums) * 1.18;
  const n = vals.length;
  const xy = (i: number, v: number) => [(i / (n - 1)) * W, H - 2 - (Math.min(v, top) / top) * (H - 5)] as const;
  let line = '';
  let firstX = 0;
  let lastX = 0;
  let lastY = 0;
  let started = false;
  vals.forEach((v, i) => {
    if (v == null) return;
    const [x, y] = xy(i, v);
    line += `${started ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)} `;
    if (!started) firstX = x;
    started = true;
    lastX = x;
    lastY = y;
  });
  const area = `${line}L${lastX.toFixed(2)},${H} L${firstX.toFixed(2)},${H} Z`;
  const hv = hover != null ? vals[hover] : null;
  const hp = hover != null && hv != null ? xy(hover, hv) : null;
  const latest = points[n - 1].t;

  return (
    <div
      className="spark"
      role="img"
      aria-label={`${label} over the last ${Math.round(latest - points[0].t)} seconds`}
      onMouseMove={(ev) => {
        const r = ev.currentTarget.getBoundingClientRect();
        setHover(Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - r.left) / r.width) * (n - 1)))));
      }}
      onMouseLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <line className="spark-base" x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} />
        <path className="spark-area" d={area} />
        <path className="spark-line" d={line} />
        {hp && <line className="spark-cross" x1={hp[0]} x2={hp[0]} y1="0" y2={H} />}
      </svg>
      <i className="spark-dot" style={{ left: `${(hp ? hp[0] : lastX)}%`, top: `${((hp ? hp[1] : lastY) / H) * 100}%` }} />
      {hover != null && hv != null && (
        <span className="spark-tip" style={{ left: `${(hover / (n - 1)) * 100}%` }}>
          <b>{format(hv)}</b> {Math.max(0, latest - points[hover].t).toFixed(0)} s ago
        </span>
      )}
    </div>
  );
}

export function MetricsBar() {
  useStore((s) => s.tickId);
  const metrics = useStore((s) => s.metrics);
  const hasQueue = useStore((s) => s.design.nodes.some((n) => n.kind === 'queue'));
  const setTab = useStore((s) => s.setTab);
  const setPanelOpen = useStore((s) => s.setPanelOpen);
  const insights = useInsights();
  const points = sim.history;
  const critical = insights.filter((i) => i.severity === 'critical').length;
  const warnings = insights.filter((i) => i.severity === 'warning').length;

  let health: { cls: string; label: string } = { cls: 'good', label: 'Healthy' };
  if (metrics.offered <= 0) health = { cls: 'idle', label: 'No traffic' };
  else if (metrics.success < 0.9 || critical > 0) health = { cls: 'crit', label: critical > 0 && metrics.success >= 0.99 ? 'At risk' : 'Failing' };
  else if (metrics.success < 0.995 || warnings > 0) health = { cls: 'warn', label: 'Degraded' };

  const split =
    metrics.successR != null && metrics.successW != null
      ? `R ${fmtPct(metrics.successR, 0)} · W ${fmtPct(metrics.successW, 0)}`
      : metrics.successR != null
        ? 'reads only'
        : metrics.successW != null
          ? 'writes only'
          : ' ';

  return (
    <footer className="metrics" aria-label="Live metrics">
      <button
        type="button"
        className={`tile tile-health h-${health.cls}`}
        title="Open the Insights tab"
        onClick={() => {
          setTab('insights');
          setPanelOpen(true);
        }}
      >
        <span className="tile-label">System</span>
        <span className="health"><i />{health.label}</span>
        <span className="tile-sub">
          {critical + warnings > 0 ? `${critical + warnings} issue${critical + warnings === 1 ? '' : 's'} to review` : 'No open issues'}
        </span>
      </button>
      <div className="tile">
        <span className="tile-label">Throughput</span>
        <span className="tile-value">{fmtNum(metrics.okRps)}<small>/s</small></span>
        <span className="tile-sub">of {fmtNum(metrics.offered)}/s sent</span>
        <Sparkline points={points} pick={(p) => p.okRps} format={(v) => `${fmtNum(v)}/s`} label="Successful requests per second" />
      </div>
      <div className="tile">
        <span className="tile-label">Success rate</span>
        <span className="tile-value">{metrics.offered > 0 ? fmtPct(metrics.success) : '—'}</span>
        <span className="tile-sub" title="Success rate of reads and of writes">{split}</span>
        <Sparkline points={points} pick={(p) => (p.offered > 0 ? p.success : null)} format={(v) => fmtPct(v)} max={1.04} label="Success rate" />
      </div>
      <div className="tile">
        <span className="tile-label">Latency, median</span>
        <span className="tile-value">{fmtMs(metrics.p50)}</span>
        <span className="tile-sub">p95 {fmtMs(metrics.p95)}</span>
        <Sparkline points={points} pick={(p) => p.p50} format={(v) => fmtMs(v)} floor={20} label="Median latency" />
      </div>
      <div className="tile">
        <span className="tile-label">Latency, p99</span>
        <span className="tile-value">{fmtMs(metrics.p99)}</span>
        <span className="tile-sub">99% are faster</span>
        <Sparkline points={points} pick={(p) => p.p99} format={(v) => fmtMs(v)} floor={50} label="99th percentile latency" />
      </div>
      {hasQueue && (
        <div className="tile">
          <span className="tile-label">Background lag</span>
          <span className="tile-value">{metrics.maxLag >= 0.05 ? fmtLag(metrics.maxLag) : 'none'}</span>
          <span className="tile-sub">oldest queued work</span>
          <Sparkline points={points} pick={(p) => p.lag} format={(v) => fmtLag(v)} floor={2} label="Queue lag" />
        </div>
      )}
      <div className="tile tile-cost">
        <span className="tile-label">Running cost</span>
        <span className="tile-value">{fmtMoney(metrics.cost)}<small>/mo</small></span>
        <span className="tile-sub">rough estimate</span>
      </div>
    </footer>
  );
}
