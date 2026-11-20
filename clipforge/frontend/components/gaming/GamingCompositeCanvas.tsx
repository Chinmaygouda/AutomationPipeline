'use client';

import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  NormalizedRect,
  FacecamPreset,
  ResizeHandle,
  DEFAULT_CANVAS_WIDTH,
  DEFAULT_CANVAS_HEIGHT,
  MIN_ROI_SIZE,
  applyDrag,
  calculateResize,
  clampNormalizedRect,
  getFacecamPreset,
  getDefaultFacecamOutputRect,
  toEvenPixels,
  toCanvasOverlay,
  calculateGameplayFraming,
} from '@/lib/gamingCoordinates';

export interface GamingCompositeCanvasProps {
  /** Reference to the active source <video> element */
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  /** Direct HTML5 <video> element instance (alternative to videoRef) */
  videoElement?: HTMLVideoElement | null;
  /** Normalized source ROI for Layer 1 gameplay */
  gameplayRoi: NormalizedRect;
  /** Normalized source ROI for Layer 2 facecam */
  facecamRoi: NormalizedRect;
  /** Current normalized canvas placement for facecam PiP overlay */
  facecamOutputRect: NormalizedRect;
  /** Current active preset or 'custom' if manually dragged/resized */
  facecamPlacement: FacecamPreset | 'custom';
  /** Callback fired when facecam overlay is dragged, resized, or preset selected */
  onFacecamOutputRectChange?: (rect: NormalizedRect, placement?: FacecamPreset | 'custom') => void;
  /** Callback fired when preset button is clicked */
  onFacecamPlacementChange?: (preset: FacecamPreset) => void;
  /** Dual-signature callback for placement and rect update */
  onPlacementChange?: (preset: FacecamPreset | 'custom', rect: NormalizedRect) => void;
  /** Callback fired when reset button is clicked */
  onResetFacecamOutput?: () => void;
  /** Callback fired when reset button is clicked (alternative name) */
  onResetFacecam?: () => void;
  /** Canvas width in virtual pixels (default 1080) */
  canvasWidth?: number;
  /** Canvas height in virtual pixels (default 1920) */
  canvasHeight?: number;
  /** Optional YouTube video ID to render frame preview on canvas */
  youtubeVideoId?: string | null;
  /** Source video natural width */
  videoWidth?: number;
  /** Source video natural height */
  videoHeight?: number;
  /** Whether the video is currently playing */
  isPlaying?: boolean;
  /** Optional container CSS class */
  className?: string;
  /** Whether to show preset buttons (default true) */
  showPresets?: boolean;
  /** Whether to show reset button (default true) */
  showReset?: boolean;
  /** Whether controls are disabled */
  disabled?: boolean;
  /** Callback fired when primary gameplay crop is panned or adjusted in 9:16 preview */
  onGameplayRoiChange?: (roi: NormalizedRect) => void;
}

export default function GamingCompositeCanvas({
  videoRef,
  videoElement,
  gameplayRoi,
  facecamRoi,
  facecamOutputRect,
  facecamPlacement,
  onFacecamOutputRectChange,
  onFacecamPlacementChange,
  onPlacementChange,
  onResetFacecamOutput,
  onResetFacecam,
  canvasWidth = DEFAULT_CANVAS_WIDTH,
  canvasHeight = DEFAULT_CANVAS_HEIGHT,
  youtubeVideoId = null,
  videoWidth,
  videoHeight,
  isPlaying = false,
  className = '',
  showPresets = true,
  showReset = true,
  disabled = false,
  onGameplayRoiChange,
}: GamingCompositeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Snapshot buffer to retain the last valid video frame during pauses/scrubbing
  const lastVideoFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasCapturedVideoFrameRef = useRef<boolean>(false);

  // Optional frame preview image for YouTube videos
  const ytImageRef = useRef<HTMLImageElement | null>(null);
  const [ytImageLoaded, setYtImageLoaded] = useState(false);

  useEffect(() => {
    if (!youtubeVideoId) {
      ytImageRef.current = null;
      setYtImageLoaded(false);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ytImageRef.current = img;
      setYtImageLoaded(true);
    };
    img.onerror = () => {
      const fallbackImg = new Image();
      fallbackImg.crossOrigin = 'anonymous';
      fallbackImg.onload = () => {
        ytImageRef.current = fallbackImg;
        setYtImageLoaded(true);
      };
      fallbackImg.src = `https://img.youtube.com/vi/${youtubeVideoId}/hqdefault.jpg`;
    };
    img.src = `https://img.youtube.com/vi/${youtubeVideoId}/hqdefault.jpg`;
  }, [youtubeVideoId]);

  // Dragging state for Facecam PiP overlay
  const [dragState, setDragState] = useState<{
    type: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  // Helper to notify changes across both callback styles
  const notifyChange = useCallback(
    (nextRect: NormalizedRect, nextPlacement: FacecamPreset | 'custom') => {
      onFacecamOutputRectChange?.(nextRect, nextPlacement);
      onPlacementChange?.(nextPlacement, nextRect);
    },
    [onFacecamOutputRectChange, onPlacementChange]
  );

  // ── Core Frame Rendering Function ──
  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const activeVideo = (videoRef ? videoRef.current : videoElement) || null;
    const isVideoReady =
      activeVideo &&
      activeVideo.readyState >= 2 &&
      activeVideo.videoWidth > 0 &&
      activeVideo.videoHeight > 0;

    // Cache valid video frame to persistent offscreen canvas
    if (isVideoReady && activeVideo) {
      if (!lastVideoFrameCanvasRef.current) {
        lastVideoFrameCanvasRef.current = document.createElement('canvas');
      }
      const offscreen = lastVideoFrameCanvasRef.current;
      const vw = activeVideo.videoWidth || 1920;
      const vh = activeVideo.videoHeight || 1080;
      if (offscreen.width !== vw || offscreen.height !== vh) {
        offscreen.width = vw;
        offscreen.height = vh;
      }
      const offCtx = offscreen.getContext('2d');
      if (offCtx) {
        offCtx.drawImage(activeVideo, 0, 0, vw, vh);
        hasCapturedVideoFrameRef.current = true;
      }
    }

    // Never fall back to static poster if a real video frame has ever been received
    const sourceDrawable: CanvasImageSource | null = isVideoReady
      ? activeVideo
      : hasCapturedVideoFrameRef.current && lastVideoFrameCanvasRef.current
      ? lastVideoFrameCanvasRef.current
      : ytImageRef.current && ytImageLoaded
      ? ytImageRef.current
      : null;

    if (!sourceDrawable) {
      // High-contrast neutral background placeholder when video is not ready
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);

      // Subtle 9:16 vertical guide
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 2;
      ctx.strokeRect(40, 40, canvasWidth - 80, canvasHeight - 80);

      // Informative text placeholder
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 36px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('9:16 Composite Canvas', canvasWidth / 2, canvasHeight / 2 - 20);
      ctx.font = '24px sans-serif';
      ctx.fillText('Awaiting video playback...', canvasWidth / 2, canvasHeight / 2 + 30);
      return;
    }

    const srcW = isVideoReady
      ? (activeVideo!.videoWidth || videoWidth || 1920)
      : (ytImageRef.current?.naturalWidth || 1920);
    const srcH = isVideoReady
      ? (activeVideo!.videoHeight || videoHeight || 1080)
      : (ytImageRef.current?.naturalHeight || 1080);

    // 1. Calculate Crops & Overlay Dest
    const gCrop = toEvenPixels(gameplayRoi, srcW, srcH);
    const fCrop = toEvenPixels(facecamRoi, srcW, srcH);
    const fDest = toCanvasOverlay(facecamOutputRect, canvasWidth, canvasHeight);

    const gpAspect = gCrop.w / Math.max(1, gCrop.h);
    const isWideGameplay = gpAspect > 0.65;

    // 2. Clear canvas and configure high-quality interpolation
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 3. Layer 1: Gameplay Framing
    if (isWideGameplay) {
      // Wide gameplay (e.g. 16:9 full screen): Fit width with ambient blur backdrop
      const destW = canvasWidth;
      const destH = Math.round(canvasWidth / gpAspect);
      const destY = Math.round((canvasHeight - destH) / 2);

      ctx.save();
      ctx.filter = 'blur(18px) brightness(0.55)';
      ctx.drawImage(sourceDrawable, gCrop.x, gCrop.y, gCrop.w, gCrop.h, -40, -40, canvasWidth + 80, canvasHeight + 80);
      ctx.restore();

      ctx.drawImage(sourceDrawable, gCrop.x, gCrop.y, gCrop.w, gCrop.h, 0, destY, destW, destH);
    } else {
      // 9:16 portrait gameplay: Scale-to-fill framing
      const framing = calculateGameplayFraming(gCrop, canvasWidth, canvasHeight);
      const subCrop = framing.sourceSubCrop || gCrop;
      ctx.drawImage(
        sourceDrawable,
        subCrop.x,
        subCrop.y,
        subCrop.w,
        subCrop.h,
        0,
        0,
        canvasWidth,
        canvasHeight
      );
    }

    // 4. Layer 2: Facecam PiP Overlay (Smooth Squircle with drop shadow & border)
    const facecamRadius = Math.min(36, Math.max(16, Math.round(Math.min(fDest.w, fDest.h) * 0.18)));

    ctx.save();
    // Drop shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 6;

    ctx.beginPath();
    if (typeof (ctx as any).roundRect === 'function') {
      (ctx as any).roundRect(fDest.x, fDest.y, fDest.w, fDest.h, [facecamRadius]);
    } else {
      ctx.rect(fDest.x, fDest.y, fDest.w, fDest.h);
    }
    ctx.clip();

    ctx.drawImage(
      sourceDrawable,
      fCrop.x,
      fCrop.y,
      fCrop.w,
      fCrop.h,
      fDest.x,
      fDest.y,
      fDest.w,
      fDest.h
    );
    ctx.restore();

    // Floating outer glow border (aesthetic streamer style)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (typeof (ctx as any).roundRect === 'function') {
      (ctx as any).roundRect(fDest.x, fDest.y, fDest.w, fDest.h, [facecamRadius]);
    } else {
      ctx.rect(fDest.x, fDest.y, fDest.w, fDest.h);
    }
    ctx.stroke();
    ctx.restore();
  }, [videoRef, videoElement, ytImageLoaded, gameplayRoi, facecamRoi, facecamOutputRect, canvasWidth, canvasHeight, videoWidth, videoHeight]);

  useEffect(() => {
    renderFrame();
  }, [ytImageLoaded, renderFrame]);

  // ── 60fps Playback & Scrubbing Sync Loop ──
  useEffect(() => {
    let animId: number | null = null;
    let rvfcId: number | null = null;
    let isMounted = true;

    const getActiveVideo = (): HTMLVideoElement | null => {
      return (videoElement || (videoRef ? videoRef.current : null) || null);
    };

    const loop = () => {
      if (!isMounted) return;
      renderFrame();

      const vid = getActiveVideo();
      const isVideoPlaying = (vid && !vid.paused && !vid.ended);
      if (isVideoPlaying || isPlaying) {
        animId = requestAnimationFrame(loop);
      }
    };

    // Render immediately on prop change
    renderFrame();

    const activeVideo = getActiveVideo();
    // Event listeners for scrubbing, seeking, and playback state changes
    if (activeVideo) {
      const handleSeekedOrTimeUpdate = () => renderFrame();
      const handlePlay = () => loop();

      activeVideo.addEventListener('seeked', handleSeekedOrTimeUpdate);
      activeVideo.addEventListener('timeupdate', handleSeekedOrTimeUpdate);
      activeVideo.addEventListener('play', handlePlay);
      activeVideo.addEventListener('pause', handleSeekedOrTimeUpdate);
      activeVideo.addEventListener('loadeddata', handleSeekedOrTimeUpdate);
      activeVideo.addEventListener('canplay', handleSeekedOrTimeUpdate);

      if (isPlaying || (!activeVideo.paused && !activeVideo.ended)) {
        loop();
      }

      return () => {
        isMounted = false;
        if (animId !== null) cancelAnimationFrame(animId);
        if (rvfcId !== null && 'cancelVideoFrameCallback' in activeVideo) {
          (activeVideo as any).cancelVideoFrameCallback(rvfcId);
        }
        activeVideo.removeEventListener('seeked', handleSeekedOrTimeUpdate);
        activeVideo.removeEventListener('timeupdate', handleSeekedOrTimeUpdate);
        activeVideo.removeEventListener('play', handlePlay);
        activeVideo.removeEventListener('pause', handleSeekedOrTimeUpdate);
        activeVideo.removeEventListener('loadeddata', handleSeekedOrTimeUpdate);
        activeVideo.removeEventListener('canplay', handleSeekedOrTimeUpdate);
      };
    } else if (isPlaying) {
      loop();
      return () => {
        isMounted = false;
        if (animId !== null) cancelAnimationFrame(animId);
      };
    }

    return () => {
      isMounted = false;
      if (animId !== null) cancelAnimationFrame(animId);
    };
  }, [videoRef, videoElement, isPlaying, renderFrame]);

  // ── Interactive Facecam Drag Handlers (Window-level listeners for smooth PiP repositioning & resizing) ──
  const handlePointerDown = (e: React.PointerEvent, type: 'move' | 'resize', handle?: ResizeHandle) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();

    setDragState({
      type,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialRect: { ...facecamOutputRect },
    });
  };

  // ── Dynamic Primary Area (Gameplay) Pan Handlers directly inside 9:16 Preview Canvas ──
  const [gameplayDragState, setGameplayDragState] = useState<{
    startX: number;
    startY: number;
    initialRoi: NormalizedRect;
  } | null>(null);

  const handleGameplayPointerDown = (e: React.PointerEvent) => {
    if (disabled || !onGameplayRoiChange) return;
    const target = e.target as HTMLElement;
    // Don't intercept if clicking facecam PiP box or its handles
    if (target.closest('#facecam-pip-overlay-box')) return;

    e.preventDefault();
    setGameplayDragState({
      startX: e.clientX,
      startY: e.clientY,
      initialRoi: { ...gameplayRoi },
    });
  };

  useEffect(() => {
    if (!gameplayDragState || disabled || !onGameplayRoiChange) return;

    const handleWindowGameplayMove = (e: PointerEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const deltaX = (e.clientX - gameplayDragState.startX) / rect.width;
      const deltaY = (e.clientY - gameplayDragState.startY) / rect.height;

      const maxOffsetX = Math.max(0, 1 - gameplayDragState.initialRoi.width);
      const maxOffsetY = Math.max(0, 1 - gameplayDragState.initialRoi.height);

      // Natural drag: dragging shifts gameplay crop across source video smoothly
      const nextX = Math.max(
        0,
        Math.min(
          maxOffsetX,
          gameplayDragState.initialRoi.x - deltaX * Math.max(0.2, gameplayDragState.initialRoi.width * 1.3)
        )
      );
      const nextY = Math.max(
        0,
        Math.min(
          maxOffsetY,
          gameplayDragState.initialRoi.y - deltaY * Math.max(0.2, gameplayDragState.initialRoi.height * 1.3)
        )
      );

      onGameplayRoiChange({
        ...gameplayDragState.initialRoi,
        x: nextX,
        y: nextY,
      });
    };

    const handleWindowGameplayUp = () => {
      setGameplayDragState(null);
    };

    window.addEventListener('pointermove', handleWindowGameplayMove);
    window.addEventListener('pointerup', handleWindowGameplayUp);
    window.addEventListener('pointercancel', handleWindowGameplayUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowGameplayMove);
      window.removeEventListener('pointerup', handleWindowGameplayUp);
      window.removeEventListener('pointercancel', handleWindowGameplayUp);
    };
  }, [gameplayDragState, disabled, onGameplayRoiChange]);

  useEffect(() => {
    if (!dragState || disabled) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const deltaX = (e.clientX - dragState.startX) / rect.width;
      const deltaY = (e.clientY - dragState.startY) / rect.height;

      if (dragState.type === 'move') {
        const nextRect = applyDrag(dragState.initialRect, deltaX, deltaY);
        notifyChange(nextRect, 'custom');
      } else if (dragState.type === 'resize' && dragState.handle) {
        const resized = calculateResize(dragState.initialRect, dragState.handle, deltaX, deltaY, MIN_ROI_SIZE);
        const clamped = clampNormalizedRect(resized, MIN_ROI_SIZE);
        notifyChange(clamped, 'custom');
      }
    };

    const handleWindowPointerUp = () => {
      setDragState(null);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [dragState, disabled, notifyChange]);

  // ── Preset Selection ──
  const handleSelectPreset = (preset: FacecamPreset) => {
    if (disabled) return;
    const nextRect = getFacecamPreset(preset, facecamOutputRect.width, facecamOutputRect.height);
    notifyChange(nextRect, preset);
    onFacecamPlacementChange?.(preset);
  };

  // ── Reset Handler ──
  const handleReset = () => {
    if (disabled) return;
    const defaultRect = getDefaultFacecamOutputRect('top-right');
    notifyChange(defaultRect, 'top-right');
    onResetFacecamOutput?.();
    onResetFacecam?.();
  };

  // Presets definition
  const PRESET_BUTTONS: { key: FacecamPreset; label: string; icon: string }[] = [
    { key: 'top-left', label: 'Top-Left', icon: '↖' },
    { key: 'top-right', label: 'Top-Right', icon: '↗' },
    { key: 'bottom-left', label: 'Bottom-Left', icon: '↙' },
    { key: 'bottom-right', label: 'Bottom-Right', icon: '↘' },
  ];

  return (
    <div className={`flex flex-col gap-3 w-full ${className}`} id="gaming-composite-canvas-container">
      {/* ── Facecam Preset Controls: Compact 2×2 grid + Reset ── */}
      {showPresets && (
        <div
          className="flex items-center gap-2 p-2 rounded-2xl bg-slate-900/90 border border-slate-800/80 shadow-md"
          id="facecam-placement-presets"
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-1 shrink-0">PiP:</span>
          {/* 2×2 grid of preset buttons */}
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-slate-950/90 border border-slate-800/80 shadow-inner">
            {PRESET_BUTTONS.map(({ key, label, icon }) => {
              const isActive = facecamPlacement === key;
              return (
                <button
                  key={key}
                  type="button"
                  id={`preset-btn-${key}`}
                  onClick={() => handleSelectPreset(key)}
                  disabled={disabled}
                  aria-pressed={isActive}
                  title={label}
                  className={`h-8 px-2.5 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 border ${
                    isActive
                      ? 'bg-amber-500/25 text-amber-300 border-amber-500/60 shadow ring-1 ring-amber-400/40'
                      : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  <span className="text-sm leading-none">{icon}</span>
                  <span className="hidden sm:inline text-[11px]">{label}</span>
                </button>
              );
            })}
          </div>

          {showReset && (
            <button
              type="button"
              id="facecam-reset-btn"
              onClick={handleReset}
              disabled={disabled}
              className="h-8 w-8 ml-auto rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800/90 border border-slate-800/80 transition-all flex items-center justify-center shrink-0"
              title="Reset Facecam Placement to Default"
            >
              <span>↺</span>
            </button>
          )}
        </div>
      )}

      {/* ── 9:16 Canvas Monitor Viewport ── */}
      <div className="flex justify-center items-center w-full h-full py-1">
        <div
          ref={containerRef}
          id="composite-canvas-9-16-viewport"
          onPointerDown={handleGameplayPointerDown}
          className="relative rounded-2xl overflow-hidden border border-slate-700/80 bg-black shadow-2xl shadow-black ring-1 ring-white/10 select-none group/viewport"
          style={{
            maxHeight: '100%',
            maxWidth: '100%',
            height: '100%',
            aspectRatio: '9 / 16',
            cursor: disabled
              ? 'default'
              : onGameplayRoiChange
              ? gameplayDragState
                ? 'grabbing'
                : 'grab'
              : 'default',
          }}
        >
          {/* Real-time HTML5 9:16 Canvas */}
          <canvas
            ref={canvasRef}
            id="gaming-composite-canvas"
            width={canvasWidth}
            height={canvasHeight}
            className="w-full h-full object-contain block pointer-events-none"
          />

          {/* Dynamic Gameplay Pan Indicator / Status HUD */}
          {Boolean(onGameplayRoiChange) && (
            <div
              id="gameplay-dynamic-pan-indicator"
              className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-emerald-950/85 backdrop-blur-md border border-emerald-500/40 text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full pointer-events-none select-none flex items-center gap-1.5 shadow-lg tracking-tight z-10 transition-opacity"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  gameplayDragState ? 'bg-emerald-300 scale-125' : 'bg-emerald-400 animate-pulse'
                }`}
              />
              <span>🎮 Gameplay Pan ({Math.round(gameplayRoi.x * 100)}%)</span>
            </div>
          )}

          {/* Interactive Facecam PiP Overlay Box */}
          {Boolean(videoElement || (videoRef && videoRef.current) || youtubeVideoId) && (
            <div
              id="facecam-pip-overlay-box"
              tabIndex={disabled ? -1 : 0}
              role="region"
              aria-label="Facecam Picture-in-Picture overlay. Drag to reposition."
              onPointerDown={(e) => handlePointerDown(e, 'move')}
              style={{
                position: 'absolute',
                left: `${facecamOutputRect.x * 100}%`,
                top: `${facecamOutputRect.y * 100}%`,
                width: `${facecamOutputRect.width * 100}%`,
                height: `${facecamOutputRect.height * 100}%`,
                cursor: disabled ? 'default' : 'move',
                boxSizing: 'border-box',
                pointerEvents: 'auto',
                touchAction: 'none',
              }}
              className="border-2 border-amber-400/90 rounded-2xl shadow-xl group hover:border-amber-300 transition-[border-color]"
            >
              {/* PiP Badge Label */}
              <div className="absolute top-0 left-0 bg-amber-500 text-slate-950 font-bold text-[9px] px-2 py-0.5 rounded-tl-xl rounded-br-lg pointer-events-none tracking-tight uppercase shadow-sm">
                Facecam PiP
              </div>

              {/* 4 Corner Resize Handles */}
              {!disabled && (
                <>
                  {/* Northwest (Top-Left) */}
                  <div
                    id="handle-nw"
                    data-handle="nw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from top-left handle"
                    onPointerDown={(e) => handlePointerDown(e, 'resize', 'nw')}
                    className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-amber-500 rounded-sm cursor-nwse-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  {/* Northeast (Top-Right) */}
                  <div
                    id="handle-ne"
                    data-handle="ne"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from top-right handle"
                    onPointerDown={(e) => handlePointerDown(e, 'resize', 'ne')}
                    className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-amber-500 rounded-sm cursor-nesw-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  {/* Southeast (Bottom-Right) */}
                  <div
                    id="handle-se"
                    data-handle="se"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from bottom-right handle"
                    onPointerDown={(e) => handlePointerDown(e, 'resize', 'se')}
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-amber-500 rounded-sm cursor-nwse-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  {/* Southwest (Bottom-Left) */}
                  <div
                    id="handle-sw"
                    data-handle="sw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from bottom-left handle"
                    onPointerDown={(e) => handlePointerDown(e, 'resize', 'sw')}
                    className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-amber-500 rounded-sm cursor-nesw-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Telemetry info bar */}
      <div className="flex items-center justify-between text-[11px] text-slate-400 px-3 py-1.5 font-mono bg-slate-900/60 rounded-xl border border-slate-800/60">
        <span>Output: 1080×1920 (9:16)</span>
        <span className="text-amber-400 font-sans font-medium">
          Placement: {facecamPlacement === 'custom' ? 'Custom' : facecamPlacement}
        </span>
      </div>
    </div>
  );
}
