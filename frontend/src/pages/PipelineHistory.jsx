import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  History, Search, RefreshCw, Play, Trash2, Eye, Terminal,
  Github, GitBranch, Clock, CheckCircle2, XCircle, Loader2,
  Circle, ExternalLink, ChevronLeft, ChevronRight, X, Plus,
  Server, Shield, Layers, Calendar, AlertTriangle
} from 'lucide-react';
import { api } from '../services/api';

const PAGE_SIZE = 10;

const STAGE_META = [
  { key: 'code_analysis', label: 'Code Analysis', icon: '🔍' },
  { key: 'cicd',          label: 'CI/CD Build & Tests', icon: '⚡' },
  { key: 'deployment',    label: 'Docker + K8s Deploy', icon: '🐳' },
  { key: 'monitoring',    label: 'Monitoring & Health', icon: '📊' },
];

function normalizeStatus(raw) {
  const s = (raw || 'pending').toLowerCase();
  if (s === 'completed' || s === 'success') return 'success';
  if (s === 'failed') return 'failed';
  if (s === 'running') return 'running';
  return 'pending';
}

function statusBadgeConfig(raw) {
  const s = normalizeStatus(raw);
  return {
    success: { label: 'Success', cls: 'badge-green', dot: 'success', color: '#34d399' },
    failed:  { label: 'Failed',  cls: 'badge-red',   dot: 'error',   color: '#fca5a5' },
    running: { label: 'Running', cls: 'badge-blue',  dot: 'running', color: '#60a5fa' },
    pending: { label: 'Pending', cls: 'badge-gray',  dot: 'idle',    color: 'var(--text-muted)' },
  }[s];
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString();
}

function formatDuration(startedAt, completedAt) {
  if (!startedAt || !completedAt) return '—';
  const sec = Math.max(0, Math.round((new Date(completedAt) - new Date(startedAt)) / 1000));
  if (!Number.isFinite(sec)) return '—';
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function cleanRepoName(row) {
  if (row.repo_name) return row.repo_name;
  return (row.repo_url || '')
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '') || 'unknown/repo';
}

/* ─── Detail Modal ────────────────────────────────────────────────────────── */
function PipelineDetailModal({ run, initialTab = 'overview', onClose, onRerun, onRefresh, rerunningId, refreshingId }) {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => { setTab(initialTab); }, [initialTab, run?.pipeline_id]);

  if (!run) return null;

  const badge = statusBadgeConfig(run.status);
  const repoName = cleanRepoName(run);
  const pipeLabel = run.pipeline_number ? `Pipeline #${run.pipeline_number}` : `Pipeline #${(run.pipeline_id || '').slice(0, 6)}`;
  const steps = run.steps || {};
  const logs = Array.isArray(run.logs) ? run.logs : [];
  const result = run.result || {};
  const lastExecDate = run.completed_at || run.started_at;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1200,
        background: 'rgba(2, 8, 23, 0.78)', backdropFilter: 'blur(10px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 860, maxHeight: '88vh',
          background: '#061023', border: '1px solid rgba(59,130,246,0.3)',
          borderRadius: 18, display: 'flex', flexDirection: 'column',
          overflow: 'hidden', boxShadow: '0 24px 80px rgba(0,0,0,0.75)',
          animation: 'fadeIn 0.2s ease',
        }}
      >
        {/* Modal Header */}
        <div style={{
          padding: '18px 22px', borderBottom: '1px solid var(--border)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12,
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 800, fontSize: '1.05rem', color: '#93c5fd' }}>
                {pipeLabel}
              </span>
              <span style={{ fontWeight: 700, fontSize: '0.95rem' }}>{repoName}</span>
              <span className={`badge ${badge.cls}`} style={{ fontSize: '0.7rem' }}>
                <div className={`status-dot ${badge.dot}`} style={{ width: 6, height: 6 }} />
                {badge.label}
              </span>
            </div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <span><GitBranch size={11} style={{ display: 'inline', marginRight: 4 }} />{run.branch || 'main'}</span>
              <span><Server size={11} style={{ display: 'inline', marginRight: 4 }} />{run.deploy_target || 'kubernetes'}</span>
              <span><Clock size={11} style={{ display: 'inline', marginRight: 4 }} />Duration: {formatDuration(run.started_at, run.completed_at)}</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              onClick={() => onRefresh(run.pipeline_id)}
              disabled={refreshingId === run.pipeline_id}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '0.75rem' }}
            >
              <RefreshCw size={13} style={{ animation: refreshingId === run.pipeline_id ? 'rotate 1s linear infinite' : 'none' }} />
              Refresh
            </button>
            <button
              onClick={() => onRerun(run)}
              disabled={rerunningId === run.pipeline_id}
              className="btn btn-primary btn-sm"
              style={{ fontSize: '0.75rem' }}
            >
              <Play size={13} />
              {rerunningId === run.pipeline_id ? 'Starting...' : 'Run Again'}
            </button>
            <button onClick={onClose} style={{ color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', padding: 6 }}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 6, padding: '10px 22px', borderBottom: '1px solid var(--border)', background: 'rgba(255,255,255,0.02)' }}>
          {[
            { id: 'overview', label: 'Configuration & Summary' },
            { id: 'stages',   label: 'Stages & Execution' },
            { id: 'logs',     label: `Execution Logs (${logs.length})` },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: '6px 14px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
                background: tab === t.id ? 'rgba(59,130,246,0.18)' : 'transparent',
                border: `1px solid ${tab === t.id ? 'rgba(59,130,246,0.4)' : 'transparent'}`,
                color: tab === t.id ? '#93c5fd' : 'var(--text-muted)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Modal Body */}
        <div style={{ padding: 22, overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {tab === 'overview' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {[
                  { label: 'Pipeline Number', val: run.pipeline_number ? `#${run.pipeline_number}` : '—' },
                  { label: 'Pipeline ID', val: run.pipeline_id },
                  { label: 'GitHub Repository', val: repoName },
                  { label: 'Branch', val: run.branch || 'main' },
                  { label: 'Deploy Target', val: run.deploy_target || 'kubernetes' },
                  { label: 'Created At', val: formatDateTime(run.started_at) },
                  { label: 'Last Execution Date', val: formatDateTime(lastExecDate) },
                  { label: 'Last Execution Status', val: badge.label },
                ].map(item => (
                  <div key={item.label} style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 4 }}>{item.label}</div>
                    <div style={{ fontSize: '0.8rem', fontFamily: 'JetBrains Mono, monospace', color: 'var(--text-primary)', wordBreak: 'break-all' }}>
                      {item.val}
                    </div>
                  </div>
                ))}
              </div>

              {run.repo_url && (
                <div style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    <Github size={15} />
                    <span style={{ fontFamily: 'JetBrains Mono, monospace' }}>{run.repo_url}</span>
                  </div>
                  <a href={run.repo_url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm" style={{ fontSize: '0.72rem', textDecoration: 'none' }}>
                    Open on GitHub <ExternalLink size={12} />
                  </a>
                </div>
              )}

              {result && Object.keys(result).length > 0 && (
                <div style={{ padding: '16px', borderRadius: 12, background: 'rgba(16,185,129,0.05)', border: '1px solid rgba(16,185,129,0.2)' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: 10, color: '#34d399' }}>Execution Output & Metadata</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: result.summary ? 12 : 0 }}>
                    {result.code_score !== undefined && (
                      <div><span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Code Score</span><div style={{ fontWeight: 700 }}>{result.code_score}/100</div></div>
                    )}
                    {result.tests && (
                      <div><span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Tests</span><div style={{ fontWeight: 700 }}>{result.tests}</div></div>
                    )}
                    {result.image && (
                      <div><span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Docker Image</span><div style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.75rem' }}>{result.image}</div></div>
                    )}
                    {result.pods && (
                      <div><span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>K8s Pods</span><div style={{ fontWeight: 700 }}>{result.pods}</div></div>
                    )}
                  </div>
                  {result.summary && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6, padding: '10px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.25)' }}>
                      {result.summary}
                    </div>
                  )}
                  {result.endpoint && (
                    <div style={{ marginTop: 10, fontSize: '0.76rem' }}>
                      Endpoint:{' '}
                      <a href={result.endpoint} target="_blank" rel="noreferrer" style={{ color: '#60a5fa', fontFamily: 'JetBrains Mono, monospace' }}>
                        {result.endpoint}
                      </a>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'stages' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {STAGE_META.map(stage => {
                const st = (steps[stage.key] || 'idle').toLowerCase();
                const cfg = {
                  success: { color: '#10b981', icon: <CheckCircle2 size={16} color="#10b981" />, badge: 'badge-green' },
                  failed:  { color: '#ef4444', icon: <XCircle size={16} color="#ef4444" />, badge: 'badge-red' },
                  running: { color: '#3b82f6', icon: <Loader2 size={16} color="#3b82f6" style={{ animation: 'rotate 1s linear infinite' }} />, badge: 'badge-blue' },
                  idle:    { color: 'var(--text-muted)', icon: <Circle size={16} color="var(--text-muted)" />, badge: 'badge-gray' },
                }[st] || { color: 'var(--text-muted)', icon: <Circle size={16} />, badge: 'badge-gray' };

                return (
                  <div key={stage.key} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '14px 16px', borderRadius: 12,
                    background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      {cfg.icon}
                      <span style={{ fontSize: '1rem' }}>{stage.icon}</span>
                      <span style={{ fontWeight: 600, fontSize: '0.88rem', color: cfg.color }}>{stage.label}</span>
                    </div>
                    <span className={`badge ${cfg.badge}`} style={{ fontSize: '0.7rem', textTransform: 'capitalize' }}>
                      {st}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'logs' && (
            <div style={{
              background: '#000d1a', border: '1px solid var(--border)', borderRadius: 12,
              padding: 14, fontFamily: 'JetBrains Mono, monospace', fontSize: '0.74rem',
              lineHeight: 1.8, minHeight: 260, maxHeight: 420, overflowY: 'auto',
            }}>
              {logs.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '48px 16px' }}>
                  No execution logs recorded for this pipeline run.
                </div>
              ) : (
                logs.map((l, idx) => {
                  const lvl = (l.level || 'INFO').toUpperCase();
                  const color = lvl === 'ERROR' ? '#fca5a5' : lvl === 'WARN' ? '#fcd34d' : '#a5f3fc';
                  return (
                    <div key={idx} style={{ color, wordBreak: 'break-word' }}>
                      <span style={{ color: '#475569' }}>[{l.timestamp || '—'}]</span>{' '}
                      <span style={{ color: '#34d399' }}>[{l.agent || 'System'}]</span>{' '}
                      <span>{l.message}</span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Main Page ───────────────────────────────────────────────────────────── */
export default function PipelineHistory() {
  const navigate = useNavigate();

  const [runs, setRuns] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [page, setPage] = useState(0);

  const [detailRun, setDetailRun] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [rerunningId, setRerunningId] = useState(null);
  const [refreshingId, setRefreshingId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getPipelineHistory({
        search: debouncedSearch || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        date: dateFilter !== 'all' ? dateFilter : undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      const rows = Array.isArray(res?.data?.data) ? res.data.data : [];
      setRuns(rows);
      setTotal(typeof res?.data?.total === 'number' ? res.data.total : rows.length);
    } catch (err) {
      setRuns([]);
      setTotal(0);
      setError(err?.response?.data?.detail || err?.response?.data?.error || 'Failed to load pipeline history.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, dateFilter, page]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const handleOpenDetail = async (run, tab = 'overview') => {
    setDetailRun(run);
    setDetailTab(tab);
    try {
      const res = await api.getPipeline(run.pipeline_id);
      if (res?.data) {
        setDetailRun(res.data);
      }
    } catch { /* keep row snapshot if refresh fails */ }
  };

  const handleRefreshRow = async (pipelineId) => {
    setRefreshingId(pipelineId);
    try {
      const res = await api.getPipeline(pipelineId);
      const updated = res?.data;
      if (updated) {
        setRuns(prev => prev.map(r => r.pipeline_id === pipelineId ? { ...r, ...updated } : r));
        if (detailRun?.pipeline_id === pipelineId) setDetailRun(prev => ({ ...prev, ...updated }));
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to refresh pipeline status.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleRerun = async (run) => {
    setRerunningId(run.pipeline_id);
    try {
      await api.rerunPipeline(run.pipeline_id);
      setDetailRun(null);
      navigate('/pipeline');
    } catch (err) {
      setError(err?.response?.data?.detail || err?.response?.data?.error || 'Failed to rerun pipeline.');
    } finally {
      setRerunningId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deletePipeline(deleteTarget.pipeline_id);
      if (detailRun?.pipeline_id === deleteTarget.pipeline_id) setDetailRun(null);
      setDeleteTarget(null);
      await fetchHistory();
    } catch (err) {
      setError(err?.response?.data?.detail || err?.response?.data?.error || 'Failed to delete pipeline.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(debouncedSearch) || statusFilter !== 'all' || dateFilter !== 'all';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', animation: 'fadeIn 0.4s ease' }}>

      {/* Header Banner */}
      <div style={{
        padding: '22px 24px',
        background: 'linear-gradient(135deg, rgba(59,130,246,0.08), rgba(139,92,246,0.06))',
        border: '1px solid rgba(59,130,246,0.2)', borderRadius: 16,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14,
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <History size={20} color="#60a5fa" />
            <h2 style={{ fontWeight: 800, fontSize: '1.15rem' }}>Pipeline History · My Saved Pipelines</h2>
          </div>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            View all pipelines saved to your account, inspect execution logs &amp; statuses, or rerun with saved configuration.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={fetchHistory} className="btn btn-secondary btn-sm" disabled={loading}>
            <RefreshCw size={14} style={{ animation: loading ? 'rotate 1s linear infinite' : 'none' }} /> Refresh
          </button>
          <button onClick={() => navigate('/pipeline')} className="btn btn-primary btn-sm">
            <Plus size={14} /> Create Pipeline
          </button>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flex: 1, minWidth: 240 }}>
          <div className="input-with-icon" style={{ flex: 1, maxWidth: 360 }}>
            <Search size={15} className="input-icon" />
            <input
              className="input-field"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by pipeline #, name, or repo..."
              style={{ fontSize: '0.82rem' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Calendar size={14} color="var(--text-muted)" />
            <select
              className="input-field"
              value={dateFilter}
              onChange={e => { setDateFilter(e.target.value); setPage(0); }}
              style={{ fontSize: '0.8rem', padding: '8px 12px', width: 'auto' }}
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
          </div>
        </div>

        {/* Status pills */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { id: 'all',     label: 'All' },
            { id: 'success', label: 'Success' },
            { id: 'failed',  label: 'Failed' },
            { id: 'running', label: 'Running' },
            { id: 'pending', label: 'Pending' },
          ].map(s => (
            <button
              key={s.id}
              onClick={() => { setStatusFilter(s.id); setPage(0); }}
              style={{
                padding: '6px 14px', borderRadius: 99, fontSize: '0.76rem', fontWeight: 600, cursor: 'pointer',
                background: statusFilter === s.id ? 'rgba(59,130,246,0.18)' : 'rgba(255,255,255,0.04)',
                border: `1px solid ${statusFilter === s.id ? 'rgba(59,130,246,0.45)' : 'var(--border)'}`,
                color: statusFilter === s.id ? '#93c5fd' : 'var(--text-secondary)',
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div style={{
          padding: '12px 16px', borderRadius: 10,
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          color: '#fca5a5', fontSize: '0.82rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <span>⚠️ {error}</span>
          <button onClick={fetchHistory} className="btn btn-secondary btn-sm" style={{ fontSize: '0.72rem' }}>Retry</button>
        </div>
      )}

      {/* Pipelines Table */}
      <div className="glass-card" style={{ padding: '18px 22px', overflowX: 'auto' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <Loader2 size={24} color="#3b82f6" style={{ animation: 'rotate 1s linear infinite' }} />
            <span style={{ fontSize: '0.85rem' }}>Loading your saved pipelines...</span>
          </div>
        ) : runs.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--text-muted)' }}>
            <History size={34} color="var(--text-muted)" style={{ marginBottom: 10, opacity: 0.6 }} />
            <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)', marginBottom: 6 }}>
              {hasFilters ? 'No pipelines match your filters' : 'No saved pipelines yet'}
            </div>
            <div style={{ fontSize: '0.82rem', marginBottom: 18 }}>
              {hasFilters
                ? 'Try clearing your search or changing the status/date filter.'
                : 'Create your first pipeline from a GitHub repository to see it saved here permanently.'}
            </div>
            {hasFilters ? (
              <button
                onClick={() => { setSearch(''); setStatusFilter('all'); setDateFilter('all'); setPage(0); }}
                className="btn btn-secondary btn-sm"
              >
                Clear Filters
              </button>
            ) : (
              <button onClick={() => navigate('/pipeline')} className="btn btn-primary btn-sm">
                <Plus size={14} /> Create Your First Pipeline
              </button>
            )}
          </div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Pipeline</th>
                  <th>Repository</th>
                  <th>Branch</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Last Execution</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => {
                  const badge = statusBadgeConfig(run.status);
                  const repoName = cleanRepoName(run);
                  const numLabel = run.pipeline_number ? `#${run.pipeline_number}` : `#${(run.pipeline_id || '').slice(0, 6)}`;
                  const pipeName = `Pipeline ${numLabel} · ${repoName}`;
                  const lastExec = run.completed_at || run.started_at;

                  return (
                    <tr key={run.pipeline_id}>
                      <td>
                        <div style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: '0.82rem', color: '#93c5fd' }}>
                          {numLabel}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          {pipeName}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', fontWeight: 600 }}>
                          <Github size={13} color="var(--text-muted)" />
                          <span>{repoName}</span>
                        </div>
                        {run.repo_url && (
                          <a
                            href={run.repo_url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: '0.68rem', color: '#60a5fa', textDecoration: 'none', fontFamily: 'JetBrains Mono, monospace' }}
                          >
                            {run.repo_url}
                          </a>
                        )}
                      </td>
                      <td>
                        <span className="badge badge-gray" style={{ fontSize: '0.7rem' }}>
                          <GitBranch size={10} /> {run.branch || 'main'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${badge.cls}`} style={{ fontSize: '0.72rem' }}>
                          <div className={`status-dot ${badge.dot}`} style={{ width: 5, height: 5 }} />
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                        {formatDateTime(run.started_at)}
                      </td>
                      <td>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                          {formatDateTime(lastExec)}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: badge.color, marginTop: 2 }}>
                          {badge.label} · {formatDuration(run.started_at, run.completed_at)}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <button
                            onClick={() => handleOpenDetail(run, 'overview')}
                            title="View Details"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '5px 10px', fontSize: '0.72rem' }}
                          >
                            <Eye size={12} /> View Details
                          </button>
                          <button
                            onClick={() => handleOpenDetail(run, 'logs')}
                            title="View Execution Logs"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '5px 10px', fontSize: '0.72rem' }}
                          >
                            <Terminal size={12} /> Logs
                          </button>
                          <button
                            onClick={() => handleRerun(run)}
                            disabled={rerunningId === run.pipeline_id}
                            title="Run Again"
                            className="btn btn-primary btn-sm"
                            style={{ padding: '5px 10px', fontSize: '0.72rem' }}
                          >
                            <Play size={12} /> {rerunningId === run.pipeline_id ? '...' : 'Rerun'}
                          </button>
                          <button
                            onClick={() => handleRefreshRow(run.pipeline_id)}
                            disabled={refreshingId === run.pipeline_id}
                            title="Refresh Status"
                            className="btn btn-secondary btn-sm"
                            style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                          >
                            <RefreshCw size={12} style={{ animation: refreshingId === run.pipeline_id ? 'rotate 1s linear infinite' : 'none' }} />
                          </button>
                          <button
                            onClick={() => setDeleteTarget(run)}
                            title="Delete Pipeline"
                            style={{
                              padding: '5px 8px', borderRadius: 8, cursor: 'pointer',
                              background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)',
                              color: '#fca5a5', display: 'inline-flex', alignItems: 'center',
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Pagination */}
            <div style={{
              marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10,
              fontSize: '0.78rem', color: 'var(--text-muted)',
            }}>
              <div>
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total} saved pipelines
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={() => setPage(p => Math.max(0, p - 1))}
                  disabled={page === 0}
                  className="btn btn-secondary btn-sm"
                  style={{ padding: '5px 10px', fontSize: '0.74rem' }}
                >
                  <ChevronLeft size={14} /> Previous
                </button>
                <span style={{ fontFamily: 'JetBrains Mono, monospace' }}>
                  Page {page + 1} / {totalPages}
                </span>
                <button
                  onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
                  disabled={page + 1 >= totalPages}
                  className="btn btn-secondary btn-sm"
                  style={{ padding: '5px 10px', fontSize: '0.74rem' }}
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Details Modal */}
      {detailRun && (
        <PipelineDetailModal
          run={detailRun}
          initialTab={detailTab}
          onClose={() => setDetailRun(null)}
          onRerun={handleRerun}
          onRefresh={handleRefreshRow}
          rerunningId={rerunningId}
          refreshingId={refreshingId}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          onClick={() => !deleting && setDeleteTarget(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 1300,
            background: 'rgba(2, 8, 23, 0.75)', backdropFilter: 'blur(8px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: 420, background: '#061023', border: '1px solid rgba(239,68,68,0.35)',
              borderRadius: 16, padding: 26, animation: 'fadeIn 0.2s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, color: '#fca5a5' }}>
              <AlertTriangle size={20} />
              <h3 style={{ fontWeight: 800, fontSize: '1rem' }}>Delete Pipeline?</h3>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 20 }}>
              Are you sure you want to permanently delete{' '}
              <strong style={{ color: '#fff' }}>
                {deleteTarget.pipeline_number ? `Pipeline #${deleteTarget.pipeline_number}` : deleteTarget.pipeline_id}
              </strong>{' '}
              ({cleanRepoName(deleteTarget)})? This action cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setDeleteTarget(null)} disabled={deleting} className="btn btn-secondary btn-sm">
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                style={{
                  padding: '8px 16px', borderRadius: 9, cursor: 'pointer', fontWeight: 700, fontSize: '0.8rem',
                  background: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.45)', color: '#fca5a5',
                }}
              >
                {deleting ? 'Deleting...' : 'Delete Pipeline'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
