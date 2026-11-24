'use client';

import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  NormalizedRect,
  FacecamPreset,
  FacecamShape,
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

/**
 * Generates the canvas 2D path corresponding to a FacecamShape:
 * - squircle: smooth superellipse/rounded rectangle
 * - circle: floating circular disc
 * - chamfer: 45-degree angled cyber corner cuts
 * - rectangle: classic sharp rectangle
 */
export function drawFacecamShapePath(
  ctx: CanvasRenderingContext2D,
  shape: FacecamShape = 'squircle',
  x: number,
  y: number,
  w: number,
  h: number
) {
  ctx.beginPath();
  switch (shape) {
    case 'circle': {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    }
    case 'chamfer': {
      const c = Math.min(32, Math.max(12, Math.round(Math.min(w, h) * 0.14)));
      ctx.moveTo(x + c, y);
      ctx.lineTo(x + w - c, y);
      ctx.lineTo(x + w, y + c);
      ctx.lineTo(x + w, y + h - c);
      ctx.lineTo(x + w - c, y + h);
      ctx.lineTo(x + c, y + h);
      ctx.lineTo(x, y + h - c);
      ctx.lineTo(x, y + c);
      ctx.closePath();
      break;
    }
    case 'rectangle': {
      ctx.rect(x, y, w, h);
      break;
    }
    case 'squircle':
    default: {
      const r = Math.min(36, Math.max(16, Math.round(Math.min(w, h) * 0.18)));
      if (typeof (ctx as any).roundRect === 'function') {
        (ctx as any).roundRect(x, y, w, h, [r]);
      } else {
        ctx.rect(x, y, w, h);
      }
      break;
    }
  }
}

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
  /** Secondary facecam clipping shape: squircle, circle, chamfer, rectangle */
  facecamShape?: FacecamShape;
  /** Whether on-screen persistent viral hook heading is enabled */
  hookHeadingEnabled?: boolean;
  /** Custom or preview text for hook heading */
  hookHeadingText?: string;
  /** Visual style: white_banner, top_clean, none */
  hookHeadingStyle?: 'white_banner' | 'top_clean' | 'none';
  /** Normalized bounding box for hook heading in 9:16 portrait viewport */
  hookHeadingRect?: NormalizedRect;
  /** Callback fired when hook heading is dragged or resized */
  onChangeHookHeadingRect?: (rect: NormalizedRect) => void;
  /** Callback fired when hook heading text is edited directly or via double-tap */
  onChangeHookHeadingText?: (text: string) => void;
  /** Optional child overlays mounted inside the 9:16 viewport */
  children?: React.ReactNode;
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
  facecamShape = 'squircle',
  hookHeadingEnabled = true,
  hookHeadingText,
  hookHeadingStyle = 'white_banner',
  hookHeadingRect = { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
  onChangeHookHeadingRect,
  onChangeHookHeadingText,
  children,
}: GamingCompositeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Snapshot buffer to retain the last valid video frame during pauses/scrubbing
  const lastVideoFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasCapturedVideoFrameRef = useRef<boolean>(false);
  const lastFrameCaptureTimeRef = useRef<number>(0);

  // High-performance offscreen buffer for ambient backdrop blur
  const ambientBlurCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Optional frame preview image for YouTube videos (cascades from 1080p Full HD -> SD -> HQ)
  const ytImageRef = useRef<HTMLImageElement | null>(null);
  const [ytImageLoaded, setYtImageLoaded] = useState(false);

  useEffect(() => {
    if (!youtubeVideoId) {
      ytImageRef.current = null;
      setYtImageLoaded(false);
      return;
    }

    // High-resolution candidate cascade:
    // 1. maxresdefault.jpg (1920x1080 / 1280x720 HD) - crystal clear preview
    // 2. sddefault.jpg (640x480)
    // 3. hqdefault.jpg (480x360)
    const candidates = [
      `https://img.youtube.com/vi/${youtubeVideoId}/maxresdefault.jpg`,
      `https://img.youtube.com/vi/${youtubeVideoId}/sddefault.jpg`,
      `https://img.youtube.com/vi/${youtubeVideoId}/hqdefault.jpg`,
    ];

    let isMounted = true;
    const tryLoad = (idx: number) => {
      if (idx >= candidates.length || !isMounted) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!isMounted) return;
        // YouTube sometimes returns a 120x90 placeholder when maxres is unavailable
        if (img.naturalWidth > 120 && img.naturalHeight > 90) {
          ytImageRef.current = img;
          setYtImageLoaded(true);
        } else {
          tryLoad(idx + 1);
        }
      };
      img.onerror = () => {
        if (!isMounted) return;
        tryLoad(idx + 1);
      };
      img.src = candidates[idx];
    };

    tryLoad(0);

    return () => {
      isMounted = false;
    };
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

    // Cache valid video frame to persistent offscreen canvas (throttled to avoid redundant 1080p copies)
    const now = performance.now();
    if (isVideoReady && activeVideo && (now - lastFrameCaptureTimeRef.current > 250 || !hasCapturedVideoFrameRef.current)) {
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
        lastFrameCaptureTimeRef.current = now;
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

      // High-performance hardware-friendly ambient backdrop blur via downscaled buffer
      if (!ambientBlurCanvasRef.current) {
        ambientBlurCanvasRef.current = document.createElement('canvas');
      }
      const bCanvas = ambientBlurCanvasRef.current;
      const bW = 135;
      const bH = 240;
      if (bCanvas.width !== bW || bCanvas.height !== bH) {
        bCanvas.width = bW;
        bCanvas.height = bH;
      }
      const bCtx = bCanvas.getContext('2d');
      if (bCtx) {
        bCtx.imageSmoothingEnabled = true;
        bCtx.imageSmoothingQuality = 'medium';
        bCtx.filter = 'blur(6px) brightness(0.55)';
        bCtx.drawImage(sourceDrawable, gCrop.x, gCrop.y, gCrop.w, gCrop.h, 0, 0, bW, bH);
        bCtx.filter = 'none';
        ctx.drawImage(bCanvas, 0, 0, bW, bH, -20, -20, canvasWidth + 40, canvasHeight + 40);
      } else {
        ctx.save();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
        ctx.restore();
      }

      ctx.drawImage(sourceDrawable, gCrop.x, gCrop.y, gCrop.w, gCrop.h, 0, destY, destW, destH);
    } else {
      // 9:16 portrait gameplay: Scale-to-fill framing
      const framing = calculateGameplayFraming(gCrop, canvasWidth, canvasHeight);
      const subCrop = framing.sourceSubCrop || gCrop;
      const safeSX = Math.max(0, Math.min(srcW - 1, subCrop.x));
      const safeSY = Math.max(0, Math.min(srcH - 1, subCrop.y));
      const safeSW = Math.max(1, Math.min(srcW - safeSX, subCrop.w));
      const safeSH = Math.max(1, Math.min(srcH - safeSY, subCrop.h));
      ctx.drawImage(
        sourceDrawable,
        safeSX,
        safeSY,
        safeSW,
        safeSH,
        0,
        0,
        canvasWidth,
        canvasHeight
      );
    }

    // 4. Layer 2: Facecam PiP Overlay (Squircle, Circle, Cyber Chamfer, Classic Rectangle)
    ctx.save();
    // Drop shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 6;

    drawFacecamShapePath(ctx, facecamShape, fDest.x, fDest.y, fDest.w, fDest.h);
    ctx.clip();

    const safeFX = Math.max(0, Math.min(srcW - 1, fCrop.x));
    const safeFY = Math.max(0, Math.min(srcH - 1, fCrop.y));
    const safeFW = Math.max(1, Math.min(srcW - safeFX, fCrop.w));
    const safeFH = Math.max(1, Math.min(srcH - safeFY, fCrop.h));
    ctx.drawImage(
      sourceDrawable,
      safeFX,
      safeFY,
      safeFW,
      safeFH,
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
    drawFacecamShapePath(ctx, facecamShape, fDest.x, fDest.y, fDest.w, fDest.h);
    ctx.stroke();
    ctx.restore();
  }, [videoRef, videoElement, ytImageLoaded, gameplayRoi, facecamRoi, facecamOutputRect, canvasWidth, canvasHeight, videoWidth, videoHeight, facecamShape]);

  // Keep a stable ref to renderFrame so 60fps loop doesn't tear down on ROI state changes
  const renderFrameRef = useRef(renderFrame);
  renderFrameRef.current = renderFrame;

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
      renderFrameRef.current();

      const vid = getActiveVideo();
      const isVideoPlaying = (vid && !vid.paused && !vid.ended);
      if (isVideoPlaying || isPlaying) {
        animId = requestAnimationFrame(loop);
      }
    };

    // Render immediately on mount or playback state transition
    renderFrameRef.current();

    const activeVideo = getActiveVideo();
    // Event listeners for scrubbing, seeking, and playback state changes
    if (activeVideo) {
      const handleSeekedOrTimeUpdate = () => renderFrameRef.current();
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
  }, [videoRef, videoElement, isPlaying]);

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
    // Don't intercept if clicking facecam PiP box, hook heading box, or handles
    if (
      target.closest('#facecam-pip-overlay-box') ||
      target.closest('#hook-heading-overlay-box') ||
      target.closest('[data-handle]')
    ) return;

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

  // ── Dynamic Hook Heading Box Drag & Resize Handlers ──
  const [hookDragState, setHookDragState] = useState<{
    type: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  // ── Inline Hook Heading Text Editing (Double Tap / Double Click / Pencil Button) ──
  const [isEditingHookText, setIsEditingHookText] = useState(false);
  const [editingHookText, setEditingHookText] = useState(hookHeadingText || '');
  const hookInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    if (!isEditingHookText) {
      setEditingHookText(hookHeadingText || '');
    }
  }, [hookHeadingText, isEditingHookText]);

  useEffect(() => {
    if (isEditingHookText && hookInputRef.current) {
      hookInputRef.current.focus();
      hookInputRef.current.select();
    }
  }, [isEditingHookText]);

  const commitHookTextEdit = () => {
    const trimmed = editingHookText.trim();
    setIsEditingHookText(false);
    onChangeHookHeadingText?.(trimmed);
  };

  const cancelHookTextEdit = () => {
    setEditingHookText(hookHeadingText || '');
    setIsEditingHookText(false);
  };

  const handleHookPointerDown = (e: React.PointerEvent, type: 'move' | 'resize', handle?: ResizeHandle) => {
    if (disabled || !onChangeHookHeadingRect) return;
    if (isEditingHookText) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const currentRect = hookHeadingRect || { x: 0.1, y: 0.04, width: 0.8, height: 0.08 };
    setHookDragState({
      type,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialRect: { ...currentRect },
    });
  };

  useEffect(() => {
    if (!hookDragState || disabled || !onChangeHookHeadingRect) return;

    const handleWindowHookMove = (e: PointerEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const deltaX = (e.clientX - hookDragState.startX) / rect.width;
      const deltaY = (e.clientY - hookDragState.startY) / rect.height;

      if (hookDragState.type === 'move') {
        const nextRect = applyDrag(hookDragState.initialRect, deltaX, deltaY);
        onChangeHookHeadingRect(nextRect);
      } else if (hookDragState.type === 'resize' && hookDragState.handle) {
        const resized = calculateResize(hookDragState.initialRect, hookDragState.handle, deltaX, deltaY, 0.04);
        const clamped = clampNormalizedRect(resized, 0.04);
        onChangeHookHeadingRect(clamped);
      }
    };

    const handleWindowHookUp = () => {
      setHookDragState(null);
    };

    window.addEventListener('pointermove', handleWindowHookMove);
    window.addEventListener('pointerup', handleWindowHookUp);
    window.addEventListener('pointercancel', handleWindowHookUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowHookMove);
      window.removeEventListener('pointerup', handleWindowHookUp);
      window.removeEventListener('pointercancel', handleWindowHookUp);
    };
  }, [hookDragState, disabled, onChangeHookHeadingRect]);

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
                borderRadius: facecamShape === 'circle' ? '50%' : facecamShape === 'squircle' ? '1rem' : '0px',
              }}
              className={`border-2 border-amber-400/90 shadow-xl group hover:border-amber-300 transition-[border-color] ${
                facecamShape === 'circle' ? 'rounded-full' : facecamShape === 'squircle' ? 'rounded-2xl' : 'rounded-none'
              }`}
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

          {/* Interactive Hook Heading Overlay Box (Box 3) */}
          {hookHeadingEnabled && hookHeadingStyle !== 'none' && (
            <div
              id="hook-heading-overlay-box"
              tabIndex={disabled ? -1 : 0}
              role="region"
              aria-label="Hook Heading overlay. Drag to reposition, double-click or double-tap to edit content."
              onPointerDown={(e) => {
                if (isEditingHookText) {
                  e.stopPropagation();
                  return;
                }
                handleHookPointerDown(e, 'move');
              }}
              onDoubleClick={(e) => {
                if (disabled) return;
                e.stopPropagation();
                e.preventDefault();
                setIsEditingHookText(true);
              }}
              onTouchEnd={(e) => {
                if (disabled || isEditingHookText) return;
                const now = Date.now();
                if (now - lastTapRef.current < 320) {
                  e.stopPropagation();
                  e.preventDefault();
                  setIsEditingHookText(true);
                }
                lastTapRef.current = now;
              }}
              style={{
                position: 'absolute',
                left: `${(hookHeadingRect?.x ?? 0.1) * 100}%`,
                top: `${(hookHeadingRect?.y ?? 0.04) * 100}%`,
                width: `${(hookHeadingRect?.width ?? 0.8) * 100}%`,
                height: `${(hookHeadingRect?.height ?? 0.08) * 100}%`,
                cursor: disabled ? 'default' : isEditingHookText ? 'text' : 'move',
                boxSizing: 'border-box',
                pointerEvents: 'auto',
                touchAction: isEditingHookText ? 'auto' : 'none',
              }}
              className="border-2 border-cyan-400/90 rounded-xl shadow-2xl group hover:border-cyan-300 transition-[border-color] flex items-center justify-center select-none z-20"
            >
              {/* Badge Label */}
              <div className="absolute -top-3 left-2 bg-cyan-500 text-slate-950 font-bold text-[9px] px-2 py-0.5 rounded-md pointer-events-none tracking-tight uppercase shadow-sm flex items-center gap-1">
                <span>Box 3: Hook Heading</span>
                <span className="opacity-80 font-normal lowercase">(double-tap to edit)</span>
              </div>

              {/* Editable Inside Content */}
              {isEditingHookText ? (
                <div
                  className="w-full h-full flex flex-col items-center justify-center p-1 relative z-30"
                  style={{ pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <textarea
                    ref={hookInputRef}
                    id="inline-hook-heading-input"
                    value={editingHookText}
                    onChange={(e) => setEditingHookText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        commitHookTextEdit();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelHookTextEdit();
                      }
                    }}
                    onBlur={commitHookTextEdit}
                    placeholder="Enter hook headline with emoji..."
                    className={`w-full h-full text-center font-black text-[12px] leading-tight resize-none outline-none rounded-lg p-1 transition-all ${
                      hookHeadingStyle === 'white_banner'
                        ? 'bg-white text-slate-950 border-2 border-cyan-500 shadow-lg'
                        : 'bg-slate-900/95 text-white border-2 border-cyan-400 drop-shadow-md'
                    }`}
                    style={{
                      fontFamily: 'Montserrat, Inter, system-ui, sans-serif',
                      letterSpacing: '-0.02em',
                    }}
                  />
                  <div className="absolute -bottom-6 flex items-center gap-1 bg-slate-900/95 border border-cyan-500/50 rounded-md px-1.5 py-0.5 shadow-xl text-[9px] text-cyan-300 pointer-events-auto">
                    <span>↵ Save</span>
                    <button
                      type="button"
                      id="save-inline-hook-btn"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        commitHookTextEdit();
                      }}
                      className="bg-cyan-500 text-slate-950 px-1.5 py-0.2 rounded text-[9px] font-bold hover:bg-cyan-400 cursor-pointer"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      id="cancel-inline-hook-btn"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        cancelHookTextEdit();
                      }}
                      className="bg-slate-700 text-slate-300 px-1 py-0.2 rounded text-[9px] hover:bg-slate-600 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={`w-full h-full flex items-center justify-center px-2 py-1 text-center font-black text-[12px] leading-tight transition-all relative ${
                    hookHeadingStyle === 'white_banner'
                      ? 'bg-white text-slate-950 rounded-lg shadow-md border border-slate-200'
                      : 'text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]'
                  }`}
                  style={{
                    fontFamily: 'Montserrat, Inter, system-ui, sans-serif',
                    letterSpacing: '-0.02em',
                  }}
                >
                  <span className="line-clamp-2 select-none pointer-events-none">
                    {hookHeadingText || "IShowSpeed can't believe this happened 💀"}
                  </span>

                  {/* Quick Edit Pencil Icon in Top Right */}
                  {!disabled && (
                    <button
                      type="button"
                      id="edit-hook-heading-trigger-btn"
                      title="Edit text (or double tap)"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsEditingHookText(true);
                      }}
                      className="absolute -top-2.5 -right-2 bg-slate-900 border border-cyan-400 text-cyan-300 rounded-full w-5 h-5 flex items-center justify-center text-[10px] shadow-lg hover:scale-110 hover:bg-cyan-500 hover:text-slate-950 transition-all pointer-events-auto cursor-pointer z-30"
                    >
                      ✏️
                    </button>
                  )}
                </div>
              )}

              {/* 4 Corner Resize Handles */}
              {!disabled && !isEditingHookText && (
                <>
                  <div
                    id="hook-handle-nw"
                    data-handle="nw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize hook heading from top-left handle"
                    onPointerDown={(e) => handleHookPointerDown(e, 'resize', 'nw')}
                    className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-cyan-500 rounded-sm cursor-nwse-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  <div
                    id="hook-handle-ne"
                    data-handle="ne"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize hook heading from top-right handle"
                    onPointerDown={(e) => handleHookPointerDown(e, 'resize', 'ne')}
                    className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-cyan-500 rounded-sm cursor-nesw-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  <div
                    id="hook-handle-se"
                    data-handle="se"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize hook heading from bottom-right handle"
                    onPointerDown={(e) => handleHookPointerDown(e, 'resize', 'se')}
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-cyan-500 rounded-sm cursor-nwse-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                  <div
                    id="hook-handle-sw"
                    data-handle="sw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize hook heading from bottom-left handle"
                    onPointerDown={(e) => handleHookPointerDown(e, 'resize', 'sw')}
                    className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-cyan-500 rounded-sm cursor-nesw-resize shadow-md hover:scale-125 transition-transform"
                    style={{ pointerEvents: 'auto', touchAction: 'none' }}
                  />
                </>
              )}
            </div>
          )}

          {/* Custom overlays passed as children */}
          {children}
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
