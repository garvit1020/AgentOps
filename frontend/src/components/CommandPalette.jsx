import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, Mic, MicOff, LayoutDashboard, GitBranch, History, Cpu,
  Server, Activity, TerminalSquare, Settings, DollarSign,
  Users, Play, Sparkles, Command, ArrowRight, X
} from 'lucide-react';

const COMMANDS = [
  { id: 'nav-dashboard',   group: 'Navigation', label: 'Go to Overview Dashboard', keywords: 'dashboard home overview', path: '/dashboard',   icon: LayoutDashboard },
  { id: 'nav-pipeline',    group: 'Navigation', label: 'Go to Create Pipeline',    keywords: 'pipeline ci cd run build create', path: '/pipeline',    icon: GitBranch },
  { id: 'nav-history',     group: 'Navigation', label: 'Go to Pipeline History',   keywords: 'pipeline history saved logs rerun', path: '/pipeline-history', icon: History },
  { id: 'nav-agents',      group: 'Navigation', label: 'Go to AI Agents',          keywords: 'agents ai langgraph',      path: '/agents',      icon: Cpu },
  { id: 'nav-deployments', group: 'Navigation', label: 'Go to Deployments',        keywords: 'deployments k8s docker',   path: '/deployments', icon: Server },
  { id: 'nav-monitoring',  group: 'Navigation', label: 'Go to Monitoring',         keywords: 'monitoring metrics cpu',   path: '/monitoring',  icon: Activity },
  { id: 'nav-finops',      group: 'Navigation', label: 'Go to FinOps AI Optimizer',keywords: 'finops cost billing cloud',path: '/finops',      icon: DollarSign },
  { id: 'nav-logs',        group: 'Navigation', label: 'Go to Logs & Live Terminal',keywords: 'logs terminal xterm shell',path: '/logs',       icon: TerminalSquare },
  { id: 'nav-team',        group: 'Navigation', label: 'Go to Team & RBAC',        keywords: 'team rbac members invite', path: '/team',        icon: Users },
  { id: 'nav-settings',    group: 'Navigation', label: 'Go to Settings & Themes',  keywords: 'settings webhooks theme',  path: '/settings',    icon: Settings },
  { id: 'act-trigger',     group: 'Actions',    label: 'Trigger New AI Pipeline',  keywords: 'trigger run launch pipeline', path: '/pipeline', icon: Play },
  { id: 'act-terminal',    group: 'Actions',    label: 'Open Interactive Terminal',keywords: 'open terminal shell kubectl', path: '/logs',     icon: TerminalSquare, state: { tab: 'terminal' } },
  { id: 'act-theme',       group: 'Actions',    label: 'Switch Cyberpunk Theme',   keywords: 'theme dark purple solarized', path: '/settings', state: { tab: 'appearance' }, icon: Sparkles },
];

export default function CommandPalette({ open, onClose }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [recentIds, setRecentIds] = useState(() => {
    try { return JSON.parse(localStorage.getItem('agentops_recent_cmds') || '[]'); }
    catch { return []; }
  });
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      setVoiceError('');
      setTimeout(() => inputRef.current?.focus(), 40);
    } else if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch {}
      setListening(false);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COMMANDS;
    return COMMANDS.filter(c =>
      c.label.toLowerCase().includes(q) ||
      c.keywords.toLowerCase().includes(q) ||
      c.group.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [filtered.length]);

  const runCommand = (cmd) => {
    if (!cmd) return;
    const nextRecent = [cmd.id, ...recentIds.filter(id => id !== cmd.id)].slice(0, 4);
    setRecentIds(nextRecent);
    localStorage.setItem('agentops_recent_cmds', JSON.stringify(nextRecent));
    onClose();
    navigate(cmd.path, cmd.state ? { state: cmd.state } : undefined);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx(i => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[selectedIdx]) {
      e.preventDefault();
      runCommand(filtered[selectedIdx]);
    }
  };

  const toggleVoice = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceError('Voice control requires Chrome or Edge browser.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    setVoiceError('');
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map(r => r[0].transcript).join('');
      setQuery(transcript);
    };
    recognition.onerror = () => {
      setListening(false);
      setVoiceError('Microphone access denied or unavailable.');
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  if (!open) return null;

  const recentCmds = recentIds.map(id => COMMANDS.find(c => c.id === id)).filter(Boolean);

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1500,
        background: 'rgba(2, 8, 23, 0.72)', backdropFilter: 'blur(12px)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        paddingTop: '12vh', paddingLeft: 16, paddingRight: 16,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        style={{
          width: '100%', maxWidth: 620,
          background: 'var(--bg-dark, #061023)',
          border: '1px solid var(--border-blue, rgba(59,130,246,0.35))',
          borderRadius: 18, overflow: 'hidden',
          boxShadow: '0 28px 80px rgba(0,0,0,0.75)',
          animation: 'fadeIn 0.18s ease',
        }}
      >
        {/* Search Input */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '14px 18px', borderBottom: '1px solid var(--border)',
        }}>
          <Search size={18} color="var(--blue-light, #60a5fa)" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search pages, trigger pipelines, or speak a command..."
            style={{
              flex: 1, background: 'transparent', border: 'none', outline: 'none',
              color: 'var(--text-primary, #f1f5f9)', fontSize: '0.95rem',
            }}
          />
          <button
            onClick={toggleVoice}
            title="Voice Command (Chrome / Edge)"
            style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '6px 10px', borderRadius: 8,
              background: listening ? 'rgba(239,68,68,0.18)' : 'rgba(59,130,246,0.12)',
              border: `1px solid ${listening ? 'rgba(239,68,68,0.45)' : 'rgba(59,130,246,0.3)'}`,
              color: listening ? '#fca5a5' : '#93c5fd', fontSize: '0.72rem', fontWeight: 600,
            }}
          >
            {listening ? <MicOff size={14} /> : <Mic size={14} />}
            {listening ? 'Listening...' : 'Voice'}
          </button>
          <button onClick={onClose} style={{ color: 'var(--text-muted)', padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        {voiceError && (
          <div style={{ padding: '6px 18px', background: 'rgba(239,68,68,0.1)', color: '#fca5a5', fontSize: '0.74rem' }}>
            {voiceError}
          </div>
        )}

        {/* Recent */}
        {!query && recentCmds.length > 0 && (
          <div style={{ padding: '10px 14px 4px' }}>
            <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0 6px 6px' }}>
              Recently Used
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 4px 6px' }}>
              {recentCmds.map(cmd => (
                <button
                  key={cmd.id}
                  onClick={() => runCommand(cmd)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                    padding: '4px 10px', borderRadius: 99, fontSize: '0.72rem',
                    background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <cmd.icon size={12} color="#60a5fa" /> {cmd.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results */}
        <div style={{ maxHeight: 340, overflowY: 'auto', padding: 8 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
              No matching commands for "{query}"
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === selectedIdx;
              const Icon = cmd.icon;
              return (
                <button
                  key={cmd.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runCommand(cmd)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 12px', borderRadius: 10, textAlign: 'left',
                    background: active ? 'rgba(59,130,246,0.16)' : 'transparent',
                    border: `1px solid ${active ? 'rgba(59,130,246,0.35)' : 'transparent'}`,
                    color: active ? '#fff' : 'var(--text-secondary)',
                    transition: 'all 0.12s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon size={16} color={active ? '#60a5fa' : 'var(--text-muted)'} />
                    <span style={{ fontSize: '0.85rem', fontWeight: active ? 600 : 400 }}>{cmd.label}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{cmd.group}</span>
                    {active && <ArrowRight size={13} color="#60a5fa" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div style={{
          padding: '10px 18px', borderTop: '1px solid var(--border)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          fontSize: '0.7rem', color: 'var(--text-muted)',
        }}>
          <div style={{ display: 'flex', gap: 14 }}>
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>Esc Close</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Command size={11} /> + K
          </div>
        </div>
      </div>
    </div>
  );
}
