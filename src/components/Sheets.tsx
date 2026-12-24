import { Check, Copy, Download, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BLANK_ID, SAMPLES } from '../samples';
import { isDesign, useStore } from '../store';

function Modal({ title, intro, wide, children }: { title: string; intro?: string; wide?: boolean; children: ReactNode }) {
  const close = () => useStore.getState().setSheet(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="scrim" onPointerDown={(ev) => ev.target === ev.currentTarget && close()}>
      <div className={`modal${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <header>
          <div>
            <h2>{title}</h2>
            {intro && <p>{intro}</p>}
          </div>
          <button type="button" className="btn icon ghost" onClick={close} aria-label="Close"><X size={17} /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function SamplesSheet() {
  const current = useStore((s) => s.sampleId);
  const load = useStore((s) => s.loadSample);
  return (
    <Modal title="Choose an architecture" intro="Each sample is a running model with a walkthrough, experiments that break it, and interview follow-up questions." wide>
      <div className="sample-grid">
        {SAMPLES.map((s) => {
          const d = s.design();
          return (
            <button key={s.id} type="button" className={`sample-card${current === s.id ? ' is-current' : ''}`} onClick={() => load(s.id)}>
              <span className="tag">{s.level}</span>
              <h3>{s.name}</h3>
              <p>{s.tagline}</p>
              <small>{d.nodes.length} components · {s.experiments.length} experiments</small>
            </button>
          );
        })}
        <button type="button" className={`sample-card is-blank${current === BLANK_ID ? ' is-current' : ''}`} onClick={() => load(BLANK_ID)}>
          <span className="tag">Your design</span>
          <h3>Blank canvas</h3>
          <p>Start from nothing and model your own answer to any prompt.</p>
          <small>Empty</small>
        </button>
      </div>
    </Modal>
  );
}

const LATENCY: [string, string, string][] = [
  ['Main memory reference', '100 ns', ''],
  ['Read 1 MB sequentially from memory', '≈ 50 µs', ''],
  ['Round trip in the same data center', '0.5 ms', ''],
  ['In-memory cache lookup (Redis) over the network', '≈ 1 ms', 'dominated by the network'],
  ['Read 1 MB sequentially from SSD', '≈ 1 ms', ''],
  ['Indexed database query', '1 – 10 ms', ''],
  ['Disk seek on a spinning disk', '10 ms', ''],
  ['Object storage request', '20 – 100 ms', ''],
  ['Round trip between continents', '≈ 150 ms', ''],
];

const SIZES: [string, string][] = [
  ['Seconds in a day', '86,400 ≈ 10⁵'],
  ['1 million requests per day', '≈ 12 per second'],
  ['1 billion requests per day', '≈ 12,000 per second'],
  ['Peak vs average traffic', 'assume 2× to 5×'],
  ['2¹⁰ / 2²⁰ / 2³⁰ / 2⁴⁰ bytes', '1 KB / 1 MB / 1 GB / 1 TB'],
  ['A tweet-sized record', '≈ 300 bytes'],
  ['A compressed photo', '≈ 200 KB – 2 MB'],
  ['One minute of HD video', '≈ 50 – 100 MB'],
];

const NINES: [string, string, string][] = [
  ['99%', '3.65 days', '7.2 hours'],
  ['99.9%', '8.8 hours', '43 minutes'],
  ['99.99%', '53 minutes', '4.3 minutes'],
  ['99.999%', '5.3 minutes', '26 seconds'],
];

const CAPACITY: [string, string][] = [
  ['Stateless app server', '500 – 5,000 requests/s'],
  ['SQL primary (simple queries)', '≈ 5,000 reads/s, ≈ 1,000 writes/s'],
  ['Redis or Memcached node', '50,000 – 100,000 ops/s'],
  ['NoSQL node (Cassandra, DynamoDB partition)', '5,000 – 10,000 ops/s'],
  ['Kafka broker', '100,000+ messages/s'],
  ['WebSocket connections per server', '100,000 – 1,000,000'],
];

const FRAMEWORK: [string, string][] = [
  ['Clarify requirements', 'Which features are in scope? Who are the users? Name the two or three non-functional goals that matter: latency, availability, consistency, durability.'],
  ['Estimate scale', 'Users, requests per second at peak, read to write ratio, data size per year. Round hard. The point is to find the order of magnitude.'],
  ['Define the API and data model', 'A handful of endpoints and the main entities with their keys. The access pattern decides the store.'],
  ['Draw the high-level design', 'Clients, entry point, services, data stores. Walk one read and one write through it end to end.'],
  ['Go deep where it is hard', 'Pick the one or two components that make this problem interesting and detail them.'],
  ['Find the bottlenecks and failures', 'What breaks first at 10× load? What happens when each component fails? State the trade-off behind each fix.'],
];

function CheatSheet() {
  return (
    <Modal title="Cheat sheet" intro="Numbers worth knowing by heart, and a sequence to follow in the interview. All figures are rough orders of magnitude." wide>
      <div className="cheat">
        <section className="cheat-wide">
          <h3>A sequence for the 45 minutes</h3>
          <ol className="framework">
            {FRAMEWORK.map(([t, d]) => (
              <li key={t}><b>{t}</b><span>{d}</span></li>
            ))}
          </ol>
        </section>
        <section>
          <h3>Latency</h3>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {LATENCY.map(([a, b, c]) => (
                  <tr key={a}><th scope="row">{a}{c && <small> ({c})</small>}</th><td>{b}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h3>Estimation shortcuts</h3>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {SIZES.map(([a, b]) => (
                  <tr key={a}><th scope="row">{a}</th><td>{b}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h3>Availability</h3>
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th scope="col">Uptime</th><th scope="col">Down per year</th><th scope="col">Down per month</th></tr></thead>
              <tbody>
                {NINES.map(([a, b, c]) => (
                  <tr key={a}><th scope="row">{a}</th><td>{b}</td><td>{c}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Components in series multiply: three tiers at 99.9% give 99.7%. Redundant copies in parallel multiply their failure rates instead.</p>
        </section>
        <section>
          <h3>Typical capacity of one node</h3>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {CAPACITY.map(([a, b]) => (
                  <tr key={a}><th scope="row">{a}</th><td>{b}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Modal>
  );
}

function IoSheet() {
  const design = useStore((s) => s.design);
  const importDesign = useStore((s) => s.importDesign);
  const json = JSON.stringify(design, null, 2);
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const tryLoad = (raw: string) => {
    try {
      const data = JSON.parse(raw) as unknown;
      if (!isDesign(data)) {
        setError('That JSON is not a design from this simulator. It needs a "nodes" list and an "edges" list.');
        return;
      }
      importDesign(data);
      useStore.getState().setSheet(null);
    } catch {
      setError('That text is not valid JSON. Paste the full contents of a saved design.');
    }
  };

  return (
    <Modal title="Save or load a design" intro="Your current design is also kept in this browser automatically.">
      <div className="io">
        <section>
          <h3>Save</h3>
          <textarea id="io-export" readOnly value={json} rows={7} aria-label="Design as JSON" onFocus={(ev) => ev.target.select()} />
          <div className="row">
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                navigator.clipboard?.writeText(json).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  },
                  () => setError('Copying was blocked. Select the text above and copy it by hand.'),
                );
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy JSON'}
            </button>
            <a className="btn" href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`} download="system-design.json">
              <Download size={14} /> Download file
            </a>
          </div>
        </section>
        <section>
          <h3>Load</h3>
          <textarea
            id="io-import"
            value={text}
            rows={5}
            placeholder="Paste a saved design here"
            aria-label="Paste a saved design"
            onChange={(ev) => {
              setText(ev.target.value);
              setError('');
            }}
          />
          <div className="row">
            <button type="button" className="btn primary" disabled={!text.trim()} onClick={() => tryLoad(text)}>
              Load pasted design
            </button>
            <label className="btn" htmlFor="io-file">
              <Upload size={14} /> Open a file
              <input
                id="io-file"
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  if (file) file.text().then(tryLoad);
                }}
              />
            </label>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </section>
      </div>
    </Modal>
  );
}

export function Sheets() {
  const sheet = useStore((s) => s.sheet);
  if (sheet === 'samples') return <SamplesSheet />;
  if (sheet === 'cheatsheet') return <CheatSheet />;
  if (sheet === 'io') return <IoSheet />;
  return null;
}
