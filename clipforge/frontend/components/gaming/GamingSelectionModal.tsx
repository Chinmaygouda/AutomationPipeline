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

  // Interaction mode toggle: 'edit' for ROI manipulation, 'playback' for YouTube iframe interaction
  const [interactionMode, setInteractionMode] = useState<'edit' | 'playback'>('edit');

  // Ingestion source state
  const [urlInput, setUrlInput] = useState<string>(initialUrl);
  const [selectedFile, setSelectedFile] = useState<File | null>(initialFile);
  const [sourceVideoUrl, setSourceVideoUrl] = useState<string>('');
  const [sourceVideoType, setSourceVideoType] = useState<'url' | 'file'>(initialFile ? 'file' : 'url');
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });

  // Video playback & scrubbing state
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoContainerRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);

  // Dual-ROI Geometry State
  const [gameplayRoi, setGameplayRoi] = useState<NormalizedRect>(getDefaultGameplayRoi());
  const [facecamRoi, setFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [activeTool, setActiveTool] = useState<'gameplay' | 'facecam'>('gameplay');

  // Canvas PiP Geometry State
  const [facecamPlacement, setFacecamPlacement] = useState<FacecamPreset | 'custom'>('top-right');
  const [facecamOutputRect, setFacecamOutputRect] = useState<NormalizedRect>(
    getDefaultFacecamOutputRect('top-right')
  );

  // Clip generation settings
  const [clipDuration, setClipDuration] = useState<number>(49);
  const [clipMode, setClipMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [clipsCount, setClipsCount] = useState<number>(3);
  const [localError, setLocalError] = useState<string>('');

  // Pointer drag/resize state
  const [dragState, setDragState] = useState<{
    roiType: 'gameplay' | 'facecam';
    opType: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  // Synchronize initial props
  useEffect(() => {
    if (initialFile) {
      setSelectedFile(initialFile);
      setSourceVideoType('file');
      setUrlInput('');
      const blobUrl = URL.createObjectURL(initialFile);
      setSourceVideoUrl(blobUrl);
      return () => {
        URL.revokeObjectURL(blobUrl);
      };
    } else if (initialUrl) {
      setUrlInput(initialUrl);
      setSourceVideoType('url');
      const ytId = extractYouTubeVideoId(initialUrl);
      if (ytId) {
        // YouTube video: keep sourceVideoUrl empty to avoid mounting HTML5 video element with webpage URL
        setSourceVideoUrl('');
      } else {
        // Direct MP4/WebM stream
        setSourceVideoUrl(initialUrl);
      }
    }
  }, [initialFile, initialUrl]);

  // Video event listeners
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
    if (video) {
      setCurrentTime(video.currentTime);
    }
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

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetTime = parseFloat(e.target.value);
    setCurrentTime(targetTime);
    if (videoRef.current) {
      videoRef.current.currentTime = targetTime;
    }
  };

  const handleStep = (deltaSeconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + deltaSeconds));
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  // ── Dual-ROI Pointer Event Handlers ──
  const handleRoiPointerDown = (
    e: React.PointerEvent,
    roiType: 'gameplay' | 'facecam',
    opType: 'move' | 'resize',
    handle?: ResizeHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch (_) {}

    setActiveTool(roiType);

    const initialRect = roiType === 'gameplay' ? { ...gameplayRoi } : { ...facecamRoi };

    setDragState({
      roiType,
      opType,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialRect,
    });
  };

  const handleContainerPointerMove = (e: React.PointerEvent) => {
    if (!dragState || !videoContainerRef.current) return;

    const containerRect = videoContainerRef.current.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    // Use letterbox-compensated offsets
    const offsets = calculateRenderOffsets(
      containerRect.width,
      containerRect.height,
      videoDimensions.width,
      videoDimensions.height
    );

    if (offsets.renderWidth <= 0 || offsets.renderHeight <= 0) return;

    const deltaNormX = (e.clientX - dragState.startX) / offsets.renderWidth;
    const deltaNormY = (e.clientY - dragState.startY) / offsets.renderHeight;

    let updatedRect: NormalizedRect;
    if (dragState.opType === 'move') {
      updatedRect = applyDrag(dragState.initialRect, deltaNormX, deltaNormY);
    } else if (dragState.opType === 'resize' && dragState.handle) {
      const resized = calculateResize(dragState.initialRect, dragState.handle, deltaNormX, deltaNormY, MIN_ROI_SIZE);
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
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch (_) {}
      setDragState(null);
    }
  };

  // Reset controls
  const handleResetGameplayRoi = () => {
    setGameplayRoi(getDefaultGameplayRoi());
  };

  const handleResetFacecamRoi = () => {
    setFacecamRoi(getDefaultFacecamRoi());
  };

  // Submission handler
  const handleConfirmClick = async () => {
    setLocalError('');
    if (sourceVideoType === 'url') {
      if (!urlInput.trim()) {
        setLocalError('Please enter a valid video URL');
        return;
      }
      const ytId = extractYouTubeVideoId(urlInput.trim());
      if (!ytId && !urlInput.startsWith('http')) {
        setLocalError('Invalid YouTube URL. Please provide a valid link');
        return;
      }
    } else if (sourceVideoType === 'file') {
      if (!selectedFile) {
        setLocalError('Please select a local video file');
        return;
      }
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

    try {
      await onConfirm(config);
    } catch (err: any) {
      setLocalError(err.message || 'Failed to submit gaming video');
    }
  };

  if (!isOpen) return null;

  const ytVideoId = sourceVideoType === 'url' ? extractYouTubeVideoId(urlInput) : null;

  // Compute CSS display rectangles for overlays with letterbox compensation
  const renderOffsets = videoContainerRef.current
    ? calculateRenderOffsets(
        videoContainerRef.current.clientWidth || 640,
        videoContainerRef.current.clientHeight || 360,
        videoDimensions.width,
        videoDimensions.height
      )
    : { renderLeft: 0, renderTop: 0, renderWidth: 640, renderHeight: 360 };

  const dialogContent = (
    <div
      ref={modalContainerRef}
      id="gaming-selection-modal-dialog"
      role={isInline ? 'region' : 'dialog'}
      aria-modal={isInline ? undefined : 'true'}
      aria-labelledby="gaming-modal-title"
      className={`relative w-full max-w-7xl rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-slate-800/80 shadow-2xl overflow-hidden flex flex-col ${
        isInline ? 'my-2' : 'my-auto max-h-[94vh]'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
        {/* ── Modal Header ── */}
        {!isInline ? (
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800/80 bg-slate-950/80">
            <div className="flex items-center gap-3">
              <span className="text-2xl" role="img" aria-label="gaming controller">🎮</span>
              <div>
                <h2 id="gaming-modal-title" className="text-base font-bold text-slate-100 flex items-center gap-2">
                  Dual-Region Gaming Studio
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                    9:16 Shorts
                  </span>
                </h2>
                <p className="text-xs text-slate-400">
                  Independent gameplay framing and facecam picture-in-picture overlay from a single source video
                </p>
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                id="gaming-modal-close-btn"
                onClick={onClose}
                disabled={isSubmitting}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                aria-label="Close modal"
              >
                ✕
              </button>
            )}
          </div>
        ) : (
          <h2 id="gaming-modal-title" className="sr-only">Dual-Region Gaming Studio</h2>
        )}

        {/* ── Modal Main Body: Dual-Pane Grid ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 p-6 sm:p-8 overflow-y-auto flex-1">
          {/* ════ LEFT PANE: Source Video & ROI Selection (7 Cols) ════ */}
          <div className="lg:col-span-7 flex flex-col gap-5 bg-slate-900/40 p-6 sm:p-7 rounded-3xl border border-slate-800/80 shadow-2xl">
            {/* ── Studio Toolbar (Organized & Spacious) ── */}
            <div className="flex flex-col gap-3.5">
              {/* Header Row: Title & Mode Switcher */}
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-lg">🎮</span>
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-100 flex items-center gap-2">
                      Source Video Framing
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Drag and resize boxes directly on the video
                    </p>
                  </div>
                </div>

                {/* Mode Segmented Control */}
                <div className="inline-flex p-1 rounded-xl bg-slate-950/90 border border-slate-800 gap-1.5 shadow-inner">
                  <button
                    id="gaming-mode-select-btn"
                    type="button"
                    onClick={() => setInteractionMode('edit')}
                    className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 ${
                      interactionMode === 'edit'
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                    }`}
                  >
                    <span>✂️</span>
                    <span>Edit Areas</span>
                    <span className="sr-only">Select & Adjust Areas</span>
                  </button>

                  <button
                    id="gaming-mode-playback-btn"
                    type="button"
                    onClick={() => setInteractionMode('playback')}
                    className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 ${
                      interactionMode === 'playback'
                        ? 'bg-emerald-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                    }`}
                  >
                    <span>▶️</span>
                    <span>Preview</span>
                    <span className="sr-only">Watch & Play Video</span>
                  </button>
                </div>
              </div>

              {/* Tool Selection & Reset Deck */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950/90 border border-slate-800/80 shadow-md flex-wrap">
                {/* Active Tool Selector */}
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                    Active Area:
                  </span>
                  <div className="inline-flex items-center p-1 rounded-xl bg-slate-900/90 border border-slate-800 gap-1.5 shadow-inner">
                    <button
                      type="button"
                      id="select-gameplay-tool-btn"
                      onClick={() => { setActiveTool('gameplay'); setInteractionMode('edit'); }}
                      className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 border ${
                        activeTool === 'gameplay' && interactionMode === 'edit'
                          ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/60 shadow-md shadow-emerald-950/40'
                          : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]" />
                      <span>Gameplay</span>
                      <span className="sr-only">Select Gameplay Region</span>
                    </button>
                    <button
                      type="button"
                      id="select-facecam-tool-btn"
                      onClick={() => { setActiveTool('facecam'); setInteractionMode('edit'); }}
                      className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 border ${
                        activeTool === 'facecam' && interactionMode === 'edit'
                          ? 'bg-amber-500/25 text-amber-300 border-amber-500/60 shadow-md shadow-amber-950/40'
                          : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]" />
                      <span>Facecam</span>
                      <span className="sr-only">Select Facecam Region</span>
                    </button>
                  </div>
                </div>

                {/* Reset Actions */}
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    id="reset-gameplay-roi-btn"
                    onClick={handleResetGameplayRoi}
                    className="h-10 px-4 text-xs font-bold rounded-xl text-slate-400 hover:text-slate-200 bg-slate-900/90 hover:bg-slate-800 border border-slate-800/80 transition-all flex items-center gap-1.5 shadow-sm"
                    title="Reset Gameplay ROI to Full Frame"
                  >
                    <span>↺</span>
                    <span>Reset Gameplay</span>
                  </button>
                  <button
                    type="button"
                    id="reset-facecam-roi-btn"
                    onClick={handleResetFacecamRoi}
                    className="h-10 px-4 text-xs font-bold rounded-xl text-slate-400 hover:text-slate-200 bg-slate-900/90 hover:bg-slate-800 border border-slate-800/80 transition-all flex items-center gap-1.5 shadow-sm"
                    title="Reset Facecam ROI to Default Quadrant"
                  >
                    <span>↺</span>
                    <span>Reset Facecam</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Source Video & ROI Overlay Viewport */}
            <div
              ref={videoContainerRef}
              id="gaming-source-video-container"
              className="relative w-full aspect-video rounded-2xl bg-black border border-slate-800/90 overflow-hidden shadow-2xl select-none"
              onPointerMove={handleContainerPointerMove}
              onPointerUp={handleContainerPointerUp}
              onPointerCancel={handleContainerPointerUp}
            >
              {/* YouTube Embedded Player */}
              {ytVideoId && (
                <iframe
                  id="gaming-youtube-preview-frame"
                  src={`https://www.youtube-nocookie.com/embed/${ytVideoId}?enablejsapi=1&rel=0&modestbranding=1`}
                  title="YouTube Source Video Preview"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    border: 'none',
                    pointerEvents: interactionMode === 'playback' ? 'auto' : 'none',
                  }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              )}

              {/* HTML5 Video Source (for local files or direct MP4 streams) */}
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

              {/* Empty placeholder if no source loaded */}
              {!sourceVideoUrl && !ytVideoId && (
                <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 gap-2">
                  <span className="text-3xl">🎮</span>
                  <span className="text-sm">No source video loaded</span>
                </div>
              )}

              {/* ── ROI Selection Overlays (Active during Edit mode) ── */}
              <div
                className="absolute inset-0"
                style={{
                  pointerEvents: interactionMode === 'edit' ? 'auto' : 'none',
                }}
              >
                {/* ── Overlay: Layer 1 Gameplay ROI (Emerald Green) ── */}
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
                  className={`border-2 border-emerald-500 bg-emerald-500/15 rounded-sm transition-[border-color,box-shadow] ${
                    activeTool === 'gameplay' && interactionMode === 'edit'
                      ? 'ring-2 ring-emerald-400/80 shadow-[0_0_15px_rgba(16,185,129,0.4)]'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                >
                  {/* Badge Label */}
                  <div
                    id="gameplay-roi-badge"
                    className="absolute top-0 left-0 bg-emerald-600 text-white font-bold text-[10px] px-1.5 py-0.5 rounded-br pointer-events-none tracking-tight flex items-center gap-1 shadow"
                  >
                    <span>🎮</span>
                    <span>Gameplay Area</span>
                  </div>

                  {/* 4 Corner Resize Handles */}
                  {activeTool === 'gameplay' && interactionMode === 'edit' && (
                    <>
                      <div
                        id="gameplay-handle-nw"
                        data-handle="nw"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize gameplay from top-left handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'nw')}
                        className="gameplay-handle absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-emerald-600 rounded-sm cursor-nwse-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="gameplay-handle-ne"
                        data-handle="ne"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize gameplay from top-right handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'ne')}
                        className="gameplay-handle absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-emerald-600 rounded-sm cursor-nesw-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="gameplay-handle-se"
                        data-handle="se"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize gameplay from bottom-right handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'se')}
                        className="gameplay-handle absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-emerald-600 rounded-sm cursor-nwse-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="gameplay-handle-sw"
                        data-handle="sw"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize gameplay from bottom-left handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'gameplay', 'resize', 'sw')}
                        className="gameplay-handle absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-emerald-600 rounded-sm cursor-nesw-resize shadow hover:scale-125 transition-transform"
                      />
                    </>
                  )}
                </div>

                {/* ── Overlay: Layer 2 Facecam ROI (Amber Gold) ── */}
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
                  className={`border-2 border-amber-400 bg-amber-500/20 rounded-sm transition-[border-color,box-shadow] ${
                    activeTool === 'facecam' && interactionMode === 'edit'
                      ? 'ring-2 ring-amber-300 shadow-[0_0_15px_rgba(245,158,11,0.5)]'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                >
                  {/* Badge Label */}
                  <div
                    id="facecam-roi-badge"
                    className="absolute top-0 left-0 bg-amber-500 text-slate-950 font-bold text-[10px] px-1.5 py-0.5 rounded-br pointer-events-none tracking-tight flex items-center gap-1 shadow"
                  >
                    <span>📷</span>
                    <span>Facecam Area</span>
                  </div>

                  {/* 4 Corner Resize Handles */}
                  {activeTool === 'facecam' && interactionMode === 'edit' && (
                    <>
                      <div
                        id="facecam-handle-nw"
                        data-handle="nw"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize facecam from top-left handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'nw')}
                        className="facecam-handle absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-amber-500 rounded-sm cursor-nwse-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="facecam-handle-ne"
                        data-handle="ne"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize facecam from top-right handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'ne')}
                        className="facecam-handle absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-amber-500 rounded-sm cursor-nesw-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="facecam-handle-se"
                        data-handle="se"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize facecam from bottom-right handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'se')}
                        className="facecam-handle absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-amber-500 rounded-sm cursor-nwse-resize shadow hover:scale-125 transition-transform"
                      />
                      <div
                        id="facecam-handle-sw"
                        data-handle="sw"
                        role="button"
                        tabIndex={0}
                        aria-label="Resize facecam from bottom-left handle"
                        onPointerDown={(e) => handleRoiPointerDown(e, 'facecam', 'resize', 'sw')}
                        className="facecam-handle absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-amber-500 rounded-sm cursor-nesw-resize shadow hover:scale-125 transition-transform"
                      />
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Video Player Timeline Controls Deck (Elevated, Spacious & Tactile) */}
            <div className="flex flex-col gap-4 bg-slate-950/95 p-4 sm:p-5 rounded-2xl border border-slate-800 shadow-xl mt-2">
              {/* Full-width Scrubber Slider */}
              <div className="flex items-center gap-3">
                <input
                  id="gaming-timeline-scrubber"
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 100}
                  step={0.1}
                  value={currentTime}
                  onChange={handleSeek}
                  aria-label="Video timeline scrubber"
                  className="w-full accent-indigo-500 cursor-pointer h-2.5 bg-slate-800 rounded-lg hover:h-3 transition-all"
                />
              </div>

              {/* Media Action Row */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    id="gaming-play-pause-btn"
                    onClick={togglePlayPause}
                    className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs flex items-center gap-2 transition-all shadow-lg shadow-indigo-950/50 active:scale-95"
                  >
                    <span className="text-base">{isPlaying ? '⏸' : '▶'}</span>
                    <span>{isPlaying ? 'Pause' : 'Play'}</span>
                  </button>

                  <button
                    type="button"
                    id="gaming-step-back-btn"
                    onClick={() => handleStep(-1)}
                    className="h-11 px-4 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700/80 transition-all flex items-center gap-1.5 active:scale-95 shadow-sm"
                    title="Step 1 second backward"
                  >
                    <span>⏪</span>
                    <span>-1s</span>
                  </button>

                  <button
                    type="button"
                    id="gaming-step-fwd-btn"
                    onClick={() => handleStep(1)}
                    className="h-11 px-4 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700/80 transition-all flex items-center gap-1.5 active:scale-95 shadow-sm"
                    title="Step 1 second forward"
                  >
                    <span>⏩</span>
                    <span>+1s</span>
                  </button>
                </div>

                {/* Digital Monospace Readout */}
                <div
                  id="gaming-timestamp-display"
                  className="h-11 px-5 rounded-xl bg-slate-900/95 border border-slate-800 text-xs font-mono font-bold text-slate-200 flex items-center shadow-inner tracking-wider"
                >
                  {formatTime(currentTime)} / {formatTime(duration)}
                </div>
              </div>
            </div>
          </div>

          {/* ════ RIGHT PANE: Live 9:16 Composite Canvas Preview (5 Cols) ════ */}
          <div className="lg:col-span-5 flex flex-col gap-5 bg-slate-900/40 p-6 sm:p-7 rounded-3xl border border-slate-800/80 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-100 flex items-center gap-2.5">
                <span className="text-lg">📱</span>
                <span>Live 9:16 Composite Preview</span>
              </h3>
              <span className="text-xs px-3 py-1 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono font-bold shadow-sm">
                1080×1920
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Layer 1 gameplay fills the 9:16 canvas. Drag or click preset buttons to reposition the Facecam PiP overlay.
            </p>

            {/* Mount Real-time HTML5 9:16 Canvas */}
            <div className="flex justify-center w-full">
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
              />
            </div>
          </div>
        </div>

        {/* ── Modal Footer: Clip Generation Controls & Confirmation ── */}
        <div className="p-6 sm:p-8 pb-8 sm:pb-10 border-t border-slate-800/80 bg-slate-950/95 flex flex-col gap-6">
          {/* Settings Grid / Row: 3 Distinct Beautiful Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
            {/* Card 1: Target Duration */}
            <div className="flex flex-col gap-3 p-4 rounded-2xl bg-slate-900/50 border border-slate-800/80 shadow-md">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <span>⏱️</span>
                <span>Target Duration</span>
              </span>
              <div className="inline-flex p-1 rounded-xl bg-slate-950/90 border border-slate-800 gap-1.5 shadow-inner flex-1 items-center">
                {[15, 30, 45, 49, 60].map((d) => (
                  <button
                    key={d}
                    type="button"
                    id={`duration-btn-${d}`}
                    onClick={() => setClipDuration(d)}
                    className={`h-11 px-2.5 sm:px-3 text-xs font-extrabold rounded-lg transition-all flex items-center justify-center gap-1 flex-1 ${
                      clipDuration === d
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    <span>{d}s</span>
                    {d === 49 && (
                      <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-extrabold border border-emerald-500/40">
                        Opt
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Card 2: Mode Selection */}
            <div className="flex flex-col gap-3 p-4 rounded-2xl bg-slate-900/50 border border-slate-800/80 shadow-md">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <span>⚡</span>
                <span>Processing Mode</span>
              </span>
              <div className="inline-flex p-1 rounded-xl bg-slate-950/90 border border-slate-800 gap-1.5 shadow-inner flex-1 items-center">
                <label
                  className={`h-11 px-4 text-xs font-extrabold rounded-lg cursor-pointer transition-all flex items-center justify-center gap-2 flex-1 ${
                    clipMode === 'ai_highlights'
                      ? 'bg-indigo-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="gamingClipMode"
                    value="ai_highlights"
                    checked={clipMode === 'ai_highlights'}
                    onChange={() => setClipMode('ai_highlights')}
                    className="sr-only"
                  />
                  <span>✨</span>
                  <span>AI Highlights</span>
                </label>

                <label
                  className={`h-11 px-4 text-xs font-extrabold rounded-lg cursor-pointer transition-all flex items-center justify-center gap-2 flex-1 ${
                    clipMode === 'equal_split'
                      ? 'bg-indigo-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="gamingClipMode"
                    value="equal_split"
                    checked={clipMode === 'equal_split'}
                    onChange={() => setClipMode('equal_split')}
                    className="sr-only"
                  />
                  <span>✂️</span>
                  <span>Equal Split</span>
                </label>
              </div>
            </div>

            {/* Card 3: Clips Count */}
            <div className="flex flex-col gap-3 p-4 rounded-2xl bg-slate-900/50 border border-slate-800/80 shadow-md">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <span>🎬</span>
                <span>Clips to Generate</span>
              </span>
              <div className="relative flex-1 flex items-center">
                <select
                  id="gaming-clips-count-select"
                  value={clipsCount}
                  onChange={(e) => setClipsCount(parseInt(e.target.value, 10))}
                  className="w-full h-11 bg-slate-950/90 border border-slate-700/80 rounded-xl text-xs font-extrabold text-slate-100 pl-4 pr-10 appearance-none focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/40 cursor-pointer shadow-inner hover:border-slate-600 transition-colors"
                >
                  {[1, 2, 3, 5, 10].map((num) => (
                    <option key={num} value={num}>
                      {num} {num === 1 ? 'clip' : 'clips'}
                    </option>
                  ))}
                </select>
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-400 pointer-events-none">
                  ▼
                </span>
              </div>
            </div>
          </div>

          {/* Action CTAs Row: Balanced, Spacious & Grounded */}
          <div className="flex items-center justify-between pt-6 border-t border-slate-800/70 flex-wrap gap-4">
            <div className="flex items-center gap-3">
              {(localError || errorMessage) ? (
                <div id="gaming-modal-error-text" className="text-xs text-rose-400 font-semibold flex items-center gap-2">
                  <span>⚠️</span>
                  <span>{localError || errorMessage}</span>
                </div>
              ) : (
                <div className="text-xs text-slate-400 flex items-center gap-2 font-medium">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>Dual 9:16 Composite Short · 1080×1920 · Clean Gameplay Framing</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-4 ml-auto">
              <button
                type="button"
                id="gaming-modal-cancel-btn"
                onClick={onClose}
                disabled={isSubmitting}
                className="h-12 px-7 rounded-xl text-slate-300 hover:text-white bg-slate-900/80 hover:bg-slate-800 text-xs font-bold border border-slate-700/80 transition-colors shadow-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                id="gaming-modal-confirm-btn"
                onClick={handleConfirmClick}
                disabled={isSubmitting}
                className="h-12 px-9 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-600 hover:from-emerald-400 hover:to-indigo-500 text-white text-sm font-extrabold shadow-xl shadow-emerald-950/60 hover:shadow-emerald-900/70 transition-all flex items-center gap-3 active:scale-[0.98]"
              >
                <span className="text-base">⚡</span>
                <span>{isSubmitting ? 'Processing...' : 'Confirm & Process Video'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
  );

  if (isInline) {
    return dialogContent;
  }

  return (
    <div
      id="gaming-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting && onClose) onClose();
      }}
    >
      {dialogContent}
    </div>
  );
}
