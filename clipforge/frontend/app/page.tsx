'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { getStats, submitYouTubeUrl, submitBatchYouTubeUrls, uploadVideoFile, listJobs, getJob, cancelJob, getJobStats, retryJob } from '@/lib/api';

// WebSocket base — ws:// equivalent of API_BASE
const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const WS_BASE = API_BASE.replace(/^http/, 'ws');

interface Stats { total_videos: number; total_clips: number; published_clips: number; active_channels: number; }
interface Job {
  id: string; status: string; progress: number; current_step: string | null;
  source_url: string | null; source_title: string | null;
  error_message: string | null; created_at: string | null; updated_at: string | null;
}
interface QueueStats {
  queue: { total: number; active: number; pending: number; done: number; failed: number };
  last_failure?: { job_id: string; source_title: string; error: string; failed_at: string } | null;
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
  { key: 'done',        label: 'Done!',                icon: '✅' },
];

const STATUS_COLOR: Record<string, string> = {
  pending: '#f59e0b', downloading: '#6366f1', transcribing: '#8b5cf6',
  analyzing: '#06b6d4', clipping: '#8b5cf6', reframing: '#ec4899',
  done: '#10b981', failed: '#ef4444',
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
  const [batchMode, setBatchMode] = useState(false);
  const [batchUrls, setBatchUrls] = useState('');
  const [queueStats, setQueueStats] = useState<QueueStats | null>(null);
  const [numClips, setNumClips] = useState<number | ''>('');
  const [customClips, setCustomClips] = useState('');
  const [clipsCount, setClipsCount] = useState(3);
  const [clipMode, setClipMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [maxClipDuration, setMaxClipDuration] = useState<number>(49);
  const [showModal, setShowModal] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingUrl, setPendingUrl] = useState('');
  const [reframeMode, setReframeMode] = useState('blur');
  const [enableBroll, setEnableBroll] = useState(false);
  const [enableHook, setEnableHook] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState('none');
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
    const [s, j, q] = await Promise.all([
      getStats().catch(() => null),
      fetch(`${API_BASE}/api/jobs/`).then(r => r.json()).catch(() => []),
      getJobStats().catch(() => null),
    ]);
    if (s) setStats(s);
    if (q) setQueueStats(q);
    setJobs(j as Job[]);
  }, []);

  const handleBatchSubmit = async () => {
    const rawList = batchUrls.split('\n').map(u => u.trim()).filter(Boolean);
    if (rawList.length === 0) return;
    setLoading(true); setError('');
    try {
      const res = await submitBatchYouTubeUrls(rawList, clipsCount);
      setBatchUrls('');
      refreshAll();
    } catch (e: any) {
      setError(e.message || 'Batch submission failed');
    }
    setLoading(false);
  };

  const handleManualRetry = async (jobId: string) => {
    try {
      await retryJob(jobId);
      refreshAll();
    } catch (e: any) {
      alert(`Retry failed: ${e.message}`);
    }
  };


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

  const [isPendingBatch, setIsPendingBatch] = useState(false);

  // Open modal for URL submission
  const handleSubmitUrl = () => {
    if (!url.trim()) return;
    setPendingUrl(url);
    setPendingFile(null);
    setIsPendingBatch(false);
    setShowModal(true);
  };

  // Open modal for Batch URLs submission
  const handleBatchOpenModal = () => {
    const rawList = batchUrls.split('\n').map(u => u.trim()).filter(Boolean);
    if (rawList.length === 0) return;
    setIsPendingBatch(true);
    setPendingUrl('');
    setPendingFile(null);
    setShowModal(true);
  };

  // Open modal for file upload
  const handleFileUpload = (file: File) => {
    if (!file) return;
    setPendingFile(file);
    setPendingUrl('');
    setIsPendingBatch(false);
    setShowModal(true);
  };

  // Actually dispatch after modal confirm
  const confirmAndProcess = async () => {
    const computedClipsCount = clipMode === 'equal_split' ? undefined : (customClips !== '' ? parseInt(customClips, 10) : (numClips !== '' ? numClips as number : clipsCount));
    setShowModal(false);
    setLoading(true); setError('');
    try {
      if (isPendingBatch) {
        const rawList = batchUrls.split('\n').map(u => u.trim()).filter(Boolean);
        await submitBatchYouTubeUrls(rawList, computedClipsCount, maxClipDuration);
        setBatchUrls('');
        setIsPendingBatch(false);
        setTimeout(refreshAll, 800);
      } else if (pendingUrl) {
        const res = await submitYouTubeUrl(pendingUrl, computedClipsCount, reframeMode, hookTitle, enableBroll, enableHook, targetLanguage, maxClipDuration);
        if (res.job_id) { setUrl(''); setTimeout(refreshAll, 800); }
        else setError(res.detail || 'Failed to start processing');
      } else if (pendingFile) {
        const res = await uploadVideoFile(pendingFile, computedClipsCount, reframeMode, hookTitle, enableBroll, enableHook, targetLanguage, maxClipDuration);
        if (res.job_id) { setTimeout(refreshAll, 800); }
        else setError(res.detail || 'Failed to start processing');
      }
    } catch (e: any) { setError(e.message || 'Failed to connect to backend server'); }
    setLoading(false);
    setPendingUrl(''); setPendingFile(null); setIsPendingBatch(false);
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700 }}>🎬 Process Videos</h2>
            <div style={{ display: 'flex', gap: 6, background: 'var(--bg-secondary)', padding: 4, borderRadius: 8, border: '1px solid var(--border)' }}>
              <button
                onClick={() => setBatchMode(false)}
                style={{
                  padding: '4px 10px', borderRadius: 6, fontSize: 12, border: 'none', cursor: 'pointer',
                  background: !batchMode ? '#6366f1' : 'transparent', color: !batchMode ? '#fff' : 'var(--text-muted)',
                  fontWeight: !batchMode ? 600 : 400
                }}
              >
                Single URL
              </button>
              <button
                onClick={() => setBatchMode(true)}
                style={{
                  padding: '4px 10px', borderRadius: 6, fontSize: 12, border: 'none', cursor: 'pointer',
                  background: batchMode ? '#6366f1' : 'transparent', color: batchMode ? '#fff' : 'var(--text-muted)',
                  fontWeight: batchMode ? 600 : 400
                }}
              >
                Bulk / Batch
              </button>
            </div>
          </div>

          {!batchMode ? (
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
          ) : (
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>
                Paste YouTube URLs (one per line)
              </label>
              <textarea
                className="input-field"
                rows={5}
                placeholder="https://www.youtube.com/watch?v=111&#10;https://www.youtube.com/watch?v=222&#10;https://www.youtube.com/watch?v=333"
                value={batchUrls}
                onChange={e => setBatchUrls(e.target.value)}
                style={{ fontFamily: 'monospace', fontSize: 12, resize: 'vertical' }}
              />
              <button
                className="btn-primary"
                onClick={handleBatchOpenModal}
                disabled={loading || !batchUrls.trim()}
                style={{ marginTop: 10, width: '100%' }}
              >
                {loading ? '⏳ Processing Batch...' : `⚙️ Configure & Submit Batch (${batchUrls.split('\n').filter(u => u.trim()).length} URLs)`}
              </button>
            </div>
          )}

          {/* ── Clips per Video count (Only shown for AI Highlights mode) ── */}
          {clipMode === 'ai_highlights' ? (
            <div style={{ marginBottom: 20 }}>
              <label style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'block', marginBottom: 8 }}>Clips per Video</label>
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
          ) : (
            <div style={{
              marginBottom: 20, padding: '12px 14px', borderRadius: 10,
              background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.2)',
              color: '#a5b4fc', fontSize: 12, display: 'flex', alignItems: 'center', gap: 8
            }}>
              <span>⚡</span>
              <span><strong>Equal Split Mode Active:</strong> Clip count is automatically computed to cover 100% of the video in max 49s Shorts clips.</span>
            </div>
          )}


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
                ? 'AI detects and scores the most engaging viral moments.'
                : `Splits the video into ${clipsCount} equal segments (Max 49s per clip for YouTube Shorts).`}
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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>⚡ Pipeline Status</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {wsConnected && (
                <span style={{
                  background: 'rgba(16,185,129,0.15)', color: '#10b981',
                  border: '1px solid rgba(16,185,129,0.35)',
                  borderRadius: 99, padding: '2px 9px', fontSize: 11, fontWeight: 600,
                }}>
                  ⚡ Live WS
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

          {/* ── Queue Breakdown Pills ── */}
          {queueStats && queueStats.queue && (
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 14,
              padding: 8, background: 'var(--bg-secondary)', borderRadius: 10, border: '1px solid var(--border)'
            }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>ACTIVE</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#6366f1' }}>{queueStats.queue.active}</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>PENDING</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#f59e0b' }}>{queueStats.queue.pending}</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>DONE</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#10b981' }}>{queueStats.queue.done}</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>FAILED</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#ef4444' }}>{queueStats.queue.failed}</div>
              </div>
            </div>
          )}

          {/* ── Last Failure Quick Retry Banner ── */}
          {queueStats?.last_failure && (
            <div style={{
              marginBottom: 14, padding: '10px 12px', borderRadius: 10,
              background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.25)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <div style={{ minWidth: 0, flex: 1, paddingRight: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#ef4444' }}>
                  ⚠️ Last Fail: {queueStats.last_failure.source_title?.slice(0, 30)}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {queueStats.last_failure.error}
                </div>
              </div>
              <button
                onClick={() => handleManualRetry(queueStats.last_failure!.job_id)}
                style={{
                  background: '#ef4444', color: '#fff', border: 'none', borderRadius: 6,
                  padding: '4px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap'
                }}
              >
                🔄 Retry
              </button>
            </div>
          )}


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
                  {(clipMode === 'equal_split' || isPendingBatch) ? 'Customize Clip Settings' : 'How many Shorts?'}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {isPendingBatch ? `Batch URLs (${batchUrls.split('\n').filter(u => u.trim()).length} videos)` : pendingUrl ? `From: ${pendingUrl.slice(0, 45)}${pendingUrl.length > 45 ? '…' : ''}` : pendingFile ? `File: ${pendingFile.name}` : ''}
                </div>
              </div>
            </div>

            {clipMode === 'ai_highlights' && !isPendingBatch ? (
              <>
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
              </>
            ) : (
              <div style={{
                marginBottom: 24, padding: '14px 16px', borderRadius: 12,
                background: isPendingBatch ? 'rgba(16,185,129,0.08)' : 'rgba(99,102,241,0.1)',
                border: isPendingBatch ? '1px solid rgba(16,185,129,0.25)' : '1px solid rgba(99,102,241,0.25)',
                color: isPendingBatch ? '#6ee7b7' : '#a5b4fc',
                fontSize: 13, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 10
              }}>
                <span style={{ fontSize: 18 }}>{isPendingBatch ? '📦' : '⚡'}</span>
                <div>
                  {isPendingBatch ? (
                    <><strong>Batch Mode:</strong> Each URL will be processed as a separate job. Clip count is determined per-video using your current mode ({clipMode === 'equal_split' ? 'Equal Split — auto-computed' : 'AI Highlights'}).</>
                  ) : (
                    <><strong>Equal Split Mode Active:</strong> Clip count is automatically computed based on total video length (Max 49s per clip for YouTube Shorts).</>
                  )}
                </div>
              </div>
            )}

            {/* Max Clip Duration Selector */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                ⏱️ Max Clip Duration
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
                {[15, 30, 45, 49, 60].map(dur => (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => setMaxClipDuration(dur)}
                    style={{
                      padding: '10px 0',
                      borderRadius: 10,
                      border: maxClipDuration === dur ? '2px solid #6366f1' : '1px solid rgba(255,255,255,0.08)',
                      background: maxClipDuration === dur ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.03)',
                      color: maxClipDuration === dur ? '#818cf8' : 'var(--text-secondary)',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      fontFamily: "'Space Grotesk', sans-serif",
                      boxShadow: maxClipDuration === dur ? '0 0 12px rgba(99,102,241,0.2)' : 'none',
                    }}
                  >
                    {dur}s
                    {dur === 49 && <div style={{ fontSize: 8, opacity: 0.7, fontWeight: 500, marginTop: 2 }}>Optimal</div>}
                    {dur === 60 && <div style={{ fontSize: 8, opacity: 0.7, fontWeight: 500, marginTop: 2 }}>Shorts Max</div>}
                  </button>
                ))}
              </div>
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

            {/* B-Roll Overlay Toggle */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                🎬 AI B-Roll Overlay
              </label>
              <button
                type="button"
                onClick={() => setEnableBroll(!enableBroll)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: enableBroll ? '2px solid #14b8a6' : '1px solid rgba(255,255,255,0.08)',
                  background: enableBroll ? 'rgba(20,184,166,0.12)' : 'rgba(255,255,255,0.03)',
                  color: enableBroll ? '#2dd4bf' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                  boxShadow: enableBroll ? '0 0 12px rgba(20,184,166,0.2)' : 'none',
                }}
                onMouseEnter={e => {
                  if (!enableBroll) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(20,184,166,0.3)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(20,184,166,0.06)';
                  }
                }}
                onMouseLeave={e => {
                  if (!enableBroll) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.08)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.03)';
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {enableBroll ? '✅ Enabled' : '⚫ Disabled'}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>
                      {enableBroll ? 'Contextual B-roll will be overlaid on the clip' : 'No B-roll — main footage only'}
                    </div>
                  </div>
                  <div style={{ fontSize: 16 }}>
                    {enableBroll ? '🎬' : '📹'}
                  </div>
                </div>
              </button>
            </div>

            {/* AI Kinetic Hook Intro Toggle */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                ⚡ AI Kinetic Hook Intro
              </label>
              <button
                type="button"
                onClick={() => setEnableHook(!enableHook)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: enableHook ? '2px solid #f59e0b' : '1px solid rgba(255,255,255,0.08)',
                  background: enableHook ? 'rgba(245,158,11,0.12)' : 'rgba(255,255,255,0.03)',
                  color: enableHook ? '#fbbf24' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                  boxShadow: enableHook ? '0 0 12px rgba(245,158,11,0.2)' : 'none',
                }}
                onMouseEnter={e => {
                  if (!enableHook) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(245,158,11,0.3)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(245,158,11,0.06)';
                  }
                }}
                onMouseLeave={e => {
                  if (!enableHook) {
                    (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.08)';
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.03)';
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {enableHook ? '✅ Enabled' : '⚫ Disabled'}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>
                      {enableHook ? 'AI curiosity hook prepended — stops the scroll instantly' : 'No hook intro — main clip starts immediately'}
                    </div>
                  </div>
                  <div style={{ fontSize: 16 }}>
                    {enableHook ? '⚡' : '💤'}
                  </div>
                </div>
              </button>
            </div>

            {/* AI Multi-Language Auto-Dubbing Selector */}
            <div style={{ marginBottom: 28 }}>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                🌍 AI Auto-Dubbing & Voice Clone
              </label>
              <select
                value={targetLanguage}
                onChange={e => setTargetLanguage(e.target.value)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: targetLanguage !== 'none' ? '2px solid #ec4899' : '1px solid rgba(255,255,255,0.08)',
                  background: targetLanguage !== 'none' ? 'rgba(236,72,153,0.12)' : 'rgba(255,255,255,0.03)',
                  color: targetLanguage !== 'none' ? '#f472b6' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                  fontFamily: 'inherit',
                  outline: 'none',
                }}
              >
                <option value="none" style={{ background: '#12121a', color: '#fff' }}>🇺🇸 English (Original Audio)</option>
                <option value="es" style={{ background: '#12121a', color: '#fff' }}>🇪🇸 Spanish (Español Dubbing)</option>
                <option value="hi" style={{ background: '#12121a', color: '#fff' }}>🇮🇳 Hindi (हिंदी Dubbing)</option>
                <option value="de" style={{ background: '#12121a', color: '#fff' }}>🇩🇪 German (Deutsch Dubbing)</option>
                <option value="ja" style={{ background: '#12121a', color: '#fff' }}>🇯🇵 Japanese (日本語 Dubbing)</option>
                <option value="pt" style={{ background: '#12121a', color: '#fff' }}>🇧🇷 Portuguese (Português Dubbing)</option>
                <option value="fr" style={{ background: '#12121a', color: '#fff' }}>🇫🇷 French (Français Dubbing)</option>
              </select>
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
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes slideUp { from { opacity: 0; transform: translateY(30px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
            .modal-scroll::-webkit-scrollbar { width: 5px; }
            .modal-scroll::-webkit-scrollbar-track { background: transparent; }
            .modal-scroll::-webkit-scrollbar-thumb { background: rgba(99,102,241,0.4); border-radius: 99px; }
            .modal-scroll::-webkit-scrollbar-thumb:hover { background: rgba(99,102,241,0.7); }
          `}} />
        </div>
      )}
    </>
  );
}

