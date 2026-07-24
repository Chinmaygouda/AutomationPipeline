'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const nav = [
  { href: '/',            icon: '⚡', label: 'Dashboard' },
  { href: '/clips',       icon: '🎬', label: 'Clips Library' },
  { href: '/analytics',   icon: '📊', label: 'Analytics' },
  { href: '/automation',  icon: '🤖', label: 'Automation' },
  { href: '/publish',     icon: '🚀', label: 'Publish' },
  { href: '/settings',    icon: '⚙️', label: 'Settings' },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [status, setStatus] = useState<'ok' | 'offline'>('offline');

  useEffect(() => {
    fetch('http://localhost:8000/api/health')
      .then(r => r.ok ? setStatus('ok') : setStatus('offline'))
      .catch(() => setStatus('offline'));
  }, []);

  return (
    <aside className="sidebar">
      {/* Logo */}
      <div style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 6px', marginBottom: 6 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 10,
            background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 18, boxShadow: '0 0 20px rgba(99,102,241,0.4)'
          }}>⚡</div>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 18, color: '#f1f5f9' }}>
            ClipForge
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px' }}>
          <div style={{ width: 6, height: 6, borderRadius: '50%', background: status === 'ok' ? '#10b981' : '#ef4444' }} />
          <span style={{ fontSize: 11, color: '#475569' }}>
            {status === 'ok' ? 'Backend online' : 'Backend offline'}
          </span>
        </div>
      </div>

      {/* Nav */}
      <nav style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {nav.map(item => (
          <Link
            key={item.href}
            href={item.href}
            className={`sidebar-link${pathname === item.href ? ' active' : ''}`}
          >
            <span style={{ fontSize: 16 }}>{item.icon}</span>
            {item.label}
          </Link>
        ))}
      </nav>

      {/* Bottom */}
      <div style={{ paddingTop: 16, borderTop: '1px solid var(--border)' }}>
        <div style={{ fontSize: 11, color: '#334155', textAlign: 'center' }}>
          ClipForge v1.0 · AI Powered
        </div>
      </div>
    </aside>
  );
}
