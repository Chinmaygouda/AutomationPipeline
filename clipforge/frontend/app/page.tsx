'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { getStats, submitYouTubeUrl, uploadVideoFile, listJobs, getJob, cancelJob } from '@/lib/api';

// WebSocket base — ws:// equivalent of API_BASE
const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const WS_BASE = API_BASE.replace(/^http/, 'ws');

interface Stats { total_videos: number; total_clips: number; published_clips: number; active_channels: number; }
interface Job {
  id: string; status: string; progress: number; current_step: string | null;
  source_url: string | null; source_title: string | null;
  error_message: string | null; created_at: string | null; updated_at: string | null;
}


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
  const [numClips, setNumClips] = useState<number | ''>('');
  const [customClips, setCustomClips] = useState('');
  const [clipsCount, setClipsCount] = useState(3);
  const [clipMode, setClipMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [showModal, setShowModal] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingUrl, setPendingUrl] = useState('');
  const [captionStyle, setCaptionStyle] = useState('modern_pop');
  const [reframeMode, setReframeMode] = useState('blur');
  const [burnCaptions, setBurnCaptions] = useState(false);
  const [hookTitle, setHookTitle] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  // Map of jobId → WebSocket for active jobs
  const wsMapRef = useRef<Map<string, WebSocket>>(new Map());

  const refreshAll = useCallback(async () => {
    const [s, j] = await Promise.all([
      getStats().catch(() => null),
      fetch(`${API_BASE}/api/jobs/`).then(r => r.json()).catch(() => []),
    ]);
    if (s) setStats(s);
    setJobs(j as Job[]);
  }, []);

  // Open a WebSocket for a given job, merging updates into the jobs list
  const openJobWs = useCallback((jobId: string) => {
    if (wsMapRef.current.has(jobId)) return; // already connected
    const ws = new WebSocket(`${WS_BASE}/api/jobs/ws/${jobId}`);
    wsMapRef.current.set(jobId, ws);

    ws.onopen = () => setWsConnected(true);

    ws.onmessage = (evt) => {
      try {
        const updated: Job = JSON.parse(evt.data);
        setJobs(prev => prev.map(j => j.id === updated.id ? updated : j));
        // If job is terminal, close the socket
        if (['done', 'failed'].includes(updated.status)) {
          ws.close();
          wsMapRef.current.delete(jobId);
          if (wsMapRef.current.size === 0) setWsConnected(false);
          // Refresh stats so counts update
          getStats().then(s => { if (s) setStats(s); }).catch(() => null);
        }
      } catch { /* ignore parse errors */ }
    };

    ws.onerror = () => {
      ws.close();
      wsMapRef.current.delete(jobId);
      if (wsMapRef.current.size === 0) setWsConnected(false);
    };

    ws.onclose = () => {
      wsMapRef.current.delete(jobId);
      if (wsMapRef.current.size === 0) setWsConnected(false);
    };
  }, []);

  // Initial load + slow refresh every 10s (to pick up NEW jobs added elsewhere)
  useEffect(() => {
    refreshAll();
    pollRef.current = setInterval(refreshAll, 10000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      // Close all open WebSockets on unmount
      wsMapRef.current.forEach(ws => ws.close());
      wsMapRef.current.clear();
    };
  }, [refreshAll]);

  // Watch jobs list — open WebSocket for every non-terminal job
  useEffect(() => {
    const terminal = ['done', 'failed'];
    jobs.forEach(job => {
      if (!terminal.includes(job.status)) {
        openJobWs(job.id);
      }
    });
  }, [jobs, openJobWs]);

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

  const handleDeleteJob = async (id: string) => {
    if (!confirm('Delete this job record from the list?')) return;
    try {
      await cancelJob(id);
      setTimeout(refreshAll, 400);
    } catch (e: any) {
      alert(`Failed to delete: ${e.message}`);
    }
  };

  // Open modal for URL submission
  const handleSubmitUrl = () => {
    if (!url.trim()) return;
    setPendingUrl(url);
    setPendingFile(null);
    setNumClips('');
    setCustomClips('');
    setCaptionStyle('modern_pop');
    setReframeMode('blur');
    setBurnCaptions(false);
    setHookTitle(true);
    setShowModal(true);
  };

  // Open modal for file upload
  const handleFileUpload = (file: File) => {
    if (!file) return;
    setPendingFile(file);
    setPendingUrl('');
    setNumClips('');
    setCustomClips('');
    setCaptionStyle('modern_pop');
    setReframeMode('blur');
    setBurnCaptions(false);
    setHookTitle(true);
    setShowModal(true);
  };

  // Actually dispatch after modal confirm
  const confirmAndProcess = async () => {
    const clipsCount = customClips !== '' ? parseInt(customClips, 10) : (numClips !== '' ? numClips as number : undefined);
    setShowModal(false);
    setLoading(true); setError('');
    try {
      if (pendingUrl) {
        const res = await submitYouTubeUrl(pendingUrl, clipsCount, captionStyle, reframeMode, burnCaptions, hookTitle);
        if (res.job_id) { setUrl(''); setTimeout(refreshAll, 800); }
        else setError(res.detail || 'Failed to start processing');
      } else if (pendingFile) {
        const res = await uploadVideoFile(pendingFile, clipsCount, captionStyle, reframeMode, burnCaptions, hookTitle);
        if (res.job_id) { setTimeout(refreshAll, 800); }
        else setError(res.detail || 'Failed to start processing');
      }
    } catch (e: any) { setError(e.message || 'Failed to connect to backend server'); }
    setLoading(false);
    setPendingUrl(''); setPendingFile(null);
  };

  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  }, []);

  return (
    <>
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
              {wsConnected && (
                <span style={{
                  background: 'rgba(16,185,129,0.15)', color: '#10b981',
                  border: '1px solid rgba(16,185,129,0.35)',
                  borderRadius: 99, padding: '2px 9px', fontSize: 11, fontWeight: 600,
                }}>
                  ⚡ Live
                </span>
              )}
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
                    {!['done', 'failed'].includes(job.status) ? (
                      <button
                        onClick={() => handleCancelJob(job.id)}
                        title="Cancel job"
                        style={{
                          padding: '2px 8px', borderRadius: 5, fontSize: 10, fontWeight: 600,
                          cursor: 'pointer', border: '1px solid rgba(239,68,68,0.35)',
                          background: 'rgba(239,68,68,0.08)', color: '#f87171',
                          transition: 'all 0.15s',
                        }}
                        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.2)'; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.08)'; }}
                      >✕</button>
                    ) : (
                      <button
                        onClick={() => handleDeleteJob(job.id)}
                        title="Delete job record"
                        style={{
                          padding: '2px 8px', borderRadius: 5, fontSize: 10, fontWeight: 600,
                          cursor: 'pointer', border: '1px solid rgba(255,255,255,0.1)',
                          background: 'rgba(255,255,255,0.05)', color: 'var(--text-muted)',
                          transition: 'all 0.15s',
                        }}
                        onMouseEnter={e => { 
                          (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.15)'; 
                          (e.currentTarget as HTMLButtonElement).style.color = '#ef4444'; 
                        }}
                        onMouseLeave={e => { 
                          (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.05)'; 
                          (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; 
                        }}
                      >🗑</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>

      {/* ── Clip Count Modal ────────────────────────── */}
      {showModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 1000,
          background: 'rgba(0,0,0,0.65)',
          backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          animation: 'fadeIn 0.2s ease',
        }}>
          <div className="modal-scroll" style={{
            background: 'linear-gradient(135deg, rgba(25,28,40,0.98) 0%, rgba(18,22,36,0.99) 100%)',
            border: '1px solid rgba(99,102,241,0.3)',
            borderRadius: 20,
            padding: '36px 40px',
            width: '100%',
            maxWidth: 480,
            maxHeight: '90vh',
            overflowY: 'auto',
            boxShadow: '0 30px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.05), inset 0 1px 0 rgba(255,255,255,0.08)',
            animation: 'slideUp 0.25s cubic-bezier(0.34,1.56,0.64,1)',
            scrollbarWidth: 'thin',
            scrollbarColor: 'rgba(99,102,241,0.4) transparent',
          } as React.CSSProperties}>
            {/* Modal Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8 }}>
              <div style={{
                width: 44, height: 44, borderRadius: 12,
                background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 20, flexShrink: 0,
                boxShadow: '0 4px 15px rgba(99,102,241,0.4)',
              }}>✂️</div>
              <div>
                <div style={{ fontWeight: 800, fontSize: 20, color: '#fff', fontFamily: "'Space Grotesk', sans-serif" }}>
                  How many Shorts?
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {pendingUrl ? `From: ${pendingUrl.slice(0, 45)}${pendingUrl.length > 45 ? '…' : ''}` : pendingFile ? `File: ${pendingFile.name}` : ''}
                </div>
              </div>
            </div>

            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 24, lineHeight: 1.6 }}>
              Choose how many clips to generate. The AI will pick the <strong style={{ color: 'var(--text-secondary)' }}>most viral moments</strong> from your video.
            </p>

            {/* Preset buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10, marginBottom: 20 }}>
              {[2, 3, 5, 8, 10].map(n => (
                <button
                  key={n}
                  onClick={() => { setNumClips(n); setCustomClips(''); }}
                  style={{
                    padding: '14px 0',
                    borderRadius: 12,
                    border: numClips === n && customClips === ''
                      ? '2px solid #6366f1'
                      : '1px solid rgba(255,255,255,0.1)',
                    background: numClips === n && customClips === ''
                      ? 'rgba(99,102,241,0.2)'
                      : 'rgba(255,255,255,0.04)',
                    color: numClips === n && customClips === '' ? '#818cf8' : 'var(--text-secondary)',
                    fontWeight: 700,
                    fontSize: 18,
                    cursor: 'pointer',
                    transition: 'all 0.15s',
                    fontFamily: "'Space Grotesk', sans-serif",
                    boxShadow: numClips === n && customClips === '' ? '0 0 15px rgba(99,102,241,0.25)' : 'none',
                  }}
                  onMouseEnter={e => {
                    if (numClips !== n || customClips !== '') {
                      (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(99,102,241,0.4)';
                      (e.currentTarget as HTMLButtonElement).style.background = 'rgba(99,102,241,0.08)';
                    }
                  }}
                  onMouseLeave={e => {
                    if (numClips !== n || customClips !== '') {
                      (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.1)';
                      (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.04)';
                    }
                  }}
                >
                  {n}
                  {n === 5 && <div style={{ fontSize: 9, fontWeight: 500, opacity: 0.6, marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Default</div>}
                </button>
              ))}
            </div>

            {/* Custom input */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Or enter a custom number (1–20)
              </label>
              <input
                type="number"
                className="input-field"
                placeholder="e.g. 7"
                value={customClips}
                onChange={e => {
                  setCustomClips(e.target.value);
                  setNumClips('');
                }}
                min={1}
                max={20}
                style={{ width: '100%' }}
              />
            </div>

            {/* Caption Style Selector */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                🎨 Caption Style
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {[
                  {
                    key: 'modern_pop',
                    label: '✨ Modern Pop',
                    desc: 'Purple glow · karaoke highlight',
                    gradient: 'linear-gradient(135deg,#6366f1,#8b5cf6)',
                  },
                  {
                    key: 'hormozi',
                    label: '💥 Bold Hormozi',
                    desc: 'Uppercase · thick outline · yellow',
                    gradient: 'linear-gradient(135deg,#f59e0b,#ef4444)',
                  },
                  {
                    key: 'tiktok',
                    label: '📝 TikTok Box',
                    desc: 'Dark bg box · cyan highlight',
                    gradient: 'linear-gradient(135deg,#06b6d4,#3b82f6)',
                  },
                  {
                    key: 'none',
                    label: '🚫 No Captions',
                    desc: 'Raw vertical output',
                    gradient: 'linear-gradient(135deg,#374151,#1f2937)',
                  },
                ].map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setCaptionStyle(opt.key)}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      border: captionStyle === opt.key ? '2px solid transparent' : '1px solid rgba(255,255,255,0.08)',
                      background: captionStyle === opt.key
                        ? `${opt.gradient.replace('linear-gradient', 'linear-gradient').replace(')', ',0.25)').replace('135deg,', '135deg,rgba(0,0,0,0.1) 0%,')}`
                        : 'rgba(255,255,255,0.03)',
                      backgroundImage: captionStyle === opt.key ? opt.gradient : 'none',
                      backgroundClip: captionStyle === opt.key ? 'padding-box' : 'initial',
                      boxShadow: captionStyle === opt.key ? `0 0 0 2px ${opt.gradient.includes('6366f1') ? '#6366f1' : opt.gradient.includes('f59e0b') ? '#f59e0b' : opt.gradient.includes('06b6d4') ? '#06b6d4' : '#374151'}` : 'none',
                      color: '#fff',
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      position: 'relative',
                      overflow: 'hidden',
                    }}
                  >
                    {captionStyle === opt.key && (
                      <div style={{
                        position: 'absolute', inset: 0,
                        background: opt.gradient,
                        opacity: 0.15,
                        zIndex: 0,
                      }} />
                    )}
                    <div style={{ position: 'relative', zIndex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: captionStyle === opt.key ? '#fff' : 'var(--text-secondary)' }}>{opt.label}</div>
                      <div style={{ fontSize: 10, opacity: 0.65, marginTop: 3, color: captionStyle === opt.key ? 'rgba(255,255,255,0.85)' : 'var(--text-muted)' }}>{opt.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Shorts Layout Mode Selector */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                📐 Video Layout
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {[
                  { key: 'blur', label: '📱 Blurred Frame', desc: 'Subject + blurred top (like your example)' },
                  { key: 'crop', label: '🔍 Smart Zoom', desc: 'AI face tracking & auto-crop' },
                ].map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setReframeMode(opt.key)}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      border: reframeMode === opt.key ? '2px solid #6366f1' : '1px solid rgba(255,255,255,0.08)',
                      background: reframeMode === opt.key ? 'rgba(99,102,241,0.18)' : 'rgba(255,255,255,0.03)',
                      color: reframeMode === opt.key ? '#818cf8' : 'var(--text-secondary)',
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      boxShadow: reframeMode === opt.key ? '0 0 12px rgba(99,102,241,0.2)' : 'none',
                    }}
                    onMouseEnter={e => {
                      if (reframeMode !== opt.key) {
                        (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(99,102,241,0.3)';
                        (e.currentTarget as HTMLButtonElement).style.background = 'rgba(99,102,241,0.06)';
                      }
                    }}
                    onMouseLeave={e => {
                      if (reframeMode !== opt.key) {
                        (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.08)';
                        (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.03)';
                      }
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{opt.label}</div>
                    <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Burn Captions Toggle */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                🔥 Burn Captions
              </label>
              <button
                type="button"
                onClick={() => setBurnCaptions(!burnCaptions)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: burnCaptions ? '2px solid #6366f1' : '1px solid rgba(255,255,255,0.08)',
                  background: burnCaptions ? 'rgba(99,102,241,0.18)' : 'rgba(255,255,255,0.03)',
                  color: burnCaptions ? '#818cf8' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                  boxShadow: burnCaptions ? '0 0 12px rgba(99,102,241,0.2)' : 'none',
                }}
                onMouseEnter={e => {
                  if (!burnCaptions) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(99,102,241,0.3)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(99,102,241,0.06)';
                  }
                }}
                onMouseLeave={e => {
                  if (!burnCaptions) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.08)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.03)';
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {burnCaptions ? '✅ Enabled' : '⚫ Disabled'}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>
                      {burnCaptions ? 'Captions will be burned into video' : 'Captions will only show in metadata'}
                    </div>
                  </div>
                  <div style={{ fontSize: 16 }}>
                    {burnCaptions ? '🔥' : '❄️'}
                  </div>
                </div>
              </button>
            </div>

            {/* Hook Title Toggle */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                🎯 Hook Title Overlay
              </label>
              <button
                type="button"
                onClick={() => setHookTitle(!hookTitle)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: hookTitle ? '2px solid #f59e0b' : '1px solid rgba(255,255,255,0.08)',
                  background: hookTitle ? 'rgba(245,158,11,0.12)' : 'rgba(255,255,255,0.03)',
                  color: hookTitle ? '#fbbf24' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                  boxShadow: hookTitle ? '0 0 12px rgba(245,158,11,0.2)' : 'none',
                }}
                onMouseEnter={e => {
                  if (!hookTitle) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(245,158,11,0.3)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(245,158,11,0.06)';
                  }
                }}
                onMouseLeave={e => {
                  if (!hookTitle) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.08)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.03)';
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {hookTitle ? '✅ Enabled' : '⚫ Disabled'}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>
                      {hookTitle ? 'AI title burned as bold text at top of clip' : 'No static title overlay at top'}
                    </div>
                  </div>
                  <div style={{ fontSize: 16 }}>
                    {hookTitle ? '🔤' : '🚫'}
                  </div>
                </div>
              </button>
            </div>

            {/* Default callout */}
            {numClips === '' && customClips === '' && (
              <div style={{
                padding: '10px 14px', borderRadius: 10, marginBottom: 20,
                background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.2)',
                fontSize: 12, color: '#818cf8', display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <span>💡</span>
                <span>Nothing selected — will use your default setting of <strong>5 clips</strong>.</span>
              </div>
            )}

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                onClick={() => { setShowModal(false); setPendingUrl(''); setPendingFile(null); }}
                style={{
                  flex: 1, padding: '13px 0', borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.1)',
                  background: 'rgba(255,255,255,0.04)',
                  color: 'var(--text-secondary)', fontSize: 14, fontWeight: 600, cursor: 'pointer',
                  transition: 'all 0.15s',
                }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.08)'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.04)'; }}
              >
                Cancel
              </button>
              <button
                onClick={confirmAndProcess}
                style={{
                  flex: 2, padding: '13px 0', borderRadius: 10,
                  border: 'none',
                  background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                  color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
                  transition: 'all 0.2s',
                  boxShadow: '0 4px 20px rgba(99,102,241,0.4)',
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
                onMouseEnter={e => {
                  (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-1px)';
                  (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 6px 25px rgba(99,102,241,0.55)';
                }}
                onMouseLeave={e => {
                  (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)';
                  (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 4px 20px rgba(99,102,241,0.4)';
                }}
              >
                ⚡ Start Processing
              </button>
            </div>
          </div>
          <style>{`
            @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes slideUp { from { opacity: 0; transform: translateY(30px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
            .modal-scroll::-webkit-scrollbar { width: 5px; }
            .modal-scroll::-webkit-scrollbar-track { background: transparent; }
            .modal-scroll::-webkit-scrollbar-thumb { background: rgba(99,102,241,0.4); border-radius: 99px; }
            .modal-scroll::-webkit-scrollbar-thumb:hover { background: rgba(99,102,241,0.7); }
          `}</style>
        </div>
      )}
    </>
  );
}

