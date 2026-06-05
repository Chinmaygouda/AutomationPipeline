'use client';
import { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { listClips, getClip, publishNow, schedulePublish, getPublishQueue, getAuthStatus } from '@/lib/api';

function PublishPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const clipParam = searchParams.get('clip');

  const [clips, setClips] = useState<any[]>([]);
  const [selectedClip, setSelectedClip] = useState<any>(null);
  const [queue, setQueue] = useState<any[]>([]);
  const [authInfo, setAuthInfo] = useState<{ authenticated: boolean; oauth_url?: string } | null>(null);

  const [form, setForm] = useState({ title: '', description: '', privacy: 'public', scheduleDate: '' });
  const [publishing, setPublishing] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    getAuthStatus().then(setAuthInfo).catch(() => {});
    listClips().then(data => {
      setClips(data);
      if (clipParam) {
        const found = data.find(c => c.id === clipParam);
        if (found) {
          setSelectedClip(found);
          setForm(f => ({ ...f, title: found.title, description: found.description || '' }));
        }
      }
    }).catch(() => {});
    getPublishQueue().then(setQueue).catch(() => {});
  }, [clipParam]);

  const handleSelectClip = (clipId: string) => {
    const found = clips.find(c => c.id === clipId);
    if (found) {
      setSelectedClip(found);
      setForm(f => ({ ...f, title: found.title, description: found.description || '' }));
      router.push(`/publish?clip=${clipId}`);
    }
  };

  const handlePublishNow = async () => {
    if (!selectedClip) return;
    setPublishing(true); setError(''); setMsg('');
    try {
      const res = await publishNow({
        clip_id: selectedClip.id,
        title: form.title,
        description: form.description,
        privacy: form.privacy,
      });
      setMsg(`🚀 Published! Video ID: ${res.video_id}`);
      getPublishQueue().then(setQueue).catch(() => {});
    } catch (e: any) {
      setError(e.message || 'Publishing failed');
    }
    setPublishing(false);
  };

  const handleSchedule = async () => {
    if (!selectedClip || !form.scheduleDate) return;
    setPublishing(true); setError(''); setMsg('');
    try {
      await schedulePublish({
        clip_id: selectedClip.id,
        title: form.title,
        scheduled_at: new Date(form.scheduleDate).toISOString(),
      });
      setMsg(`📅 Scheduled for ${new Date(form.scheduleDate).toLocaleString()}`);
      getPublishQueue().then(setQueue).catch(() => {});
    } catch (e: any) {
      setError(e.message || 'Scheduling failed');
    }
    setPublishing(false);
  };

  return (
    <div className="animate-fade-up">
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif" }}>
          🚀 Publish to YouTube
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 4 }}>
          Publish your generated clips directly to YouTube Shorts or schedule them for peak times
        </p>
      </div>

      {/* Auth Status Panel */}
      {authInfo && !authInfo.authenticated && (
        <div className="glass" style={{ padding: 20, marginBottom: 24, borderColor: 'rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.06)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: 'var(--warning)' }}>⚠️ YouTube Account Not Connected</h3>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>You need to authorize ClipForge to upload videos to your YouTube Channel.</p>
            </div>
            {authInfo.oauth_url && (
              <a href={authInfo.oauth_url} target="_blank" rel="noopener noreferrer" className="btn-primary" style={{ background: 'var(--warning)', boxShadow: 'none' }}>
                🔗 Authorize Now
              </a>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 24 }}>
        {/* Editor & Publisher */}
        <div className="glass" style={{ padding: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>🎬 Select & Edit Clip</h2>

          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Choose Clip</label>
            <select className="input-field" value={selectedClip?.id || ''} onChange={e => handleSelectClip(e.target.value)}>
              <option value="" disabled>-- Select a Clip to Publish --</option>
              {clips.map(c => (
                <option key={c.id} value={c.id}>
                  {c.title} ({(c.score || 0).toFixed(1)} ★)
                </option>
              ))}
            </select>
          </div>

          {selectedClip ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Shorts Title</label>
                <input className="input-field" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} maxLength={100} />
                <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginTop: 4, textAlign: 'right' }}>
                  {form.title.length}/100 chars (include #Shorts)
                </span>
              </div>

              <div>
                <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Description</label>
                <textarea className="input-field" rows={4} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} maxLength={5000} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Privacy</label>
                  <select className="input-field" value={form.privacy} onChange={e => setForm(f => ({ ...f, privacy: e.target.value }))}>
                    <option value="public">Public</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="private">Private</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Schedule Date (Optional)</label>
                  <input type="datetime-local" className="input-field" value={form.scheduleDate} onChange={e => setForm(f => ({ ...f, scheduleDate: e.target.value }))} />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                {form.scheduleDate ? (
                  <button className="btn-primary" onClick={handleSchedule} disabled={publishing} style={{ flex: 1, justifyContent: 'center' }}>
                    {publishing ? '⏳ Scheduling...' : '📅 Schedule Upload'}
                  </button>
                ) : (
                  <button className="btn-primary" onClick={handlePublishNow} disabled={publishing || !!(authInfo && !authInfo.authenticated)} style={{ flex: 1, justifyContent: 'center' }}>
                    {publishing ? '⏳ Uploading...' : '🚀 Publish Now'}
                  </button>
                )}
              </div>

              {msg && <div style={{ padding: 12, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)', color: 'var(--success)', borderRadius: 8, fontSize: 13 }}>{msg}</div>}
              {error && <div style={{ padding: 12, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: 'var(--danger)', borderRadius: 8, fontSize: 13 }}>⚠️ {error}</div>}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
              Select a clip from the dropdown to start styling and publishing.
            </div>
          )}
        </div>

          {/* Publishing Queue */}
          <div className="glass" style={{ padding: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>📋 Upload Queue</h2>
            {queue.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 36, marginBottom: 8 }}>📦</div>
                <div style={{ fontSize: 13 }}>Queue is empty.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {queue.map(q => (
                  <div key={q.id} style={{ padding: 12, borderRadius: 10, background: 'var(--bg-secondary)', border: '1px solid var(--border)', fontSize: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.title}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className={`badge ${q.publish_status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                        {q.publish_status}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                        {q.publish_status === 'published'
                          ? `Published: ${q.published_at ? new Date(q.published_at).toLocaleDateString() : ''}`
                          : `Scheduled: ${q.scheduled_at ? new Date(q.scheduled_at).toLocaleDateString() : ''}`
                        }
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
  );
}

export default function PublishPage() {
  return (
    <Suspense fallback={<div>Loading Publish options...</div>}>
      <PublishPageContent />
    </Suspense>
  );
}
