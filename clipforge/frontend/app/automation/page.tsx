'use client';
import { useState, useEffect } from 'react';
import { listChannels, addChannel, updateChannel, deleteChannel, checkChannelNow } from '@/lib/api';

export default function AutomationPage() {
  const [channels, setChannels] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ channel_url: '', auto_clip: true, auto_publish: false });
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    listChannels().then(d => { setChannels(d); setLoading(false); }).catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const handleAdd = async () => {
    if (!form.channel_url.trim()) return;
    setAdding(true); setError(''); setMsg('');
    try {
      const res = await addChannel(form);
      setMsg(`✅ Added: ${res.channel_name}`);
      setForm({ channel_url: '', auto_clip: true, auto_publish: false });
      load();
    } catch (e: any) { setError(e.message); }
    setAdding(false);
  };

  const handleToggle = async (id: string, field: string, val: boolean) => {
    await updateChannel(id, { [field]: val });
    setChannels(ch => ch.map(c => c.id === id ? { ...c, [field]: val } : c));
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Remove this channel from monitoring?')) return;
    await deleteChannel(id);
    setChannels(ch => ch.filter(c => c.id !== id));
  };

  const handleCheckNow = async (id: string) => {
    setChecking(id);
    try {
      const res = await checkChannelNow(id);
      setMsg(`Found ${res.new_videos_found} new video(s)`);
    } catch (e: any) { setError(e.message); }
    setChecking(null);
    load();
  };

  return (
    <div className="animate-fade-up">
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif" }}>
          🤖 Channel Automation
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 4 }}>
          Add channels to monitor 24/7 — new videos are clipped automatically every 30 minutes
        </p>
      </div>

      {/* How it works banner */}
      <div className="glass" style={{ padding: '18px 24px', marginBottom: 24, borderColor: 'rgba(99,102,241,0.3)', background: 'rgba(99,102,241,0.06)' }}>
        <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap' }}>
          {[
            { icon: '📡', label: 'Monitor', desc: 'Checks channel every 30 min' },
            { icon: '🔍', label: 'Detect', desc: 'Finds new uploads automatically' },
            { icon: '🤖', label: 'AI Clip', desc: 'Runs full AI pipeline' },
            { icon: '🚀', label: 'Publish', desc: 'Optional auto-post to YouTube' },
          ].map(step => (
            <div key={step.label} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 22 }}>{step.icon}</span>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{step.label}</div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{step.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Add Channel Form */}
      <div className="glass" style={{ padding: 24, marginBottom: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>➕ Add Channel</h2>
        <div style={{ display: 'flex', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
          <input className="input-field" style={{ flex: 1, minWidth: 280 }}
            placeholder="https://www.youtube.com/@YourChannel"
            value={form.channel_url}
            onChange={e => setForm(f => ({ ...f, channel_url: e.target.value }))}
            onKeyDown={e => e.key === 'Enter' && handleAdd()}
          />
          <button className="btn-primary" onClick={handleAdd} disabled={adding || !form.channel_url.trim()}>
            {adding ? '⏳ Adding...' : '➕ Add Channel'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 20 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={form.auto_clip} onChange={e => setForm(f => ({ ...f, auto_clip: e.target.checked }))} />
            Auto-clip new videos
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={form.auto_publish} onChange={e => setForm(f => ({ ...f, auto_publish: e.target.checked }))} />
            Auto-publish to YouTube Shorts
          </label>
        </div>
        {msg && <div style={{ marginTop: 12, color: 'var(--success)', fontSize: 13 }}>{msg}</div>}
        {error && <div style={{ marginTop: 12, color: 'var(--danger)', fontSize: 13 }}>⚠️ {error}</div>}
      </div>

      {/* Channels List */}
      <div className="glass" style={{ padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>
          📡 Monitored Channels
          <span style={{ marginLeft: 10, fontSize: 13, fontWeight: 400, color: 'var(--text-muted)' }}>
            {channels.filter(c => c.is_active).length} active
          </span>
        </h2>

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[...Array(3)].map((_, i) => <div key={i} className="skeleton" style={{ height: 70, borderRadius: 10 }} />)}
          </div>
        ) : channels.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>📡</div>
            <div style={{ fontSize: 14 }}>No channels added yet.<br />Add your YouTube channel above to start automating.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {channels.map(ch => (
              <div key={ch.id} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '16px 18px', borderRadius: 12, background: 'var(--bg-secondary)', border: '1px solid var(--border)', flexWrap: 'wrap' }}>
                {/* Status dot */}
                <div style={{ width: 10, height: 10, borderRadius: '50%', background: ch.is_active ? 'var(--success)' : 'var(--text-muted)', boxShadow: ch.is_active ? '0 0 8px var(--success)' : 'none', flexShrink: 0 }} />

                {/* Info */}
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{ch.channel_name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    {ch.clips_generated} clips · Last checked: {ch.last_checked_at ? new Date(ch.last_checked_at).toLocaleString() : 'Never'}
                  </div>
                </div>

                {/* Toggles */}
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <Toggle label="Auto-clip" checked={ch.auto_clip} onChange={v => handleToggle(ch.id, 'auto_clip', v)} />
                  <Toggle label="Auto-publish" checked={ch.auto_publish} onChange={v => handleToggle(ch.id, 'auto_publish', v)} />
                  <Toggle label="Active" checked={ch.is_active} onChange={v => handleToggle(ch.id, 'is_active', v)} color="var(--success)" />
                </div>

                {/* Actions */}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-ghost" style={{ fontSize: 12, padding: '7px 12px' }}
                    onClick={() => handleCheckNow(ch.id)} disabled={checking === ch.id}>
                    {checking === ch.id ? '⏳' : '🔍 Check Now'}
                  </button>
                  <button className="btn-danger" onClick={() => handleDelete(ch.id)} style={{ padding: '7px 10px' }}>🗑</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange, color = 'var(--accent)' }: { label: string; checked: boolean; onChange: (v: boolean) => void; color?: string }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
      <div onClick={() => onChange(!checked)} style={{
        width: 36, height: 20, borderRadius: 10, position: 'relative', cursor: 'pointer',
        background: checked ? color : 'var(--border)', transition: 'background 0.2s',
      }}>
        <div style={{
          position: 'absolute', top: 2, left: checked ? 18 : 2, width: 16, height: 16,
          borderRadius: '50%', background: 'white', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
        }} />
      </div>
      <span style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{label}</span>
    </label>
  );
}
