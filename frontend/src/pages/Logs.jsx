import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import LiveTerminal from '../components/LiveTerminal';
import { api, WS_BASE_URL } from '../services/api';

const styles = {
  container: {
    padding: '24px',
    color: '#f8fafc',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '16px',
    flexWrap: 'wrap',
    gap: '16px',
  },
  titleContainer: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
  },
  title: {
    margin: 0,
    fontSize: '24px',
    fontWeight: '600',
  },
  logCount: {
    color: '#94a3b8',
    fontSize: '14px',
  },
  controls: {
    display: 'flex',
    gap: '12px',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  button: {
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: '6px',
    color: '#fff',
    padding: '8px 12px',
    fontSize: '14px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    transition: 'background 0.2s',
  },
  input: {
    background: 'rgba(0,0,0,0.2)',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: '6px',
    color: '#fff',
    padding: '8px 12px',
    fontSize: '14px',
    outline: 'none',
    minWidth: '200px',
  },
  select: {
    background: 'rgba(0,0,0,0.2)',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: '6px',
    color: '#fff',
    padding: '8px 12px',
    fontSize: '14px',
    outline: 'none',
  },
  filtersContainer: {
    display: 'flex',
    gap: '8px',
    marginBottom: '16px',
  },
  filterBtn: (active, color) => ({
    background: active ? `rgba(${color}, 0.2)` : 'transparent',
    border: `1px solid rgba(${color}, ${active ? '0.5' : '0.2'})`,
    color: `rgb(${color})`,
    borderRadius: '16px',
    padding: '4px 12px',
    fontSize: '12px',
    fontWeight: '500',
    cursor: 'pointer',
    transition: 'all 0.2s',
  }),
  terminalContainer: {
    flex: 1,
    background: '#000d1a',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: '8px',
    padding: '16px',
    overflowY: 'auto',
    fontFamily: '"JetBrains Mono", Consolas, monospace',
    fontSize: '0.72rem',
    lineHeight: '1.5',
    position: 'relative',
    minHeight: '400px',
  },
  logLine: {
    display: 'flex',
    gap: '12px',
    marginBottom: '4px',
    wordBreak: 'break-all',
  },
  timestamp: {
    color: '#64748b',
    whiteSpace: 'nowrap',
  },
  agent: {
    color: '#c4b5fd',
    whiteSpace: 'nowrap',
    minWidth: '120px',
  },
  levelInfo: { color: '#a5f3fc', whiteSpace: 'nowrap', minWidth: '50px' },
  levelWarn: { color: '#fcd34d', whiteSpace: 'nowrap', minWidth: '50px' },
  levelError: { color: '#fca5a5', whiteSpace: 'nowrap', minWidth: '50px' },
  levelDebug: { color: '#94a3b8', whiteSpace: 'nowrap', minWidth: '50px' },
  message: {
    color: '#e2e8f0',
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    color: '#64748b',
  }
};

const AGENTS = ['Orchestrator', 'Code Analysis', 'CI/CD', 'Deployment', 'Monitoring', 'System'];

const LEVEL_COLORS = {
  all: '255, 255, 255',
  info: '165, 243, 252',
  warn: '252, 211, 77',
  error: '252, 165, 165',
  debug: '148, 163, 184',
};

export default function Logs() {
  const location = useLocation();
  const [activeTab, setActiveTab] = useState(location.state?.tab === 'terminal' ? 'terminal' : 'logs');
  const [logs, setLogs] = useState([]);
  const [isPaused, setIsPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeLevel, setActiveLevel] = useState('all');
  const [activeAgent, setActiveAgent] = useState('All');
  const [loading, setLoading] = useState(true);
  const terminalRef = useRef(null);

  const loadLogs = useCallback(() => {
    setLoading(true);
    api.getLogs({ limit: 200 })
      .then(res => {
        const rows = Array.isArray(res?.data?.data) ? res.data.data : [];
        setLogs(rows);
      })
      .catch(() => setLogs([]))
      .finally(() => setLoading(false));
  }, []);

  // Load persisted logs for the authenticated user
  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  // Live streaming via authenticated WebSocket
  useEffect(() => {
    if (isPaused) return;
    let ws = null;
    try {
      const token = localStorage.getItem('agentops_token') || '';
      ws = new WebSocket(`${WS_BASE_URL}/ws?token=${encodeURIComponent(token)}`);
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.event === 'log:new' && pkt.data) {
            const d = pkt.data;
            const entry = {
              id: `${d.pipeline_id || 'live'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              timestamp: d.timestamp || new Date().toLocaleTimeString(),
              agent: d.agent || 'System',
              level: (d.level || 'info').toLowerCase(),
              message: d.message || '',
            };
            setLogs(prev => [...prev.slice(-199), entry]);
          }
        } catch {}
      };
    } catch {}
    return () => { try { ws?.close(); } catch {} };
  }, [isPaused]);

  // Auto scroll
  useEffect(() => {
    if (autoScroll && terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, autoScroll]);

  const filteredLogs = logs.filter(log => {
    if (activeLevel !== 'all' && log.level !== activeLevel) return false;
    if (activeAgent !== 'All' && log.agent !== activeAgent) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return log.message.toLowerCase().includes(q) || log.agent.toLowerCase().includes(q);
    }
    return true;
  });

  const getLevelStyle = (level) => {
    switch (level) {
      case 'info': return styles.levelInfo;
      case 'warn': return styles.levelWarn;
      case 'error': return styles.levelError;
      case 'debug': return styles.levelDebug;
      default: return styles.levelInfo;
    }
  };

  const handleExport = () => {
    const header = 'timestamp,agent,level,message\n';
    const csv = header + filteredLogs.map(l =>
      [l.timestamp, l.agent, l.level, l.message]
        .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',')
    ).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agentops-logs-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.titleContainer}>
          <h1 style={styles.title}>System Logs &amp; Shell</h1>
          <div style={{ display: 'flex', gap: 6, marginLeft: 8 }}>
            <button
              onClick={() => setActiveTab('logs')}
              style={{
                ...styles.button,
                background: activeTab === 'logs' ? 'rgba(59,130,246,0.22)' : 'rgba(255,255,255,0.05)',
                borderColor: activeTab === 'logs' ? 'rgba(59,130,246,0.5)' : 'rgba(255,255,255,0.1)',
              }}
            >
              Live Logs
            </button>
            <button
              onClick={() => setActiveTab('terminal')}
              style={{
                ...styles.button,
                background: activeTab === 'terminal' ? 'rgba(59,130,246,0.22)' : 'rgba(255,255,255,0.05)',
                borderColor: activeTab === 'terminal' ? 'rgba(59,130,246,0.5)' : 'rgba(255,255,255,0.1)',
              }}
            >
              Interactive Terminal
            </button>
          </div>
          {activeTab === 'logs' && (
            <span style={styles.logCount}>Showing {filteredLogs.length} of {logs.length} logs</span>
          )}
        </div>
        
        <div style={styles.controls}>
          <input 
            type="text" 
            placeholder="Search logs..." 
            style={styles.input}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select 
            style={styles.select} 
            value={activeAgent} 
            onChange={(e) => setActiveAgent(e.target.value)}
          >
            <option value="All">All Agents</option>
            {AGENTS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <button style={styles.button} onClick={() => setIsPaused(!isPaused)}>
            {isPaused ? '▶ Resume' : '⏸ Pause'}
          </button>
          <button style={styles.button} onClick={handleExport}>
            Export
          </button>
        </div>
      </div>

      {activeTab === 'terminal' ? (
        <LiveTerminal />
      ) : (
        <>
          <div style={styles.filtersContainer}>
            {['all', 'info', 'warn', 'error', 'debug'].map(level => (
              <button 
                key={level}
                style={styles.filterBtn(activeLevel === level, LEVEL_COLORS[level])}
                onClick={() => setActiveLevel(level)}
              >
                {level.toUpperCase()}
              </button>
            ))}
            <div style={{flex: 1}}></div>
            <button 
              style={{...styles.filterBtn(autoScroll, '255,255,255'), border: 'none'}}
              onClick={() => setAutoScroll(!autoScroll)}
            >
              {autoScroll ? '↓ Auto-scroll ON' : 'Auto-scroll OFF'}
            </button>
          </div>

          <div style={styles.terminalContainer} ref={terminalRef}>
            {loading ? (
              <div style={styles.emptyState}>
                <p>Loading your pipeline logs...</p>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div style={styles.emptyState}>
                <p>{logs.length === 0 ? 'No execution logs yet. Run a pipeline to see live logs here.' : 'No logs found matching your filters.'}</p>
              </div>
            ) : (
              filteredLogs.map(log => (
                <div key={log.id} style={styles.logLine}>
                  <span style={styles.timestamp}>[{log.timestamp}]</span>
                  <span style={styles.agent}>[{log.agent}]</span>
                  <span style={getLevelStyle(log.level)}>[{log.level.toUpperCase()}]</span>
                  <span style={styles.message}>{log.message}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
