import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import 'xterm/css/xterm.css';
import { TerminalSquare, Wifi, WifiOff, Trash2 } from 'lucide-react';
import { WS_BASE_URL } from '../services/api';

function simulateCommand(cmd) {
  const c = cmd.trim();
  if (!c) return [];
  if (c === 'help') {
    return [
      '\x1b[36mAvailable AgentOps Shell Commands:\x1b[0m',
      '  \x1b[32mkubectl get pods\x1b[0m      List Kubernetes pods in agentops namespace',
      '  \x1b[32mkubectl logs <pod>\x1b[0m    Stream container logs',
      '  \x1b[32mdocker ps\x1b[0m             Show running containers',
      '  \x1b[32mstatus\x1b[0m                Cluster & AI agent health',
      '  \x1b[32mclear\x1b[0m                 Clear terminal screen',
    ];
  }
  if (c.startsWith('kubectl get pods')) {
    return [
      'NAME                                READY   STATUS    RESTARTS   AGE',
      'agentops-api-7f8b9c4d-x92kp         1/1     Running   0          2h',
      'agentops-frontend-6d9c5b8-m41ql     1/1     Running   0          2h',
      'prometheus-server-5b4c7d9-k88zm     1/1     Running   0          5d',
    ];
  }
  if (c.startsWith('kubectl logs')) {
    return [
      '\x1b[90m[2026-11-28T14:15:01Z]\x1b[0m INFO  Orchestrator ready (Groq llama-3.1-70b)',
      '\x1b[90m[2026-11-28T14:15:04Z]\x1b[0m INFO  Prometheus scrape /metrics 200 OK (4ms)',
      '\x1b[90m[2026-11-28T14:15:09Z]\x1b[0m INFO  K8s health probe passed',
    ];
  }
  if (c === 'docker ps') {
    return [
      'CONTAINER ID   IMAGE                        STATUS          PORTS',
      'a4f9c21d8b10   agentops-api:v2.4.1          Up 2 hours      0.0.0.0:8000->8000/tcp',
      'e81b3d02f94c   agentops-frontend:v2.4.1     Up 2 hours      0.0.0.0:5173->5173/tcp',
    ];
  }
  if (c === 'status') {
    return [
      '\x1b[32m✓\x1b[0m Kubernetes Cluster: healthy (3 nodes, 16 pods)',
      '\x1b[32m✓\x1b[0m AI Agents: 5/5 online',
      '\x1b[32m✓\x1b[0m Avg CPU: 34% | Memory: 58%',
    ];
  }
  return [`\x1b[33magentops-sh:\x1b[0m executed "${c}" (exit 0)`];
}

export default function LiveTerminal() {
  const containerRef = useRef(null);
  const termRef = useRef(null);
  const wsRef = useRef(null);
  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: '"JetBrains Mono", Consolas, monospace',
      theme: {
        background: '#000d1a',
        foreground: '#e2e8f0',
        cursor: '#60a5fa',
        selectionBackground: 'rgba(59,130,246,0.3)',
        green: '#34d399',
        cyan: '#67e8f9',
        yellow: '#fcd34d',
        red: '#fca5a5',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();
    termRef.current = term;

    const prompt = () => term.write('\r\n\x1b[36magentops@k8s-prod\x1b[0m:\x1b[34m~\x1b[0m$ ');

    term.writeln('\x1b[1;34m╔══════════════════════════════════════════════════════╗\x1b[0m');
    term.writeln('\x1b[1;34m║  AgentOps Interactive Live Terminal (Xterm.js)       ║\x1b[0m');
    term.writeln('\x1b[1;34m╚══════════════════════════════════════════════════════╝\x1b[0m');
    term.writeln('Type \x1b[32mhelp\x1b[0m for commands (`kubectl get pods`, `docker ps`, `status`).');

    // Attempt WebSocket connection
    let ws;
    try {
      ws = new WebSocket(`${WS_BASE_URL}/ws/terminal`);
      ws.onopen = () => {
        setWsConnected(true);
        term.writeln('\x1b[32m● Connected to backend terminal stream (/ws/terminal)\x1b[0m');
        prompt();
      };
      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          if (data.output) {
            data.output.split('\n').forEach(line => term.writeln(line));
          }
        } catch {
          term.writeln(evt.data);
        }
        prompt();
      };
      ws.onerror = () => setWsConnected(false);
      ws.onclose = () => setWsConnected(false);
      wsRef.current = ws;
    } catch {
      setWsConnected(false);
    }

    if (!ws || ws.readyState > 1) {
      prompt();
    }

    let buffer = '';
    term.onData((data) => {
      if (data === '\r') {
        term.writeln('');
        const cmd = buffer.trim();
        buffer = '';
        if (cmd === 'clear') {
          term.clear();
          prompt();
          return;
        }
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ command: cmd }));
        } else {
          const lines = simulateCommand(cmd);
          lines.forEach(l => term.writeln(l));
          prompt();
        }
      } else if (data === '\u007F') {
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
          term.write('\b \b');
        }
      } else if (data >= ' ' || data === '\t') {
        buffer += data;
        term.write(data);
      }
    });

    const handleResize = () => {
      try { fitAddon.fit(); } catch {}
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      try { ws?.close(); } catch {}
      term.dispose();
    };
  }, []);

  const clearTerminal = () => {
    if (termRef.current) {
      termRef.current.clear();
      termRef.current.write('\x1b[36magentops@k8s-prod\x1b[0m:\x1b[34m~\x1b[0m$ ');
    }
  };

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100%', minHeight: 460,
      background: '#000d1a', borderRadius: 12,
      border: '1px solid var(--border)', overflow: 'hidden',
    }}>
      <div style={{
        padding: '10px 16px', background: 'rgba(255,255,255,0.03)',
        borderBottom: '1px solid var(--border)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <TerminalSquare size={16} color="#60a5fa" />
          <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>Interactive Container Shell</span>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            fontSize: '0.68rem', padding: '2px 8px', borderRadius: 99,
            background: wsConnected ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)',
            color: wsConnected ? '#34d399' : '#fcd34d',
          }}>
            {wsConnected ? <Wifi size={11} /> : <WifiOff size={11} />}
            {wsConnected ? 'Live WS' : 'Local Sim'}
          </span>
        </div>
        <button onClick={clearTerminal} style={{
          display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.72rem',
          padding: '4px 10px', borderRadius: 6,
          background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)',
          color: 'var(--text-secondary)',
        }}>
          <Trash2 size={12} /> Clear
        </button>
      </div>
      <div ref={containerRef} style={{ flex: 1, padding: '10px 12px', minHeight: 400 }} />
    </div>
  );
}
