import React, { useState, useEffect } from 'react';
import {
  DollarSign, TrendingDown, Cpu, CheckCircle2, Sparkles,
  Server, ArrowDownRight, Zap
} from 'lucide-react';
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  AreaChart, Area, XAxis, YAxis, CartesianGrid
} from 'recharts';
import { api } from '../services/api';

const INITIAL_DATA = {
  monthly_spend: 1840,
  projected_savings: 736,
  savings_pct: 40,
  breakdown: [
    { name: 'Compute (K8s Pods)', value: 980, color: '#3b82f6' },
    { name: 'Managed DB & Storage', value: 440, color: '#8b5cf6' },
    { name: 'Network & Ingress', value: 240, color: '#06b6d4' },
    { name: 'Egress & Registry', value: 180, color: '#f59e0b' },
  ],
  timeline: [
    { month: 'Jan', current: 1840, optimized: 1840 },
    { month: 'Feb', current: 1920, optimized: 1380 },
    { month: 'Mar', current: 2010, optimized: 1210 },
    { month: 'Apr', current: 2150, optimized: 1180 },
    { month: 'May', current: 2240, optimized: 1140 },
    { month: 'Jun', current: 2380, optimized: 1104 },
  ],
  recommendations: [
    {
      id: 'rec-1',
      workload: 'agentops-api (prod)',
      action: 'Downsize Pod CPU/RAM Requests',
      current: '4 vCPU · 8 GiB RAM (3 replicas)',
      recommended: '2 vCPU · 4 GiB RAM (HPA 2-4)',
      savings_monthly: 320,
      savings_pct: 38,
      confidence: 95,
    },
    {
      id: 'rec-2',
      workload: 'staging-worker-pool',
      action: 'Migrate to Spot / Preemptible Nodes',
      current: 'On-Demand m5.large × 4',
      recommended: 'Spot m5.large × 4 (Auto-fallback)',
      savings_monthly: 266,
      savings_pct: 62,
      confidence: 92,
    },
    {
      id: 'rec-3',
      workload: 'prometheus-storage',
      action: 'Enable Log & Metric Retention Tiering',
      current: '500 GB gp3 SSD',
      recommended: '150 GB SSD + S3 Cold Archive',
      savings_monthly: 150,
      savings_pct: 34,
      confidence: 89,
    },
  ],
};

export default function FinOps() {
  const [data, setData] = useState(INITIAL_DATA);
  const [appliedIds, setAppliedIds] = useState([]);

  useEffect(() => {
    let active = true;
    api.getFinOpsAnalysis?.().then(res => {
      if (active && res?.data?.monthly_spend) {
        setData(res.data);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const applyRecommendation = (id) => {
    if (!appliedIds.includes(id)) {
      setAppliedIds(prev => [...prev, id]);
    }
  };

  const appliedSavings = data.recommendations
    .filter(r => appliedIds.includes(r.id))
    .reduce((sum, r) => sum + r.savings_monthly, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', animation: 'fadeIn 0.4s ease' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ fontWeight: 800, fontSize: '1.5rem', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 10 }}>
            <DollarSign size={24} color="#10b981" /> FinOps AI — Cloud Cost Optimizer
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            AI analyzes Kubernetes pod utilization and recommends right-sizing to cut cloud bills up to 40%
          </p>
        </div>
        <div style={{
          padding: '8px 14px', borderRadius: 10,
          background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)',
          color: '#34d399', fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6,
        }}>
          <Sparkles size={14} /> AI Active · {appliedIds.length}/{data.recommendations.length} Optimizations Applied
        </div>
      </div>

      {/* KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        {[
          { label: 'Current Monthly Spend', value: `$${(data.monthly_spend - appliedSavings).toLocaleString()}/mo`, sub: `Base: $${data.monthly_spend}/mo`, color: '#3b82f6', icon: Server },
          { label: 'Potential AI Savings', value: `$${data.projected_savings}/mo`, sub: `Up to ${data.savings_pct}% reduction`, color: '#10b981', icon: TrendingDown },
          { label: 'Applied Savings', value: `$${appliedSavings}/mo`, sub: `$${appliedSavings * 12}/yr annualized`, color: '#06b6d4', icon: CheckCircle2 },
          { label: 'Pod Efficiency Score', value: `${Math.min(98, 64 + appliedIds.length * 11)}%`, sub: 'CPU / Memory utilization', color: '#8b5cf6', icon: Cpu },
        ].map(k => (
          <div key={k.label} className="glass-card" style={{ padding: '18px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>{k.label}</span>
              <k.icon size={16} color={k.color} />
            </div>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: 4 }}>{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 16 }}>
        {/* Pie Chart */}
        <div className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 14 }}>Cloud Spend Breakdown</h3>
          <div style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.breakdown} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={4}>
                  {data.breakdown.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ background: '#061023', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, color: '#f1f5f9' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {data.breakdown.map(b => (
              <div key={b.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-secondary)' }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: b.color }} /> {b.name}
                </span>
                <span style={{ fontWeight: 700, fontFamily: 'JetBrains Mono, monospace' }}>${b.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Savings Timeline */}
        <div className="glass-card" style={{ padding: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 14 }}>6-Month Projected Cost vs. AI Optimized</h3>
          <div style={{ height: 270 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="month" stroke="#64748b" fontSize={12} />
                <YAxis stroke="#64748b" fontSize={12} />
                <Tooltip contentStyle={{ background: '#061023', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, color: '#f1f5f9' }} />
                <Area type="monotone" dataKey="current" name="Unoptimized ($)" stroke="#ef4444" fill="rgba(239,68,68,0.15)" />
                <Area type="monotone" dataKey="optimized" name="FinOps AI ($)" stroke="#10b981" fill="rgba(16,185,129,0.22)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recommendations */}
      <div className="glass-card" style={{ padding: 20 }}>
        <h3 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 14 }}>AI Pod &amp; Resource Recommendations</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
          {data.recommendations.map(rec => {
            const applied = appliedIds.includes(rec.id);
            return (
              <div key={rec.id} style={{
                padding: 18, borderRadius: 14,
                background: applied ? 'rgba(16,185,129,0.08)' : 'rgba(255,255,255,0.03)',
                border: `1px solid ${applied ? 'rgba(16,185,129,0.35)' : 'var(--border)'}`,
                display: 'flex', flexDirection: 'column', gap: 10,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <code style={{ fontSize: '0.74rem', color: '#93c5fd', fontFamily: 'JetBrains Mono, monospace' }}>{rec.workload}</code>
                  <span style={{
                    fontSize: '0.7rem', fontWeight: 700, color: '#34d399',
                    background: 'rgba(16,185,129,0.14)', padding: '2px 8px', borderRadius: 99,
                    display: 'inline-flex', alignItems: 'center', gap: 3,
                  }}>
                    <ArrowDownRight size={12} /> -{rec.savings_pct}% (${rec.savings_monthly}/mo)
                  </span>
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{rec.action}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  <div>Current: <span style={{ color: '#fca5a5' }}>{rec.current}</span></div>
                  <div style={{ marginTop: 2 }}>Recommended: <span style={{ color: '#6ee7b7' }}>{rec.recommended}</span></div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 8 }}>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{rec.confidence}% confidence</span>
                  <button
                    onClick={() => applyRecommendation(rec.id)}
                    disabled={applied}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      padding: '7px 14px', borderRadius: 8, fontSize: '0.76rem', fontWeight: 700,
                      background: applied ? 'rgba(16,185,129,0.2)' : 'linear-gradient(135deg, #10b981, #059669)',
                      color: '#fff', cursor: applied ? 'default' : 'pointer',
                    }}
                  >
                    {applied ? <><CheckCircle2 size={13} /> Applied</> : <><Zap size={13} /> Apply</>}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
