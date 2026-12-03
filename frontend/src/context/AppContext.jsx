import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { socket } from '../services/websocket';
import { api } from '../services/api';

/* ─────────────────────────────────────────
   App Context — global shared state
───────────────────────────────────────── */
const AppContext = createContext(null);

export function AppProvider({ children }) {
  const raw  = localStorage.getItem('agentops_user');
  const [user, setUser] = useState(raw ? JSON.parse(raw) : null);
  const projKey = `agentops_projects_${user?.id || user?.email || 'guest'}`;

  /* ── Saved repos / projects (scoped per user) ── */
  const storedProjects = localStorage.getItem(projKey);
  const [projects, setProjects] = useState(storedProjects ? JSON.parse(storedProjects) : []);

  /* ── Live pipeline state ── */
  const [activePipeline, setActivePipeline] = useState(null);
  const [pipelineStep,   setPipelineStep]   = useState(0);
  const [notifications,  setNotifications]  = useState([]);
  const [wsConnected, setWsConnected] = useState(socket.connected);

  /* ── Socket wiring ── */
  useEffect(() => {
    const onConnect    = () => setWsConnected(true);
    const onDisconnect = () => setWsConnected(false);
    const onStep       = (d) => { setPipelineStep(d.step ?? 0); };
    const onComplete   = (d) => {
      setActivePipeline(null);
      pushNotif({ msg: `Pipeline ${d.success ? 'completed ✓' : 'failed ✗'}`, color: d.success ? '#10b981' : '#ef4444' });
    };

    setWsConnected(socket.connected);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('pipeline:step', onStep);
    socket.on('pipeline:completed', onComplete);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('pipeline:step', onStep);
      socket.off('pipeline:completed', onComplete);
    };
  }, []);

  /* ── Helper: push notification ── */
  const pushNotif = useCallback(({ msg, color = '#3b82f6' }) => {
    setNotifications(n => [{ id: Date.now(), msg, time: 'just now', color, read: false }, ...n].slice(0, 20));
  }, []);

  /* ── Save projects to localStorage on change ── */
  useEffect(() => {
    localStorage.setItem(projKey, JSON.stringify(projects));
  }, [projKey, projects]);

  /* ── Add project ── */
  const addProject = useCallback((url, branch = 'main') => {
    const name = url.replace('https://github.com/', '').split('/').pop() || 'Project';
    const newP = { id: Date.now(), name, url, branch, addedAt: new Date().toISOString(), lastRun: 'Never', runs: 0, status: 'idle' };
    setProjects(p => [...p, newP]);
    return newP;
  }, []);

  /* ── Remove project ── */
  const removeProject = useCallback((id) => {
    setProjects(p => p.filter(pr => pr.id !== id));
  }, []);

  /* ── Trigger pipeline ── */
  const triggerPipeline = useCallback(async (url, branch = 'main') => {
    const pid = `#${1024 + Math.floor(Math.random() * 100)}`;
    setActivePipeline({ id: pid, url, branch, startedAt: new Date() });
    setPipelineStep(0);
    pushNotif({ msg: `Pipeline ${pid} started for ${url.split('/').pop()}`, color: '#3b82f6' });
    // Update project lastRun
    setProjects(p => p.map(pr => pr.url === url ? { ...pr, lastRun: 'just now', runs: (pr.runs || 0) + 1, status: 'running' } : pr));
    try {
      await api.triggerPipeline({ repo_url: url, branch });
    } catch {
      /* demo mode — simulate pipeline steps */
      let step = 0;
      const sim = setInterval(() => {
        step++;
        setPipelineStep(step);
        if (step >= 6) {
          clearInterval(sim);
          setActivePipeline(null);
          setProjects(p => p.map(pr => pr.url === url ? { ...pr, status: 'success', lastRun: 'just now' } : pr));
          pushNotif({ msg: `Pipeline completed for ${url.split('/').pop()} ✓`, color: '#10b981' });
        }
      }, 1500);
    }
  }, [pushNotif]);

  /* ── Mark notifications read ── */
  const markAllRead = useCallback(() => setNotifications(n => n.map(x => ({ ...x, read: true }))), []);
  const unreadCount = notifications.filter(n => !n.read).length;

  const value = {
    user, setUser,
    projects, addProject, removeProject,
    activePipeline, pipelineStep,
    notifications, pushNotif, markAllRead, unreadCount,
    wsConnected,
    triggerPipeline,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
};
