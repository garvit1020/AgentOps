import React, { useState, useEffect } from 'react';
import {
  Users, UserPlus, Share2, Shield, CheckCircle2,
  Trash2, Copy, Activity
} from 'lucide-react';
import { api } from '../services/api';

const getTeamStorageKey = () => {
  try {
    const u = JSON.parse(localStorage.getItem('agentops_user') || 'null');
    const key = (u?.email || u?.id || u?.name || 'guest').toLowerCase().replace(/[^a-z0-9@._-]/g, '_');
    return `agentops_team_members_${key}`;
  } catch {
    return 'agentops_team_members_guest';
  }
};

const ROLE_COLORS = {
  Admin:     { bg: 'rgba(139,92,246,0.16)', border: 'rgba(139,92,246,0.35)', color: '#c4b5fd' },
  Developer: { bg: 'rgba(59,130,246,0.16)', border: 'rgba(59,130,246,0.35)', color: '#93c5fd' },
  Viewer:    { bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.3)', color: '#cbd5e1' },
};

export default function TeamWorkspace() {
  const storageKey = getTeamStorageKey();
  const [members, setMembers] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '[]');
    } catch {
      return [];
    }
  });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Developer');
  const [shareRunId, setShareRunId] = useState('run-1023');
  const [shareUrl, setShareUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [feed, setFeed] = useState([]);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(members));
  }, [storageKey, members]);

  useEffect(() => {
    api.getTeamMembers?.().then(res => {
      if (Array.isArray(res?.data?.members) && res.data.members.length > 0) {
        setMembers(res.data.members);
      }
    }).catch(() => {});
  }, []);

  const handleInvite = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    const name = email.split('@')[0].replace(/[^a-zA-Z0-9]/g, ' ');
    const newMember = {
      id: `m-${Date.now()}`,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      email: email.trim(),
      role,
      lastActive: 'Invited just now',
    };
    try {
      await api.inviteTeamMember({ email: email.trim(), role });
    } catch {}
    setMembers(prev => [newMember, ...prev]);
    setFeed(prev => [{ id: Date.now(), text: `Invited ${email.trim()} as ${role}`, time: 'Just now' }, ...prev]);
    setEmail('');
  };

  const updateRole = async (id, nextRole) => {
    setMembers(prev => prev.map(m => m.id === id ? { ...m, role: nextRole } : m));
    try {
      await api.updateTeamRole({ member_id: id, role: nextRole });
    } catch {}
  };

  const removeMember = (id) => {
    setMembers(prev => prev.filter(m => m.id !== id));
  };

  const generateShareLink = async () => {
    try {
      const res = await api.sharePipelineReport(shareRunId);
      if (res?.data?.share_url) {
        setShareUrl(res.data.share_url);
        return;
      }
    } catch {}
    setShareUrl(`${window.location.origin}/pipeline?report=${shareRunId}&token=${Math.random().toString(36).slice(2, 10)}`);
  };

  const copyShare = () => {
    if (!shareUrl) return;
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', animation: 'fadeIn 0.4s ease' }}>
      <div>
        <h2 style={{ fontWeight: 800, fontSize: '1.5rem', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 10 }}>
          <Users size={24} color="#60a5fa" /> Team Workspace &amp; RBAC
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
          Manage role-based access (Admin, Developer, Viewer) and generate shareable pipeline run report URLs
        </p>
      </div>

      {/* Invite & Share Row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 16 }}>
        <form onSubmit={handleInvite} className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserPlus size={16} color="#34d399" /> Invite Team Member
          </h3>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              type="email"
              required
              className="input-field"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="teammate@company.com"
              style={{ flex: 1, minWidth: 200, fontSize: '0.84rem' }}
            />
            <select
              className="input-field"
              value={role}
              onChange={e => setRole(e.target.value)}
              style={{ width: 130, fontSize: '0.84rem' }}
            >
              <option value="Admin">Admin</option>
              <option value="Developer">Developer</option>
              <option value="Viewer">Viewer</option>
            </select>
            <button type="submit" className="btn btn-primary btn-sm">Invite</button>
          </div>
        </form>

        <div className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Share2 size={16} color="#8b5cf6" /> Shareable Pipeline Report URL
          </h3>
          <div style={{ display: 'flex', gap: 10 }}>
            <select
              className="input-field"
              value={shareRunId}
              onChange={e => setShareRunId(e.target.value)}
              style={{ flex: 1, fontSize: '0.84rem' }}
            >
              <option value="run-1023">Pipeline #1023 (Success)</option>
              <option value="run-1022">Pipeline #1022 (Success)</option>
              <option value="run-1021">Pipeline #1021 (Failed)</option>
            </select>
            <button onClick={generateShareLink} className="btn btn-primary btn-sm">Generate Link</button>
          </div>
          {shareUrl && (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              <code style={{
                flex: 1, fontSize: '0.72rem', padding: '6px 10px', borderRadius: 8,
                background: '#000d1a', color: '#6ee7b7', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {shareUrl}
              </code>
              <button onClick={copyShare} style={{
                padding: '6px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.06)',
                border: '1px solid var(--border)', fontSize: '0.72rem', color: copied ? '#34d399' : '#fff',
                display: 'inline-flex', alignItems: 'center', gap: 4,
              }}>
                {copied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Members Table & Activity Feed */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 16 }}>
        <div className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={16} color="#60a5fa" /> Workspace Members ({members.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {members.length === 0 ? (
              <div style={{
                padding: '28px 16px', textAlign: 'center', borderRadius: 12,
                background: 'rgba(255,255,255,0.02)', border: '1px dashed var(--border)',
                color: 'var(--text-muted)', fontSize: '0.84rem',
              }}>
                No team members yet. Use <strong>Invite Team Member</strong> above to add your own members.
              </div>
            ) : members.map(m => {
              const rc = ROLE_COLORS[m.role] || ROLE_COLORS.Viewer;
              return (
                <div key={m.id} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '12px 14px', borderRadius: 12,
                  background: 'rgba(255,255,255,0.025)', border: '1px solid var(--border)',
                }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{m.name}</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{m.email} · {m.lastActive}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <select
                      value={m.role}
                      onChange={e => updateRole(m.id, e.target.value)}
                      style={{
                        padding: '4px 10px', borderRadius: 8, fontSize: '0.74rem', fontWeight: 700,
                        background: rc.bg, border: `1px solid ${rc.border}`, color: rc.color, outline: 'none',
                      }}
                    >
                      <option value="Admin" style={{ background: '#061023' }}>Admin</option>
                      <option value="Developer" style={{ background: '#061023' }}>Developer</option>
                      <option value="Viewer" style={{ background: '#061023' }}>Viewer</option>
                    </select>
                    <button onClick={() => removeMember(m.id)} title="Remove member" style={{ color: 'var(--text-muted)', padding: 4 }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={16} color="#06b6d4" /> Team Activity
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {feed.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                No activity yet. Actions you take will appear here.
              </div>
            ) : feed.map(item => (
              <div key={item.id} style={{ paddingBottom: 10, borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-primary)' }}>{item.text}</div>
                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>{item.time}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
