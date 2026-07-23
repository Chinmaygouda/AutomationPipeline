'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { getStats, submitYouTubeUrl, uploadVideoFile, listJobs, getJob, cancelJob } from '@/lib/api';

interface Stats { total_videos: number; total_clips: number; published_clips: number; active_channels: number; }
interface Job {
  id: string; status: string; progress: number; current_step: string | null;
  source_url: string | null; source_title: string | null;
  error_message: string | null; created_at: string | null; updated_at: string | null;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

const STAT_CARDS = [
  { key: 'total_videos',    label: 'Videos Processed', icon: '🎥', color: '#6366f1' },
  { key: 'total_clips',     label: 'Clips Generated',  icon: '✂️', color: '#8b5cf6' },
  { key: 'published_clips', label: 'Published Shorts', icon: '🚀', color: '#10b981' },
  { key: 'active_channels', label: 'Auto Channels',    icon: '📡', color: '#f59e0b' },
];

const PIPELINE_STEPS = [
  { key: 'pending',      label: 'Queued',             icon: '⏳' },
  { key: 'downloading',  label: 'Downloading video',  icon: '⬇️' },
  { key: 'transcribing', label: 'Transcribing audio', icon: '🎤' },
  { key: 'analyzing',   label: 'AI scoring moments',  icon: '🧠' },
  { key: 'clipping',    label: 'Cutting clips',        icon: '✂️' },
  { key: 'reframing',   label: 'Reframing to 9:16',   icon: '📱' },
  { key: 'captioning',  label: 'Burning captions',     icon: '💬' },
  { key: 'done',        label: 'Done!',                icon: '✅' },
];

const STATUS_COLOR: Record<string, string> = {
  pending: '#f59e0b', downloading: '#6366f1', transcribing: '#8b5cf6',
  analyzing: '#06b6d4', clipping: '#8b5cf6', reframing: '#ec4899',
  captioning: '#f97316', done: '#10b981', failed: '#ef4444',
};

function shortTitle(job: Job): string {
  if (job.source_title) return job.source_title;
  if (job.source_url) {
    try { return new URL(job.source_url).hostname; } catch { return job.source_url.slice(0, 40); }
  }
  return 'Unknown video';
}

function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

// ── Active Job Card ──────────────────────────────────────────────────────────
function ActiveJobCard({ job, onCancel }: { job: Job; onCancel: (id: string) => void }) {
  const stepIdx = PIPELINE_STEPS.findIndex(s => s.key === job.status);
  const color = STATUS_COLOR[job.status] || '#6366f1';

  return (
    <div style={{
      background: 'var(--bg-secondary)', border: `1px solid ${color}40`,
      borderRadius: 14, padding: '18px 20px', marginBottom: 14,
      boxShadow: `0 0 18px ${color}18`,
    }}>
      {/* Title row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: 18 }}>
          {job.status === 'done' ? '✅' : job.status === 'failed' ? '❌' : '⚡'}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 13, fontWeight: 700,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {job.source_url ? (
              <a 
                href={job.source_url} 
                target="_blank" 
                rel="noopener noreferrer" 
                style={{ color: '#818cf8', textDecoration: 'none' }}
                onMouseEnter={e => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'underline'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'none'; }}
              >
                {shortTitle(job)} 🔗
              </a>
            ) : (
              <span style={{ color: 'var(--text-primary)' }}>{shortTitle(job)}</span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, display: 'flex', gap: 6, alignItems: 'center' }}>
            <span>{job.current_step || job.status}</span>
            {job.source_url && (
              <>
                <span>•</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    navigator.clipboard.writeText(job.source_url || '');
                    const btn = e.currentTarget as HTMLButtonElement;
                    btn.innerText = 'Copied!';
                    btn.style.color = '#10b981';
                    setTimeout(() => {
                      btn.innerText = 'Copy';
                      btn.style.color = 'inherit';
                    }, 1500);
                  }}
                  style={{
                    background: 'none', border: 'none', padding: 0,
                    color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  Copy
                </button>
              </>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, color, background: `${color}20`,
            borderRadius: 6, padding: '3px 8px', whiteSpace: 'nowrap',
          }}>
            {job.progress}%
          </span>
          {/* Cancel button */}
          <button
            onClick={() => onCancel(job.id)}
            title="Cancel this job"
            style={{
              padding: '3px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600,
              cursor: 'pointer', border: '1px solid rgba(239,68,68,0.4)',
              background: 'rgba(239,68,68,0.1)', color: '#f87171',
              transition: 'all 0.15s',
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.25)'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
          >✕ Cancel</button>
        </div>
      </div>

      {/* Progress bar */}
      <div style={{ background: 'var(--border)', borderRadius: 99, height: 6, marginBottom: 14, overflow: 'hidden' }}>
        <div style={{
          height: '100%', width: `${job.progress}%`, borderRadius: 99,
          background: `linear-gradient(90deg, ${color}, ${color}cc)`,
          transition: 'width 0.5s ease',
          boxShadow: `0 0 8px ${color}80`,
        }} />
      </div>

      {/* Pipeline step pills */}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {PIPELINE_STEPS.map((step, i) => {
          const isCurrent = step.key === job.status;
          const isDone = stepIdx > i && job.status !== 'failed';
          return (
            <div key={step.key} style={{
              display: 'flex', alignItems: 'center', gap: 4,
              fontSize: 10, padding: '3px 8px', borderRadius: 20,
              background: isDone ? 'rgba(16,185,129,0.12)' : isCurrent ? `${color}20` : 'transparent',
              border: `1px solid ${isDone ? 'rgba(16,185,129,0.3)' : isCurrent ? `${color}50` : 'var(--border)'}`,
              color: isDone ? '#10b981' : isCurrent ? color : 'var(--text-muted)',
              fontWeight: isCurrent ? 700 : 400,
              transition: 'all 0.3s',
            }}>
              {isDone ? '✓' : step.icon} {step.label}
            </div>
          );
        })}
      </div>

      {job.status === 'failed' && job.error_message && (
        <div style={{
          marginTop: 12, padding: '8px 12px', borderRadius: 8,
          background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)',
          fontSize: 11, color: '#ef4444', fontFamily: 'monospace',
          maxHeight: 60, overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          {job.error_message.split('\n')[0]}
        </div>
      )}
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [url, setUrl] = useState('');
  const [clipsCount, setClipsCount] = useState(3);
  const [clipMode, setClipMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  const refreshAll = useCallback(async () => {
    const [s, j] = await Promise.all([
      getStats().catch(() => null),
      fetch(`${API_BASE}/api/jobs/`).then(r => r.json()).catch(() => []),
    ]);
    if (s) setStats(s);
    setJobs(j as Job[]);
  }, []);

  useEffect(() => {
    refreshAll();
    pollRef.current = setInterval(refreshAll, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [refreshAll]);

  const activeJobs = jobs.filter(j => !['done', 'failed'].includes(j.status));
  const recentJobs = jobs.slice(0, 8);
  const queueCount = activeJobs.length;

  const handleCancelJob = async (id: string) => {
    if (!confirm('Cancel this job? The video will stop processing.')) return;
    try {
      await cancelJob(id);
      setTimeout(refreshAll, 400);
    } catch (e: any) {
      alert(`Failed to cancel: ${e.message}`);
    }
  };

  const handleSubmitUrl = async () => {
    if (!url.trim()) return;
    setLoading(true); setError('');
    try {
      const res = await submitYouTubeUrl(url, clipsCount, clipMode);
      if (res.job_id) { setUrl(''); setTimeout(refreshAll, 800); }
      else setError(res.detail || 'Failed to start processing');
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  };

  const handleFileUpload = async (file: File) => {
    if (!file) return;
    setLoading(true); setError('');
    try {
      const res = await uploadVideoFile(file, clipsCount, clipMode);
      if (res.job_id) { setTimeout(refreshAll, 800); }
      else setError(res.detail || 'Failed to start processing');
    } catch (e: any) { setError(e.message || 'Failed to connect to backend server'); }
    setLoading(false);
  };

  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  }, []);

  return (
    <div className="animate-fade-up">
      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif", marginBottom: 6 }}>
          Welcome to <span className="gradient-text">ClipForge</span>
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15 }}>
          AI-powered YouTube automation — paste a URL and watch the magic happen.
        </p>
      </div>

      {/* Stat Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 28 }}>
        {STAT_CARDS.map(card => (
          <div key={card.key} className="glass stat-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ color: 'var(--text-secondary)', fontSize: 12, fontWeight: 500, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {card.label}
                </div>
                <div style={{ fontSize: 32, fontWeight: 800, color: card.color, fontFamily: "'Space Grotesk', sans-serif" }}>
                  {stats ? (stats as any)[card.key] : <span className="skeleton" style={{ display: 'inline-block', width: 40, height: 32 }} />}
                </div>
              </div>
              <div style={{ fontSize: 28, opacity: 0.8 }}>{card.icon}</div>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 400px', gap: 24 }}>
        {/* Input Section */}
        <div className="glass" style={{ padding: 28 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 20 }}>🎬 Process a Video</h2>

          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>YouTube URL</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                className="input-field"
                placeholder="https://www.youtube.com/watch?v=..."
                value={url}
                onChange={e => setUrl(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSubmitUrl()}
              />
              <button className="btn-primary" onClick={handleSubmitUrl} disabled={loading || !url.trim()} style={{ whiteSpace: 'nowrap' }}>
                {loading ? '⏳' : '⚡ Generate'}
              </button>
            </div>
          </div>

          <div style={{ marginBottom: 20 }}>
            <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Clips to Generate</label>
            <input
              type="number"
              min="1"
              max="10"
              className="input-field"
              value={clipsCount}
              onChange={e => setClipsCount(parseInt(e.target.value) || 3)}
              style={{ width: '100px' }}
            />
          </div>

          {/* ── Clip Generation Mode toggle ── */}
          <div style={{ marginBottom: 20 }}>
            <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 10 }}>
              Clip Generation Mode
            </label>
            <div style={{
              display: 'inline-flex', borderRadius: 10, overflow: 'hidden',
              border: '1px solid var(--border)', background: 'var(--bg-secondary)',
            }}>
              {(
                [['ai_highlights', '🧠 AI Highlights'], ['equal_split', '✂️ Equal Split']] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setClipMode(mode)}
                  style={{
                    padding: '8px 18px', fontSize: 13, fontWeight: 600,
                    cursor: 'pointer', border: 'none', transition: 'all 0.15s',
                    background: clipMode === mode
                      ? 'linear-gradient(135deg,#6366f1,#8b5cf6)'
                      : 'transparent',
                    color: clipMode === mode ? '#fff' : 'var(--text-secondary)',
                    borderRight: mode === 'ai_highlights' ? '1px solid var(--border)' : 'none',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
              {clipMode === 'ai_highlights'
                ? 'AI detects and scores the most engaging moments.'
                : `Splits the video into ${clipsCount} equal segments.`}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>OR</span>
            <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          </div>

          <div
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleFileDrop}
            onClick={() => document.getElementById('file-input')?.click()}
            style={{
              border: `2px dashed ${dragOver ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 12, padding: 32, textAlign: 'center',
              cursor: 'pointer', transition: 'all 0.2s',
              background: dragOver ? 'rgba(99,102,241,0.05)' : 'transparent',
            }}
          >
            <div style={{ fontSize: 36, marginBottom: 8 }}>📁</div>
            <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 4 }}>Drop MP4/MOV here or click to browse</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Max file size: 2GB</div>
            <input id="file-input" type="file" accept=".mp4,.mov,.avi,.mkv" style={{ display: 'none' }}
              onChange={e => { if (e.target.files?.[0]) handleFileUpload(e.target.files[0]); }} />
          </div>

          {error && (
            <div style={{ marginTop: 12, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: '#ef4444', fontSize: 13 }}>
              ⚠️ {error}
            </div>
          )}
        </div>

        {/* Pipeline Status Panel */}
        <div className="glass" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 0 }}>
          {/* Header with queue badge */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>⚡ Pipeline Status</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {queueCount > 0 && (
                <span style={{
                  background: 'rgba(99,102,241,0.2)', color: '#818cf8',
                  border: '1px solid rgba(99,102,241,0.4)',
                  borderRadius: 99, padding: '3px 10px', fontSize: 12, fontWeight: 700,
                }}>
                  {queueCount} in queue
                </span>
              )}
              <div style={{
                width: 8, height: 8, borderRadius: '50%',
                background: queueCount > 0 ? '#10b981' : 'var(--text-muted)',
                boxShadow: queueCount > 0 ? '0 0 8px #10b981' : 'none',
                animation: queueCount > 0 ? 'pulse 2s infinite' : 'none',
              }} />
            </div>
          </div>

          {/* Active jobs */}
          <div style={{ flex: 1, overflowY: 'auto', maxHeight: 420 }}>
            {activeJobs.length > 0 ? (
              activeJobs.map(job => <ActiveJobCard key={job.id} job={job} onCancel={handleCancelJob} />)
            ) : (
              <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 44, marginBottom: 12 }}>🎯</div>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>No active jobs</div>
                <div style={{ fontSize: 12 }}>Paste a YouTube URL or drop a file to start</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Jobs Table */}
      {recentJobs.length > 0 && (
        <div className="glass" style={{ padding: 24, marginTop: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>📋 Recent Jobs</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {recentJobs.map(job => {
              const color = STATUS_COLOR[job.status] || '#6366f1';
              return (
                <div key={job.id} style={{
                  display: 'grid', gridTemplateColumns: '100px 1fr auto auto',
                  alignItems: 'center', gap: 14,
                  padding: '10px 16px', borderRadius: 10,
                  background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                }}>
                  {/* Status badge */}
                  <span style={{
                    fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                    color, background: `${color}18`, border: `1px solid ${color}40`,
                    borderRadius: 6, padding: '3px 8px', textAlign: 'center',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>
                    {job.status}
                  </span>

                   {/* Video title + step */}
                  <div style={{ minWidth: 0 }}>
                    <div style={{
                      fontSize: 13, fontWeight: 600,
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                      {job.source_url ? (
                        <a 
                          href={job.source_url} 
                          target="_blank" 
                          rel="noopener noreferrer" 
                          style={{ color: '#818cf8', textDecoration: 'none' }}
                          onMouseEnter={e => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'underline'; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'none'; }}
                        >
                          {shortTitle(job)} 🔗
                        </a>
                      ) : (
                        <span style={{ color: 'var(--text-primary)' }}>{shortTitle(job)}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span>{job.current_step || '—'}</span>
                      {job.source_url && (
                        <>
                          <span>•</span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              navigator.clipboard.writeText(job.source_url || '');
                              const btn = e.currentTarget as HTMLButtonElement;
                              btn.innerText = 'Copied!';
                              btn.style.color = '#10b981';
                              setTimeout(() => {
                                btn.innerText = 'Copy Link';
                                btn.style.color = 'inherit';
                              }, 1500);
                            }}
                            style={{
                              background: 'none', border: 'none', padding: 0,
                              color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer',
                              textDecoration: 'underline',
                            }}
                          >
                            Copy Link
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Mini progress bar (only non-terminal) */}
                  {!['done', 'failed'].includes(job.status) ? (
                    <div style={{ width: 80, background: 'var(--border)', borderRadius: 99, height: 4 }}>
                      <div style={{
                        height: '100%', width: `${job.progress}%`, borderRadius: 99,
                        background: `linear-gradient(90deg, ${color}, ${color}cc)`,
                        transition: 'width 0.5s',
                      }} />
                    </div>
                  ) : (
                    <span style={{ fontSize: 16 }}>{job.status === 'done' ? '✅' : '❌'}</span>
                  )}

                  {/* Time + Cancel */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {timeAgo(job.created_at)}
                    </span>
                    {!['done', 'failed'].includes(job.status) && (
                      <button
                        onClick={() => handleCancelJob(job.id)}
                        title="Cancel job"
                        style={{
                          padding: '2px 8px', borderRadius: 5, fontSize: 10, fontWeight: 600,
                          cursor: 'pointer', border: '1px solid rgba(239,68,68,0.35)',
                          background: 'rgba(239,68,68,0.08)', color: '#f87171',
                        }}
                      >✕</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
