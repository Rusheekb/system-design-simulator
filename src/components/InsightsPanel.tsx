import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { analyze, type Insight, type Severity } from '../insights';
import { useStore } from '../store';

const ICON: Record<Severity, typeof Info> = { critical: CircleAlert, warning: TriangleAlert, info: Info };
const LABEL: Record<Severity, string> = { critical: 'Critical', warning: 'Warning', info: 'Note' };

export function useInsights(): Insight[] {
  const design = useStore((s) => s.design);
  const snap = useStore((s) => s.snap);
  const metrics = useStore((s) => s.metrics);
  return useMemo(() => analyze(design, snap, metrics), [design, snap, metrics]);
}

export function InsightsPanel() {
  const insights = useInsights();
  const select = useStore((s) => s.select);
  const setFocus = useStore((s) => s.setFocus);
  const hasNodes = useStore((s) => s.design.nodes.length > 0);

  if (!hasNodes) {
    return (
      <div className="panel-empty">
        <h3>Nothing to analyze yet</h3>
        <p>Add components to the canvas and this tab will point out bottlenecks and single points of failure.</p>
      </div>
    );
  }
  return (
    <div className="insights">
      <p className="muted small">
        A live review of the running design: what is failing, what is about to, and what an interviewer would challenge.
      </p>
      {insights.length === 0 && (
        <div className="insight sev-good">
          <CircleCheck size={17} />
          <div>
            <h4>No problems found</h4>
            <p>Every component has headroom and no single failure takes the system down. Try an experiment, or raise the traffic.</p>
          </div>
        </div>
      )}
      {insights.map((it) => {
        const Icon = ICON[it.severity];
        const body = (
          <>
            <Icon size={17} />
            <div>
              <span className="sev">{LABEL[it.severity]}</span>
              <h4>{it.title}</h4>
              <p>{it.detail}</p>
              <p className="fix"><b>Fix:</b> {it.fix}</p>
            </div>
          </>
        );
        return it.nodeId ? (
          <button
            key={it.id}
            type="button"
            className={`insight sev-${it.severity}`}
            onClick={() => {
              setFocus([]);
              select({ type: 'node', id: it.nodeId as string });
            }}
            onMouseEnter={() => setFocus([it.nodeId as string])}
            onMouseLeave={() => setFocus([])}
            title="Select this component"
          >
            {body}
          </button>
        ) : (
          <div key={it.id} className={`insight sev-${it.severity}`}>{body}</div>
        );
      })}
    </div>
  );
}
