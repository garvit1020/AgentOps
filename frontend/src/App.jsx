import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Sidebar    from './components/Sidebar';
import Header     from './components/Header';
import AIAssistantBot from './components/AIAssistantBot';
import CommandPalette from './components/CommandPalette';
import { applyTheme } from './components/ThemeSwitcher';

const Landing         = lazy(() => import('./pages/Landing'));
const Login           = lazy(() => import('./pages/Login'));
const Register        = lazy(() => import('./pages/Register'));
const Dashboard       = lazy(() => import('./pages/Dashboard'));
const Pipeline        = lazy(() => import('./pages/Pipeline'));
const PipelineHistory = lazy(() => import('./pages/PipelineHistory'));
const Agents          = lazy(() => import('./pages/Agents'));
const Deployments     = lazy(() => import('./pages/Deployments'));
const Monitoring      = lazy(() => import('./pages/Monitoring'));
const Logs            = lazy(() => import('./pages/Logs'));
const Settings        = lazy(() => import('./pages/Settings'));
const FinOps          = lazy(() => import('./pages/FinOps'));
const TeamWorkspace   = lazy(() => import('./pages/TeamWorkspace'));

function PageLoader() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
      Loading...
    </div>
  );
}

/* ── Auth guard ── */
function ProtectedLayout({ children, onOpenCmd }) {
  const user = localStorage.getItem('agentops_user');
  const token = localStorage.getItem('agentops_token');
  if (!user || !token) return <Navigate to="/login" replace />;
  return (
    <div className="app-layout">
      <Sidebar />
      <div className="main-area">
        <Header onOpenCmd={onOpenCmd} />
        <main className="page-body">{children}</main>
      </div>
      <AIAssistantBot />
    </div>
  );
}

/* ── Public guard (redirect if already logged in) ── */
function PublicRoute({ children }) {
  const user = localStorage.getItem('agentops_user');
  const token = localStorage.getItem('agentops_token');
  if (user && token) return <Navigate to="/dashboard" replace />;
  return children;
}

export default function App() {
  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    applyTheme(localStorage.getItem('agentops_theme') || 'midnight-neon');
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <Router>
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      <Suspense fallback={<PageLoader />}>
      <Routes>
        {/* Public */}
        <Route path="/" element={<PublicRoute><Landing /></PublicRoute>} />
        <Route path="/login"    element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />

        {/* Protected */}
        <Route path="/dashboard"   element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Dashboard /></ProtectedLayout>} />
        <Route path="/pipeline"    element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Pipeline /></ProtectedLayout>} />
        <Route path="/pipeline-history" element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><PipelineHistory /></ProtectedLayout>} />
        <Route path="/agents"      element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Agents /></ProtectedLayout>} />
        <Route path="/deployments" element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Deployments /></ProtectedLayout>} />
        <Route path="/monitoring"  element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Monitoring /></ProtectedLayout>} />
        <Route path="/finops"      element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><FinOps /></ProtectedLayout>} />
        <Route path="/logs"        element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Logs /></ProtectedLayout>} />
        <Route path="/team"        element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><TeamWorkspace /></ProtectedLayout>} />
        <Route path="/settings"    element={<ProtectedLayout onOpenCmd={() => setCmdOpen(true)}><Settings /></ProtectedLayout>} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </Router>
  );
}
