import { Activity, BookOpen, SlidersHorizontal } from 'lucide-react';
import { useEffect } from 'react';
import { Canvas } from './components/Canvas';
import { GuidePanel } from './components/GuidePanel';
import { InsightsPanel, useInsights } from './components/InsightsPanel';
import { Inspector } from './components/Inspector';
import { MetricsBar } from './components/MetricsBar';
import { Palette } from './components/Palette';
import { Sheets } from './components/Sheets';
import { TopBar } from './components/TopBar';
import { useStore, type Tab } from './store';

const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'guide', label: 'Guide', icon: BookOpen },
  { id: 'inspect', label: 'Inspect', icon: SlidersHorizontal },
  { id: 'insights', label: 'Insights', icon: Activity },
];

function SidePanel() {
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const insights = useInsights();
  const critical = insights.filter((i) => i.severity === 'critical').length;
  const warnings = insights.filter((i) => i.severity === 'warning').length;
  return (
    <aside className="side" aria-label="Details">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>
            <t.icon size={15} />
            {t.label}
            {t.id === 'insights' && critical + warnings > 0 && (
              <span className={`count ${critical > 0 ? 'crit' : 'warn'}`}>{critical + warnings}</span>
            )}
          </button>
        ))}
      </div>
      <div className="side-scroll">
        {tab === 'guide' && <GuidePanel />}
        {tab === 'inspect' && <Inspector />}
        {tab === 'insights' && <InsightsPanel />}
      </div>
    </aside>
  );
}

export default function App() {
  const theme = useStore((s) => s.theme);
  const panelOpen = useStore((s) => s.panelOpen);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const s = useStore.getState();
      const el = ev.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
      if (ev.key === 'Escape') {
        if (s.sheet) s.setSheet(null);
        else if (!typing) s.select(null);
        return;
      }
      if (typing || s.sheet) return;
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) s.redo();
        else s.undo();
      } else if (mod && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        s.redo();
      } else if (mod && ev.key.toLowerCase() === 'd') {
        ev.preventDefault();
        s.duplicateSelection();
      } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
        if (s.selection) {
          ev.preventDefault();
          s.removeSelection();
        }
      } else if (ev.key === ' ' && el.tagName !== 'BUTTON') {
        ev.preventDefault();
        s.setRunning(!s.running);
      } else if (ev.key.toLowerCase() === 'f' && !mod) {
        s.fitView();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app${panelOpen ? '' : ' no-panel'}`}>
      <TopBar />
      <div className="main">
        <Palette />
        <div className="center">
          <Canvas />
          <MetricsBar />
        </div>
        {panelOpen && <SidePanel />}
      </div>
      <Sheets />
    </div>
  );
}
