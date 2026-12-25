import { CATEGORY_LABEL, KINDS, KIND_ORDER, type Category } from '../catalog';
import { useStore } from '../store';
import { KIND_ICON } from './icons';

const CATEGORIES: Category[] = ['traffic', 'compute', 'data', 'messaging'];

export function Palette() {
  const addNode = useStore((s) => s.addNode);
  return (
    <aside className="palette" aria-label="Components">
      <div className="palette-head">
        <h2>Components</h2>
        <p>Drag onto the canvas, or click to add.</p>
      </div>
      <div className="palette-scroll">
        {CATEGORIES.map((cat) => (
          <section key={cat}>
            <h3>{CATEGORY_LABEL[cat]}</h3>
            {KIND_ORDER.filter((k) => KINDS[k].category === cat).map((k) => {
              const spec = KINDS[k];
              const Icon = KIND_ICON[k];
              return (
                <button
                  key={k}
                  type="button"
                  className="palette-item"
                  draggable
                  title={spec.blurb}
                  onDragStart={(ev) => {
                    ev.dataTransfer.setData('application/x-sds-kind', k);
                    ev.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addNode(k)}
                >
                  <span className="palette-icon"><Icon size={16} strokeWidth={1.9} /></span>
                  <span className="palette-text">
                    <b>{spec.name}</b>
                    <small>{spec.blurb}</small>
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </aside>
  );
}
