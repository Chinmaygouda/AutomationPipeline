'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useFocusTrap } from '@/lib/useFocusTrap';
import { extractYouTubeVideoId } from '@/lib/api';
import {
  NormalizedRect,
  FacecamPreset,
  ResizeHandle,
  MIN_ROI_SIZE,
  getDefaultGameplayRoi,
  getCenteredPortraitRoi,
  getDefaultFacecamRoi,
  getDefaultFacecamOutputRect,
  clampNormalizedRect,
  calculateResize,
  applyDrag,
  displayToNormalized,
  calculateRenderOffsets,
  GamingLayoutConfig,
} from '@/lib/gamingCoordinates';
import GamingCompositeCanvas from './GamingCompositeCanvas';

export interface GamingProcessingConfig {
  sourceType?: 'url' | 'file';
  url?: string;
  file?: File | null;
  gamingLayout: GamingLayoutConfig;
  targetDuration: number;
  clipMode: 'ai_highlights' | 'equal_split';
  clipsCount: number;
}

export interface GamingSelectionModalProps {
  isOpen: boolean;
  onClose?: () => void;
  onConfirm: (config: GamingProcessingConfig) => Promise<void> | void;
  initialUrl?: string;
  initialFile?: File | null;
  isSubmitting?: boolean;
  errorMessage?: string;
  isInline?: boolean;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export default function GamingSelectionModal({
  isOpen,
  onClose,
  onConfirm,
  initialUrl = '',
  initialFile = null,
  isSubmitting = false,
  errorMessage = '',
  isInline = false,
}: GamingSelectionModalProps) {
  const modalContainerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(isOpen && !isInline, modalContainerRef, onClose, isSubmitting);

  // ── Interaction mode: 'edit' (ROI drag) or 'playback' (YouTube iframe clickable) ──
  const [interactionMode, setInteractionMode] = useState<'edit' | 'playback'>('edit');

  // ── Source state ──
  const [urlInput, setUrlInput] = useState<string>(initialUrl);
  const [selectedFile, setSelectedFile] = useState<File | null>(initialFile);
  const [sourceVideoUrl, setSourceVideoUrl] = useState<string>('');
  const [sourceVideoType, setSourceVideoType] = useState<'url' | 'file'>(initialFile ? 'file' : 'url');
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });

  // ── Video playback state ──
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoContainerRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);

  // ── Dual-ROI geometry ──
  const [gameplayRoi, setGameplayRoi] = useState<NormalizedRect>(getDefaultGameplayRoi());
  const [facecamRoi, setFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [activeTool, setActiveTool] = useState<'gameplay' | 'facecam'>('gameplay');

  // ── Canvas PiP geometry ──
  const [facecamPlacement, setFacecamPlacement] = useState<FacecamPreset | 'custom'>('top-right');
  const [facecamOutputRect, setFacecamOutputRect] = useState<NormalizedRect>(
    getDefaultFacecamOutputRect('top-right')
  );

  // ── Clip generation settings ──
  const [clipDuration, setClipDuration] = useState<number>(49);
  const [clipMode, setClipMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [clipsCount, setClipsCount] = useState<number>(3);
  const [localError, setLocalError] = useState<string>('');

  // ── Pointer drag state ──
  const [dragState, setDragState] = useState<{
    roiType: 'gameplay' | 'facecam';
    opType: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  // ── Aspect ratio lock (default 9:16 for gameplay) ──
  const [aspectLock, setAspectLock] = useState<'free' | '9:16'>('9:16');

  // ── Responsive mobile view ──
  const [mobileView, setMobileView] = useState<'source' | 'preview' | 'stacked'>('stacked');

  // ── Sync initial props ──
  useEffect(() => {
    if (initialFile) {
      setSelectedFile(initialFile);
      setSourceVideoType('file');
      setUrlInput('');
      const blobUrl = URL.createObjectURL(initialFile);
      setSourceVideoUrl(blobUrl);
      return () => { URL.revokeObjectURL(blobUrl); };
    } else if (initialUrl) {
      setUrlInput(initialUrl);
      setSourceVideoType('url');
      const ytId = extractYouTubeVideoId(initialUrl);
      if (ytId) {
        setSourceVideoUrl('');
      } else {
        setSourceVideoUrl(initialUrl);
      }
    }
  }, [initialFile, initialUrl]);

  // ── Video event handlers ──
  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (video) {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDimensions({ width: video.videoWidth, height: video.videoHeight });
      }
      setDuration(video.duration || 0);
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (video) setCurrentTime(video.currentTime);
  };

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };
  const handlePlayPause = togglePlayPause;

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetTime = parseFloat(e.target.value);
    setCurrentTime(targetTime);
    if (videoRef.current) videoRef.current.currentTime = targetTime;
  };

  const handleStep = (deltaSeconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + deltaSeconds));
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  // ── Dual-ROI pointer handlers ──
  const handleRoiPointerDown = (
    e: React.PointerEvent,
    roiType: 'gameplay' | 'facecam',
    opType: 'move' | 'resize',
    handle?: ResizeHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch (_) {}
    setActiveTool(roiType);
    const initialRect = roiType === 'gameplay' ? { ...gameplayRoi } : { ...facecamRoi };
    setDragState({ roiType, opType, handle, startX: e.clientX, startY: e.clientY, initialRect });
  };

  const handleContainerPointerMove = (e: React.PointerEvent) => {
    if (!dragState || !videoContainerRef.current) return;
    const containerRect = videoContainerRef.current.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const offsets = calculateRenderOffsets(
      containerRect.width, containerRect.height,
      videoDimensions.width, videoDimensions.height
    );
    if (offsets.renderWidth <= 0 || offsets.renderHeight <= 0) return;

    const deltaNormX = (e.clientX - dragState.startX) / offsets.renderWidth;
    const deltaNormY = (e.clientY - dragState.startY) / offsets.renderHeight;

    let updatedRect: NormalizedRect;
    if (dragState.opType === 'move') {
      updatedRect = applyDrag(dragState.initialRect, deltaNormX, deltaNormY);
    } else if (dragState.opType === 'resize' && dragState.handle) {
      let resized = calculateResize(dragState.initialRect, dragState.handle, deltaNormX, deltaNormY, MIN_ROI_SIZE);

      if (dragState.roiType === 'gameplay' && aspectLock === '9:16') {
        const srcW = videoDimensions.width > 0 ? videoDimensions.width : 1920;
        const srcH = videoDimensions.height > 0 ? videoDimensions.height : 1080;
        const normAspect = (9 / 16) * (srcH / srcW);
        const { x: x0, y: y0, width: w0, height: h0 } = dragState.initialRect;
        const h = dragState.handle;
        let w = resized.width;
        let ht = resized.height;
        switch (h) {
          case 'se': { ht = Math.min(ht, (1.0 - x0) / normAspect, 1.0 - y0); w = ht * normAspect; resized = { x: x0, y: y0, width: w, height: ht }; break; }
          case 'ne': { w = Math.min(w, 1.0 - x0); ht = w / normAspect; let nY = y0 + h0 - ht; if (nY < 0) { nY = 0; ht = y0 + h0; w = ht * normAspect; } resized = { x: x0, y: nY, width: w, height: ht }; break; }
          case 'sw': { ht = Math.min(ht, 1.0 - y0); w = ht * normAspect; let nX = x0 + w0 - w; if (nX < 0) { nX = 0; w = x0 + w0; ht = w / normAspect; } resized = { x: nX, y: y0, width: w, height: ht }; break; }
          case 'nw': { w = Math.min(w, x0 + w0); ht = w / normAspect; let nY2 = y0 + h0 - ht; let nX2 = x0 + w0 - w; if (nY2 < 0) { nY2 = 0; ht = y0 + h0; w = ht * normAspect; nX2 = x0 + w0 - w; } resized = { x: nX2, y: nY2, width: w, height: ht }; break; }
          case 'n': { w = ht * normAspect; const cX = x0 + w0 / 2; const nX3 = Math.max(0, Math.min(1 - w, cX - w / 2)); resized = { x: nX3, y: resized.y, width: w, height: ht }; break; }
          case 's': { w = ht * normAspect; const cX2 = x0 + w0 / 2; const nX4 = Math.max(0, Math.min(1 - w, cX2 - w / 2)); resized = { x: nX4, y: y0, width: w, height: ht }; break; }
          case 'w': { ht = w / normAspect; const cY = y0 + h0 / 2; const nY3 = Math.max(0, Math.min(1 - ht, cY - ht / 2)); resized = { x: resized.x, y: nY3, width: w, height: ht }; break; }
          case 'e': { ht = w / normAspect; const cY2 = y0 + h0 / 2; const nY4 = Math.max(0, Math.min(1 - ht, cY2 - ht / 2)); resized = { x: x0, y: nY4, width: w, height: ht }; break; }
        }
      }
      updatedRect = clampNormalizedRect(resized, MIN_ROI_SIZE);
    } else {
      return;
    }

    if (dragState.roiType === 'gameplay') {
      setGameplayRoi(updatedRect);
    } else {
      setFacecamRoi(updatedRect);
    }
  };

  const handleContainerPointerUp = (e: React.PointerEvent) => {
    if (dragState) {
      try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch (_) {}
      setDragState(null);
    }
  };

  // ── Reset controls ──
  const handleResetGameplayRoi = () => setGameplayRoi(getDefaultGameplayRoi());
  const handleResetFacecamRoi = () => setFacecamRoi(getDefaultFacecamRoi());
  const handleCenteredPortraitCrop = () => {
    setGameplayRoi(getCenteredPortraitRoi(videoDimensions.width, videoDimensions.height));
  };

  // ── Submission ──
  const handleConfirmClick = async () => {
    setLocalError('');
    if (sourceVideoType === 'url') {
      if (!urlInput.trim()) { setLocalError('Please enter a valid video URL'); return; }
      const ytId = extractYouTubeVideoId(urlInput.trim());
      if (!ytId && !urlInput.startsWith('http')) { setLocalError('Invalid YouTube URL. Please provide a valid link'); return; }
    } else if (sourceVideoType === 'file') {
      if (!selectedFile) { setLocalError('Please select a local video file'); return; }
    }

    const gamingLayout: GamingLayoutConfig = {
      mode: 'gaming',
      gameplay_roi: gameplayRoi,
      facecam_roi: facecamRoi,
      facecam_placement: facecamPlacement,
      facecam_output_rect: facecamOutputRect,
      canvas_width: 1080,
      canvas_height: 1920,
    };

    const config: GamingProcessingConfig = {
      sourceType: sourceVideoType,
      url: sourceVideoType === 'url' ? urlInput.trim() : undefined,
      file: sourceVideoType === 'file' ? selectedFile : null,
      gamingLayout,
      targetDuration: clipDuration,
      clipMode,
      clipsCount,
    };

    try { await onConfirm(config); } catch (err: any) {
      setLocalError(err.message || 'Failed to submit gaming video');
    }
  };

  if (!isOpen) return null;

  const ytVideoId = sourceVideoType === 'url' ? extractYouTubeVideoId(urlInput) : null;
  void displayToNormalized;

  // ── Handle cursor map ──
  const handleCursorMap: Record<ResizeHandle, string> = {
    nw: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', se: 'nwse-resize',
    n: 'ns-resize', s: 'ns-resize', w: 'ew-resize', e: 'ew-resize',
  };

  /* ══════════════════════════════════════════════════════════════════
     COMPLETE REDESIGNED LAYOUT — Gaming Studio Workspace
     Three zones:
       Zone A: Left — Source video editor with ROI overlays + playback
       Zone B: Right — 9:16 live composite preview + PiP controls
       Zone C: Bottom bar — Settings (duration, mode, clips) + actions
  ══════════════════════════════════════════════════════════════════ */

  const dialogContent = (
    <div
      ref={modalContainerRef}
      id="gaming-selection-modal-dialog"
      role={isInline ? 'region' : 'dialog'}
      aria-modal={isInline ? undefined : 'true'}
      aria-labelledby="gaming-modal-title"
      className="relative w-full flex flex-col overflow-hidden"
      style={{
        background: '#0d0e14',
        borderRadius: '16px',
        border: '1px solid rgba(255,255,255,0.06)',
        boxShadow: '0 32px 80px rgba(0,0,0,0.9)',
        minHeight: isInline ? 'calc(100vh - 240px)' : undefined,
        maxHeight: isInline ? undefined : '94vh',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <h2 id="gaming-modal-title" className="sr-only">Dual-Region Gaming Studio Workspace</h2>

      {/* ═══════════════════════════════════════════════════════════
          ZONE TOP: Unified toolbar strip
      ═══════════════════════════════════════════════════════════ */}
      <div
        className="shrink-0 flex items-center gap-3 px-5 py-3 flex-wrap"
        style={{
          borderBottom: '1px solid rgba(255,255,255,0.06)',
          background: '#0a0b10',
        }}
      >
        {/* ── Mode: Edit / Watch ── */}
        <div
          className="flex items-center rounded-xl p-1 gap-0.5 shrink-0"
          style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <button
            id="gaming-mode-select-btn"
            type="button"
            onClick={() => setInteractionMode('edit')}
            className="flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-semibold transition-all"
            style={interactionMode === 'edit'
              ? { background: '#4f46e5', color: '#fff', boxShadow: '0 2px 8px rgba(79,70,229,0.5)' }
              : { color: '#64748b' }
            }
          >
            <svg width="13" height="13" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <path d="M8.5 1.5a1.5 1.5 0 0 1 2 2L4 10H2V8L8.5 1.5Z"/>
            </svg>
            Edit Areas
          </button>
          <button
            id="gaming-mode-playback-btn"
            type="button"
            onClick={() => setInteractionMode('playback')}
            className="flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-semibold transition-all"
            style={interactionMode === 'playback'
              ? { background: '#059669', color: '#fff', boxShadow: '0 2px 8px rgba(5,150,105,0.5)' }
              : { color: '#64748b' }
            }
          >
            <svg width="11" height="12" viewBox="0 0 9 10" fill="currentColor" aria-hidden="true">
              <path d="M1 1.5L8 5 1 8.5V1.5Z"/>
            </svg>
            Preview
          </button>
        </div>

        {/* Divider */}
        <div className="hidden sm:block w-px h-6 shrink-0" style={{ background: 'rgba(255,255,255,0.08)' }} />

        {/* ── Tool: Gameplay (9:16) / Facecam (Free) ── */}
        <div
          className="flex items-center rounded-xl p-1 gap-1 shrink-0"
          style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <button
            type="button"
            id="select-gameplay-tool-btn"
            onClick={() => { setActiveTool('gameplay'); setInteractionMode('edit'); }}
            className="flex items-center gap-2.5 px-4 h-9 rounded-lg text-sm font-semibold transition-all"
            style={activeTool === 'gameplay' && interactionMode === 'edit'
              ? { background: 'rgba(16,185,129,0.15)', color: '#10b981', border: '1px solid rgba(16,185,129,0.3)' }
              : { color: '#64748b', border: '1px solid transparent' }
            }
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ background: activeTool === 'gameplay' && interactionMode === 'edit' ? '#10b981' : '#374151' }}
            />
            Gameplay
            <span
              className="text-[10px] px-1.5 py-0.5 rounded font-bold"
              style={{ background: 'rgba(16,185,129,0.1)', color: '#10b981' }}
            >
              9:16
            </span>
          </button>
          <button
            type="button"
            id="select-facecam-tool-btn"
            onClick={() => { setActiveTool('facecam'); setInteractionMode('edit'); }}
            className="flex items-center gap-2.5 px-4 h-9 rounded-lg text-sm font-semibold transition-all"
            style={activeTool === 'facecam' && interactionMode === 'edit'
              ? { background: 'rgba(245,158,11,0.12)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.3)' }
              : { color: '#64748b', border: '1px solid transparent' }
            }
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ background: activeTool === 'facecam' && interactionMode === 'edit' ? '#f59e0b' : '#374151' }}
            />
            Facecam
            <span
              className="text-[10px] px-1.5 py-0.5 rounded font-bold"
              style={{ background: 'rgba(245,158,11,0.1)', color: '#f59e0b' }}
            >
              Free
            </span>
          </button>
        </div>

        {/* ── Aspect lock ── */}
        <div
          className="hidden sm:flex items-center rounded-xl p-1 gap-0.5 shrink-0"
          style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <button
            type="button"
            id="gameplay-aspect-free-btn"
            onClick={() => setAspectLock('free')}
            className="h-9 px-4 rounded-lg text-sm font-medium transition-all"
            style={aspectLock === 'free'
              ? { background: '#1e2030', color: '#e2e8f0' }
              : { color: '#475569' }
            }
          >
            Free
          </button>
          <button
            type="button"
            id="gameplay-aspect-lock-btn"
            onClick={() => setAspectLock('9:16')}
            className="flex items-center gap-1.5 h-9 px-4 rounded-lg text-sm font-medium transition-all"
            style={aspectLock === '9:16'
              ? { background: '#4f46e5', color: '#fff' }
              : { color: '#475569' }
            }
          >
            🔒 9:16
          </button>
        </div>

        {/* ── Center crop shortcut ── */}
        <button
          type="button"
          id="centered-gameplay-roi-btn"
          onClick={handleCenteredPortraitCrop}
          title="Center gameplay to portrait 9:16 crop"
          className="hidden sm:flex items-center gap-2 h-9 px-4 rounded-xl text-sm font-medium transition-all shrink-0"
          style={{
            background: 'rgba(16,185,129,0.06)',
            color: '#6b7280',
            border: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          ⊡ Center 9:16
        </button>

        {/* Spacer */}
        <div className="flex-1 min-w-0" />

        {/* ── Mobile view switcher ── */}
        <div
          className="xl:hidden flex items-center rounded-xl p-1 gap-0.5 shrink-0"
          style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <button type="button" id="gaming-view-source-btn" onClick={() => setMobileView('source')}
            className="h-8 px-3 rounded-lg text-xs font-medium transition-all"
            style={mobileView === 'source' ? { background: '#1e2030', color: '#e2e8f0' } : { color: '#475569' }}
          >Source</button>
          <button type="button" id="gaming-view-stacked-btn" onClick={() => setMobileView('stacked')}
            className="h-8 px-3 rounded-lg text-xs font-medium transition-all"
            style={mobileView === 'stacked' ? { background: '#1e2030', color: '#e2e8f0' } : { color: '#475569' }}
          >Both</button>
          <button type="button" id="gaming-view-preview-btn" onClick={() => setMobileView('preview')}
            className="h-8 px-3 rounded-lg text-xs font-medium transition-all"
            style={mobileView === 'preview' ? { background: '#1e2030', color: '#e2e8f0' } : { color: '#475569' }}
          >Preview</button>
        </div>

        {/* ── Reset buttons ── */}
        <button
          type="button"
          id="reset-gameplay-roi-btn"
          onClick={handleResetGameplayRoi}
          title="Reset Gameplay ROI"
          className="flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium transition-all shrink-0"
          style={{ color: '#374151', border: '1px solid rgba(255,255,255,0.05)' }}
        >
          ↺ <span className="hidden sm:inline text-[11px]">Reset GP</span>
        </button>
        <button
          type="button"
          id="reset-facecam-roi-btn"
          onClick={handleResetFacecamRoi}
          title="Reset Facecam ROI"
          className="flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium transition-all shrink-0"
          style={{ color: '#374151', border: '1px solid rgba(255,255,255,0.05)' }}
        >
          ↺ <span className="hidden sm:inline text-[11px]">Reset FC</span>
        </button>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          ZONE MIDDLE: Source Editor (left) + 9:16 Preview (right)
      ═══════════════════════════════════════════════════════════ */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[1fr_320px] overflow-hidden">

        {/* ───────────────────────────────────────────
            LEFT: Source Video Editor
        ─────────────────────────────────────────── */}
        <div
          className={`flex flex-col min-h-0 overflow-hidden ${mobileView === 'preview' ? 'hidden xl:flex' : 'flex'}`}
          style={{ borderRight: '1px solid rgba(255,255,255,0.05)' }}
        >
          {/* Panel label */}
          <div
            className="shrink-0 flex items-center justify-between px-5 py-2.5"
            style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', background: '#0a0b10' }}
          >
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#334155' }}>
                Source Video
              </span>
              {(ytVideoId || sourceVideoUrl) && (
                <span
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                  style={{ background: 'rgba(16,185,129,0.1)', color: '#10b981' }}
                >
                  Loaded
                </span>
              )}
            </div>
            <span
              className="text-[10px] font-semibold"
              style={{ color: activeTool === 'gameplay' ? '#10b981' : '#f59e0b' }}
            >
              {activeTool === 'gameplay' ? '● Gameplay — 9:16 locked' : '● Facecam — freely resizable'}
            </span>
          </div>

          {/* ── Video viewport ── */}
          <div className="flex-1 min-h-0 relative flex items-center justify-center p-5" style={{ background: '#070810' }}>
            <div
              ref={videoContainerRef}
              id="gaming-source-video-container"
              className="relative w-full max-h-full select-none"
              style={{
                aspectRatio: '16/9',
                background: '#000',
                borderRadius: '12px',
                overflow: 'hidden',
                boxShadow: '0 0 0 1px rgba(255,255,255,0.08), 0 24px 60px rgba(0,0,0,0.9)',
              }}
              onPointerMove={handleContainerPointerMove}
              onPointerUp={handleContainerPointerUp}
              onPointerCancel={handleContainerPointerUp}
            >
              {/* YouTube embed */}
              {ytVideoId && (
                <iframe
                  id="gaming-youtube-preview-frame"
                  src={`https://www.youtube-nocookie.com/embed/${ytVideoId}?enablejsapi=1&rel=0&modestbranding=1`}
                  title="YouTube Source Video Preview"
                  style={{
                    position: 'absolute', inset: 0, width: '100%', height: '100%',
                    border: 'none',
                    pointerEvents: interactionMode === 'playback' ? 'auto' : 'none',
                  }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              )}

              {/* HTML5 video */}
              {sourceVideoUrl && !ytVideoId && (
                <video
                  ref={videoRef}
                  id="gaming-source-video-player"
                  src={sourceVideoUrl}
                  playsInline
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={() => setIsPlaying(false)}
                  className="w-full h-full object-contain pointer-events-none"
                />
              )}

              {/* Empty state */}
              {!sourceVideoUrl && !ytVideoId && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-5">
                  <div className="text-7xl opacity-5 select-none">🎮</div>
                  <div className="text-center">
                    <p className="text-sm font-medium" style={{ color: '#1e293b' }}>No video loaded</p>
                    <p className="text-xs mt-1" style={{ color: '#0f172a' }}>Paste a YouTube URL above and click Load Video</p>
                  </div>
                </div>
              )}

              {/* ── ROI Overlay layer ── */}
              <div
                className="absolute inset-0"
                style={{ pointerEvents: interactionMode === 'edit' ? 'auto' : 'none' }}
              >
                {/* ── GAMEPLAY ROI — Emerald, 9:16 locked ── */}
                <div
                  id="gameplay-roi-box"
                  tabIndex={0}
                  role="region"
                  aria-label="Gameplay Region of Interest. Drag to reposition."
                  onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'move')}
                  style={{
                    position: 'absolute',
                    left: `${gameplayRoi.x * 100}%`,
                    top: `${gameplayRoi.y * 100}%`,
                    width: `${gameplayRoi.width * 100}%`,
                    height: `${gameplayRoi.height * 100}%`,
                    boxSizing: 'border-box',
                    cursor: 'move',
                  }}
                  className={`rounded-sm border-2 bg-emerald-500/15 transition-[border-color,box-shadow] ${
                    activeTool === 'gameplay' && interactionMode === 'edit'
                      ? 'border-emerald-500 shadow-[0_0_0_1px_rgba(16,185,129,0.2),inset_0_0_40px_rgba(16,185,129,0.04)]'
                      : 'border-emerald-500/40 hover:border-emerald-500/70'
                  }`}
                >
                  {/* Badge */}
                  <div
                    id="gameplay-roi-badge"
                    className="absolute top-0 left-0 flex items-center gap-1 px-2 py-1 rounded-br text-[10px] font-bold uppercase tracking-wide pointer-events-none select-none shadow-sm"
                    style={{ background: '#10b981', color: '#fff' }}
                  >
                    🎮 Gameplay · 9:16
                  </div>

                  {/* Handles — always in DOM; visibility controlled by class */}
                  <div
                    id="gameplay-handle-nw"
                    data-handle="nw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from nw handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'nw')}
                    className={`gameplay-handle absolute -top-2 -left-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['nw'] }}
                  />
                  <div
                    id="gameplay-handle-ne"
                    data-handle="ne"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from ne handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'ne')}
                    className={`gameplay-handle absolute -top-2 -right-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['ne'] }}
                  />
                  <div
                    id="gameplay-handle-sw"
                    data-handle="sw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from sw handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'sw')}
                    className={`gameplay-handle absolute -bottom-2 -left-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['sw'] }}
                  />
                  <div
                    id="gameplay-handle-se"
                    data-handle="se"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from se handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'se')}
                    className={`gameplay-handle absolute -bottom-2 -right-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['se'] }}
                  />
                  <div
                    id="gameplay-handle-n"
                    data-handle="n"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from n handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'n')}
                    className={`gameplay-handle absolute -top-2 left-1/2 -translate-x-1/2 w-6 h-3 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['n'] }}
                  />
                  <div
                    id="gameplay-handle-s"
                    data-handle="s"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from s handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 's')}
                    className={`gameplay-handle absolute -bottom-2 left-1/2 -translate-x-1/2 w-6 h-3 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['s'] }}
                  />
                  <div
                    id="gameplay-handle-w"
                    data-handle="w"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from w handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'w')}
                    className={`gameplay-handle absolute -left-2 top-1/2 -translate-y-1/2 w-3 h-6 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['w'] }}
                  />
                  <div
                    id="gameplay-handle-e"
                    data-handle="e"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize gameplay from e handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'e')}
                    className={`gameplay-handle absolute -right-2 top-1/2 -translate-y-1/2 w-3 h-6 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'gameplay' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #10b981', cursor: handleCursorMap['e'] }}
                  />
                </div>

                {/* ── FACECAM ROI — Amber, free resize ── */}
                <div
                  id="facecam-roi-box"
                  tabIndex={0}
                  role="region"
                  aria-label="Facecam Region of Interest. Drag to reposition."
                  onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'move')}
                  style={{
                    position: 'absolute',
                    left: `${facecamRoi.x * 100}%`,
                    top: `${facecamRoi.y * 100}%`,
                    width: `${facecamRoi.width * 100}%`,
                    height: `${facecamRoi.height * 100}%`,
                    boxSizing: 'border-box',
                    cursor: 'move',
                  }}
                  className={`rounded-sm border-2 bg-amber-500/20 transition-[border-color,box-shadow] ${
                    activeTool === 'facecam' && interactionMode === 'edit'
                      ? 'border-amber-400 shadow-[0_0_0_1px_rgba(245,158,11,0.2),inset_0_0_40px_rgba(245,158,11,0.04)]'
                      : 'border-amber-400/40 hover:border-amber-400/70'
                  }`}
                >
                  {/* Badge */}
                  <div
                    id="facecam-roi-badge"
                    className="absolute top-0 left-0 flex items-center gap-1 px-2 py-1 rounded-br text-[10px] font-bold uppercase tracking-wide pointer-events-none select-none shadow-sm"
                    style={{ background: '#f59e0b', color: '#000' }}
                  >
                    📷 Facecam · Free
                  </div>

                  {/* Facecam handles — always in DOM */}
                  <div
                    id="facecam-handle-nw"
                    data-handle="nw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from nw handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'nw')}
                    className={`facecam-handle absolute -top-2 -left-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'facecam' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #f59e0b', cursor: handleCursorMap['nw'] }}
                  />
                  <div
                    id="facecam-handle-ne"
                    data-handle="ne"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from ne handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'ne')}
                    className={`facecam-handle absolute -top-2 -right-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'facecam' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #f59e0b', cursor: handleCursorMap['ne'] }}
                  />
                  <div
                    id="facecam-handle-sw"
                    data-handle="sw"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from sw handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'sw')}
                    className={`facecam-handle absolute -bottom-2 -left-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'facecam' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #f59e0b', cursor: handleCursorMap['sw'] }}
                  />
                  <div
                    id="facecam-handle-se"
                    data-handle="se"
                    role="button"
                    tabIndex={0}
                    aria-label="Resize facecam from se handle"
                    onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'se')}
                    className={`facecam-handle absolute -bottom-2 -right-2 w-4 h-4 rounded-sm shadow-lg hover:scale-125 transition-transform ${activeTool === 'facecam' && interactionMode === 'edit' ? '' : 'hidden'}`}
                    style={{ background: '#fff', border: '2px solid #f59e0b', cursor: handleCursorMap['se'] }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ── Playback Controls ── */}
          <div
            className="shrink-0 flex flex-col gap-3 px-5 py-4"
            style={{ borderTop: '1px solid rgba(255,255,255,0.04)', background: '#0a0b10' }}
          >
            {/* Scrubber */}
            {!ytVideoId && duration > 0 && (
              <input
                type="range"
                id="gaming-timeline-scrubber"
                min={0}
                max={duration}
                step={0.05}
                value={currentTime}
                onChange={handleSeek}
                className="w-full h-1.5 rounded-full cursor-pointer"
                style={{ accentColor: '#6366f1', background: '#1e293b' }}
              />
            )}
            {/* Controls row */}
            <div className="flex items-center gap-3">
              {!ytVideoId && (
                <button
                  type="button"
                  id="gaming-play-pause-btn"
                  onClick={handlePlayPause}
                  className="h-10 w-10 rounded-xl flex items-center justify-center transition-all shrink-0 hover:scale-105"
                  style={{ background: '#4f46e5', boxShadow: '0 2px 10px rgba(79,70,229,0.5)' }}
                  title={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying
                    ? <svg width="10" height="12" viewBox="0 0 10 12" fill="#fff"><rect x="0" y="0" width="4" height="12" rx="1"/><rect x="6" y="0" width="4" height="12" rx="1"/></svg>
                    : <svg width="10" height="12" viewBox="0 0 10 12" fill="#fff"><path d="M1 0.5L9.5 6 1 11.5V0.5Z"/></svg>
                  }
                </button>
              )}
              <button
                type="button"
                id="gaming-step-back-btn"
                onClick={() => handleStep(-1)}
                className="flex items-center gap-1.5 h-10 px-4 rounded-xl text-sm font-semibold transition-all shrink-0 hover:scale-105"
                style={{ background: '#161820', color: '#64748b', border: '1px solid rgba(255,255,255,0.06)' }}
              >
                ⏪ <span>-1s</span>
              </button>
              <button
                type="button"
                id="gaming-step-fwd-btn"
                onClick={() => handleStep(1)}
                className="flex items-center gap-1.5 h-10 px-4 rounded-xl text-sm font-semibold transition-all shrink-0 hover:scale-105"
                style={{ background: '#161820', color: '#64748b', border: '1px solid rgba(255,255,255,0.06)' }}
              >
                <span>+1s</span> ⏩
              </button>
              <div
                id="gaming-timestamp-display"
                className="ml-auto font-mono text-sm tabular-nums"
                style={{ color: '#374151' }}
              >
                {formatTime(currentTime)} / {formatTime(duration)}
              </div>
            </div>
          </div>
        </div>

        {/* ───────────────────────────────────────────
            RIGHT: 9:16 Live Composite Preview
        ─────────────────────────────────────────── */}
        <div
          className={`flex flex-col min-h-0 overflow-y-auto overflow-x-hidden ${mobileView === 'source' ? 'hidden xl:flex' : 'flex'}`}
          style={{ background: '#08090d' }}
        >
          {/* Panel label */}
          <div
            className="shrink-0 flex items-center justify-between px-5 py-2.5"
            style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', background: '#0a0b10' }}
          >
            <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#334155' }}>
              9:16 Output
            </span>
            <span className="font-mono text-xs font-semibold" style={{ color: '#4f46e5' }}>1080×1920</span>
          </div>

          {/* Canvas — centered */}
          <div className="flex-1 min-h-0 flex items-start justify-center px-4 pt-4 pb-2">
            <GamingCompositeCanvas
              videoRef={videoRef}
              youtubeVideoId={ytVideoId}
              gameplayRoi={gameplayRoi}
              facecamRoi={facecamRoi}
              facecamPlacement={facecamPlacement}
              facecamOutputRect={facecamOutputRect}
              onFacecamOutputRectChange={(rect, placement) => {
                setFacecamOutputRect(rect);
                if (placement) setFacecamPlacement(placement);
              }}
              onFacecamPlacementChange={(preset) => setFacecamPlacement(preset)}
              onResetFacecamOutput={() => {
                setFacecamPlacement('top-right');
                setFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
              }}
              isPlaying={isPlaying}
              showPresets={false}
              showReset={false}
            />
          </div>

          {/* ── Facecam PiP Position Controls ── */}
          <div
            className="shrink-0 px-4 py-4"
            id="facecam-placement-presets"
            style={{ borderTop: '1px solid rgba(255,255,255,0.04)' }}
          >
            {/* Section header */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: '#f59e0b' }}
                />
                <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#334155' }}>
                  PiP Position
                </span>
              </div>
              <button
                type="button"
                id="facecam-reset-btn"
                onClick={() => {
                  setFacecamPlacement('top-right');
                  setFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
                }}
                className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg transition-all"
                style={{ color: '#374151', background: '#161820', border: '1px solid rgba(255,255,255,0.05)' }}
              >
                ↺ Reset
              </button>
            </div>

            {/* 2×2 preset grid */}
            <div className="grid grid-cols-2 gap-2">
              {([
                { key: 'top-left' as FacecamPreset, label: 'Top Left', icon: '↖' },
                { key: 'top-right' as FacecamPreset, label: 'Top Right', icon: '↗' },
                { key: 'bottom-left' as FacecamPreset, label: 'Bottom Left', icon: '↙' },
                { key: 'bottom-right' as FacecamPreset, label: 'Bottom Right', icon: '↘' },
              ]).map(({ key, label, icon }) => (
                <button
                  key={key}
                  type="button"
                  id={`preset-btn-${key}`}
                  onClick={() => {
                    setFacecamPlacement(key);
                    setFacecamOutputRect(getDefaultFacecamOutputRect(key));
                  }}
                  aria-pressed={facecamPlacement === key}
                  className="flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-semibold transition-all"
                  style={facecamPlacement === key
                    ? { background: 'rgba(245,158,11,0.12)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.3)' }
                    : { background: '#161820', color: '#475569', border: '1px solid rgba(255,255,255,0.05)' }
                  }
                >
                  <span className="text-base">{icon}</span>
                  <span className="text-xs">{label}</span>
                </button>
              ))}
            </div>

            {/* Telemetry */}
            <div
              className="flex items-center justify-between mt-3 px-3 py-2 rounded-lg"
              style={{ background: '#0d0e14' }}
            >
              <span className="font-mono text-[10px]" style={{ color: '#1e293b' }}>Output: 1080×1920 (9:16)</span>
              <span
                className="text-[10px] font-semibold capitalize"
                style={{ color: facecamPlacement === 'custom' ? '#374151' : '#d97706' }}
              >
                {facecamPlacement === 'custom' ? 'Custom' : `Preset: ${facecamPlacement}`}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          ZONE BOTTOM: Settings bar + Action buttons
      ═══════════════════════════════════════════════════════════ */}
      <div
        className="shrink-0 flex items-center gap-4 px-5 py-4 flex-wrap"
        style={{
          borderTop: '1px solid rgba(255,255,255,0.06)',
          background: '#0a0b10',
        }}
      >
        {/* ── Target Duration ── */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#1e293b' }}>
            Duration
          </span>
          <div
            className="flex items-center p-1 rounded-xl gap-1"
            style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
          >
            {[15, 30, 45, 49, 60].map((d) => (
              <button
                key={d}
                type="button"
                id={`duration-btn-${d}`}
                onClick={() => setClipDuration(d)}
                className="flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold transition-all"
                style={clipDuration === d
                  ? { background: '#4f46e5', color: '#fff', boxShadow: '0 2px 8px rgba(79,70,229,0.4)' }
                  : { color: '#374151' }
                }
              >
                {d}s
                {d === 49 && (
                  <span className="text-[9px] font-bold" style={{ color: clipDuration === d ? '#a5f3fc' : '#10b981' }}>
                    ★
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Divider */}
        <div className="hidden sm:block w-px h-8 shrink-0" style={{ background: 'rgba(255,255,255,0.06)' }} />

        {/* ── Processing Mode ── */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#1e293b' }}>
            Mode
          </span>
          <div
            className="flex items-center p-1 rounded-xl gap-1"
            style={{ background: '#161820', border: '1px solid rgba(255,255,255,0.06)' }}
          >
            <label
              className="flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-semibold cursor-pointer transition-all"
              style={clipMode === 'ai_highlights'
                ? { background: '#4f46e5', color: '#fff' }
                : { color: '#374151' }
              }
            >
              <input type="radio" name="gamingClipMode" value="ai_highlights" checked={clipMode === 'ai_highlights'} onChange={() => setClipMode('ai_highlights')} className="sr-only" />
              ✨ AI Highlights
            </label>
            <label
              className="flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-semibold cursor-pointer transition-all"
              style={clipMode === 'equal_split'
                ? { background: '#4f46e5', color: '#fff' }
                : { color: '#374151' }
              }
            >
              <input type="radio" name="gamingClipMode" value="equal_split" checked={clipMode === 'equal_split'} onChange={() => setClipMode('equal_split')} className="sr-only" />
              ✂ Equal Split
            </label>
          </div>
        </div>

        {/* Divider */}
        <div className="hidden sm:block w-px h-8 shrink-0" style={{ background: 'rgba(255,255,255,0.06)' }} />

        {/* ── Clips Count ── */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs font-bold uppercase tracking-widest" style={{ color: '#1e293b' }}>
            Clips
          </span>
          <div className="relative">
            <select
              id="gaming-clips-count-select"
              value={clipsCount}
              onChange={(e) => setClipsCount(parseInt(e.target.value, 10))}
              className="h-9 pl-4 pr-8 rounded-xl text-sm font-semibold appearance-none focus:outline-none cursor-pointer transition-all"
              style={{
                background: '#161820',
                border: '1px solid rgba(255,255,255,0.06)',
                color: '#94a3b8',
              }}
            >
              {[1, 2, 3, 5, 10].map((n) => (
                <option key={n} value={n}>{n} {n === 1 ? 'clip' : 'clips'}</option>
              ))}
            </select>
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[9px] pointer-events-none" style={{ color: '#374151' }}>▼</span>
          </div>
        </div>

        {/* Error */}
        {(localError || errorMessage) && (
          <div
            id="gaming-modal-error-text"
            className="flex items-center gap-2 text-sm font-medium min-w-0"
            style={{ color: '#f87171' }}
          >
            <span className="shrink-0">⚠</span>
            <span className="truncate">{localError || errorMessage}</span>
          </div>
        )}

        {/* ── Action buttons ── */}
        <div className="flex items-center gap-3 ml-auto shrink-0">
          <button
            type="button"
            id="gaming-modal-cancel-btn"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-10 px-6 rounded-xl text-sm font-semibold transition-all disabled:opacity-50"
            style={{
              background: '#161820',
              color: '#64748b',
              border: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            id="gaming-modal-confirm-btn"
            onClick={handleConfirmClick}
            disabled={isSubmitting}
            className="flex items-center gap-2.5 h-10 px-7 rounded-xl text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-60"
            style={{
              background: 'linear-gradient(135deg, #10b981 0%, #4f46e5 100%)',
              color: '#fff',
              boxShadow: '0 4px 20px rgba(79,70,229,0.4)',
            }}
          >
            <span>⚡</span>
            <span>{isSubmitting ? 'Processing…' : 'Confirm & Process'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  /* ── Modal backdrop (non-inline mode) ── */
  if (isInline) {
    return dialogContent;
  }

  return (
    <div
      id="gaming-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      style={{ background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(8px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting && onClose) onClose();
      }}
    >
      {dialogContent}
    </div>
  );
}
