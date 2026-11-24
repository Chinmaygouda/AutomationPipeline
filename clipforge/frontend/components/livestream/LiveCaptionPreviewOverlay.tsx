'use client';

import React, { useState, useEffect } from 'react';
import { NormalizedRect, ResizeHandle, applyDrag, calculateResize, clampNormalizedRect } from '@/lib/gamingCoordinates';
import { resolveCaptionStyleId } from '@/lib/captionPresets';

export interface LiveCaptionPreviewOverlayProps {
  captionEnabled: boolean;
  captionStyle?: string;
  captionRect?: NormalizedRect;
  onChangeCaptionRect?: (rect: NormalizedRect) => void;
  disabled?: boolean;
}

const CLIPFORGE_DEMO_PHRASES = [
  { prefix: 'HELLO, WELCOME TO ', highlight: 'CLIPFORGE', suffix: ' 🚀' },
  { prefix: "IT'S AN ", highlight: 'AUTOMATION', suffix: ' TOOL ⚡' },
  { prefix: 'WHERE VIDEOS GET ', highlight: 'CLIPPED', suffix: ' 🎬' },
  { prefix: 'AND PUSHED ', highlight: 'AUTOMATICALLY!', suffix: ' 🔥' },
];

const CLIPFORGE_DEMO_PHRASES_LOWER = [
  { prefix: 'Hello, welcome to ', highlight: 'ClipForge', suffix: ' 🚀' },
  { prefix: "It's an ", highlight: 'automation', suffix: ' tool ⚡' },
  { prefix: 'Where video gets ', highlight: 'clipped', suffix: ' 🎬' },
  { prefix: 'And pushed ', highlight: 'automatically!', suffix: ' 🔥' },
];

function renderLiveCaptionPreview(styleKey: string | undefined | null, phraseIdx: number = 0) {
  const resolved = resolveCaptionStyleId(styleKey);
  const p = CLIPFORGE_DEMO_PHRASES[((phraseIdx % 4) + 4) % 4];
  const pLower = CLIPFORGE_DEMO_PHRASES_LOWER[((phraseIdx % 4) + 4) % 4];

  switch (resolved) {
    case 'mrbeast':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'linear-gradient(135deg, #FF2A00 0%, #D91B00 100%)',
            padding: '5px 12px',
            borderRadius: 7,
            border: '1.5px solid #000000',
            boxShadow: '0 4px 12px rgba(255, 42, 0, 0.5)',
            transform: 'rotate(-1.5deg)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "'Impact', 'Arial Black', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              textTransform: 'uppercase',
              color: '#FFFFFF',
              WebkitTextStroke: '0.8px #000000',
              textShadow: '1.5px 1.5px 0 #000',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}
          </span>
          <span
            className="caption-anim-beast"
            style={{
              fontFamily: "'Impact', 'Arial Black', sans-serif",
              fontWeight: 900,
              fontSize: '15px',
              textTransform: 'uppercase',
              color: '#FFCC00',
              WebkitTextStroke: '1px #000000',
              textShadow: '1.8px 1.8px 0 #000, 0 0 12px rgba(255, 204, 0, 0.85)',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {p.highlight}
          </span>
          <span
            style={{
              fontFamily: "'Impact', 'Arial Black', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              textTransform: 'uppercase',
              color: '#FFFFFF',
              WebkitTextStroke: '0.8px #000000',
              textShadow: '1.5px 1.5px 0 #000',
              whiteSpace: 'nowrap',
            }}
          >
            {p.suffix}
          </span>
        </div>
      );

    case 'devin':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            background: 'rgba(15, 23, 42, 0.88)',
            backdropFilter: 'blur(8px)',
            padding: '4px 12px',
            borderRadius: 8,
            border: '1px solid rgba(56, 189, 248, 0.45)',
            boxShadow: '0 3px 12px rgba(0, 0, 0, 0.7)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              fontWeight: 600,
              fontSize: '12.5px',
              color: '#E2E8F0',
              whiteSpace: 'nowrap',
            }}
          >
            {pLower.prefix}
          </span>
          <span
            className="caption-anim-devin"
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              fontWeight: 800,
              fontSize: '14px',
              color: '#38BDF8',
              textShadow: '0 0 10px rgba(56, 189, 248, 0.85)',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {pLower.highlight}
          </span>
          <span
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              fontWeight: 600,
              fontSize: '12.5px',
              color: '#E2E8F0',
              whiteSpace: 'nowrap',
            }}
          >
            {pLower.suffix}
          </span>
        </div>
      );

    case 'neon':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'rgba(10, 10, 20, 0.92)',
            padding: '4px 12px',
            borderRadius: 8,
            border: '1.2px solid rgba(0, 240, 255, 0.6)',
            boxShadow: '0 0 16px rgba(0, 240, 255, 0.5)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              color: '#00F0FF',
              textShadow: '0 0 8px #00F0FF',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}
          </span>
          <span
            className="caption-anim-neon"
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '14.5px',
              color: '#EC4899',
              textShadow: '0 0 10px #EC4899, 0 0 20px #00F0FF',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {p.highlight}
          </span>
          <span
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              color: '#00F0FF',
              textShadow: '0 0 8px #00F0FF',
              whiteSpace: 'nowrap',
            }}
          >
            {p.suffix}
          </span>
        </div>
      );

    case 'bold_stroke':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '4px 10px',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "'Impact', Arial Black, sans-serif",
              fontWeight: 900,
              fontSize: '13.5px',
              textTransform: 'uppercase',
              color: '#FFFFFF',
              WebkitTextStroke: '1.2px #000000',
              textShadow: '1.8px 1.8px 0 #000, -1.2px -1.2px 0 #000, 1.2px -1.2px 0 #000, -1.2px 1.2px 0 #000',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}
          </span>
          <span
            className="caption-anim-stroke"
            style={{
              fontFamily: "'Impact', Arial Black, sans-serif",
              fontWeight: 900,
              fontSize: '15.5px',
              textTransform: 'uppercase',
              color: '#FACC15',
              WebkitTextStroke: '1.4px #000000',
              textShadow: '2.2px 2.2px 0 #000, -1.2px -1.2px 0 #000, 1.2px -1.2px 0 #000, -1.2px 1.2px 0 #000',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {p.highlight}
          </span>
          <span
            style={{
              fontFamily: "'Impact', Arial Black, sans-serif",
              fontWeight: 900,
              fontSize: '13.5px',
              textTransform: 'uppercase',
              color: '#FFFFFF',
              WebkitTextStroke: '1.2px #000000',
              textShadow: '1.8px 1.8px 0 #000, -1.2px -1.2px 0 #000, 1.2px -1.2px 0 #000, -1.2px 1.2px 0 #000',
              whiteSpace: 'nowrap',
            }}
          >
            {p.suffix}
          </span>
        </div>
      );

    case 'clean_minimal':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(8px)',
            padding: '4px 14px',
            borderRadius: 9999,
            border: '1px solid rgba(255, 255, 255, 0.18)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            className="caption-anim-clean"
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              fontWeight: 500,
              fontSize: '12.5px',
              color: '#E2E8F0',
              whiteSpace: 'nowrap',
            }}
          >
            {pLower.prefix}<strong style={{ color: '#F8FAFC' }}>{pLower.highlight}</strong>{pLower.suffix}
          </span>
        </div>
      );

    case 'submagic':
      return (
        <div
          className="caption-anim-submagic"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            background: 'rgba(15, 23, 42, 0.85)',
            backdropFilter: 'blur(10px)',
            border: '1.5px solid rgba(56, 189, 248, 0.7)',
            borderRadius: 9999,
            padding: '4px 14px',
            boxShadow: '0 0 16px rgba(56, 189, 248, 0.5)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span style={{ fontSize: '13px' }}>✨</span>
          <span
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              fontWeight: 800,
              fontSize: '13px',
              color: '#FFFFFF',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}<span style={{ color: '#38BDF8' }}>{p.highlight}</span>{p.suffix}
          </span>
        </div>
      );

    case 'karaoke':
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'rgba(0, 0, 0, 0.9)',
            padding: '4px 12px',
            borderRadius: 7,
            border: '1px solid #10b981',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              color: '#10b981',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}
          </span>
          <span
            className="caption-anim-karaoke"
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '14.5px',
              color: '#FBBF24',
              textDecoration: 'underline',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {p.highlight}
          </span>
          <span
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '13px',
              color: '#10b981',
              whiteSpace: 'nowrap',
            }}
          >
            {p.suffix}
          </span>
        </div>
      );

    case 'two_line_box':
      return (
        <div
          className="caption-anim-newsroom"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            background: 'rgba(239, 68, 68, 0.95)',
            color: '#FFFFFF',
            padding: '4px 12px',
            borderRadius: 5,
            fontWeight: 800,
            fontSize: '13px',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span>🔴 {p.prefix}</span>
          <span style={{ color: '#FEF08A' }}>{p.highlight}{p.suffix}</span>
        </div>
      );

    case 'neon_glitch':
      return (
        <div
          className="caption-anim-glitch"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
          }}
        >
          <span
            style={{
              fontFamily: "'Impact', sans-serif",
              fontWeight: 900,
              fontSize: '13.5px',
              color: '#FFFFFF',
              textShadow: '-2px 0 #EC4899, 2px 0 #00F0FF',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}{p.highlight}{p.suffix}
          </span>
        </div>
      );

    case 'hormozi':
    default:
      return (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'rgba(0, 0, 0, 0.9)',
            padding: '5px 12px',
            borderRadius: 8,
            border: '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.8)',
            whiteSpace: 'nowrap',
            flexWrap: 'nowrap',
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
              textShadow: '1.2px 1.2px 0 #000, 0 2px 4px rgba(0,0,0,0.8)',
              whiteSpace: 'nowrap',
            }}
          >
            {p.prefix}
          </span>
          <span
            className="caption-anim-hormozi"
            style={{
              fontFamily: "'Montserrat', 'Impact', -apple-system, sans-serif",
              fontWeight: 900,
              fontStyle: 'italic',
              fontSize: '15px',
              textTransform: 'uppercase',
              color: '#FFE600',
              WebkitTextStroke: '1px #000000',
              textShadow: '1.5px 1.5px 0 #000, 0 0 12px rgba(255, 230, 0, 0.8)',
              display: 'inline-block',
              whiteSpace: 'nowrap',
            }}
          >
            {p.highlight}
          </span>
          <span
            style={{
              fontFamily: "'Montserrat', 'Impact', -apple-system, sans-serif",
              fontWeight: 900,
              fontStyle: 'italic',
              fontSize: '13px',
              textTransform: 'uppercase',
              color: '#FFFFFF',
              WebkitTextStroke: '0.8px #000000',
              textShadow: '1.2px 1.2px 0 #000, 0 2px 4px rgba(0,0,0,0.8)',
              whiteSpace: 'nowrap',
            }}
          >
            {p.suffix}
          </span>
        </div>
      );
  }
}

export default function LiveCaptionPreviewOverlay({
  captionEnabled,
  captionStyle = 'hormozi',
  captionRect = { x: 0.1, y: 0.70, width: 0.8, height: 0.12 },
  onChangeCaptionRect,
  disabled = false,
}: LiveCaptionPreviewOverlayProps) {
  const [demoPhraseIdx, setDemoPhraseIdx] = useState(0);

  useEffect(() => {
    if (!captionEnabled) return;
    const interval = setInterval(() => {
      setDemoPhraseIdx((prev) => (prev + 1) % 4);
    }, 2400);
    return () => clearInterval(interval);
  }, [captionEnabled]);

  const [captionDragState, setCaptionDragState] = useState<{
    type: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
    viewportWidth: number;
    viewportHeight: number;
  } | null>(null);

  const handleCaptionPointerDown = (e: React.PointerEvent, type: 'move' | 'resize', handle?: ResizeHandle) => {
    if (disabled || !onChangeCaptionRect) return;
    e.stopPropagation();
    e.preventDefault();

    const targetEl = e.currentTarget as HTMLElement;
    if (targetEl && typeof targetEl.setPointerCapture === 'function') {
      try {
        targetEl.setPointerCapture(e.pointerId);
      } catch {
        // Safe fallback if pointer capture fails
      }
    }

    const viewportEl =
      document.getElementById('composite-canvas-9-16-viewport') ||
      targetEl.closest('#composite-canvas-9-16-viewport') ||
      targetEl.parentElement;
    const rect = viewportEl ? viewportEl.getBoundingClientRect() : null;
    const viewportWidth = rect && rect.width > 0 ? rect.width : 1;
    const viewportHeight = rect && rect.height > 0 ? rect.height : 1;

    const currentRect = captionRect || { x: 0.1, y: 0.70, width: 0.8, height: 0.12 };
    setCaptionDragState({
      type,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialRect: { ...currentRect },
      viewportWidth,
      viewportHeight,
    });
  };

  useEffect(() => {
    if (!captionDragState || disabled || !onChangeCaptionRect) return;

    const handleWindowCaptionMove = (e: PointerEvent) => {
      e.preventDefault();
      const deltaX = (e.clientX - captionDragState.startX) / captionDragState.viewportWidth;
      const deltaY = (e.clientY - captionDragState.startY) / captionDragState.viewportHeight;

      if (captionDragState.type === 'move') {
        const moved = applyDrag(captionDragState.initialRect, deltaX, deltaY);
        onChangeCaptionRect(clampNormalizedRect(moved));
      } else if (captionDragState.type === 'resize' && captionDragState.handle) {
        const resized = calculateResize(
          captionDragState.initialRect,
          captionDragState.handle,
          deltaX,
          deltaY,
          0.05
        );
        onChangeCaptionRect(clampNormalizedRect(resized));
      }
    };

    const handleWindowCaptionUp = () => {
      setCaptionDragState(null);
    };

    window.addEventListener('pointermove', handleWindowCaptionMove);
    window.addEventListener('pointerup', handleWindowCaptionUp);
    window.addEventListener('pointercancel', handleWindowCaptionUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowCaptionMove);
      window.removeEventListener('pointerup', handleWindowCaptionUp);
      window.removeEventListener('pointercancel', handleWindowCaptionUp);
    };
  }, [captionDragState, disabled, onChangeCaptionRect]);

  if (!captionEnabled) return null;

  return (
    <>
      <style jsx global>{`
        @keyframes captionWordPunch {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.08); }
        }
        @keyframes captionBeastImpact {
          0%, 100% { transform: rotate(-1.5deg) scale(1); }
          50% { transform: rotate(-1.5deg) scale(1.06); }
        }
        @keyframes captionDevinGlow {
          0%, 100% { opacity: 0.95; }
          50% { opacity: 1; filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.9)); }
        }
        @keyframes captionNeonPulse {
          0%, 100% { filter: drop-shadow(0 0 8px #00F0FF); }
          50% { filter: drop-shadow(0 0 14px #EC4899); }
        }
        @keyframes captionStrokePop {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.07); }
        }
        @keyframes captionCleanBreathe {
          0%, 100% { opacity: 0.92; }
          50% { opacity: 1; }
        }
        @keyframes captionSubmagicGlow {
          0%, 100% { box-shadow: 0 0 12px rgba(56, 189, 248, 0.4); }
          50% { box-shadow: 0 0 20px rgba(56, 189, 248, 0.7); }
        }
        @keyframes captionKaraokeSwipe {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-1.5px); }
        }
        @keyframes captionNewsroomFlash {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.88; }
        }
        @keyframes captionGlitchSplit {
          0%, 100% { transform: translate(0); }
          20% { transform: translate(-1.5px, 1px); }
          40% { transform: translate(1.5px, -1px); }
          60% { transform: translate(-1px, -1px); }
          80% { transform: translate(1px, 1px); }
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
      `}</style>

      <div
        id="caption-overlay-box"
        tabIndex={disabled ? -1 : 0}
        role="region"
        aria-label="Caption overlay. Drag to reposition captions on the 9:16 canvas."
        onPointerDown={(e) => handleCaptionPointerDown(e, 'move')}
        style={{
          position: 'absolute',
          left: `${(captionRect?.x ?? 0.1) * 100}%`,
          top: `${(captionRect?.y ?? 0.70) * 100}%`,
          width: `${(captionRect?.width ?? 0.8) * 100}%`,
          height: `${(captionRect?.height ?? 0.12) * 100}%`,
          cursor: disabled ? 'default' : (captionDragState?.type === 'move' ? 'grabbing' : 'grab'),
          boxSizing: 'border-box',
          pointerEvents: 'auto',
          touchAction: 'none',
          zIndex: 35,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '4px 8px',
          borderRadius: 10,
          border: '2px dashed #f59e0b',
          background: 'rgba(245, 158, 11, 0.12)',
          boxShadow: '0 0 14px rgba(245, 158, 11, 0.35)',
        }}
      >
        <div style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          pointerEvents: 'none',
          userSelect: 'none',
          padding: '2px 4px',
          gap: 4,
        }}>
          {renderLiveCaptionPreview(captionStyle, demoPhraseIdx)}
          <div style={{ display: 'flex', gap: 3, alignItems: 'center', opacity: 0.7, marginTop: 2 }}>
            {[0, 1, 2, 3].map((idx) => (
              <span
                key={idx}
                style={{
                  width: idx === (demoPhraseIdx % 4) ? 10 : 4,
                  height: 3,
                  borderRadius: 2,
                  background: idx === (demoPhraseIdx % 4) ? '#f59e0b' : 'rgba(255,255,255,0.3)',
                  transition: 'all 0.2s ease',
                }}
              />
            ))}
          </div>
        </div>

        {!disabled && (
          <>
            {(['nw', 'ne', 'se', 'sw'] as const).map((handle) => {
              const isNwSe = handle === 'nw' || handle === 'se';
              return (
                <div
                  key={handle}
                  data-handle={handle}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleCaptionPointerDown(e, 'resize', handle);
                  }}
                  style={{
                    position: 'absolute',
                    width: 10,
                    height: 10,
                    background: '#f59e0b',
                    borderRadius: 2,
                    top: handle.includes('n') ? -5 : undefined,
                    bottom: handle.includes('s') ? -5 : undefined,
                    left: handle.includes('w') ? -5 : undefined,
                    right: handle.includes('e') ? -5 : undefined,
                    cursor: isNwSe ? 'nwse-resize' : 'nesw-resize',
                    zIndex: 38,
                    touchAction: 'none',
                  }}
                />
              );
            })}
          </>
        )}
      </div>
    </>
  );
}
