import { CircleCheck, Copy, FlaskConical, Maximize, Minus, Plus, Power, Snail, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { KINDS, NODE_H, NODE_W } from '../catalog';
import { fmtLag, fmtMs, fmtNum } from '../format';
import { arrowPoints, buildGeometry, nodeAt, pathD, pointAt } from '../geometry';
import { sampleById } from '../samples';
import { Particles, type ParticleColors } from '../sim/particles';
import { TICK } from '../sim/runner';
import { sim, useStore } from '../store';
import type { EdgeStat, NodeKind, NodeStat, SimEdge, SimNode, Status } from '../types';
import { KIND_ICON } from './icons';

const particles = new Particles();

const STATUS_LABEL: Partial<Record<Status, string>> = {
  overloaded: 'Overloaded',
  limiting: 'Rate limiting',
  down: 'Down',
};

function subline(n: SimNode, st: NodeStat | undefined): string {
  if (n.kind === 'client') {
    const rps = st ? st.load : (n.rps ?? 0);
    return `${fmtNum(rps)}/s · ${Math.round((n.readRatio ?? 1) * 100)}% reads`;
  }
  if (!st) return KINDS[n.kind].name;
  if (n.down) return 'All instances down';
  const rate = st.inR + st.inW;
  if (n.kind === 'queue') {
    if ((st.backlog ?? 0) >= 1) return `${fmtNum(st.backlog ?? 0)} queued · ${fmtLag(st.lagSec ?? 0)} lag`;
    return `${fmtNum(rate)} msg/s · no backlog`;
  }
  if (n.kind === 'cache' || n.kind === 'cdn') return `${fmtNum(rate)}/s · ${Math.round((n.hitRatio ?? 0) * 100)}% hits`;
  if (rate <= 0) return 'No traffic';
  return `${fmtNum(rate)}/s · ${fmtMs(st.svcMs + st.waitMs)}`;
}

interface NodeProps {
  node: SimNode;
  stat: NodeStat | undefined;
  selected: boolean;
  focused: boolean;
  dimmed: boolean;
}

const NodeView = memo(function NodeView({ node, stat, selected, focused, dimmed }: NodeProps) {
  const spec = KINDS[node.kind];
  const Icon = KIND_ICON[node.kind];
  const status: Status = node.down ? 'down' : (stat?.status ?? 'idle');
  const util = stat && !node.down ? Math.min(1, stat.util) : 0;
  const instances = stat?.instances ?? node.instances;
  const showCount = !spec.managed && node.kind !== 'client';
  const badge = STATUS_LABEL[status] ?? (node.degraded ? 'Degraded' : null);
  const s = useStore.getState();

  return (
    <div
      className={`node s-${status}${selected ? ' is-selected' : ''}${focused ? ' is-focused' : ''}${dimmed ? ' is-dimmed' : ''}${node.degraded ? ' is-degraded' : ''}`}
      style={{ left: node.x, top: node.y, width: NODE_W, height: NODE_H }}
      data-node={node.id}
      role="button"
      tabIndex={0}
      aria-label={`${node.label}, ${spec.name}`}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          s.select({ type: 'node', id: node.id });
        }
      }}
    >
      <div className="node-icon">
        <Icon size={16} strokeWidth={1.9} />
      </div>
      <div className="node-body">
        <div className="node-title">{node.label}</div>
        <div className="node-sub">{subline(node, stat)}</div>
      </div>
      {showCount && <span className={`node-count${stat && stat.instances !== node.instances ? ' is-scaled' : ''}`}>×{instances}</span>}
      {node.kind !== 'client' && (
        <div className="node-bar" title={`${Math.round((stat?.util ?? 0) * 100)}% of capacity in use`}>
          <i style={{ width: `${util * 100}%` }} />
        </div>
      )}
      {badge && <span className="node-badge">{badge}</span>}
      {(['t', 'r', 'b', 'l'] as const).map((side) => (
        <span key={side} className={`port port-${side}`} data-port={node.id} title="Drag to connect" />
      ))}
      {selected && (
        <div className="node-tools" data-nodrag>
          {showCount && (
            <>
              <button
                type="button"
                title={`Remove one ${spec.instanceNoun.replace(/s$/, '')}`}
                disabled={node.instances <= 1}
                onClick={() => s.updateNode(node.id, { instances: Math.max(1, node.instances - 1) })}
              >
                <Minus size={14} />
              </button>
              <span className="node-tools-count">{node.instances}</span>
              <button
                type="button"
                title={`Add one ${spec.instanceNoun.replace(/s$/, '')}`}
                onClick={() => s.updateNode(node.id, { instances: Math.min(500, node.instances + 1) })}
              >
                <Plus size={14} />
              </button>
              <i className="sep" />
            </>
          )}
          <button
            type="button"
            className={node.down ? 'is-on crit' : ''}
            title={node.down ? 'Bring back up' : 'Take down'}
            onClick={() => s.updateNode(node.id, { down: !node.down })}
          >
            <Power size={14} />
          </button>
          {node.kind !== 'client' && (
            <button
              type="button"
              className={node.degraded ? 'is-on warn' : ''}
              title={node.degraded ? 'Restore normal speed' : 'Degrade: 5× slower, a third of the capacity'}
              onClick={() => s.updateNode(node.id, { degraded: !node.degraded })}
            >
              <Snail size={14} />
            </button>
          )}
          <i className="sep" />
          <button type="button" title="Duplicate with its connections" onClick={() => s.duplicateSelection()}>
            <Copy size={14} />
          </button>
          <button type="button" title="Delete" onClick={() => s.removeSelection()}>
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
});

function edgeLabel(e: SimEdge, fromKind: NodeKind, st: EdgeStat | undefined, withFlow: boolean): string {
  const parts: string[] = [];
  if (e.traffic === 'read') parts.push('reads');
  if (e.traffic === 'write') parts.push('writes');
  if (e.async && fromKind !== 'queue') parts.push('async');
  if (e.ratio !== 1) parts.push(`×${e.ratio}`);
  const flow = st ? st.r + st.w : 0;
  if (withFlow) parts.push(`${fmtNum(flow)}/s`);
  return parts.join(' · ');
}

/** Shows the running experiment on the canvas and tracks whether its goal has been reached. */
function ExperimentChip() {
  const sampleId = useStore((s) => s.sampleId);
  const active = useStore((s) => s.activeExperiment);
  const version = useStore((s) => s.experimentVersion);
  const tickId = useStore((s) => s.tickId);
  const reached = useStore((s) => s.goalReached);
  const since = useRef<number | null>(null);
  const ex = active ? sampleById(sampleId)?.experiments.find((x) => x.id === active) : undefined;

  useEffect(() => {
    since.current = null;
  }, [version]);
  useEffect(() => {
    const s = useStore.getState();
    if (!ex?.goal || !s.snap) return;
    const ok = ex.goal.check({ design: s.design, snap: s.snap, metrics: s.metrics, trafficMult: s.trafficMult });
    if (!ok) {
      since.current = null;
      s.setGoalReached(false);
    } else {
      if (since.current == null) since.current = s.snap.time;
      // Hold for two seconds so a lucky moment does not count.
      if (s.snap.time - since.current >= 2) s.setGoalReached(true);
    }
  }, [tickId, ex]);

  if (!ex) return null;
  return (
    <div className={`exp-chip${reached && ex.goal ? ' is-reached' : ''}`} data-nodrag role="status">
      {reached && ex.goal ? <CircleCheck size={16} /> : <FlaskConical size={16} />}
      <div>
        <b>{reached && ex.goal ? 'Goal reached' : `Experiment: ${ex.title}`}</b>
        {ex.goal && <span>{reached ? ex.goal.label : `Goal: ${ex.goal.label}`}</span>}
      </div>
    </div>
  );
}

type Drag =
  | { mode: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { mode: 'node'; id: string; ox: number; oy: number; moved: boolean }
  | { mode: 'connect'; from: string };

function readColors(): ParticleColors {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim() || '#888';
  return { r: v('--read'), w: v('--write'), ok: v('--resp'), hit: v('--hit'), err: v('--crit'), async: v('--async') };
}

export function Canvas() {
  const design = useStore((s) => s.design);
  const view = useStore((s) => s.view);
  const selection = useStore((s) => s.selection);
  const focus = useStore((s) => s.focus);
  const snap = useStore((s) => s.snap);
  const theme = useStore((s) => s.theme);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const colors = useRef<ParticleColors | null>(null);
  const [connect, setConnect] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);

  const geo = useMemo(() => buildGeometry(design), [design]);
  const byId = useMemo(() => new Map(design.nodes.map((n) => [n.id, n])), [design]);

  useEffect(() => {
    // Wait a frame so the theme attribute has been applied before reading tokens.
    const id = requestAnimationFrame(() => {
      colors.current = readColors();
    });
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      colors.current = readColors();
    };
    mq.addEventListener('change', onChange);
    return () => {
      cancelAnimationFrame(id);
      mq.removeEventListener('change', onChange);
    };
  }, [theme]);

  // Track the size of the drawing area.
  useEffect(() => {
    const el = wrapRef.current;
    const cv = canvasRef.current;
    if (!el || !cv) return undefined;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
      useStore.getState().setViewport(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The simulation and animation loop.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastPublish = 0;
    let lastDesign = useStore.getState().design;
    const frame = (now: number) => {
      const st = useStore.getState();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (st.running) {
        acc += dt * st.speed;
        let steps = 0;
        while (acc >= TICK && steps < 8) {
          sim.tick(st.design, st.trafficMult);
          acc -= TICK;
          steps += 1;
        }
        if (steps === 8) acc = 0;
        if (steps > 0 && now - lastPublish > 170) {
          st.publish();
          lastPublish = now;
        }
        if (!sim.snap) particles.clear();
        particles.update(dt * 1000 * Math.min(2, st.speed), st.design, sim.snap, buildGeometry(st.design));
      } else if (st.design !== lastDesign && sim.snap) {
        // Paused, but the design changed: keep particles that still have a path.
        particles.update(0.001, st.design, sim.snap, buildGeometry(st.design));
      }
      lastDesign = st.design;

      const cv = canvasRef.current;
      const ctx = cv?.getContext('2d');
      if (cv && ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.setTransform(dpr * st.view.k, 0, 0, dpr * st.view.k, dpr * st.view.x, dpr * st.view.y);
        if (!colors.current) colors.current = readColors();
        particles.draw(ctx, colors.current);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const s = useStore.getState();
      const r = el.getBoundingClientRect();
      const px = ev.clientX - r.left;
      const py = ev.clientY - r.top;
      const k = Math.min(2, Math.max(0.25, s.view.k * Math.exp(-ev.deltaY * 0.0016)));
      const f = k / s.view.k;
      s.setView({ k, x: px - (px - s.view.x) * f, y: py - (py - s.view.y) * f });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toWorld = (clientX: number, clientY: number) => {
    const r = (wrapRef.current as HTMLDivElement).getBoundingClientRect();
    const v = useStore.getState().view;
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  };

  const onPointerDown = (ev: React.PointerEvent) => {
    if (ev.button !== 0 && ev.button !== 1) return;
    const target = ev.target as HTMLElement;
    if (target.closest('[data-nodrag]')) return;
    const s = useStore.getState();
    const port = target.closest<HTMLElement>('[data-port]');
    const nodeEl = target.closest<HTMLElement>('[data-node]');
    const edgeEl = target.closest<SVGElement>('[data-edge]');
    (wrapRef.current as HTMLDivElement).setPointerCapture(ev.pointerId);
    if (port && ev.button === 0) {
      const w = toWorld(ev.clientX, ev.clientY);
      drag.current = { mode: 'connect', from: port.dataset.port as string };
      setConnect({ from: port.dataset.port as string, x: w.x, y: w.y, over: null });
    } else if (nodeEl && ev.button === 0) {
      const id = nodeEl.dataset.node as string;
      const n = s.design.nodes.find((x) => x.id === id);
      if (!n) return;
      const w = toWorld(ev.clientX, ev.clientY);
      if (s.selection?.type !== 'node' || s.selection.id !== id) s.select({ type: 'node', id });
      drag.current = { mode: 'node', id, ox: w.x - n.x, oy: w.y - n.y, moved: false };
    } else if (edgeEl && ev.button === 0) {
      s.select({ type: 'edge', id: edgeEl.dataset.edge as string });
    } else {
      drag.current = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, vx: s.view.x, vy: s.view.y, moved: false };
    }
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const s = useStore.getState();
    if (d.mode === 'pan') {
      const dx = ev.clientX - d.sx;
      const dy = ev.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      s.setView({ ...s.view, x: d.vx + dx, y: d.vy + dy });
    } else if (d.mode === 'node') {
      const w = toWorld(ev.clientX, ev.clientY);
      const x = Math.round((w.x - d.ox) / 4) * 4;
      const y = Math.round((w.y - d.oy) / 4) * 4;
      const n = s.design.nodes.find((q) => q.id === d.id);
      if (!n || (n.x === x && n.y === y)) return;
      if (!d.moved) {
        d.moved = true;
        s.checkpoint();
      }
      s.moveNode(d.id, x, y);
    } else {
      const w = toWorld(ev.clientX, ev.clientY);
      const over = nodeAt(s.design.nodes, w.x, w.y);
      setConnect({ from: d.from, x: w.x, y: w.y, over: over && over.id !== d.from ? over.id : null });
    }
  };

  const onPointerUp = (ev: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const s = useStore.getState();
    if (d.mode === 'pan' && !d.moved) s.select(null);
    if (d.mode === 'connect') {
      const w = toWorld(ev.clientX, ev.clientY);
      const over = nodeAt(s.design.nodes, w.x, w.y);
      if (over && over.id !== d.from) s.addEdge(d.from, over.id);
      setConnect(null);
    }
  };

  const onDrop = (ev: React.DragEvent) => {
    ev.preventDefault();
    setDropping(false);
    const kind = ev.dataTransfer.getData('application/x-sds-kind') as NodeKind;
    if (!kind || !(kind in KINDS)) return;
    const w = toWorld(ev.clientX, ev.clientY);
    useStore.getState().addNode(kind, w.x - NODE_W / 2, w.y - NODE_H / 2);
  };

  const transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  const gridSize = 24 * view.k;
  const hasFocus = focus.length > 0;
  const connectFrom = connect ? byId.get(connect.from) : undefined;

  return (
    <div
      ref={wrapRef}
      className={`canvas${dropping ? ' is-dropping' : ''}${connect ? ' is-connecting' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDragOver={(ev) => {
        ev.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
      style={{ backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    >
      <div className="world" style={{ transform }}>
        <svg className="edges" width="1" height="1" aria-hidden="true">
          {design.edges.map((e) => {
            const c = geo.get(e.id);
            const from = byId.get(e.from);
            const to = byId.get(e.to);
            if (!c || !from || !to) return null;
            const st = snap?.edges[e.id];
            const flow = st ? st.r + st.w : 0;
            const selected = selection?.type === 'edge' && selection.id === e.id;
            const dashed = e.async || from.kind === 'queue';
            const idle = !!snap && flow < 0.5;
            const [mx, my] = pointAt(c, 0.5);
            const label = edgeLabel(e, from.kind, st, selected || hoverEdge === e.id);
            const dim = hasFocus && !(focus.includes(e.from) && focus.includes(e.to));
            return (
              <g
                key={e.id}
                className={`edge${selected ? ' is-selected' : ''}${idle ? ' is-idle' : ''}${dim ? ' is-dimmed' : ''}`}
                data-edge={e.id}
                onPointerEnter={() => setHoverEdge(e.id)}
                onPointerLeave={() => setHoverEdge((h) => (h === e.id ? null : h))}
              >
                <path className="edge-hit" d={pathD(c)} />
                <path
                  className="edge-line"
                  d={pathD(c)}
                  strokeWidth={1.3 + Math.min(2.4, Math.log10(1 + flow) * 0.5)}
                  strokeDasharray={dashed ? '6 5' : undefined}
                />
                <polygon className="edge-arrow" points={arrowPoints(c)} />
                {label && (
                  <text className="edge-label" x={mx} y={my - 6} textAnchor="middle">
                    {label}
                  </text>
                )}
              </g>
            );
          })}
          {connect && connectFrom && (
            <line
              className="edge-temp"
              x1={connectFrom.x + NODE_W / 2}
              y1={connectFrom.y + NODE_H / 2}
              x2={connect.x}
              y2={connect.y}
            />
          )}
        </svg>
      </div>
      <canvas ref={canvasRef} className="particles" />
      <div className="world" style={{ transform }}>
        {design.nodes.map((n) => (
          <NodeView
            key={n.id}
            node={n}
            stat={snap?.nodes[n.id]}
            selected={selection?.type === 'node' && selection.id === n.id}
            focused={focus.includes(n.id) || connect?.over === n.id}
            dimmed={hasFocus && !focus.includes(n.id)}
          />
        ))}
      </div>

      {design.nodes.length === 0 && (
        <div className="canvas-empty">
          <h2>Start with a client</h2>
          <p>
            Drag components from the left onto this canvas, or click one to add it. Pull a connection from the edge of one
            component to another. Traffic starts flowing as soon as a client is connected to something.
          </p>
        </div>
      )}

      <div className="legend" data-nodrag>
        <span><i className="dot" style={{ background: 'var(--read)' }} />Read</span>
        <span><i className="dot" style={{ background: 'var(--write)' }} />Write</span>
        <span><i className="dot" style={{ background: 'var(--hit)' }} />Cache hit</span>
        <span><i className="dot sq" style={{ background: 'var(--async)' }} />Background</span>
        <span><i className="dot" style={{ background: 'var(--crit)' }} />Failed</span>
        <span><i className="dot sm" style={{ background: 'var(--resp)' }} />Response</span>
      </div>

      <ExperimentChip />

      <div className="zoom" data-nodrag>
        <button type="button" title="Zoom out" onClick={() => zoomBy(1 / 1.25)}><Minus size={15} /></button>
        <span>{Math.round(view.k * 100)}%</span>
        <button type="button" title="Zoom in" onClick={() => zoomBy(1.25)}><Plus size={15} /></button>
        <button type="button" title="Fit the design to the screen" onClick={() => useStore.getState().fitView()}><Maximize size={14} /></button>
      </div>
    </div>
  );
}

function zoomBy(f: number) {
  const s = useStore.getState();
  const k = Math.min(2, Math.max(0.25, s.view.k * f));
  const r = k / s.view.k;
  const cx = s.viewport.w / 2;
  const cy = s.viewport.h / 2;
  s.setView({ k, x: cx - (cx - s.view.x) * r, y: cy - (cy - s.view.y) * r });
}

export function clearParticles() {
  particles.clear();
}

export const particleCount = () => particles.list.length;
