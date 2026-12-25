import { ArrowRight, Lightbulb, Minus, Plus, Trash2 } from 'lucide-react';
import { KINDS } from '../catalog';
import { fmtLag, fmtMoney, fmtMs, fmtNum, fmtPct } from '../format';
import { useStore } from '../store';
import type { NodeStat, SimEdge, SimNode, Status } from '../types';
import { KIND_ICON } from './icons';

const STATUS_TEXT: Record<Status, string> = {
  idle: 'Idle',
  ok: 'Healthy',
  warm: 'Busy',
  hot: 'Near capacity',
  overloaded: 'Overloaded',
  limiting: 'Rate limiting',
  down: 'Down',
};

function roundNice(v: number): number {
  if (v <= 0) return 0;
  const mag = 10 ** Math.floor(Math.log10(v));
  const step = mag / 20;
  const r = Number((Math.round(v / step) * step).toPrecision(3));
  return r >= 20 ? Math.round(r) : r;
}

interface NumProps {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Logarithmic slider for values that span orders of magnitude. */
  log?: boolean;
  unit?: string;
  /** Show the value as a percentage of 1. */
  percent?: boolean;
  onChange: (v: number) => void;
}

function NumField({ id, label, hint, value, min, max, step = 1, log, unit, percent, onChange }: NumProps) {
  const shown = percent ? Math.round(value * 100) : value;
  const sliderValue = log ? (Math.log(Math.max(min, value) / min) / Math.log(max / min)) * 1000 : shown;
  const clamp = (v: number) => Math.min(percent ? max * 100 : max, Math.max(percent ? min * 100 : min, v));
  return (
    <div className="field">
      <div className="field-row">
        <label htmlFor={id}>{label}</label>
        <span className="field-input">
          <input
            id={id}
            type="number"
            value={Number.isFinite(shown) ? shown : 0}
            min={percent ? min * 100 : min}
            max={percent ? max * 100 : max}
            step={percent ? 1 : step}
            onChange={(ev) => {
              const v = Number(ev.target.value);
              if (!Number.isFinite(v)) return;
              onChange(percent ? clamp(v) / 100 : clamp(v));
            }}
          />
          {(unit || percent) && <em>{percent ? '%' : unit}</em>}
        </span>
      </div>
      <input
        id={`${id}-slider`}
        type="range"
        aria-label={label}
        min={log ? 0 : percent ? min * 100 : min}
        max={log ? 1000 : percent ? max * 100 : max}
        step={log ? 1 : percent ? 1 : step}
        value={sliderValue}
        onChange={(ev) => {
          const s = Number(ev.target.value);
          if (log) onChange(roundNice(min * (max / min) ** (s / 1000)));
          else onChange(percent ? s / 100 : s);
        }}
      />
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="field">
      <label className="toggle" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(ev) => onChange(ev.target.checked)} />
        <span className="toggle-track" aria-hidden="true" />
        <span>{label}</span>
      </label>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="field">
      <div className="field-row"><span className="field-label">{label}</span></div>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" className={o.value === value ? 'is-on' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function LiveStats({ node, st }: { node: SimNode; st: NodeStat | undefined }) {
  if (!st) return <p className="muted">Press play to see live numbers.</p>;
  const cells: [string, string][] = [];
  if (node.kind === 'client') {
    cells.push(['Sending', `${fmtNum(st.load)} req/s`], ['Reads', `${fmtNum(st.inR)}/s`], ['Writes', `${fmtNum(st.inW)}/s`]);
  } else {
    cells.push(['Incoming', `${fmtNum(st.inR + st.inW)}/s`]);
    cells.push(['Reads / writes', `${fmtNum(st.inR)} / ${fmtNum(st.inW)}`]);
    cells.push(['Capacity used', st.cap > 0 ? fmtPct(st.util, 0) : '—']);
    cells.push(['Capacity', `${fmtNum(st.cap)}/s`]);
    cells.push(['Response time', fmtMs(st.svcMs + st.waitMs)]);
    if (node.kind === 'queue') {
      cells.push(['Backlog', fmtNum(st.backlog ?? 0)]);
      cells.push(['Lag', (st.backlog ?? 0) >= 1 ? fmtLag(st.lagSec ?? 0) : 'none']);
    } else {
      cells.push(['Waiting in queue', fmtNum(st.queue)]);
      cells.push(['Dropped', fmtPct(st.dropP, 0)]);
    }
    if (st.throttleP > 0) cells.push(['Refused by limit', fmtPct(st.throttleP, 0)]);
  }
  return (
    <dl className="stats">
      {cells.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function NodeInspector({ node }: { node: SimNode }) {
  const st = useStore((s) => s.snap?.nodes[node.id]);
  const update = useStore((s) => s.updateNode);
  const remove = useStore((s) => s.removeSelection);
  const spec = KINDS[node.kind];
  const Icon = KIND_ICON[node.kind];
  const status: Status = node.down ? 'down' : (st?.status ?? 'idle');
  const set = (patch: Partial<SimNode>) => update(node.id, patch);
  const id = (name: string) => `f-${name}`;
  const isClient = node.kind === 'client';
  const scalable = !spec.managed && !isClient;
  const noun = spec.instanceNoun;

  return (
    <div className="inspector">
      <header className="insp-head">
        <span className="insp-icon"><Icon size={18} /></span>
        <div className="insp-title">
          <small>{spec.name}</small>
          <input
            id={id('label')}
            className="insp-name"
            aria-label="Name"
            value={node.label}
            onChange={(ev) => set({ label: ev.target.value })}
          />
        </div>
        <span className={`pill s-${status}`}>{STATUS_TEXT[status]}</span>
      </header>

      <section>
        <h3>Live</h3>
        <LiveStats node={node} st={st} />
      </section>

      <section>
        <h3>Settings</h3>
        {isClient && (
          <>
            <NumField id={id('rps')} label="Requests per second" value={node.rps ?? 0} min={1} max={200000} log onChange={(v) => set({ rps: v })} />
            <NumField
              id={id('read')} label="Share of reads" value={node.readRatio ?? 1} min={0} max={1} percent
              hint="The rest are writes. Reads can be cached and served by replicas. Writes cannot."
              onChange={(v) => set({ readRatio: v })}
            />
            <NumField
              id={id('rtt')} label="Network round trip" value={node.latency} min={0} max={300} unit="ms"
              hint="Time for a request to reach your servers and return. A CDN edge is reached in 10 ms or less."
              onChange={(v) => set({ latency: v })}
            />
          </>
        )}
        {scalable && (
          <div className="field">
            <div className="field-row">
              <label htmlFor={id('instances')}>{noun[0].toUpperCase() + noun.slice(1)}</label>
              <span className="stepper">
                <button type="button" aria-label="Fewer" disabled={node.instances <= 1} onClick={() => set({ instances: Math.max(1, node.instances - 1) })}><Minus size={14} /></button>
                <input
                  id={id('instances')} type="number" min={1} max={500} value={node.instances}
                  onChange={(ev) => {
                    const v = Math.round(Number(ev.target.value));
                    if (Number.isFinite(v)) set({ instances: Math.min(500, Math.max(1, v)) });
                  }}
                />
                <button type="button" aria-label="More" onClick={() => set({ instances: Math.min(500, node.instances + 1) })}><Plus size={14} /></button>
              </span>
            </div>
            <p className="field-hint">
              {fmtMoney(spec.cost)} each per month
              {st && st.instances !== node.instances ? ` · autoscaled to ${st.instances} right now` : ''}
            </p>
          </div>
        )}
        {!isClient && (
          <>
            <NumField
              id={id('capacity')} label={scalable ? `Capacity per ${noun.replace(/s$/, '')}` : 'Capacity'} value={node.capacity}
              min={1} max={2_000_000} log unit="/s"
              hint={spec.writeWeight > 1 ? `A write uses ${spec.writeWeight}× the capacity of a read.` : undefined}
              onChange={(v) => set({ capacity: v })}
            />
            <NumField id={id('latency')} label="Service time" value={node.latency} min={0.5} max={2000} log unit="ms" onChange={(v) => set({ latency: v })} />
          </>
        )}
        {(node.kind === 'cache' || node.kind === 'cdn') && (
          <NumField
            id={id('hit')} label="Hit ratio" value={node.hitRatio ?? 0} min={0} max={1} percent
            hint="Share of reads answered here without going further."
            onChange={(v) => set({ hitRatio: v })}
          />
        )}
        {node.kind === 'lb' && (
          <>
            <Segmented
              label="Algorithm" value={node.algorithm ?? 'round-robin'}
              options={[{ value: 'round-robin', label: 'Round robin' }, { value: 'least-conn', label: 'Least connections' }]}
              onChange={(v) => set({ algorithm: v })}
            />
            <Toggle
              id={id('health')} label="Health checks" checked={node.healthChecks ?? true}
              hint="When on, backends that are down receive no traffic. Turn off to see requests sent to dead servers."
              onChange={(v) => set({ healthChecks: v })}
            />
          </>
        )}
        {node.kind === 'gateway' && (
          <NumField
            id={id('limit')} label="Rate limit" value={node.rateLimit ?? 0} min={0} max={100000} step={500} unit="/s"
            hint="Requests above this rate are refused at once. 0 means no limit."
            onChange={(v) => set({ rateLimit: v })}
          />
        )}
        {(node.kind === 'service' || node.kind === 'worker') && (
          <>
            <Toggle
              id={id('autoscale')} label="Autoscaling" checked={!!node.autoscale}
              hint="Adds instances when load passes 70% of capacity and removes them slowly afterwards. It reacts with a delay."
              onChange={(v) => set({ autoscale: v, maxInstances: Math.max(node.maxInstances ?? 0, node.instances) })}
            />
            {node.autoscale && (
              <NumField
                id={id('max')} label="Maximum instances" value={node.maxInstances ?? node.instances} min={node.instances} max={200}
                onChange={(v) => set({ maxInstances: Math.round(v) })}
              />
            )}
          </>
        )}
        {node.kind === 'queue' && (
          <NumField
            id={id('backlog')} label="Retention limit" value={node.maxBacklog ?? 2_000_000} min={1000} max={50_000_000} log unit="msgs"
            hint="When the backlog passes this size the oldest messages are lost."
            onChange={(v) => set({ maxBacklog: v })}
          />
        )}
      </section>

      <section>
        <h3>Break it</h3>
        <Toggle
          id={id('down')} label={isClient ? 'Stop sending traffic' : 'Take down'} checked={!!node.down}
          hint={isClient ? undefined : 'Every instance of this component stops responding.'}
          onChange={(v) => set({ down: v })}
        />
        {!isClient && (
          <Toggle
            id={id('degraded')} label="Degrade" checked={!!node.degraded}
            hint="Five times slower with a third of the capacity, like a failing disk or a noisy neighbour."
            onChange={(v) => set({ degraded: v })}
          />
        )}
      </section>

      <section className="learn">
        <h3>About {spec.name.toLowerCase() === 'clients' ? 'clients' : `the ${spec.name.toLowerCase()}`}</h3>
        <p>{spec.learn.what}</p>
        <h4>Use it for</h4>
        <ul>{spec.learn.use.map((t) => <li key={t}>{t}</li>)}</ul>
        <h4>Trade-offs</h4>
        <ul>{spec.learn.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul>
        <h4>Real examples</h4>
        <p>{spec.learn.examples}</p>
        <div className="tip">
          <Lightbulb size={15} />
          <p>{spec.learn.tip}</p>
        </div>
      </section>

      <button type="button" className="btn danger wide" onClick={remove}>
        <Trash2 size={14} /> Delete component
      </button>
    </div>
  );
}

function EdgeInspector({ edge }: { edge: SimEdge }) {
  const design = useStore((s) => s.design);
  const st = useStore((s) => s.snap?.edges[edge.id]);
  const update = useStore((s) => s.updateEdge);
  const remove = useStore((s) => s.removeSelection);
  const from = design.nodes.find((n) => n.id === edge.from);
  const to = design.nodes.find((n) => n.id === edge.to);
  if (!from || !to) return null;
  const fromQueue = from.kind === 'queue';
  const fromLb = from.kind === 'lb';

  return (
    <div className="inspector">
      <header className="insp-head">
        <div className="insp-title">
          <small>Connection</small>
          <div className="insp-conn">
            {from.label} <ArrowRight size={14} /> {to.label}
          </div>
        </div>
      </header>

      <section>
        <h3>Live</h3>
        <dl className="stats">
          <div><dt>Flow</dt><dd>{fmtNum(st ? st.r + st.w : 0)}/s</dd></div>
          <div><dt>Reads / writes</dt><dd>{fmtNum(st?.r ?? 0)} / {fmtNum(st?.w ?? 0)}</dd></div>
        </dl>
      </section>

      <section>
        <h3>Settings</h3>
        <Segmented
          label="Carries" value={edge.traffic}
          options={[{ value: 'all', label: 'All requests' }, { value: 'read', label: 'Reads only' }, { value: 'write', label: 'Writes only' }]}
          onChange={(v) => update(edge.id, { traffic: v })}
        />
        <NumField
          id="f-ratio" label={fromLb ? 'Weight' : 'Calls per request'} value={edge.ratio} min={0.01} max={500} step={0.01} log
          hint={
            fromLb
              ? 'Relative share of traffic this backend receives.'
              : 'How many calls the source makes on this connection for each request it handles. Below 1 means only some requests use it. Above 1 models fan-out or several queries.'
          }
          onChange={(v) => update(edge.id, { ratio: v })}
        />
        {!fromQueue && (
          <Toggle
            id="f-async" label="Asynchronous" checked={edge.async}
            hint="The source does not wait for an answer. Use for replication and for events. The call adds load but no latency, and its failures do not fail the request."
            onChange={(v) => update(edge.id, { async: v })}
          />
        )}
        {fromQueue && <p className="field-hint">Connections out of a queue are always asynchronous: the consumer pulls messages when it has capacity.</p>}
      </section>

      <section className="learn">
        <h3>How connections behave</h3>
        <ul>
          <li>A service calls every connected dependency for each request, one after another, and waits for each.</li>
          <li>A load balancer picks one backend per request.</li>
          <li>A cache or CDN forwards only the reads it cannot answer.</li>
          <li>A service connected to both a cache and a database reads the cache first and skips the database on a hit.</li>
        </ul>
      </section>

      <button type="button" className="btn danger wide" onClick={remove}>
        <Trash2 size={14} /> Delete connection
      </button>
    </div>
  );
}

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const design = useStore((s) => s.design);
  if (selection?.type === 'node') {
    const node = design.nodes.find((n) => n.id === selection.id);
    if (node) return <NodeInspector key={node.id} node={node} />;
  }
  if (selection?.type === 'edge') {
    const edge = design.edges.find((e) => e.id === selection.id);
    if (edge) return <EdgeInspector key={edge.id} edge={edge} />;
  }
  return (
    <div className="panel-empty">
      <h3>Nothing selected</h3>
      <p>Select a component or a connection on the canvas to see its live numbers, change its settings, break it, and read what it is for.</p>
    </div>
  );
}
