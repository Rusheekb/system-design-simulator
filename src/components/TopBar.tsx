import {
  BookOpen, ChevronDown, FileDown, Monitor, Moon, PanelRight, Pause, Play, Redo2, RotateCcw, Sun, Undo2,
} from 'lucide-react';
import { BLANK_ID, sampleById } from '../samples';
import { useStore, type Theme } from '../store';

const SPEEDS = [1, 2, 4];
const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_LABEL: Record<Theme, string> = { system: 'Theme: match device', light: 'Theme: light', dark: 'Theme: dark' };

// Slider position 0..100 maps to 0.25×..20× on a log scale, with 1× a quarter of the way along.
const MIN = 0.25;
const MAX = 20;
const toSlider = (m: number) => (Math.log(m / MIN) / Math.log(MAX / MIN)) * 100;
const fromSlider = (v: number) => {
  const m = MIN * (MAX / MIN) ** (v / 100);
  if (m >= 10) return Math.round(m);
  if (m >= 2) return Math.round(m * 2) / 2;
  if (Math.abs(m - 1) < 0.08) return 1;
  return Math.round(m * 20) / 20;
};

export function TopBar() {
  const sampleId = useStore((s) => s.sampleId);
  const running = useStore((s) => s.running);
  const speed = useStore((s) => s.speed);
  const traffic = useStore((s) => s.trafficMult);
  const theme = useStore((s) => s.theme);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const panelOpen = useStore((s) => s.panelOpen);
  const s = useStore.getState();
  const sample = sampleById(sampleId);
  const ThemeIcon = theme === 'system' ? Monitor : theme === 'light' ? Sun : Moon;

  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--accent)" />
          <path d="M8 16L24 9M8 16l16 7" stroke="var(--accent-ink)" strokeWidth="2" />
          <circle cx="8" cy="16" r="3.2" fill="var(--accent-ink)" />
          <circle cx="24" cy="9" r="3.2" fill="var(--accent-ink)" />
          <circle cx="24" cy="23" r="3.2" fill="var(--accent-ink)" />
        </svg>
        <span className="brand-name">System design simulator</span>
      </div>

      <button type="button" className="picker" onClick={() => s.setSheet('samples')} aria-haspopup="dialog">
        <small>Architecture</small>
        <b>{sampleId === BLANK_ID ? 'Blank canvas' : (sample?.name ?? 'Custom')}</b>
        <ChevronDown size={15} />
      </button>

      <div className="controls">
        <button
          type="button"
          className={`btn icon${running ? '' : ' primary'}`}
          onClick={() => s.setRunning(!running)}
          title={running ? 'Pause (Space)' : 'Play (Space)'}
          aria-label={running ? 'Pause simulation' : 'Play simulation'}
        >
          {running ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <div className="segmented compact" role="group" aria-label="Simulation speed">
          {SPEEDS.map((v) => (
            <button key={v} type="button" className={speed === v ? 'is-on' : ''} aria-pressed={speed === v} onClick={() => s.setSpeed(v)}>
              {v}×
            </button>
          ))}
        </div>
        <label className="traffic" htmlFor="traffic">
          <span>Traffic</span>
          <input
            id="traffic"
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={toSlider(Math.min(MAX, Math.max(MIN, traffic)))}
            onChange={(ev) => s.setTraffic(fromSlider(Number(ev.target.value)))}
            onDoubleClick={() => s.setTraffic(1)}
            title="Multiplies the traffic of every client. Double-click to return to 1×."
          />
          <output htmlFor="traffic" className={traffic !== 1 ? 'is-changed' : ''}>{traffic}×</output>
        </label>
        {traffic !== 1 && (
          <button type="button" className="btn ghost small" onClick={() => s.setTraffic(1)}>
            Back to 1×
          </button>
        )}
      </div>

      <div className="actions">
        <button type="button" className="btn icon ghost" disabled={!canUndo} onClick={s.undo} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 size={16} /></button>
        <button type="button" className="btn icon ghost" disabled={!canRedo} onClick={s.redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Redo2 size={16} /></button>
        <button type="button" className="btn ghost" onClick={s.resetSample} title="Restore the original design and restart the simulation">
          <RotateCcw size={15} /> <span>Reset</span>
        </button>
        <button type="button" className="btn ghost" onClick={() => s.setSheet('io')} title="Save your design as JSON, or load one">
          <FileDown size={15} /> <span>Save / load</span>
        </button>
        <button type="button" className="btn ghost" onClick={() => s.setSheet('cheatsheet')} title="Numbers and a framework worth memorizing">
          <BookOpen size={15} /> <span>Cheat sheet</span>
        </button>
        <button type="button" className="btn icon ghost" onClick={() => s.setTheme(NEXT_THEME[theme])} title={THEME_LABEL[theme]} aria-label={THEME_LABEL[theme]}>
          <ThemeIcon size={16} />
        </button>
        <button
          type="button"
          className={`btn icon ghost panel-toggle${panelOpen ? ' is-on' : ''}`}
          onClick={() => s.setPanelOpen(!panelOpen)}
          title={panelOpen ? 'Hide the side panel' : 'Show the side panel'}
          aria-label="Toggle side panel"
        >
          <PanelRight size={16} />
        </button>
      </div>
    </header>
  );
}
