'use client';
import { useState, useEffect, useRef, useMemo } from 'react';
import { listClips, deleteClip, downloadClipUrl, thumbnailUrl, publishNow, restyleClip, getClipMetadata } from '@/lib/api';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

const STATUS_COLORS: Record<string, string> = {
  draft: 'badge-muted', queued: 'badge-warning',
  published: 'badge-success', failed: 'badge-danger',
};

const SCORE_LABEL = (s: number) =>
  s >= 8.5 ? { label: '🔥 Viral', color: '#10b981' }
  : s >= 7  ? { label: '⚡ High',  color: '#f59e0b' }
  : s >= 5  ? { label: '👍 Good',  color: '#6366f1' }
  :           { label: '💤 Low',   color: '#6b7280' };

function ScoreRing({ score }: { score: number }) {
  const { color } = SCORE_LABEL(score);
  return (
    <div className="score-ring" style={{ background: `${color}22`, border: `2px solid ${color}` }}>
      <span style={{ fontSize: 11, fontWeight: 700, color }}>{score.toFixed(1)}</span>
    </div>
  );
}

function PreviewModal({ clip, onClose, onRestyled }: { clip: any; onClose: () => void; onRestyled?: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [restyleStyle, setRestyleStyle] = useState('modern_pop');
  const [restyling, setRestyling] = useState(false);
  const [restyleMsg, setRestyleMsg] = useState('');
  const [videoVersion, setVideoVersion] = useState(0);
  const [meta, setMeta] = useState<any>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  useEffect(() => {
    getClipMetadata(clip.id).then(d => {
      if (d && d.title) setMeta(d);
    }).catch(() => {});
  }, [clip.id]);

  const handleRestyle = async () => {
    setRestyling(true);
    setRestyleMsg('');
    try {
      await restyleClip(clip.id, restyleStyle);
      setRestyleMsg(`✅ Restyled to "${restyleStyle}"!`);
      setVideoVersion(v => v + 1);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.load();
          videoRef.current.play().catch(() => {});
        }
      }, 150);
      if (onRestyled) onRestyled();
    } catch (e: any) {
      setRestyleMsg(`❌ ${e.message || 'Restyle failed'}`);
    }
    setRestyling(false);
  };

  const RESTYLE_OPTIONS = [
    { key: 'modern_pop',  label: '✨ Modern Pop',    color: '#8b5cf6' },
    { key: 'hormozi',     label: '💥 Hormozi',        color: '#f59e0b' },
    { key: 'tiktok',      label: '📝 TikTok Box',     color: '#06b6d4' },
    { key: 'minimal',     label: '🔤 Minimal',        color: '#6b7280' },
  ];

  const sl = SCORE_LABEL(clip.score);
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(10px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '20px',
        overflow: 'hidden',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          display: 'flex', gap: 24, alignItems: 'flex-start',
          maxWidth: '90vw', maxHeight: '90vh',
          overflow: 'hidden',
          flexWrap: 'wrap',
        }}
      >
        {/* ── Phone frame ── */}
        <div style={{ flexShrink: 0 }}>
          <div style={{
            width: 320, height: 568,
            background: '#000', borderRadius: 20,
            overflow: 'hidden',
            boxShadow: '0 32px 80px rgba(0,0,0,0.8)',
            border: '2px solid rgba(255,255,255,0.12)',
            position: 'relative',
          }}>
            <video
              ref={videoRef}
              autoPlay controls
              style={{
                width: '100%', height: '100%',
                objectFit: 'cover',
                background: '#000',
                display: 'block',
              }}
              src={`${API_BASE}/api/clips/${clip.id}/download?v=${videoVersion}`}
            />
            {/* Notch */}
            <div style={{
              position: 'absolute', top: 0, left: 0, right: 0,
              height: 24, background: 'rgba(0,0,0,0.55)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 9, color: 'rgba(255,255,255,0.45)', letterSpacing: 1,
              pointerEvents: 'none', userSelect: 'none',
            }}>9:16 SHORTS FORMAT</div>
          </div>
          {/* Home bar */}
          <div style={{
            width: 320, height: 16, background: 'rgba(255,255,255,0.03)',
            borderRadius: '0 0 20px 20px',
            border: '2px solid rgba(255,255,255,0.06)', borderTop: 'none',
          }} />
        </div>

        {/* ── Sidebar ── */}
        <div style={{ width: 270, color: '#fff', minWidth: 0, maxHeight: '90vh', overflowY: 'auto' }}>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 6, fontFamily: "'Space Grotesk',sans-serif", wordBreak: 'break-word' }}>
            {clip.title}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', marginBottom: 16 }}>
            {clip.start_time?.toFixed(1)}s – {clip.end_time?.toFixed(1)}s &nbsp;·&nbsp; {Math.floor(clip.duration)}s clip
          </div>

          {/* Score */}
          <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 4 }}>VIRAL SCORE</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 800, color: sl.color }}>
                {clip.score.toFixed(1)}<span style={{ fontSize: 12, color: 'rgba(255,255,255,0.3)' }}>/10</span>
              </div>
              <span style={{ fontSize: 11, fontWeight: 600, color: sl.color }}>{sl.label}</span>
            </div>
          </div>

          {/* Status */}
          <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 4 }}>STATUS</div>
            <span className={`badge ${STATUS_COLORS[clip.publish_status] || 'badge-muted'}`}>{clip.publish_status}</span>
          </div>

          {/* Caption */}
          {clip.caption && (
            <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 4 }}>📝 CAPTION</div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.8)', lineHeight: 1.6, wordBreak: 'break-word', fontWeight: 500 }}>
                "{clip.caption}"
              </div>
            </div>
          )}

          {/* Source */}
          {clip.source_title && (
            <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 4 }}>SOURCE VIDEO</div>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', lineHeight: 1.5, wordBreak: 'break-word' }}>{clip.source_title}</div>
            </div>
          )}

          {/* ── Restyle Panel ── */}
          <div style={{
            background: 'rgba(99,102,241,0.08)',
            border: '1px solid rgba(99,102,241,0.25)',
            borderRadius: 12, padding: '14px', marginBottom: 10,
          }}>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.45)', marginBottom: 10, letterSpacing: 0.8, textTransform: 'uppercase' }}>🎨 Restyle Captions</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10 }}>
              {RESTYLE_OPTIONS.map(opt => (
                <button
                  key={opt.key}
                  onClick={() => setRestyleStyle(opt.key)}
                  style={{
                    padding: '8px 10px', borderRadius: 8, cursor: 'pointer',
                    fontSize: 11, fontWeight: 600, textAlign: 'left',
                    border: restyleStyle === opt.key ? `2px solid ${opt.color}` : '1px solid rgba(255,255,255,0.1)',
                    background: restyleStyle === opt.key ? `${opt.color}22` : 'rgba(255,255,255,0.04)',
                    color: restyleStyle === opt.key ? opt.color : 'rgba(255,255,255,0.6)',
                    transition: 'all 0.15s',
                  }}
                >{opt.label}</button>
              ))}
            </div>
            <button
              onClick={handleRestyle}
              disabled={restyling}
              style={{
                width: '100%', padding: '10px', borderRadius: 8,
                background: restyling ? 'rgba(99,102,241,0.3)' : 'linear-gradient(135deg,#6366f1,#8b5cf6)',
                border: 'none', color: '#fff', fontWeight: 700,
                fontSize: 12, cursor: restyling ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s',
              }}
            >
              {restyling ? '⏳ Restyling…' : '🔄 Apply Style'}
            </button>
            {restyleMsg && (
              <div style={{ fontSize: 11, marginTop: 8, color: restyleMsg.startsWith('✅') ? '#10b981' : '#f87171', textAlign: 'center' }}>
                {restyleMsg}
              </div>
            )}
          </div>

          {/* AI Generated Metadata */}
          {meta && (
            <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', borderRadius: 12, padding: '12px 14px', marginBottom: 16 }}>
              <div style={{ fontSize: 10, color: 'var(--success)', fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 4 }}>
                ✨ AI METADATA READY
              </div>
              
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.4)', marginBottom: 2 }}>TITLE</div>
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.85)', lineHeight: 1.4 }}>{meta.title}</div>
              </div>
              
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.4)', marginBottom: 2 }}>DESCRIPTION & TAGS</div>
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', lineHeight: 1.4, maxHeight: 60, overflowY: 'auto' }}>
                  {meta.description}
                  {meta.hashtags && meta.hashtags.length > 0 && (
                    <div style={{ color: 'var(--accent)', marginTop: 4 }}>
                      {Array.isArray(meta.hashtags) ? meta.hashtags.join(' ') : meta.hashtags}
                    </div>
                  )}
                </div>
              </div>
              
              {meta.pinned_comment && (
                <div>
                  <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.4)', marginBottom: 2 }}>PINNED COMMENT</div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', fontStyle: 'italic' }}>&quot;{meta.pinned_comment}&quot;</div>
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            <a href={downloadClipUrl(clip.id)} download
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                padding: '10px 14px', borderRadius: 10, background: 'rgba(99,102,241,0.18)',
                border: '1px solid rgba(99,102,241,0.4)', color: '#a5b4fc',
                fontWeight: 600, fontSize: 13, textDecoration: 'none',
              }}>⬇️ Download MP4</a>
            {clip.publish_status !== 'published' && (
              <a href={`/publish?clip=${clip.id}`}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  padding: '10px 14px', borderRadius: 10,
                  background: 'linear-gradient(135deg,#6366f1,#8b5cf6)',
                  color: '#fff', fontWeight: 600, fontSize: 13, textDecoration: 'none',
                }}>🚀 Publish to YouTube Shorts</a>
            )}
            <button onClick={onClose}
              style={{
                padding: '8px 14px', borderRadius: 10, background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.5)',
                fontWeight: 500, fontSize: 12, cursor: 'pointer',
              }}>✕ Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}


// ── Toolbar pill button ──────────────────────────────────────────────────────
function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} style={{
      padding: '6px 14px', borderRadius: 20, border: '1px solid',
      fontSize: 12, fontWeight: 500, cursor: 'pointer', transition: 'all 0.15s',
      background: active ? 'rgba(99,102,241,0.18)' : 'transparent',
      borderColor: active ? 'var(--accent)' : 'var(--border)',
      color: active ? 'var(--accent)' : 'var(--text-secondary)',
    }}>{children}</button>
  );
}

// ── Main page ────────────────────────────────────────────────────────────────
export default function ClipsPage() {
  const [clips, setClips]             = useState<any[]>([]);
  const [loading, setLoading]         = useState(true);
  const [filter, setFilter]           = useState<'all' | 'draft' | 'published'>('all');
  const [sortBy, setSortBy]           = useState<'score' | 'date' | 'duration'>('date');
  const [groupBySource, setGroupBySource] = useState(false);
  const [search, setSearch]           = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [imgErrors, setImgErrors]     = useState<Set<string>>(new Set());
  const [previewClip, setPreviewClip] = useState<any | null>(null);

  const parseUTC = (dateStr: string) => {
    if (!dateStr) return new Date(0);
    const cleanStr = (dateStr.endsWith('Z') || dateStr.includes('+') || (dateStr.slice(10).includes('-')))
      ? dateStr
      : dateStr + 'Z';
    return new Date(cleanStr);
  };

  const load = () => {
    setLoading(true);
    listClips()
      .then(data => { setClips(data); setLoading(false); })
      .catch(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this clip?')) return;
    await deleteClip(id);
    setClips(c => c.filter(x => x.id !== id));
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === processed.length) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(processed.map(c => c.id)));
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!confirm(`Delete ${selectedIds.size} selected clip${selectedIds.size > 1 ? 's' : ''}?`)) return;
    for (const id of Array.from(selectedIds)) {
      try {
        await deleteClip(id);
      } catch (err) {
        console.error('Bulk delete failed for', id, err);
      }
    }
    setClips(c => c.filter(x => !selectedIds.has(x.id)));
    setSelectedIds(new Set());
  };

  const handleBulkPublish = async () => {
    if (selectedIds.size === 0) return;
    if (!confirm(`Publish ${selectedIds.size} selected clip${selectedIds.size > 1 ? 's' : ''}?`)) return;
    const failed: string[] = [];
    for (const id of Array.from(selectedIds)) {
      try {
        await publishNow({ clip_id: id });
      } catch (err) {
        failed.push(id);
      }
    }
    if (failed.length > 0) {
      alert(`${failed.length} clip${failed.length > 1 ? 's' : ''} failed to publish.`);
    }
    setSelectedIds(new Set());
    load();
  };

  // ── derived list ─────────────────────────────────────────────────────────
  const processed = useMemo(() => {
    let list = [...clips];

    // 1. status filter
    if (filter !== 'all') list = list.filter(c => c.publish_status === filter);

    // 2. search
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(c =>
        c.title?.toLowerCase().includes(q) ||
        c.source_title?.toLowerCase().includes(q)
      );
    }

    // 3. sort
    list.sort((a, b) => {
      if (sortBy === 'score')    return b.score - a.score;
      if (sortBy === 'duration') return b.duration - a.duration;
      // date
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    return list;
  }, [clips, filter, search, sortBy]);

  // ── group by source video ─────────────────────────────────────────────────
  const grouped = useMemo(() => {
    if (!groupBySource) return { 'All Clips': processed };
    return processed.reduce<Record<string, any[]>>((acc, c) => {
      const key = c.source_title || 'Unknown Source';
      (acc[key] = acc[key] || []).push(c);
      return acc;
    }, {});
  }, [processed, groupBySource]);

  const formatDuration = (s: number) => `${Math.floor(s)}s`;
  const formatDate     = (s: string) => {
    if (!s) return '—';
    return new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  };

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <div className="animate-fade-up">
      {previewClip && <PreviewModal clip={previewClip} onClose={() => setPreviewClip(null)} onRestyled={load} />}

      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif" }}>
          🎬 Clips Library
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 4 }}>
          {clips.length} clips generated · AI-scored and ready to publish · 9:16 portrait format
        </p>
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
        marginBottom: 24,
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid var(--border)',
        borderRadius: 14, padding: '12px 16px',
      }}>
        {/* Search */}
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
          <span style={{
            position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
            fontSize: 14, color: 'var(--text-muted)', pointerEvents: 'none',
          }}>🔍</span>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by title or source…"
            style={{
              width: '100%', paddingLeft: 32, paddingRight: 12,
              height: 34, borderRadius: 8,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--border)',
              color: 'var(--text-primary)', fontSize: 13, outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>

        <div style={{ width: 1, height: 24, background: 'var(--border)' }} />

        {/* Status filter */}
        <div style={{ display: 'flex', gap: 6 }}>
          {(['all', 'draft', 'published'] as const).map(f => (
            <Pill key={f} active={filter === f} onClick={() => setFilter(f)}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </Pill>
          ))}
        </div>

        <div style={{ width: 1, height: 24, background: 'var(--border)' }} />

        {/* Sort */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, letterSpacing: 0.5 }}>SORT</span>
          {(['score', 'date', 'duration'] as const).map(s => (
            <Pill key={s} active={sortBy === s} onClick={() => setSortBy(s)}>
              {s === 'score' ? '⭐ Score' : s === 'date' ? '📅 Date' : '⏱ Duration'}
            </Pill>
          ))}
        </div>

        <div style={{ width: 1, height: 24, background: 'var(--border)' }} />

        {/* Group toggle */}
        <Pill active={groupBySource} onClick={() => setGroupBySource(v => !v)}>
          📁 Group by Source
        </Pill>

        {selectedIds.size > 0 ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {selectedIds.size} selected
            </span>
            <button onClick={handleBulkPublish} className="btn-primary" style={{ padding: '8px 12px', fontSize: 12 }}>
              🚀 Publish
            </button>
            <button onClick={handleBulkDelete} className="btn-danger" style={{ padding: '8px 12px', fontSize: 12 }}>
              🗑 Delete
            </button>
            <button onClick={() => setSelectedIds(new Set())} className="btn-ghost" style={{ padding: '8px 12px', fontSize: 12 }}>
              ✕ Clear
            </button>
          </div>
        ) : (
          <button onClick={handleSelectAll} className="btn-ghost" style={{ padding: '8px 12px', fontSize: 12 }}>
            {selectedIds.size === processed.length ? '☐' : '☑'} Select all
          </button>
        )}

        {/* Result count */}
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
          {processed.length} clip{processed.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* ── Content ─────────────────────────────────────────────────────── */}
      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 16 }}>
          {[...Array(6)].map((_, i) => (
            <div key={i} className="clip-card" style={{ padding: 0 }}>
              <div className="skeleton" style={{ height: 200 }} />
              <div style={{ padding: 14 }}>
                <div className="skeleton" style={{ height: 14, marginBottom: 8, width: '80%' }} />
                <div className="skeleton" style={{ height: 12, width: '50%' }} />
              </div>
            </div>
          ))}
        </div>
      ) : processed.length === 0 ? (
        <div className="glass" style={{ padding: 60, textAlign: 'center' }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>{search ? '🔍' : '✂️'}</div>
          <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>
            {search ? 'No clips match your search' : 'No clips yet'}
          </h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: 20 }}>
            {search ? 'Try a different keyword or clear the search.' : 'Process a video from the dashboard to generate clips.'}
          </p>
          {!search && <a href="/" className="btn-primary">Go to Dashboard →</a>}
          {search  && <button onClick={() => setSearch('')} className="btn-primary">Clear Search</button>}
        </div>
      ) : (
        Object.entries(grouped).map(([group, groupClips]) => (
          <div key={group} style={{ marginBottom: groupBySource ? 36 : 0 }}>
            {/* Group header — only show when grouping is on */}
            {groupBySource && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                marginBottom: 14,
              }}>
                <div style={{
                  fontSize: 13, fontWeight: 700, color: 'var(--text-primary)',
                  fontFamily: "'Space Grotesk', sans-serif",
                  maxWidth: 420, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  📁 {group}
                </div>
                <div style={{
                  fontSize: 11, color: 'var(--text-muted)',
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid var(--border)',
                  borderRadius: 20, padding: '2px 10px',
                }}>
                  {groupClips.length} clip{groupClips.length !== 1 ? 's' : ''}
                </div>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              </div>
            )}

            {/* Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 16 }}>
              {groupClips.map(clip => {
                const sl = SCORE_LABEL(clip.score);
                return (
                  <div key={clip.id} className="clip-card">
                    {/* Thumbnail */}
                    <div
                      onClick={() => setPreviewClip(clip)}
                      style={{
                        position: 'relative', aspectRatio: '9 / 16',
                        background: 'var(--bg-secondary)',
                        overflow: 'hidden', cursor: 'pointer', maxHeight: 340,
                      }}
                    >
                      {!imgErrors.has(clip.id) ? (
                        <img
                          src={thumbnailUrl(clip.id)}
                          alt={clip.title}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={() => setImgErrors(s => new Set([...s, clip.id]))}
                        />
                      ) : (
                        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40 }}>🎬</div>
                      )}

                      {/* Play overlay */}
                      <div style={{
                        position: 'absolute', inset: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'rgba(0,0,0,0)', transition: 'background 0.2s',
                      }}
                        onMouseEnter={e => (e.currentTarget.style.background = 'rgba(0,0,0,0.4)')}
                        onMouseLeave={e => (e.currentTarget.style.background = 'rgba(0,0,0,0)')}
                      >
                        <div style={{
                          width: 52, height: 52, borderRadius: '50%',
                          background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(8px)',
                          border: '2px solid rgba(255,255,255,0.4)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 20, transition: 'transform 0.15s',
                        }}>▶️</div>
                      </div>

                      {/* Overlay badges */}
                      <div style={{ position: 'absolute', top: 8, left: 8, zIndex: 5, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <label
                          onClick={e => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.6)', borderRadius: 999, padding: '4px 8px', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(clip.id)}
                            onChange={e => { e.stopPropagation(); handleSelect(clip.id); }}
                            style={{ width: 14, height: 14, accentColor: '#8b5cf6' }}
                          />
                          <ScoreRing score={clip.score} />
                        </label>
                        {clip.created_at && (Date.now() - parseUTC(clip.created_at).getTime()) < 3600000 && (
                          <span style={{
                            background: 'linear-gradient(135deg, #10b981, #059669)',
                            color: '#fff',
                            padding: '2px 8px',
                            borderRadius: 6,
                            fontSize: 9,
                            fontWeight: 800,
                            boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)',
                            letterSpacing: '0.05em',
                          }}>NEW</span>
                        )}
                      </div>
                      </div>
                      <div style={{ position: 'absolute', top: 8, right: 8 }}>
                        <span className="badge badge-muted" style={{ fontSize: 10 }}>
                          {formatDuration(clip.duration)}
                        </span>
                      </div>
                      {/* Score label ribbon */}
                      <div style={{
                        position: 'absolute', bottom: 36, left: 8,
                        background: `${sl.color}22`,
                        border: `1px solid ${sl.color}55`,
                        borderRadius: 20,
                        padding: '2px 8px', fontSize: 10, fontWeight: 700, color: sl.color,
                      }}>{sl.label}</div>
                      <div style={{ position: 'absolute', bottom: 8, left: 8 }}>
                        <span className={`badge ${STATUS_COLORS[clip.publish_status] || 'badge-muted'}`} style={{ fontSize: 10 }}>
                          {clip.publish_status}
                        </span>
                      </div>
                      <div style={{ position: 'absolute', bottom: 8, right: 8 }}>
                        <span className="badge badge-muted" style={{ fontSize: 10, background: 'rgba(0,0,0,0.6)' }}>9:16</span>
                      </div>
                    </div>

                    {/* Info */}
                    <div style={{ padding: '14px 16px' }}>
                      <h3 style={{
                        fontSize: 13, fontWeight: 600, marginBottom: 2, lineHeight: 1.4,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>{clip.title}</h3>
                      {clip.source_title && !groupBySource && (
                        <p style={{
                          fontSize: 10, color: 'var(--text-muted)', marginBottom: 2,
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>📁 {clip.source_title}</p>
                      )}
                      <p style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 12 }}>
                        {clip.start_time?.toFixed(1)}s – {clip.end_time?.toFixed(1)}s · {formatDate(clip.created_at)}
                      </p>

                      {/* Actions */}
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          onClick={() => setPreviewClip(clip)}
                          className="btn-ghost"
                          style={{ flex: 1, justifyContent: 'center', fontSize: 12, padding: '7px 8px' }}
                        >▶ Preview</button>
                        <a href={downloadClipUrl(clip.id)} download
                          className="btn-ghost"
                          style={{ flex: 1, justifyContent: 'center', fontSize: 12, padding: '7px 8px' }}>
                          ⬇️ Save
                        </a>
                        {clip.publish_status !== 'published' && (
                          <a href={`/publish?clip=${clip.id}`}
                            className="btn-primary"
                            style={{ flex: 1, justifyContent: 'center', fontSize: 12, padding: '7px 8px' }}>
                            🚀
                          </a>
                        )}
                        <button onClick={() => handleDelete(clip.id)} className="btn-danger" style={{ padding: '7px 10px', fontSize: 13 }}>🗑</button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
