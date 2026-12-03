import React, { useState, useEffect } from 'react';
import { Palette } from 'lucide-react';

export const THEMES = [
  { id: 'midnight-neon',     name: 'Midnight Neon',     bg: '#020817', accent: '#3b82f6', secondary: '#06b6d4' },
  { id: 'deep-space-purple', name: 'Deep Space Purple', bg: '#0d0221', accent: '#8b5cf6', secondary: '#ec4899' },
  { id: 'solarized-dark',    name: 'Solarized Dark',    bg: '#002b36', accent: '#f59e0b', secondary: '#10b981' },
];

export function applyTheme(themeId) {
  const valid = THEMES.some(t => t.id === themeId) ? themeId : 'midnight-neon';
  document.documentElement.setAttribute('data-theme', valid);
  localStorage.setItem('agentops_theme', valid);
  return valid;
}

export default function ThemeSwitcher({ compact = false }) {
  const [theme, setTheme] = useState(() => localStorage.getItem('agentops_theme') || 'midnight-neon');

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const cycleTheme = () => {
    const idx = THEMES.findIndex(t => t.id === theme);
    const next = THEMES[(idx + 1) % THEMES.length].id;
    setTheme(next);
  };

  if (compact) {
    const current = THEMES.find(t => t.id === theme) || THEMES[0];
    return (
      <button
        onClick={cycleTheme}
        title={`Theme: ${current.name} (click to switch)`}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '6px 10px', borderRadius: 9,
          background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)',
          color: 'var(--text-secondary)', fontSize: '0.74rem', fontWeight: 600,
        }}
      >
        <Palette size={14} color={current.accent} />
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: current.accent }} />
      </button>
    );
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
      {THEMES.map(t => {
        const active = theme === t.id;
        return (
          <button
            key={t.id}
            onClick={() => setTheme(t.id)}
            style={{
              padding: 14, borderRadius: 12, textAlign: 'left',
              background: t.bg,
              border: `2px solid ${active ? t.accent : 'rgba(255,255,255,0.1)'}`,
              boxShadow: active ? `0 0 20px ${t.accent}35` : 'none',
              transition: 'all 0.25s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontWeight: 700, fontSize: '0.84rem', color: '#f1f5f9' }}>{t.name}</span>
              {active && <span style={{ fontSize: '0.65rem', color: t.accent, fontWeight: 700 }}>ACTIVE</span>}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <span style={{ width: 22, height: 8, borderRadius: 4, background: t.accent }} />
              <span style={{ width: 22, height: 8, borderRadius: 4, background: t.secondary }} />
              <span style={{ width: 22, height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.2)' }} />
            </div>
          </button>
        );
      })}
    </div>
  );
}
