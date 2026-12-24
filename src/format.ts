/** 1234 -> "1.2k", 24000 -> "24k", 1500000 -> "1.5M". */
export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  const a = Math.abs(v);
  if (a >= 1e6) return `${trim(v / 1e6, a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${trim(v / 1e3, 0)}k`;
  if (a >= 1e3) return `${trim(v / 1e3, 1)}k`;
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return trim(v, 0);
  if (a === 0) return '0';
  return trim(v, 1);
}

const trim = (v: number, digits: number) => {
  const s = v.toFixed(digits);
  return s.includes('.') ? s.replace(/\.0+$/, '') : s;
};

export function fmtMs(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 10_000) return `${(v / 1000).toFixed(0)} s`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)} s`;
  if (v >= 10) return `${v.toFixed(0)} ms`;
  if (v >= 1) return `${trim(v, 1)} ms`;
  return '<1 ms';
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const p = v * 100;
  if (p >= 99.95) return '100%';
  if (p > 0 && p < 0.05) return '<0.1%';
  return `${p.toFixed(p >= 10 && digits > 0 ? digits : digits)}%`;
}

export function fmtLag(sec: number): string {
  if (!Number.isFinite(sec)) return 'stalled';
  if (sec >= 3600) return `${(sec / 3600).toFixed(1)} h`;
  if (sec >= 90) return `${(sec / 60).toFixed(0)} min`;
  if (sec >= 10) return `${sec.toFixed(0)} s`;
  return `${sec.toFixed(1)} s`;
}

export function fmtMoney(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `$${(v / 1e3).toFixed(0)}k`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}
