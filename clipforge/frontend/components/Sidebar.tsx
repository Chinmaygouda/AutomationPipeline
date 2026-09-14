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
  const [workerStats, setWorkerStats] = useState<{ active: number; pending: number } | null>(null);

  useEffect(() => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

    const check = () => {
      // Check backend health
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      fetch(`${apiBase}/api/health`, { signal: controller.signal })
        .then(r => {
          clearTimeout(timeoutId);
          setStatus(r.ok ? 'ok' : 'offline');
        })
        .catch(() => {
          clearTimeout(timeoutId);
          setStatus('offline');
        });

      // Fetch live job queue stats
      fetch(`${apiBase}/api/jobs/stats`)
        .then(r => r.json())
        .then(data => {
          if (data && typeof data.active_tasks !== 'undefined') {
            setWorkerStats({
              active: data.active_tasks ?? 0,
              pending: data.pending_tasks ?? 0,
            });
          }
        })
        .catch(() => {});
    };

    check();
    const id = setInterval(check, 10000);
    return () => clearInterval(id);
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
          <div style={{
            width: 6, height: 6, borderRadius: '50%',
            background: status === 'ok' ? '#10b981' : '#ef4444',
            boxShadow: status === 'ok' ? '0 0 6px #10b981' : 'none',
            transition: 'background 0.3s',
          }} />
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

      {/* Bottom — Live Worker Status */}
      <div style={{ paddingTop: 16, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{
          padding: '10px 12px', borderRadius: 10,
          background: status === 'ok' ? 'rgba(16,185,129,0.07)' : 'rgba(239,68,68,0.07)',
          border: `1px solid ${status === 'ok' ? 'rgba(16,185,129,0.18)' : 'rgba(239,68,68,0.18)'}`,
          transition: 'all 0.3s',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{
              fontSize: 11, fontWeight: 700, letterSpacing: '0.06em',
              color: status === 'ok' ? '#34d399' : '#f87171'
            }}>
              ⚙️ WORKER
            </span>
            <span style={{
              fontSize: 9, fontWeight: 700, letterSpacing: '0.08em',
              padding: '2px 7px', borderRadius: 4,
              background: status === 'ok' ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)',
              color: status === 'ok' ? '#6ee7b7' : '#fca5a5',
            }}>
              {status === 'ok' ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>

          {workerStats !== null ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <div style={{
                textAlign: 'center', background: 'rgba(99,102,241,0.12)',
                borderRadius: 8, padding: '6px 0',
                border: '1px solid rgba(99,102,241,0.15)',
              }}>
                <div style={{
                  fontSize: 18, fontWeight: 800, color: '#818cf8',
                  fontFamily: "'Space Grotesk', sans-serif", lineHeight: 1,
                }}>
                  {workerStats.active}
                </div>
                <div style={{ fontSize: 9, color: '#64748b', marginTop: 3, letterSpacing: '0.05em' }}>ACTIVE</div>
              </div>
              <div style={{
                textAlign: 'center', background: 'rgba(245,158,11,0.10)',
                borderRadius: 8, padding: '6px 0',
                border: '1px solid rgba(245,158,11,0.15)',
              }}>
                <div style={{
                  fontSize: 18, fontWeight: 800, color: '#fbbf24',
                  fontFamily: "'Space Grotesk', sans-serif", lineHeight: 1,
                }}>
                  {workerStats.pending}
                </div>
                <div style={{ fontSize: 9, color: '#64748b', marginTop: 3, letterSpacing: '0.05em' }}>QUEUED</div>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 10, color: '#64748b', textAlign: 'center', padding: '6px 0' }}>
              Connecting to workers...
            </div>
          )}
        </div>

        <div style={{ fontSize: 11, color: '#334155', textAlign: 'center' }}>
          ClipForge v1.0 · AI Powered
        </div>
      </div>
    </aside>
  );
}
