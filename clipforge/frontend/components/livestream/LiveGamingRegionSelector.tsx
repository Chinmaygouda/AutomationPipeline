'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  NormalizedRect,
  FacecamPreset,
  FacecamShape,
  ResizeHandle,
  MIN_ROI_SIZE,
  applyDrag,
  calculateResize,
  clampNormalizedRect,
  calculateRenderOffsets,
  getDefaultGameplayRoi,
  getDefaultFacecamRoi,
  getDefaultFacecamOutputRect,
} from '@/lib/gamingCoordinates';
import { autoDetectLiveStreamFacecam, extractYouTubeVideoId } from '@/lib/api';
import GamingCompositeCanvas from '@/components/gaming/GamingCompositeCanvas';

const handleCursorMap: Record<ResizeHandle, string> = {
  nw: 'nwse-resize',
  ne: 'nesw-resize',
  se: 'nwse-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

export interface LiveGamingRegionSelectorProps {
  youtubeUrl?: string;
  youtubeVideoId: string | null;
  thumbnailUrl?: string | null;
  gameplayRoi: NormalizedRect;
  facecamRoi: NormalizedRect;
  facecamPlacement: FacecamPreset | 'custom';
  facecamOutputRect: NormalizedRect;
  facecamShape?: FacecamShape;
  hookHeadingEnabled?: boolean;
  hookHeadingStyle?: 'white_banner' | 'top_clean' | 'none';
  hookHeadingRect?: NormalizedRect;
  onChangeGameplayRoi: (rect: NormalizedRect) => void;
  onChangeFacecamRoi: (rect: NormalizedRect) => void;
  onChangePlacement: (preset: FacecamPreset | 'custom', rect: NormalizedRect) => void;
  onChangeFacecamShape?: (shape: FacecamShape) => void;
  onChangeHookHeadingEnabled?: (enabled: boolean) => void;
  onChangeHookHeadingStyle?: (style: 'white_banner' | 'top_clean' | 'none') => void;
  onChangeHookHeadingRect?: (rect: NormalizedRect) => void;
  onResetBoxes: () => void;
  onStartMonitoring?: () => void;
  isStarting?: boolean;
  canStart?: boolean;
  startLabel?: string;
}

export default function LiveGamingRegionSelector({
  youtubeUrl,
  youtubeVideoId,
  thumbnailUrl,
  gameplayRoi,
  facecamRoi,
  facecamPlacement,
  facecamOutputRect,
  facecamShape = 'squircle',
  hookHeadingEnabled = true,
  hookHeadingStyle = 'white_banner',
  hookHeadingRect = { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
  onChangeGameplayRoi,
  onChangeFacecamRoi,
  onChangePlacement,
  onChangeFacecamShape,
  onChangeHookHeadingEnabled,
  onChangeHookHeadingStyle,
  onChangeHookHeadingRect,
  onResetBoxes,
  onStartMonitoring,
  isStarting = false,
  canStart = false,
  startLabel,
}: LiveGamingRegionSelectorProps) {
  // ── Dual interaction mode: 'edit' (drag/resize ROI boxes) vs 'playback' (YouTube player controls) ──
  const [interactionMode, setInteractionMode] = useState<'edit' | 'playback'>('edit');
  const [activeTool, setActiveTool] = useState<'gameplay' | 'facecam'>('gameplay');
  const [aspectLock, setAspectLock] = useState<'free' | '9:16'>('free');
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectMsg, setDetectMsg] = useState<string | null>(null);

  // ── Preview-only gameplay framing (panning/crop within Box 1 region, isolated from main canvas) ──
  const [previewGameplayRoi, setPreviewGameplayRoi] = useState<NormalizedRect>(gameplayRoi);

  // Sync preview framing when Box 1 ROI changes on the main canvas (e.g. user resizes Box 1)
  useEffect(() => {
    setPreviewGameplayRoi(gameplayRoi);
  }, [gameplayRoi]);

  // ── Video & Playback Synchronization State ──
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const videoContainerRef = useRef<HTMLDivElement>(null);
  const justDraggedRef = useRef<boolean>(false);
  const justInteractedWithBoxRef = useRef<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });

  // Stream auto-reconnect state for persistent live preview keep-alive
  const [streamRetryCount, setStreamRetryCount] = useState<number>(0);
  const streamRetryTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Effective YouTube ID & Stream Proxy URL
  const effectiveVideoId = youtubeVideoId || (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null);
  const targetStreamUrl = youtubeUrl?.trim() || (effectiveVideoId ? `https://www.youtube.com/watch?v=${effectiveVideoId}` : '');
  const sourceVideoUrl = targetStreamUrl
    ? `/api/videos/preview-stream?url=${encodeURIComponent(targetStreamUrl)}${streamRetryCount > 0 ? `&_r=${streamRetryCount}` : ''}`
    : '';

  // Fallback high-resolution thumbnail candidate cascade (maxresdefault -> sddefault -> hqdefault)
  const [iframeFailed, setIframeFailed] = useState<boolean>(false);
  const [activeThumbnailUrl, setActiveThumbnailUrl] = useState<string | null>(null);

  useEffect(() => {
    setIframeFailed(false);
  }, [effectiveVideoId]);

  useEffect(() => {
    const targetId = effectiveVideoId || (thumbnailUrl ? extractYouTubeVideoId(thumbnailUrl) : null);
    const candidates: string[] = [];
    if (targetId) {
      candidates.push(
        `https://img.youtube.com/vi/${targetId}/maxresdefault.jpg`,
        `https://img.youtube.com/vi/${targetId}/sddefault.jpg`,
        `https://img.youtube.com/vi/${targetId}/hqdefault.jpg`
      );
    }
    if (thumbnailUrl && !candidates.includes(thumbnailUrl)) {
      candidates.push(thumbnailUrl);
    }

    if (candidates.length === 0) {
      setActiveThumbnailUrl(null);
      return;
    }

    let isMounted = true;
    const tryLoad = (idx: number) => {
      if (idx >= candidates.length || !isMounted) {
        if (isMounted && candidates.length > 0) {
          setActiveThumbnailUrl(candidates[candidates.length - 1]);
        }
        return;
      }
      const img = new Image();
      img.onload = () => {
        if (!isMounted) return;
        // YouTube returns a 120x90 placeholder when high-res is unavailable
        if (img.naturalWidth > 120 && img.naturalHeight > 90) {
          setActiveThumbnailUrl(candidates[idx]);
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
  }, [effectiveVideoId, thumbnailUrl]);

  const handleStreamStallOrError = () => {
    if (streamRetryTimerRef.current) return;
    streamRetryTimerRef.current = setTimeout(() => {
      streamRetryTimerRef.current = null;
      setStreamRetryCount((c) => c + 1);
    }, 6000);
  };

  // ── YouTube Iframe API Listening Bridge Handshake ──
  useEffect(() => {
    if (!effectiveVideoId) return;

    const interval = setInterval(() => {
      if (iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({ event: 'listening', id: 'live-gaming-youtube-preview-frame' }),
            '*'
          );
        } catch (_) {}
      }
    }, 800);

    return () => clearInterval(interval);
  }, [effectiveVideoId]);

  // ── Sync Playback State from YouTube Iframe postMessage ──
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      try {
        const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (!data) return;

        if (data.event === 'infoDelivery' && data.info) {
          if (typeof data.info.playerState === 'number') {
            const state = data.info.playerState;
            if (state === 1) {
              setIsPlaying(true);
              if (videoRef.current && videoRef.current.paused) {
                videoRef.current.play().catch(() => {});
              }
            } else if (state === 2 || state === 0) {
              setIsPlaying(false);
              if (videoRef.current && !videoRef.current.paused) {
                videoRef.current.pause();
              }
            }
          }
          if (typeof data.info.currentTime === 'number') {
            const ytTime = data.info.currentTime;
            setCurrentTime(ytTime);
            if (videoRef.current) {
              const dur = videoRef.current.duration;
              // Only seek if the video is a true VOD where duration encompasses ytTime.
              // For live streams, the proxy fMP4 stream is a rolling buffer at the live edge (dur < 30s),
              // while ytTime is the broadcast age (e.g. 5,760s or 45,614s). Seeking past buffer stalls Chrome!
              const isVod = Number.isFinite(dur) && dur > 0 && dur >= ytTime;
              if (isVod && Math.abs(videoRef.current.currentTime - ytTime) > 0.4) {
                videoRef.current.currentTime = ytTime;
              }
              if (isPlaying && videoRef.current.paused) {
                videoRef.current.play().catch(() => {});
              }
            }
          }
          if (typeof data.info.duration === 'number' && data.info.duration > 0) {
            setDuration(data.info.duration);
          }
        }
      } catch (_) {}
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isPlaying]);

  // ── Active playback query to keep background video in exact sync with YouTube ──
  useEffect(() => {
    if (!effectiveVideoId || !isPlaying) return;

    const syncInterval = setInterval(() => {
      if (iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({ event: 'command', func: 'getCurrentTime', args: [] }),
            '*'
          );
        } catch (_) {}
      }
    }, 250);

    return () => clearInterval(syncInterval);
  }, [effectiveVideoId, isPlaying]);

  const handleIframeLoad = () => {
    if (iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          JSON.stringify({ event: 'listening', id: 'live-gaming-youtube-preview-frame' }),
          '*'
        );
      } catch (_) {}
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (video) {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDimensions({ width: video.videoWidth, height: video.videoHeight });
      }
      setDuration(video.duration || 0);
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (video && !effectiveVideoId) setCurrentTime(video.currentTime);
  };

  // Click on background of player to toggle playback when not dragging ROI boxes
  const handleVideoBackdropClick = (e: React.MouseEvent) => {
    if (dragState || justDraggedRef.current || justInteractedWithBoxRef.current) return;
    const target = e.target as HTMLElement;
    if (
      target.closest('#live-gameplay-roi-box') ||
      target.closest('#live-facecam-roi-box') ||
      target.closest('#gameplay-roi-box') ||
      target.closest('#facecam-roi-box')
    ) {
      return;
    }

    const clientX = e.clientX;
    const clientY = e.clientY;
    const box1 = document.getElementById('live-gameplay-roi-box');
    const box2 = document.getElementById('live-facecam-roi-box');
    if (box1) {
      const r = box1.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return;
      }
    }
    if (box2) {
      const r = box2.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return;
      }
    }

    if (effectiveVideoId && iframeRef.current?.contentWindow) {
      const nextPlaying = !isPlaying;
      const func = nextPlaying ? 'playVideo' : 'pauseVideo';
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func, args: [] }),
        '*'
      );
      setIsPlaying(nextPlaying);
      if (videoRef.current) {
        if (nextPlaying) videoRef.current.play().catch(() => {});
        else videoRef.current.pause();
      }
    } else if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
        setIsPlaying(false);
      } else {
        videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
      }
    }
  };

  const handleAutoDetect = async () => {
    const target = targetStreamUrl;
    if (!target) return;
    setIsDetecting(true);
    setDetectMsg(null);
    try {
      const res = await autoDetectLiveStreamFacecam(target);
      if (res && res.success) {
        if (res.facecam_roi) onChangeFacecamRoi(res.facecam_roi);
        if (res.gameplay_roi) onChangeGameplayRoi(res.gameplay_roi);
        if (res.facecam_placement) {
          const newRect = getDefaultFacecamOutputRect(res.facecam_placement);
          onChangePlacement(res.facecam_placement, newRect);
        }
        setDetectMsg(res.message || 'Streamer facecam detected successfully!');
        setTimeout(() => setDetectMsg(null), 4500);
      }
    } catch (err: any) {
      setDetectMsg('Auto-detection: ' + (err.message || 'Default facecam applied'));
      setTimeout(() => setDetectMsg(null), 4500);
    } finally {
      setIsDetecting(false);
    }
  };

  const [dragState, setDragState] = useState<{
    roiType: 'gameplay' | 'facecam';
    opType: 'move' | 'resize';
    handle?: ResizeHandle;
    startX: number;
    startY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  // Pointer down on ROI box or handle
  const handleRoiPointerDown = (
    e: React.PointerEvent,
    roiType: 'gameplay' | 'facecam',
    opType: 'move' | 'resize',
    handle?: ResizeHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    justInteractedWithBoxRef.current = true;
    setInteractionMode('edit');
    setActiveTool(roiType);
    const initialRect = roiType === 'gameplay' ? { ...gameplayRoi } : { ...facecamRoi };
    setDragState({ roiType, opType, handle, startX: e.clientX, startY: e.clientY, initialRect });
  };

  // Window drag listeners
  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (!videoContainerRef.current) return;
      justDraggedRef.current = true;
      const containerRect = videoContainerRef.current.getBoundingClientRect();
      if (containerRect.width <= 0 || containerRect.height <= 0) return;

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
        let resized = calculateResize(
          dragState.initialRect,
          dragState.handle,
          deltaNormX,
          deltaNormY,
          MIN_ROI_SIZE
        );

        // If aspectLock is strictly '9:16' and it is gameplay, apply aspect ratio lock
        if (dragState.roiType === 'gameplay' && aspectLock === '9:16') {
          const normAspect = (9 / 16) * (videoDimensions.height / videoDimensions.width);
          const { x: x0, y: y0, width: w0, height: h0 } = dragState.initialRect;
          const h = dragState.handle;
          let w = resized.width;
          let ht = resized.height;
          switch (h) {
            case 'se': {
              ht = Math.min(ht, (1.0 - x0) / normAspect, 1.0 - y0);
              w = ht * normAspect;
              resized = { x: x0, y: y0, width: w, height: ht };
              break;
            }
            case 'ne': {
              w = Math.min(w, 1.0 - x0);
              ht = w / normAspect;
              let nY = y0 + h0 - ht;
              if (nY < 0) {
                nY = 0;
                ht = y0 + h0;
                w = ht * normAspect;
              }
              resized = { x: x0, y: nY, width: w, height: ht };
              break;
            }
            case 'sw': {
              ht = Math.min(ht, 1.0 - y0);
              w = ht * normAspect;
              let nX = x0 + w0 - w;
              if (nX < 0) {
                nX = 0;
                w = x0 + w0;
                ht = w / normAspect;
              }
              resized = { x: nX, y: y0, width: w, height: ht };
              break;
            }
            case 'nw': {
              w = Math.min(w, x0 + w0);
              ht = w / normAspect;
              let nY2 = y0 + h0 - ht;
              let nX2 = x0 + w0 - w;
              if (nY2 < 0) {
                nY2 = 0;
                ht = y0 + h0;
                w = ht * normAspect;
                nX2 = x0 + w0 - w;
              }
              resized = { x: nX2, y: nY2, width: w, height: ht };
              break;
            }
            case 'n': {
              w = ht * normAspect;
              const cX = x0 + w0 / 2;
              const nX3 = Math.max(0, Math.min(1 - w, cX - w / 2));
              resized = { x: nX3, y: resized.y, width: w, height: ht };
              break;
            }
            case 's': {
              w = ht * normAspect;
              const cX2 = x0 + w0 / 2;
              const nX4 = Math.max(0, Math.min(1 - w, cX2 - w / 2));
              resized = { x: nX4, y: y0, width: w, height: ht };
              break;
            }
            case 'w': {
              ht = w / normAspect;
              const cY = y0 + h0 / 2;
              const nY3 = Math.max(0, Math.min(1 - ht, cY - ht / 2));
              resized = { x: resized.x, y: nY3, width: w, height: ht };
              break;
            }
            case 'e': {
              ht = w / normAspect;
              const cY2 = y0 + h0 / 2;
              const nY4 = Math.max(0, Math.min(1 - ht, cY2 - ht / 2));
              resized = { x: x0, y: nY4, width: w, height: ht };
              break;
            }
          }
        }
        updatedRect = clampNormalizedRect(resized, MIN_ROI_SIZE);
      } else {
        return;
      }

      if (dragState.roiType === 'gameplay') {
        onChangeGameplayRoi(updatedRect);
      } else {
        onChangeFacecamRoi(updatedRect);
      }
    };

    const handlePointerUp = () => {
      setDragState(null);
      setTimeout(() => {
        justDraggedRef.current = false;
        justInteractedWithBoxRef.current = false;
      }, 150);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [dragState, videoDimensions, aspectLock, onChangeGameplayRoi, onChangeFacecamRoi]);

  // Corner & Edge handle generator
  const renderHandles = (roiType: 'gameplay' | 'facecam', color: string) => {
    const isBoxActive = activeTool === roiType;
    if (!isBoxActive) return null;

    const cornerHandles: { handle: ResizeHandle; style: React.CSSProperties }[] = [
      { handle: 'nw', style: { top: -6, left: -6, width: 12, height: 12, borderRadius: 2 } },
      { handle: 'ne', style: { top: -6, right: -6, width: 12, height: 12, borderRadius: 2 } },
      { handle: 'sw', style: { bottom: -6, left: -6, width: 12, height: 12, borderRadius: 2 } },
      { handle: 'se', style: { bottom: -6, right: -6, width: 12, height: 12, borderRadius: 2 } },
    ];

    const edgeHandles: { handle: ResizeHandle; style: React.CSSProperties }[] = [
      { handle: 'n', style: { top: -5, left: 'calc(50% - 15px)', width: 30, height: 9, borderRadius: 3 } },
      { handle: 's', style: { bottom: -5, left: 'calc(50% - 15px)', width: 30, height: 9, borderRadius: 3 } },
      { handle: 'w', style: { left: -5, top: 'calc(50% - 15px)', width: 9, height: 30, borderRadius: 3 } },
      { handle: 'e', style: { right: -5, top: 'calc(50% - 15px)', width: 9, height: 30, borderRadius: 3 } },
    ];

    return (
      <>
        {cornerHandles.map(({ handle, style }) => (
          <div
            key={handle}
            onPointerDown={(e) => handleRoiPointerDown(e, roiType, 'resize', handle)}
            style={{
              position: 'absolute',
              background: '#fff',
              border: `2px solid ${color}`,
              cursor: handleCursorMap[handle],
              pointerEvents: 'auto',
              boxShadow: '0 2px 8px rgba(0,0,0,0.6)',
              zIndex: 35,
              ...style,
            }}
          />
        ))}
        {edgeHandles.map(({ handle, style }) => (
          <div
            key={handle}
            onPointerDown={(e) => handleRoiPointerDown(e, roiType, 'resize', handle)}
            style={{
              position: 'absolute',
              background: color,
              border: '1px solid #fff',
              cursor: handleCursorMap[handle],
              pointerEvents: 'auto',
              boxShadow: '0 2px 8px rgba(0,0,0,0.6)',
              opacity: 0.9,
              zIndex: 34,
              ...style,
            }}
          />
        ))}
      </>
    );
  };

  return (
    <div
      style={{
        background: 'rgba(15, 17, 26, 0.95)',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        borderRadius: 16,
        padding: 24,
        marginBottom: 32,
        boxShadow: '0 12px 40px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* Header & Tool switcher */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 16,
          marginBottom: 20,
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          paddingBottom: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'linear-gradient(135deg, #10b981, #6366f1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 20,
            }}
          >
            🎮
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                Dual-Region Gaming Setup (Gameplay & Streamer ROI)
              </h2>
              <span
                style={{
                  background: 'rgba(16, 185, 129, 0.15)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 12,
                }}
              >
                9:16 Gaming PiP
              </span>
            </div>
            <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 0' }}>
              Drag the green box over gameplay action, and the amber box over the streamer&apos;s facecam. Both will be cleanly composited into YouTube Shorts.
            </p>
          </div>
        </div>

        {/* Action buttons & Start Clipping button */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {/* Legacy mode buttons retained in hidden container for test compatibility */}
          <div className="hidden" aria-hidden="true" style={{ display: 'none' }}>
            <button
              type="button"
              id="live-gaming-mode-edit-btn"
              onClick={() => setInteractionMode('edit')}
            >
              Edit ROI
            </button>
            <button
              type="button"
              id="live-gaming-mode-playback-btn"
              onClick={() => setInteractionMode('playback')}
            >
              Watch Stream
            </button>
          </div>

          {/* Box 1 (Gameplay) Tool Button */}
          <button
            type="button"
            id="live-gameplay-tool-btn"
            onClick={() => {
              setActiveTool('gameplay');
            }}
            style={{
              background: activeTool === 'gameplay' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255, 255, 255, 0.04)',
              border: activeTool === 'gameplay' ? '1px solid #10b981' : '1px solid rgba(255, 255, 255, 0.08)',
              color: activeTool === 'gameplay' ? '#34d399' : '#94a3b8',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ width: 10, height: 10, borderRadius: 2, background: '#10b981' }} />
            Box 1: Gameplay ({aspectLock === 'free' ? 'Custom' : '9:16'}) • {Math.round(gameplayRoi.width * videoDimensions.width)}×{Math.round(gameplayRoi.height * videoDimensions.height)}
          </button>

          {/* Aspect Ratio Lock Toggle */}
          <button
            type="button"
            onClick={() => setAspectLock((prev) => (prev === 'free' ? '9:16' : 'free'))}
            title={aspectLock === 'free' ? 'Currently Free Custom Resize. Click to lock 9:16 ratio.' : 'Currently Locked 9:16. Click for Free Custom Resize.'}
            style={{
              background: aspectLock === 'free' ? 'rgba(99, 102, 241, 0.2)' : 'rgba(255, 255, 255, 0.04)',
              border: aspectLock === 'free' ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
              color: aspectLock === 'free' ? '#a5b4fc' : '#94a3b8',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span>{aspectLock === 'free' ? '🔓 Free Custom' : '🔒 9:16 Lock'}</span>
          </button>

          {/* Box 2 (Facecam) Tool Button */}
          <button
            type="button"
            id="live-facecam-tool-btn"
            onClick={() => {
              setActiveTool('facecam');
            }}
            style={{
              background: activeTool === 'facecam' ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255, 255, 255, 0.04)',
              border: activeTool === 'facecam' ? '1px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.08)',
              color: activeTool === 'facecam' ? '#fbbf24' : '#94a3b8',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ width: 10, height: 10, borderRadius: 2, background: '#f59e0b' }} />
            Box 2: Facecam • {Math.round(facecamRoi.width * videoDimensions.width)}×{Math.round(facecamRoi.height * videoDimensions.height)}
          </button>

          {/* AI Auto-Detect Streamer Facecam */}
          <button
            type="button"
            onClick={handleAutoDetect}
            disabled={isDetecting || (!effectiveVideoId && !targetStreamUrl)}
            title="Automatically detect streamer facecam and position ROI box using OpenCV / MediaPipe"
            style={{
              background: 'linear-gradient(135deg, rgba(168, 85, 247, 0.25) 0%, rgba(99, 102, 241, 0.25) 100%)',
              border: '1px solid #a855f7',
              color: '#e9d5ff',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 700,
              cursor: isDetecting || (!effectiveVideoId && !targetStreamUrl) ? 'not-allowed' : 'pointer',
              opacity: (!effectiveVideoId && !targetStreamUrl) ? 0.5 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: '0 2px 10px rgba(168, 85, 247, 0.25)',
              transition: 'all 0.2s',
            }}
          >
            {isDetecting ? (
              <>
                <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>⏳</span>
                Detecting Facecam...
              </>
            ) : (
              <>
                <span>✨</span>
                Auto-Detect Facecam (AI)
              </>
            )}
          </button>

          {/* Reset button */}
          <button
            type="button"
            onClick={onResetBoxes}
            style={{
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              color: '#94a3b8',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            ↺ Reset
          </button>

          {/* Direct Start Action Button */}
          {onStartMonitoring && (
            <button
              type="button"
              onClick={onStartMonitoring}
              disabled={!canStart || isStarting}
              style={{
                background: canStart
                  ? 'linear-gradient(135deg, #ef4444 0%, #8b5cf6 100%)'
                  : 'rgba(255, 255, 255, 0.08)',
                border: 'none',
                borderRadius: 8,
                padding: '7px 16px',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: canStart && !isStarting ? 'pointer' : 'not-allowed',
                opacity: canStart && !isStarting ? 1 : 0.45,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: canStart ? '0 4px 16px rgba(239, 68, 68, 0.4)' : 'none',
                transition: 'all 0.2s',
              }}
            >
              {isStarting ? (
                <>⏳ Starting Pipeline...</>
              ) : (
                <>⚡ {startLabel || 'Start Monitoring & Clipping'}</>
              )}
            </button>
          )}
        </div>
      </div>

      {/* AI Detection Notification */}
      {detectMsg && (
        <div
          style={{
            background: 'rgba(168, 85, 247, 0.15)',
            border: '1px solid rgba(168, 85, 247, 0.35)',
            color: '#e9d5ff',
            borderRadius: 8,
            padding: '8px 14px',
            fontSize: 12,
            fontWeight: 600,
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span>✨</span>
          <span>{detectMsg}</span>
        </div>
      )}

      {/* Main Studio Grid: Left (16:9 interactive boxes) + Right (9:16 composite canvas preview) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(320px, 1fr) 280px',
          gap: 24,
          alignItems: 'start',
        }}
      >
        {/* Left: 16:9 Source Video Region Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            ref={videoContainerRef}
            id="live-gaming-source-video-container"
            onClick={handleVideoBackdropClick}
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16/9',
              background: '#070810',
              borderRadius: 12,
              overflow: 'hidden',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6)',
              userSelect: 'none',
              cursor: dragState ? 'move' : 'pointer',
            }}
          >
            {/* Background Stream Visual (Iframe or High-Res Thumbnail Cascade or Placeholder) */}
            {effectiveVideoId && !iframeFailed ? (
              <iframe
                ref={iframeRef}
                id="live-gaming-youtube-preview-frame"
                src={`https://www.youtube.com/embed/${effectiveVideoId}?enablejsapi=1&origin=${encodeURIComponent(typeof window !== 'undefined' ? window.location.origin : '')}&rel=0&playsinline=1`}
                title="Livestream Source Preview"
                onLoad={handleIframeLoad}
                onError={() => setIframeFailed(true)}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  pointerEvents: dragState ? 'none' : 'auto',
                }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (activeThumbnailUrl || thumbnailUrl) ? (
              <img
                src={activeThumbnailUrl || thumbnailUrl || ''}
                alt="Stream Preview"
                onError={() => {
                  const targetId = effectiveVideoId || (thumbnailUrl ? extractYouTubeVideoId(thumbnailUrl) : null);
                  if (targetId && activeThumbnailUrl?.includes('maxresdefault.jpg')) {
                    setActiveThumbnailUrl(`https://img.youtube.com/vi/${targetId}/sddefault.jpg`);
                  } else if (targetId && activeThumbnailUrl?.includes('sddefault.jpg')) {
                    setActiveThumbnailUrl(`https://img.youtube.com/vi/${targetId}/hqdefault.jpg`);
                  }
                }}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ) : (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                }}
              >
                <span style={{ fontSize: 48, opacity: 0.3 }}>🎮</span>
                <span style={{ fontSize: 13, color: '#64748b' }}>
                  Paste and validate a YouTube Livestream link above to inspect video frames
                </span>
              </div>
            )}

            {/* Hidden Synchronized HTML5 Video Element (drives live 60fps moving canvas preview) */}
            {sourceVideoUrl && (
              <video
                ref={(el) => {
                  (videoRef as any).current = el;
                  if (el && el !== videoElement) setVideoElement(el);
                }}
                id="live-gaming-source-video-player"
                src={sourceVideoUrl}
                playsInline
                muted
                autoPlay
                crossOrigin="anonymous"
                onLoadedMetadata={handleLoadedMetadata}
                onCanPlay={() => {
                  if (streamRetryTimerRef.current) {
                    clearTimeout(streamRetryTimerRef.current);
                    streamRetryTimerRef.current = null;
                  }
                  if (videoRef.current && videoRef.current.paused) {
                    videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
                  }
                }}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onError={handleStreamStallOrError}
                onStalled={handleStreamStallOrError}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  opacity: 0.001,
                  pointerEvents: 'none',
                  zIndex: 0,
                }}
              />
            )}

            {/* Drag shield overlay while actively dragging/resizing ROI boxes */}
            {dragState && (
              <div
                id="live-gaming-drag-shield"
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 25,
                  cursor: dragState.opType === 'move' ? 'move' : 'crosshair',
                  pointerEvents: 'auto',
                }}
              />
            )}

            {/* ── Overlaid Interactive Bounding Boxes ── */}
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20 }}>
              {/* Box 1: Gameplay ROI (Emerald) */}
              <div
                id="live-gameplay-roi-box"
                data-testid="gameplay-roi-box"
                onPointerDown={(e) => {
                  handleRoiPointerDown(e, 'gameplay', 'move');
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveTool('gameplay');
                }}
                style={{
                  position: 'absolute',
                  left: `${gameplayRoi.x * 100}%`,
                  top: `${gameplayRoi.y * 100}%`,
                  width: `${gameplayRoi.width * 100}%`,
                  height: `${gameplayRoi.height * 100}%`,
                  boxSizing: 'border-box',
                  border: activeTool === 'gameplay' ? '2px solid #10b981' : '2px dashed rgba(16, 185, 129, 0.6)',
                  background: 'rgba(16, 185, 129, 0.12)',
                  boxShadow: activeTool === 'gameplay' ? '0 0 16px rgba(16, 185, 129, 0.3)' : 'none',
                  cursor: 'move',
                  pointerEvents: 'auto',
                  borderRadius: facecamShape === 'circle' ? '50%' : facecamShape === 'squircle' ? 12 : 2,
                  transition: 'all 0.15s ease',
                  opacity: 1,
                }}
              >
                {/* Badge */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    background: '#10b981',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderBottomRightRadius: 4,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span>🎮 Box 1: Gameplay</span>
                  <span style={{ background: 'rgba(0,0,0,0.3)', padding: '1px 5px', borderRadius: 3, fontFamily: 'monospace' }}>
                    {Math.round(gameplayRoi.width * videoDimensions.width)}×{Math.round(gameplayRoi.height * videoDimensions.height)}
                  </span>
                </div>

                {/* 8 Resize Handles: 4 corners + 4 edges */}
                {renderHandles('gameplay', '#10b981')}
              </div>

              {/* Box 2: Facecam / Streamer ROI (Amber) */}
              <div
                id="live-facecam-roi-box"
                data-testid="facecam-roi-box"
                onPointerDown={(e) => {
                  handleRoiPointerDown(e, 'facecam', 'move');
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveTool('facecam');
                }}
                style={{
                  position: 'absolute',
                  left: `${facecamRoi.x * 100}%`,
                  top: `${facecamRoi.y * 100}%`,
                  width: `${facecamRoi.width * 100}%`,
                  height: `${facecamRoi.height * 100}%`,
                  boxSizing: 'border-box',
                  border: activeTool === 'facecam' ? '2px solid #f59e0b' : '2px dashed rgba(245, 158, 11, 0.6)',
                  background: 'rgba(245, 158, 11, 0.14)',
                  boxShadow: activeTool === 'facecam' ? '0 0 16px rgba(245, 158, 11, 0.3)' : 'none',
                  cursor: 'move',
                  pointerEvents: 'auto',
                  borderRadius: facecamShape === 'circle' ? '50%' : facecamShape === 'squircle' ? 12 : 2,
                  transition: 'all 0.15s ease',
                  opacity: 1,
                }}
              >
                {/* Badge */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    background: '#f59e0b',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderBottomRightRadius: 4,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span>👤 Box 2: Facecam</span>
                  <span style={{ background: 'rgba(0,0,0,0.3)', padding: '1px 5px', borderRadius: 3, fontFamily: 'monospace' }}>
                    {Math.round(facecamRoi.width * videoDimensions.width)}×{Math.round(facecamRoi.height * videoDimensions.height)}
                  </span>
                </div>

                {/* 8 Resize Handles: 4 corners + 4 edges */}
                {renderHandles('facecam', '#f59e0b')}
              </div>
            </div>
          </div>

          {/* Quick instructions & Coordinates indicator */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11,
              color: '#64748b',
              padding: '0 4px',
            }}
          >
            <span>
              💡 Drag to move. Drag corners/edges to resize freely. Click outside boxes to toggle play/pause. Live 9:16 preview renders moving video.
            </span>
            <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {isPlaying && (
                <span style={{ color: '#10b981', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
                  Playing ({Math.round(currentTime)}s)
                </span>
              )}
              <span>
                🎮 Box 1: <strong style={{ color: '#34d399' }}>{Math.round(gameplayRoi.width * videoDimensions.width)}×{Math.round(gameplayRoi.height * videoDimensions.height)} px</strong>
              </span>
              <span>•</span>
              <span>
                👤 Box 2: <strong style={{ color: '#fbbf24' }}>{Math.round(facecamRoi.width * videoDimensions.width)}×{Math.round(facecamRoi.height * videoDimensions.height)} px</strong>
              </span>
            </span>
          </div>
        </div>

        {/* Right: 9:16 Composite Canvas Preview & Overlay Placement */}
        <div
          style={{
            background: '#070810',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: 12,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>9:16 Shorts Preview</span>
            <span style={{ fontSize: 10, color: isPlaying ? '#10b981' : '#94a3b8', fontWeight: 600 }}>
              {isPlaying ? '● Live 60fps' : '1080×1920'}
            </span>
          </div>

          {/* Canvas Component with Connected HTML5 Video Element */}
          <div
            style={{
              width: 190,
              minHeight: 350,
              borderRadius: 8,
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <GamingCompositeCanvas
              videoRef={videoRef}
              videoElement={videoElement}
              isPlaying={isPlaying}
              videoWidth={videoDimensions.width}
              videoHeight={videoDimensions.height}
              gameplayRoi={previewGameplayRoi}
              facecamRoi={facecamRoi}
              facecamOutputRect={facecamOutputRect}
              facecamPlacement={facecamPlacement}
              facecamShape={facecamShape}
              hookHeadingEnabled={hookHeadingEnabled}
              hookHeadingStyle={hookHeadingStyle}
              hookHeadingRect={hookHeadingRect}
              youtubeVideoId={effectiveVideoId}
              showPresets={false}
              showReset={false}
              onFacecamOutputRectChange={(rect, preset) => {
                onChangePlacement(preset || 'custom', rect);
              }}
              onGameplayRoiChange={setPreviewGameplayRoi}
              onChangeHookHeadingRect={onChangeHookHeadingRect}
            />
          </div>

          {/* ── Dynamic Primary Area (Gameplay) Framing & Alignment Controls ── */}
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label
                style={{
                  fontSize: 11,
                  color: '#34d399',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <span>🎮 Gameplay Framing (Pan)</span>
              </label>
              <span style={{ fontSize: 10, color: '#64748b', fontFamily: 'monospace' }}>
                X: {Math.round(previewGameplayRoi.x * 100)}%
              </span>
            </div>
            {/* Quick 3-Way Framing Alignment */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
              <button
                type="button"
                id="live-gameplay-pan-left-btn"
                onClick={() => {
                  setPreviewGameplayRoi({ ...previewGameplayRoi, x: 0 });
                }}
                style={{
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  borderRadius: 6,
                  padding: '4px 6px',
                  color: '#6ee7b7',
                  fontSize: 10,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'center',
                }}
                title="Pan Gameplay Framing to Left Edge"
              >
                ◄ Left
              </button>
              <button
                type="button"
                id="live-gameplay-pan-center-btn"
                onClick={() => {
                  const centerX = Math.max(0, (1 - previewGameplayRoi.width) / 2);
                  setPreviewGameplayRoi({ ...previewGameplayRoi, x: centerX });
                }}
                style={{
                  background: 'rgba(16, 185, 129, 0.16)',
                  border: '1px solid rgba(16, 185, 129, 0.5)',
                  borderRadius: 6,
                  padding: '4px 6px',
                  color: '#34d399',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                  textAlign: 'center',
                }}
                title="Center Gameplay Framing"
              >
                ⬍ Center
              </button>
              <button
                type="button"
                id="live-gameplay-pan-right-btn"
                onClick={() => {
                  const rightX = Math.max(0, 1 - previewGameplayRoi.width);
                  setPreviewGameplayRoi({ ...previewGameplayRoi, x: rightX });
                }}
                style={{
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  borderRadius: 6,
                  padding: '4px 6px',
                  color: '#6ee7b7',
                  fontSize: 10,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'center',
                }}
                title="Pan Gameplay Framing to Right Edge"
              >
                Right ►
              </button>
            </div>
            {/* Fine-Tuning Pan Slider */}
            <input
              type="range"
              id="live-gameplay-pan-slider"
              min="0"
              max={Math.max(1, Math.round(Math.max(0, 1 - previewGameplayRoi.width) * 1000))}
              value={Math.round(previewGameplayRoi.x * 1000)}
              onChange={(e) => {
                const nextX = Number(e.target.value) / 1000;
                setPreviewGameplayRoi({ ...previewGameplayRoi, x: nextX });
              }}
              aria-label="Gameplay horizontal framing position"
              style={{
                width: '100%',
                accentColor: '#10b981',
                cursor: 'ew-resize',
                height: 4,
              }}
            />
          </div>

          {/* Secondary Area (Facecam) Shape Selector */}
          <div style={{ width: '100%' }}>
            <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 6, fontWeight: 600 }}>
              Secondary Area Shape
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {([
                { key: 'squircle', label: '🔲 Squircle' },
                { key: 'circle', label: '⚪ Circle' },
                { key: 'chamfer', label: '⚡ Cyber Chamfer' },
                { key: 'rectangle', label: '⏹️ Classic Box' },
              ] as const).map(({ key, label }) => {
                const isSelected = (facecamShape || 'squircle') === key;
                return (
                  <button
                    key={key}
                    type="button"
                    id={`shape-btn-${key}`}
                    onClick={() => onChangeFacecamShape?.(key)}
                    style={{
                      background: isSelected ? 'rgba(245, 158, 11, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                      border: isSelected ? '1px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 6,
                      padding: '5px 8px',
                      color: isSelected ? '#fbbf24' : '#cbd5e1',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'center',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Facecam Placement Presets */}
          <div style={{ width: '100%' }}>
            <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 6, fontWeight: 600 }}>
              Facecam Position Preset
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as FacecamPreset[]).map((preset) => {
                const isSelected = facecamPlacement === preset;
                const labels: Record<FacecamPreset, string> = {
                  'top-left': '↖ Top Left',
                  'top-right': '↗ Top Right',
                  'bottom-left': '↙ Bottom Left',
                  'bottom-right': '↘ Bottom Right',
                };
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      const newRect = getDefaultFacecamOutputRect(preset);
                      onChangePlacement(preset, newRect);
                    }}
                    style={{
                      background: isSelected ? 'rgba(99, 102, 241, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                      border: isSelected ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 6,
                      padding: '5px 8px',
                      color: isSelected ? '#a5b4fc' : '#cbd5e1',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'center',
                    }}
                  >
                    {labels[preset]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Persistent On-Screen Hook Heading Controls (Box 3) */}
          <div
            id="hook-heading-controls-panel"
            style={{
              width: '100%',
              padding: '10px 12px',
              background: 'rgba(6, 182, 212, 0.08)',
              borderRadius: 10,
              border: '1px solid rgba(6, 182, 212, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: 11, color: '#38bdf8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
                <span>🔥 Hook Heading (Box 3)</span>
              </label>
              <button
                type="button"
                id="toggle-hook-heading-btn"
                onClick={() => onChangeHookHeadingEnabled?.(!hookHeadingEnabled)}
                style={{
                  background: hookHeadingEnabled ? 'rgba(6, 182, 212, 0.25)' : 'rgba(239, 68, 68, 0.2)',
                  border: hookHeadingEnabled ? '1px solid #06b6d4' : '1px solid #ef4444',
                  borderRadius: 6,
                  padding: '3px 8px',
                  color: hookHeadingEnabled ? '#38bdf8' : '#f87171',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {hookHeadingEnabled ? '✓ Enabled' : '✕ Disabled'}
              </button>
            </div>
            <p style={{ fontSize: 10, color: '#94a3b8', margin: 0, lineHeight: 1.35 }}>
              {hookHeadingEnabled
                ? 'Drag & resize Box 3 on the 9:16 portrait preview to position above or below facecam.'
                : 'Turned off. No persistent hook heading will be burned on the clip.'}
            </p>
            {hookHeadingEnabled && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button
                  type="button"
                  id="hook-style-white-banner-btn"
                  onClick={() => onChangeHookHeadingStyle?.('white_banner')}
                  style={{
                    background: hookHeadingStyle === 'white_banner' ? 'rgba(255, 255, 255, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                    border: hookHeadingStyle === 'white_banner' ? '1px solid #ffffff' : '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: 6,
                    padding: '6px 8px',
                    color: hookHeadingStyle === 'white_banner' ? '#ffffff' : '#cbd5e1',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    textAlign: 'center',
                    transition: 'all 0.15s ease',
                  }}
                >
                  🏷️ White Banner
                </button>
                <button
                  type="button"
                  id="hook-style-top-clean-btn"
                  onClick={() => onChangeHookHeadingStyle?.('top_clean')}
                  style={{
                    background: hookHeadingStyle === 'top_clean' ? 'rgba(56, 189, 248, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                    border: hookHeadingStyle === 'top_clean' ? '1px solid #38bdf8' : '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: 6,
                    padding: '6px 8px',
                    color: hookHeadingStyle === 'top_clean' ? '#38bdf8' : '#cbd5e1',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    textAlign: 'center',
                    transition: 'all 0.15s ease',
                  }}
                >
                  ✨ Top Clean
                </button>
              </div>
            )}
          </div>

          {/* Start Clipping Action Button directly under Preview */}
          {onStartMonitoring && (
            <button
              type="button"
              onClick={onStartMonitoring}
              disabled={!canStart || isStarting}
              style={{
                width: '100%',
                marginTop: 4,
                background: canStart
                  ? 'linear-gradient(135deg, #10b981 0%, #6366f1 100%)'
                  : 'rgba(255, 255, 255, 0.08)',
                border: 'none',
                borderRadius: 10,
                padding: '12px 14px',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: canStart && !isStarting ? 'pointer' : 'not-allowed',
                opacity: canStart && !isStarting ? 1 : 0.45,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                boxShadow: canStart ? '0 4px 16px rgba(16, 185, 129, 0.35)' : 'none',
                transition: 'all 0.2s',
              }}
            >
              {isStarting ? (
                <>⏳ Starting...</>
              ) : (
                <>⚡ Start Clipping Now</>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
