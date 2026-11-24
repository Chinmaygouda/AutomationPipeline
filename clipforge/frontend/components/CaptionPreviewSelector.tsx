'use client';

import React, { useId, useRef, useState } from 'react';
import {
  CANONICAL_CAPTION_PRESETS,
  REMOTION_CAPTION_PRESETS,
  resolveCaptionStyleId,
  formatCaptionStyleName,
  type CaptionPresetMetadata,
} from '@/lib/captionPresets';

export {
  CANONICAL_CAPTION_PRESETS,
  REMOTION_CAPTION_PRESETS,
  resolveCaptionStyleId,
  formatCaptionStyleName,
  type CaptionPresetMetadata,
};

export interface CaptionPreset extends CaptionPresetMetadata {
  renderPreview: (selected: boolean) => React.ReactNode;
}

export interface CaptionPreviewSelectorProps {
  value?: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  label?: string;
  description?: string;
  badge?: string;
  className?: string;
  columns?: number | 'auto';
  compact?: boolean;
}

export const CAPTION_PRESETS: CaptionPreset[] = [
  // ── 1. Hormozi Bold ────────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[0],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(0, 0, 0, 0.88)',
          padding: '5px 12px',
          borderRadius: 8,
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.75)',
        }}
      >
        <span
          style={{
            fontFamily: "'Montserrat', 'Impact', -apple-system, sans-serif",
            fontWeight: 900,
            fontStyle: 'italic',
            fontSize: '13px',
            textTransform: 'uppercase',
            color: '#FFFFFF',
            WebkitTextStroke: '0.8px #000000',
            textShadow: '1px 1px 0 #000, 0 2px 4px rgba(0,0,0,0.8)',
            letterSpacing: '0.03em',
          }}
        >
          THIS IS
        </span>
        <span
          className="caption-anim-hormozi"
          style={{
            fontFamily: "'Montserrat', 'Impact', -apple-system, sans-serif",
            fontWeight: 900,
            fontStyle: 'italic',
            fontSize: '14px',
            textTransform: 'uppercase',
            color: '#FFE600',
            WebkitTextStroke: '0.9px #000000',
            textShadow: '1px 1px 0 #000, 0 0 10px rgba(255, 230, 0, 0.7)',
            letterSpacing: '0.04em',
            display: 'inline-block',
          }}
        >
          INSANE
        </span>
        <span style={{ fontSize: '12px', display: 'inline-block' }}>🔥</span>
      </div>
    ),
  },

  // ── 2. MrBeast Dynamic ─────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[1],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'linear-gradient(135deg, #FF2A00 0%, #D91B00 100%)',
          padding: '5px 12px',
          borderRadius: 8,
          border: '1.5px solid #000000',
          boxShadow: '0 4px 14px rgba(255, 42, 0, 0.45), 0 2px 0 #000',
          transform: 'rotate(-2deg)',
        }}
      >
        <span
          style={{
            fontFamily: "'Bangers', 'Impact', -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: '14px',
            textTransform: 'uppercase',
            color: '#FFFFFF',
            WebkitTextStroke: '1px #000000',
            textShadow: '2px 2px 0 #000',
            letterSpacing: '0.05em',
          }}
        >
          WE WON
        </span>
        <span
          className="caption-anim-beast"
          style={{
            fontFamily: "'Bangers', 'Impact', -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: '15px',
            textTransform: 'uppercase',
            color: '#FFCC00',
            WebkitTextStroke: '1.2px #000000',
            textShadow: '2px 2px 0 #000, 0 0 12px rgba(255, 204, 0, 0.8)',
            letterSpacing: '0.05em',
            display: 'inline-block',
          }}
        >
          $1,000,000!
        </span>
        <span style={{ fontSize: '13px', display: 'inline-block' }}>⚡</span>
      </div>
    ),
  },

  // ── 3. Devin Modern ────────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[2],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(15, 23, 42, 0.82)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          padding: '5px 14px',
          borderRadius: 20,
          border: '1px solid rgba(56, 189, 248, 0.4)',
          boxShadow: '0 4px 16px rgba(56, 189, 248, 0.22)',
        }}
      >
        <span
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 700,
            fontSize: '12.5px',
            color: '#F8FAFC',
            letterSpacing: '-0.01em',
          }}
        >
          Building the
        </span>
        <span
          className="caption-anim-devin"
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 800,
            fontSize: '13px',
            textTransform: 'uppercase',
            color: '#38BDF8',
            letterSpacing: '0.02em',
            display: 'inline-block',
          }}
        >
          FUTURE
        </span>
        <span style={{ fontSize: '11px', display: 'inline-block' }}>💎</span>
      </div>
    ),
  },

  // ── 4. Cyber Neon ──────────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[3],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          background: 'rgba(10, 5, 22, 0.82)',
          padding: '5px 12px',
          borderRadius: 8,
          border: '1px solid rgba(0, 240, 255, 0.35)',
          boxShadow: '0 0 14px rgba(0, 240, 255, 0.25)',
        }}
      >
        <span
          style={{
            fontFamily: "'Orbitron', 'Space Grotesk', -apple-system, sans-serif",
            fontWeight: 800,
            fontSize: '12px',
            textTransform: 'uppercase',
            color: '#FFFFFF',
            letterSpacing: '0.08em',
            textShadow: '0 0 6px #00F0FF',
          }}
        >
          CYBER
        </span>
        <span
          className="caption-anim-neon"
          style={{
            fontFamily: "'Orbitron', 'Space Grotesk', -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: '13px',
            textTransform: 'uppercase',
            color: '#00F0FF',
            letterSpacing: '0.09em',
            display: 'inline-block',
          }}
        >
          PULSE
        </span>
        <span style={{ fontSize: '11px', display: 'inline-block' }}>🔮</span>
      </div>
    ),
  },

  // ── 5. Heavy Stroke ────────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[4],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 8px',
        }}
      >
        <span
          style={{
            fontFamily: "'Impact', 'Montserrat', Arial Black, sans-serif",
            fontWeight: 900,
            fontSize: '14px',
            textTransform: 'uppercase',
            color: '#FFFFFF',
            WebkitTextStroke: '1.4px #000000',
            textShadow: '2px 2px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 0 3px 6px rgba(0,0,0,0.9)',
            letterSpacing: '0.04em',
          }}
        >
          HIGH
        </span>
        <span
          className="caption-anim-stroke"
          style={{
            fontFamily: "'Impact', 'Montserrat', Arial Black, sans-serif",
            fontWeight: 900,
            fontSize: '15px',
            textTransform: 'uppercase',
            color: '#FACC15',
            WebkitTextStroke: '1.4px #000000',
            textShadow: '2px 2px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 0 0 10px rgba(250, 204, 21, 0.6)',
            letterSpacing: '0.04em',
            display: 'inline-block',
          }}
        >
          CONTRAST
        </span>
        <span style={{ fontSize: '13px', display: 'inline-block' }}>🥊</span>
      </div>
    ),
  },

  // ── 6. Clean Subtitles ─────────────────────────────────────────────────────
  {
    ...CANONICAL_CAPTION_PRESETS[5],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(0, 0, 0, 0.65)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          padding: '4px 14px',
          borderRadius: 9999,
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.5)',
        }}
      >
        <span
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 500,
            fontSize: '11.5px',
            color: '#CBD5E1',
            letterSpacing: '0.01em',
          }}
        >
          Every word counts
        </span>
        <span
          className="caption-anim-clean"
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 700,
            fontSize: '11.5px',
            color: '#FFFFFF',
            display: 'inline-block',
          }}
        >
          elegantly
        </span>
        <span style={{ fontSize: '10px', display: 'inline-block' }}>✨</span>
      </div>
    ),
  },

  // ── 7. Submagic Glass Pill (Remotion) ──────────────────────────────────────
  {
    ...REMOTION_CAPTION_PRESETS[0],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          padding: '5px 14px',
          borderRadius: 9999,
          border: '1.5px solid rgba(56, 189, 248, 0.45)',
          boxShadow: '0 4px 18px rgba(56, 189, 248, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
        }}
      >
        <span
          style={{
            fontFamily: "'Montserrat', 'Inter', -apple-system, sans-serif",
            fontWeight: 800,
            fontSize: '12px',
            color: '#FFFFFF',
            letterSpacing: '0.02em',
          }}
        >
          NEXT LEVEL
        </span>
        <span
          className="caption-anim-submagic"
          style={{
            fontFamily: "'Montserrat', 'Inter', -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: '13px',
            color: '#38BDF8',
            letterSpacing: '0.04em',
            textShadow: '0 0 10px rgba(56, 189, 248, 0.8)',
            display: 'inline-block',
          }}
        >
          CREATIVITY
        </span>
        <span style={{ fontSize: '11px', display: 'inline-block' }}>✨</span>
      </div>
    ),
  },

  // ── 8. Karaoke Swipe (Remotion) ────────────────────────────────────────────
  {
    ...REMOTION_CAPTION_PRESETS[1],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(0, 0, 0, 0.85)',
          padding: '4px 12px',
          borderRadius: 8,
          border: '1px solid rgba(250, 204, 21, 0.3)',
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.65)',
        }}
      >
        <span
          style={{
            fontFamily: "'Montserrat', 'Inter', -apple-system, sans-serif",
            fontWeight: 800,
            fontSize: '12.5px',
            color: '#94A3B8',
            letterSpacing: '0.02em',
          }}
        >
          SING IT
        </span>
        <span
          className="caption-anim-karaoke"
          style={{
            fontFamily: "'Montserrat', 'Inter', -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: '13.5px',
            color: '#000000',
            background: 'linear-gradient(135deg, #FDE047 0%, #FACC15 100%)',
            padding: '2px 7px',
            borderRadius: 4,
            boxShadow: '0 2px 8px rgba(250, 204, 21, 0.45)',
            letterSpacing: '0.04em',
            display: 'inline-block',
          }}
        >
          LOUDER
        </span>
        <span style={{ fontSize: '11px', display: 'inline-block' }}>🎤</span>
      </div>
    ),
  },

  // ── 9. Newsroom Box (Remotion) ─────────────────────────────────────────────
  {
    ...REMOTION_CAPTION_PRESETS[2],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(24, 24, 27, 0.95)',
          padding: '5px 12px',
          borderRadius: 6,
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.8)',
        }}
      >
        <span
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 700,
            fontSize: '11.5px',
            color: '#E4E4E7',
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
          }}
        >
          BREAKING
        </span>
        <span
          className="caption-anim-newsroom"
          style={{
            fontFamily: "'Inter', -apple-system, sans-serif",
            fontWeight: 800,
            fontSize: '11.5px',
            color: '#000000',
            background: '#F59E0B',
            padding: '2px 6px',
            borderRadius: 3,
            letterSpacing: '0.04em',
            display: 'inline-block',
            textTransform: 'uppercase',
          }}
        >
          UPDATE
        </span>
        <span style={{ fontSize: '10px', display: 'inline-block' }}>📰</span>
      </div>
    ),
  },

  // ── 10. Neon Glitch Split (Remotion) ───────────────────────────────────────
  {
    ...REMOTION_CAPTION_PRESETS[3],
    renderPreview: (selected: boolean) => (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(5, 5, 10, 0.9)',
          padding: '4px 10px',
          borderRadius: 6,
          border: '1px solid rgba(236, 72, 153, 0.35)',
          boxShadow: '0 0 16px rgba(236, 72, 153, 0.25)',
        }}
      >
        <span
          style={{
            fontFamily: "'Anton', 'Impact', sans-serif",
            fontSize: '14px',
            color: '#00F0FF',
            letterSpacing: '0.06em',
            textShadow: '-1.5px 0 #FF0055, 1.5px 0 #00FFFF',
            textTransform: 'uppercase',
          }}
        >
          SYSTEM
        </span>
        <span
          className="caption-anim-glitch"
          style={{
            fontFamily: "'Anton', 'Impact', sans-serif",
            fontSize: '15px',
            color: '#FFFFFF',
            letterSpacing: '0.07em',
            textShadow: '-2px 0 #EC4899, 2px 0 #00F0FF',
            display: 'inline-block',
            textTransform: 'uppercase',
          }}
        >
          OVERRIDE
        </span>
        <span style={{ fontSize: '11px', display: 'inline-block' }}>⚡</span>
      </div>
    ),
  },
];

export default function CaptionPreviewSelector({
  value,
  onChange,
  disabled = false,
  label = 'Caption Style Preset',
  description = 'Choose a visual typography and animation preset for your clip subtitles.',
  badge = 'Kinetic ASS Engine',
  className = '',
  columns,
  compact = false,
}: CaptionPreviewSelectorProps) {
  const [engineFilter, setEngineFilter] = useState<'all' | 'libass' | 'remotion'>('all');
  const selectedId = resolveCaptionStyleId(value);
  const groupId = useId();
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const filteredPresets = CAPTION_PRESETS.filter((p) => {
    if (engineFilter === 'all') return true;
    const isRemotion = REMOTION_CAPTION_PRESETS.some((rp) => rp.id === p.id);
    return engineFilter === 'remotion' ? isRemotion : !isRemotion;
  });

  const handleSelect = (id: string) => {
    if (disabled) return;
    onChange(id);
  };

  const handleKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (disabled) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onChange(id);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const currentIndex = filteredPresets.findIndex((p) => p.id === id);
      const nextIndex = (currentIndex + 1) % filteredPresets.length;
      onChange(filteredPresets[nextIndex].id);
      itemRefs.current[nextIndex]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const currentIndex = filteredPresets.findIndex((p) => p.id === id);
      const prevIndex = (currentIndex - 1 + filteredPresets.length) % filteredPresets.length;
      onChange(filteredPresets[prevIndex].id);
      itemRefs.current[prevIndex]?.focus();
    }
  };

  return (
    <div className={`caption-preview-selector-container ${className}`.trim()} style={{ width: '100%' }}>
      {/* Self-contained Keyframe Animations & Hover Effects */}
      <style>{`
        @keyframes captionWordPunch {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.15) translateY(-1px); }
        }
        @keyframes captionBeastImpact {
          0%, 100% { transform: scale(1) rotate(-1deg); }
          30% { transform: scale(1.16) rotate(1deg); }
          70% { transform: scale(1.05) rotate(-2deg); }
        }
        @keyframes captionDevinGlow {
          0%, 100% {
            filter: drop-shadow(0 0 2px rgba(56, 189, 248, 0.4));
            opacity: 0.95;
          }
          50% {
            filter: drop-shadow(0 0 8px rgba(56, 189, 248, 0.95)) drop-shadow(0 0 14px rgba(56, 189, 248, 0.6));
            opacity: 1;
            transform: scale(1.04);
          }
        }
        @keyframes captionNeonPulse {
          0%, 100% {
            text-shadow: 0 0 6px #00F0FF, 0 0 12px #A855F7;
            transform: scale(1);
          }
          50% {
            text-shadow: 0 0 8px #00F0FF, 0 0 18px #00F0FF, 0 0 26px #EC4899, 0 0 34px #EC4899;
            transform: scale(1.06);
          }
        }
        @keyframes captionStrokePop {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.12); }
        }
        @keyframes captionCleanBreathe {
          0%, 100% { opacity: 0.85; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.04); }
        }
        @keyframes previewPlayProgress {
          0% { width: 15%; }
          50% { width: 78%; }
          100% { width: 15%; }
        }
        @keyframes livePulseDot {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(0.85); }
        }

        .caption-anim-hormozi { animation: captionWordPunch 1.8s infinite ease-in-out; }
        .caption-anim-beast { animation: captionBeastImpact 1.5s infinite ease-in-out; }
        .caption-anim-devin { animation: captionDevinGlow 2.2s infinite ease-in-out; }
        .caption-anim-neon { animation: captionNeonPulse 1.9s infinite ease-in-out; }
        .caption-anim-stroke { animation: captionStrokePop 1.7s infinite ease-in-out; }
        .caption-anim-clean { animation: captionCleanBreathe 2.4s infinite ease-in-out; }
        .caption-anim-submagic { animation: captionSubmagicGlow 2s infinite ease-in-out; }
        .caption-anim-karaoke { animation: captionKaraokeSwipe 1.6s infinite ease-in-out; }
        .caption-anim-newsroom { animation: captionNewsroomFlash 2.2s infinite ease-in-out; }
        .caption-anim-glitch { animation: captionGlitchSplit 1.2s infinite ease-in-out; }

        @keyframes captionSubmagicGlow {
          0%, 100% {
            filter: drop-shadow(0 0 3px rgba(56, 189, 248, 0.5));
            transform: scale(1);
          }
          50% {
            filter: drop-shadow(0 0 10px rgba(56, 189, 248, 1)) drop-shadow(0 0 18px rgba(56, 189, 248, 0.6));
            transform: scale(1.05);
          }
        }
        @keyframes captionKaraokeSwipe {
          0%, 100% { transform: scale(1); filter: brightness(1); }
          50% { transform: scale(1.08); filter: brightness(1.2); }
        }
        @keyframes captionNewsroomFlash {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.04); }
        }
        @keyframes captionGlitchSplit {
          0%, 100% { text-shadow: -2px 0 #EC4899, 2px 0 #00F0FF; transform: translate(0); }
          25% { text-shadow: -3px 0 #EC4899, 3px 0 #00F0FF; transform: translate(-1px, 0.5px); }
          75% { text-shadow: 2px 0 #EC4899, -2px 0 #00F0FF; transform: translate(1px, -0.5px); }
        }

        .caption-card-hover {
          transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1),
                      border-color 0.18s ease,
                      box-shadow 0.18s ease,
                      background 0.18s ease;
        }
        .caption-card-hover:hover {
          transform: translateY(-2px);
          border-color: rgba(255, 255, 255, 0.3) !important;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55) !important;
        }

        .caption-grid-layout {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
          gap: 10px;
          margin-bottom: 4px;
        }
        @media (min-width: 960px) {
          .caption-grid-5-col {
            grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
          }
        }
        @media (min-width: 760px) and (max-width: 959px) {
          .caption-grid-5-col {
            grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          }
        }
        @media (min-width: 800px) {
          .caption-grid-4-col {
            grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)) !important;
          }
        }
      `}</style>

      {/* Header */}
      {(label || description || badge) && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
            {label && (
              <label
                id={`${groupId}-label`}
                style={{
                  display: 'block',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  color: '#cbd5e1',
                  margin: 0,
                  letterSpacing: '-0.01em',
                }}
              >
                {label}
              </label>
            )}
            {badge && (
              <span
                style={{
                  fontSize: 10,
                  color: '#818cf8',
                  background: 'rgba(99, 102, 241, 0.12)',
                  border: '1px solid rgba(99, 102, 241, 0.28)',
                  padding: '1px 6px',
                  borderRadius: 4,
                  fontWeight: 600,
                  letterSpacing: '0.02em',
                }}
              >
                {badge}
              </span>
            )}
          </div>
          {description && (
            <p style={{ fontSize: '0.78rem', color: '#94a3b8', margin: 0, lineHeight: 1.35 }}>
              {description}
            </p>
          )}
        </div>
      )}

      {/* Engine Filter Pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setEngineFilter('all')}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '3px 10px',
            borderRadius: 20,
            border: engineFilter === 'all' ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
            background: engineFilter === 'all' ? 'rgba(99, 102, 241, 0.22)' : 'rgba(255, 255, 255, 0.04)',
            color: engineFilter === 'all' ? '#a5b4fc' : '#94a3b8',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          All Styles (10)
        </button>
        <button
          type="button"
          onClick={() => setEngineFilter('libass')}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '3px 10px',
            borderRadius: 20,
            border: engineFilter === 'libass' ? '1px solid #10b981' : '1px solid rgba(255, 255, 255, 0.08)',
            background: engineFilter === 'libass' ? 'rgba(16, 185, 129, 0.22)' : 'rgba(255, 255, 255, 0.04)',
            color: engineFilter === 'libass' ? '#34d399' : '#94a3b8',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          ⚡ Native Fast (libass)
        </button>
        <button
          type="button"
          onClick={() => setEngineFilter('remotion')}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '3px 10px',
            borderRadius: 20,
            border: engineFilter === 'remotion' ? '1px solid #a855f7' : '1px solid rgba(255, 255, 255, 0.08)',
            background: engineFilter === 'remotion' ? 'rgba(168, 85, 247, 0.22)' : 'rgba(255, 255, 255, 0.04)',
            color: engineFilter === 'remotion' ? '#d8b4fe' : '#94a3b8',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          ✨ Studio React (Remotion)
        </button>
      </div>

      {/* Responsive Grid of Visual Caption Preview Cards */}
      <div
        role="radiogroup"
        aria-labelledby={label ? `${groupId}-label` : undefined}
        className={`caption-grid-layout ${columns === 5 ? 'caption-grid-5-col' : columns === 4 ? 'caption-grid-4-col' : ''}`}
        style={{
          display: 'grid',
          gridTemplateColumns:
            columns === 5
              ? undefined
              : columns === 4
              ? 'repeat(auto-fill, minmax(180px, 1fr))'
              : columns === 2
              ? 'repeat(2, minmax(0, 1fr))'
              : typeof columns === 'number'
              ? `repeat(${columns}, minmax(0, 1fr))`
              : 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
          gap: compact ? 8 : 10,
          marginBottom: 4,
        }}
      >
        {filteredPresets.map((preset, index) => {
          const isSelected = selectedId === preset.id;

          // Simulated video background moods tailored to preset personality
          const videoBgGradient =
            preset.id === 'hormozi'
              ? 'radial-gradient(ellipse at 50% 20%, #1e293b 0%, #0f172a 65%, #020617 100%)'
              : preset.id === 'mrbeast'
              ? 'radial-gradient(ellipse at 50% 20%, #31111d 0%, #1c1917 65%, #0c0a09 100%)'
              : preset.id === 'devin'
              ? 'radial-gradient(ellipse at 50% 20%, #0c4a6e 0%, #0f172a 65%, #020617 100%)'
              : preset.id === 'neon'
              ? 'radial-gradient(ellipse at 50% 20%, #3b0764 0%, #1e1b4b 65%, #05020c 100%)'
              : preset.id === 'bold_stroke'
              ? 'radial-gradient(ellipse at 50% 20%, #1e3a8a 0%, #18181b 65%, #09090b 100%)'
              : preset.id === 'submagic'
              ? 'radial-gradient(ellipse at 50% 20%, #0369a1 0%, #0c4a6e 60%, #020617 100%)'
              : preset.id === 'karaoke'
              ? 'radial-gradient(ellipse at 50% 20%, #713f12 0%, #451a03 60%, #0a0a0a 100%)'
              : preset.id === 'two_line_box'
              ? 'radial-gradient(ellipse at 50% 20%, #3f3f46 0%, #27272a 60%, #09090b 100%)'
              : preset.id === 'neon_glitch'
              ? 'radial-gradient(ellipse at 50% 20%, #831843 0%, #3b0764 60%, #05020c 100%)'
              : 'radial-gradient(ellipse at 50% 20%, #27272a 0%, #18181b 65%, #09090b 100%)';

          return (
            <div
              key={preset.id}
              ref={(el) => { itemRefs.current[index] = el; }}
              role="radio"
              aria-checked={isSelected}
              tabIndex={disabled ? -1 : isSelected ? 0 : -1}
              onClick={() => handleSelect(preset.id)}
              onKeyDown={(e) => handleKeyDown(e, preset.id)}
              className="caption-card-hover"
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                borderRadius: 10,
                overflow: 'hidden',
                background: isSelected
                  ? 'rgba(99, 102, 241, 0.09)'
                  : 'rgba(15, 23, 42, 0.65)',
                border: isSelected
                  ? '2px solid #6366f1'
                  : '1px solid rgba(255, 255, 255, 0.12)',
                boxShadow: isSelected
                  ? '0 0 16px rgba(99, 102, 241, 0.4), inset 0 0 10px rgba(99, 102, 241, 0.12)'
                  : '0 4px 12px rgba(0, 0, 0, 0.35)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.6 : 1,
                userSelect: 'none',
                outline: 'none',
              }}
            >
              {/* Top Miniature Video Viewport */}
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  height: compact ? 68 : 84,
                  background: videoBgGradient,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: compact ? '4px 6px 3px' : '7px 8px 5px',
                  boxSizing: 'border-box',
                  overflow: 'hidden',
                }}
              >
                {/* Vignette & scanline texture */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    boxShadow: 'inset 0 0 25px rgba(0, 0, 0, 0.75)',
                    pointerEvents: 'none',
                  }}
                />

                {/* Video Header: Live Preview Pill + Selected Status */}
                <div
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    width: '100%',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      background: 'rgba(0, 0, 0, 0.55)',
                      backdropFilter: 'blur(4px)',
                      padding: '2px 5px',
                      borderRadius: 4,
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                    }}
                  >
                    <div
                      style={{
                        width: 5,
                        height: 5,
                        borderRadius: '50%',
                        background: '#ef4444',
                        animation: 'livePulseDot 1.4s infinite ease-in-out',
                      }}
                    />
                    <span
                      style={{
                        fontSize: 8.5,
                        fontWeight: 700,
                        color: '#f8fafc',
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                      }}
                    >
                      PREVIEW
                    </span>
                  </div>

                  {/* Selected Badge */}
                  {isSelected ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 3,
                        background: '#6366f1',
                        color: '#FFFFFF',
                        fontSize: 9,
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: 9999,
                        boxShadow: '0 0 8px rgba(99, 102, 241, 0.8)',
                      }}
                    >
                      <span>✓</span>
                      <span>Selected</span>
                    </div>
                  ) : (
                    <div
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: '50%',
                        border: '1.5px solid rgba(255, 255, 255, 0.3)',
                        background: 'rgba(0, 0, 0, 0.4)',
                      }}
                    />
                  )}
                </div>

                {/* Video Center: Live Kinetic Typography Caption */}
                <div
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    flex: 1,
                    paddingTop: 2,
                  }}
                >
                  {preset.renderPreview(isSelected)}
                </div>

                {/* Video Bottom: Simulated Red Playhead Scrubber */}
                <div
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    width: '100%',
                    height: 2,
                    background: 'rgba(255, 255, 255, 0.15)',
                    borderRadius: 1,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      background: isSelected ? '#6366f1' : '#ef4444',
                      borderRadius: 1,
                      animation: 'previewPlayProgress 6s infinite ease-in-out',
                    }}
                  />
                </div>
              </div>

              {/* Bottom Metadata & Description */}
              <div
                style={{
                  padding: compact ? '6px 8px 7px' : '8px 10px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: compact ? 2 : 3,
                  borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span
                    style={{
                      fontSize: compact ? '0.78rem' : '0.84rem',
                      fontWeight: 700,
                      color: isSelected ? '#f8fafc' : '#e2e8f0',
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {preset.name}
                  </span>
                  <span
                    style={{
                      fontSize: compact ? 9 : 9.5,
                      fontWeight: 600,
                      color: preset.accentColor,
                      background: preset.badgeBg,
                      border: `1px solid ${preset.badgeBorder}`,
                      padding: '1px 5px',
                      borderRadius: 4,
                    }}
                  >
                    {preset.tag}
                  </span>
                </div>

                <p
                  style={{
                    fontSize: compact ? '0.71rem' : '0.74rem',
                    color: '#94a3b8',
                    lineHeight: 1.25,
                    margin: 0,
                    display: '-webkit-box',
                    WebkitLineClamp: compact ? 1 : 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {preset.description}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
