import { ChevronLeft, ChevronRight, CircleCheck, FlaskConical, Play, RotateCcw, Target } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BLANK_ID, sampleById, type Experiment, type Sample } from '../samples';
import { useStore } from '../store';

type Sub = 'brief' | 'walkthrough' | 'experiments' | 'questions';

const SUBS: { id: Sub; label: string }[] = [
  { id: 'brief', label: 'Brief' },
  { id: 'walkthrough', label: 'Walkthrough' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'questions', label: 'Questions' },
];

function Brief({ sample }: { sample: Sample }) {
  return (
    <div className="guide-body">
      <p className="lead">{sample.prompt}</p>
      <h4>Requirements</h4>
      <ul>{sample.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
      <h4>Back-of-envelope numbers</h4>
      <table className="kv">
        <tbody>
          {sample.estimates.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4>How to use this</h4>
      <ul>
        <li>The diagram is a working model. Each dot is a sampled request taking the path the numbers are computed from.</li>
        <li>Select a component to scale it, change its settings or take it down.</li>
        <li>Follow the <b>Walkthrough</b> for the reasoning, then run the <b>Experiments</b> to break the design and fix it.</li>
      </ul>
    </div>
  );
}

function Walkthrough({ sample }: { sample: Sample }) {
  const [i, setI] = useState(0);
  const setFocus = useStore((s) => s.setFocus);
  const step = sample.walkthrough[Math.min(i, sample.walkthrough.length - 1)];
  useEffect(() => {
    setFocus(step.focus);
    return () => setFocus([]);
  }, [step, setFocus]);
  return (
    <div className="guide-body">
      <ol className="steps">
        {sample.walkthrough.map((s, n) => (
          <li key={s.title}>
            <button type="button" className={n === i ? 'is-on' : ''} aria-current={n === i ? 'step' : undefined} onClick={() => setI(n)}>
              <span className="step-n">{n + 1}</span>
              <span>{s.title}</span>
            </button>
            {n === i && <p>{s.body}</p>}
          </li>
        ))}
      </ol>
      <div className="step-nav">
        <button type="button" className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>
          <ChevronLeft size={14} /> Back
        </button>
        <span className="muted small">{i + 1} of {sample.walkthrough.length}</span>
        <button type="button" className="btn primary" disabled={i >= sample.walkthrough.length - 1} onClick={() => setI(i + 1)}>
          Next <ChevronRight size={14} />
        </button>
      </div>
      <p className="muted small">The components for each step are highlighted on the canvas.</p>
    </div>
  );
}

function GoalStatus({ ex }: { ex: Experiment }) {
  const reached = useStore((s) => s.goalReached);
  if (!ex.goal) return null;
  return (
    <div className={`goal${reached ? ' is-reached' : ''}`} role="status">
      {reached ? <CircleCheck size={16} /> : <Target size={16} />}
      <div>
        <b>{reached ? 'Goal reached' : 'Goal'}</b>
        <span>{ex.goal.label}</span>
      </div>
    </div>
  );
}

function Experiments({ sample }: { sample: Sample }) {
  const active = useStore((s) => s.activeExperiment);
  const run = useStore((s) => s.runExperiment);
  const reset = useStore((s) => s.resetSample);
  return (
    <div className="guide-body">
      <p className="muted small">
        Each experiment changes the running system. Watch what breaks, read why, then try to fix it by editing the design.
      </p>
      {sample.experiments.map((ex, n) => {
        const on = active === ex.id;
        return (
          <article key={ex.id} className={`exp${on ? ' is-on' : ''}`}>
            <header>
              <span className="exp-n">{n + 1}</span>
              <h4>{ex.title}</h4>
            </header>
            <p>{ex.setup}</p>
            {on && (
              <div className="exp-detail">
                <h5>What to watch</h5>
                <p>{ex.watch}</p>
                <h5>Why it happens</h5>
                <p>{ex.why}</p>
                {ex.challenge && (
                  <>
                    <h5>Your turn</h5>
                    <p>{ex.challenge}</p>
                  </>
                )}
                <GoalStatus ex={ex} />
              </div>
            )}
            <div className="exp-actions">
              <button type="button" className={`btn${on ? '' : ' primary'}`} onClick={() => run(ex.id, ex.actions)}>
                {on ? <RotateCcw size={14} /> : <Play size={14} />} {on ? 'Run again' : 'Run experiment'}
              </button>
            </div>
          </article>
        );
      })}
      <button type="button" className="btn wide" onClick={reset}>
        <RotateCcw size={14} /> Restore the original design
      </button>
    </div>
  );
}

function Questions({ sample }: { sample: Sample }) {
  return (
    <div className="guide-body">
      <p className="muted small">Follow-up questions an interviewer is likely to ask. Answer out loud before opening each one.</p>
      {sample.questions.map((qa) => (
        <details key={qa.q} className="qa">
          <summary>{qa.q}</summary>
          <p>{qa.a}</p>
        </details>
      ))}
    </div>
  );
}

function BlankGuide() {
  const setSheet = useStore((s) => s.setSheet);
  return (
    <div className="guide">
      <header className="guide-head">
        <span className="tag">Your design</span>
        <h2>Blank canvas</h2>
        <p>Build any architecture and see how it behaves under load.</p>
      </header>
      <div className="guide-body">
        <h4>How to build</h4>
        <ol className="plain">
          <li>Add a <b>Clients</b> component. It is the source of traffic.</li>
          <li>Add the components the request passes through, in order.</li>
          <li>Hover a component and drag from one of the dots on its edge to another component to connect them. Arrows point from caller to dependency.</li>
          <li>Select a component to set its capacity, instance count and response time.</li>
          <li>Select a connection to limit it to reads or writes, or make it asynchronous.</li>
        </ol>
        <h4>How the model works</h4>
        <ul>
          <li>A <b>service</b> calls every dependency it is connected to and waits for each.</li>
          <li>A <b>load balancer</b> sends each request to one backend.</li>
          <li>A <b>cache</b> or <b>CDN</b> answers a share of reads and forwards the rest.</li>
          <li>A <b>queue</b> accepts messages at once. Its consumers pull them in the background.</li>
          <li>Past 100% of capacity a component queues requests for up to 1.5 seconds, then drops them.</li>
        </ul>
        <button type="button" className="btn primary wide" onClick={() => setSheet('samples')}>
          <FlaskConical size={14} /> Open a sample architecture
        </button>
      </div>
    </div>
  );
}

export function GuidePanel() {
  const sampleId = useStore((s) => s.sampleId);
  const active = useStore((s) => s.activeExperiment);
  const [sub, setSub] = useState<Sub>('brief');
  const sample = sampleId === BLANK_ID ? undefined : sampleById(sampleId);

  useEffect(() => {
    setSub('brief');
  }, [sampleId]);
  useEffect(() => {
    if (active) setSub('experiments');
  }, [active]);

  if (!sample) return <BlankGuide />;
  return (
    <div className="guide">
      <header className="guide-head">
        <span className="tag">{sample.level}</span>
        <h2>{sample.name}</h2>
        <p>{sample.tagline}</p>
      </header>
      <div className="subtabs" role="tablist" aria-label="Guide sections">
        {SUBS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={sub === t.id} className={sub === t.id ? 'is-on' : ''} onClick={() => setSub(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {sub === 'brief' && <Brief sample={sample} />}
      {sub === 'walkthrough' && <Walkthrough key={sample.id} sample={sample} />}
      {sub === 'experiments' && <Experiments sample={sample} />}
      {sub === 'questions' && <Questions sample={sample} />}
    </div>
  );
}
