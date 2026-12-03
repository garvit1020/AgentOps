import React from 'react';
import { Cloud, Server, Globe, Container, Cpu } from 'lucide-react';

export const CLOUD_PROVIDERS = [
  { id: 'kubernetes', name: 'Kubernetes', time: '~45s', tier: 'Standard', desc: 'Native K8s cluster',      color: '#3b82f6', icon: Server },
  { id: 'aws-eks',    name: 'AWS EKS',    time: '~1m 10s', tier: 'Enterprise', desc: 'Managed EKS cluster', color: '#f59e0b', icon: Cloud },
  { id: 'gcp-gke',    name: 'GCP GKE',    time: '~55s', tier: 'Autopilot', desc: 'Google Cloud GKE',     color: '#10b981', icon: Cpu },
  { id: 'vercel',     name: 'Vercel',     time: '~20s', tier: 'Edge',      desc: 'Global Edge Network',   color: '#f1f5f9', icon: Globe },
  { id: 'docker-hub', name: 'Docker Hub', time: '~30s', tier: 'Registry',  desc: 'Push OCI image',        color: '#06b6d4', icon: Container },
];

export default function CloudSelector({ value = 'kubernetes', onChange }) {
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 600, marginBottom: 8 }}>
        ☁️ Multi-Cloud Deployment Target
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        {CLOUD_PROVIDERS.map(p => {
          const active = value === p.id;
          const Icon = p.icon;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange && onChange(p.id)}
              style={{
                padding: '10px 12px', borderRadius: 10, textAlign: 'left',
                background: active ? 'rgba(59,130,246,0.14)' : 'rgba(255,255,255,0.03)',
                border: `1px solid ${active ? p.color : 'var(--border)'}`,
                boxShadow: active ? `0 0 16px ${p.color}25` : 'none',
                transition: 'all 0.2s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Icon size={14} color={p.color} />
                  <span style={{ fontWeight: 700, fontSize: '0.8rem', color: active ? '#fff' : 'var(--text-primary)' }}>
                    {p.name}
                  </span>
                </div>
                <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>{p.time}</span>
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{p.desc} · {p.tier}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
