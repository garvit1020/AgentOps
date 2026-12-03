import React from 'react';
import { Bell, RotateCcw, X } from 'lucide-react';

export default function WebhookNotifier({ notification, onDismiss, onRollback }) {
  if (!notification) return null;

  return (
    <div style={{
      position: 'fixed', bottom: 24, left: 24, zIndex: 1300,
      width: 360, background: 'var(--bg-dark, #061023)',
      border: `1px solid ${notification.success ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
      borderRadius: 14, padding: '14px 16px',
      boxShadow: '0 16px 48px rgba(0,0,0,0.65)',
      animation: 'fadeIn 0.25s ease',
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Bell size={16} color={notification.success ? '#34d399' : '#fca5a5'} />
          <span style={{ fontWeight: 700, fontSize: '0.84rem' }}>
            {notification.provider || 'Slack'} Alert Dispatched ✓
          </span>
        </div>
        <button onClick={onDismiss} style={{ color: 'var(--text-muted)' }}>
          <X size={14} />
        </button>
      </div>
      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 6 }}>
        {notification.message}
      </div>
      {!notification.success && onRollback && (
        <button
          onClick={onRollback}
          style={{
            marginTop: 10, display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '6px 12px', borderRadius: 8, fontSize: '0.74rem', fontWeight: 700,
            background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(245,158,11,0.35)',
            color: '#fcd34d',
          }}
        >
          <RotateCcw size={12} /> One-Click Rollback Deployment
        </button>
      )}
    </div>
  );
}
