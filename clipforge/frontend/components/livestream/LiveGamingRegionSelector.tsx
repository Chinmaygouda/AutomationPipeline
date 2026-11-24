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
import LiveCaptionPreviewOverlay from '@/components/livestream/LiveCaptionPreviewOverlay';
import CaptionPreviewSelector, { formatCaptionStyleName } from '@/components/CaptionPreviewSelector';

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

const DEFAULT_CAPTION_RECT: NormalizedRect = Object.freeze({
  x: 0.1,
  y: 0.70,
  width: 0.8,
  height: 0.12,
});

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
  hookHeadingText?: string;
  captionStyle?: string | null;
  captionRect?: NormalizedRect;
  onChangeGameplayRoi: (rect: NormalizedRect) => void;
  onChangeFacecamRoi: (rect: NormalizedRect) => void;
  onChangePlacement: (preset: FacecamPreset | 'custom', rect: NormalizedRect) => void;
  onChangeFacecamShape?: (shape: FacecamShape) => void;
  onChangeHookHeadingEnabled?: (enabled: boolean) => void;
  onChangeHookHeadingStyle?: (style: 'white_banner' | 'top_clean' | 'none') => void;
  onChangeHookHeadingRect?: (rect: NormalizedRect) => void;
  onChangeHookHeadingText?: (text: string) => void;
  onChangeCaptionStyle?: (style: string) => void;
  onChangeCaptionRect?: (rect: NormalizedRect) => void;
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
  hookHeadingText,
  captionStyle = 'hormozi',
  captionRect,
  onChangeGameplayRoi,
  onChangeFacecamRoi,
  onChangePlacement,
  onChangeFacecamShape,
  onChangeHookHeadingEnabled,
  onChangeHookHeadingStyle,
  onChangeHookHeadingRect,
  onChangeHookHeadingText,
  onChangeCaptionStyle,
  onChangeCaptionRect,
  onResetBoxes,
  onStartMonitoring,
  isStarting = false,
  canStart = false,
  startLabel,
}: LiveGamingRegionSelectorProps) {
  // ── 3-Tab Sequential Workflow Navigation ──
  const [activeWorkflowTab, setActiveWorkflowTab] = useState<'area' | 'hook' | 'captions'>('area');
  const [internalCaptionStyle, setInternalCaptionStyle] = useState<string>(captionStyle || 'hormozi');
  const [internalCaptionRect, setInternalCaptionRect] = useState<NormalizedRect>(captionRect || DEFAULT_CAPTION_RECT);

  useEffect(() => {
    if (captionStyle && captionStyle !== internalCaptionStyle) {
      setInternalCaptionStyle(captionStyle);
    }
  }, [captionStyle]);

  // Deep comparison of coordinates to prevent infinite re-render loop on object instantiation
  useEffect(() => {
    if (!captionRect) {
      setInternalCaptionRect((prev) => {
        if (
          prev.x === DEFAULT_CAPTION_RECT.x &&
          prev.y === DEFAULT_CAPTION_RECT.y &&
          prev.width === DEFAULT_CAPTION_RECT.width &&
          prev.height === DEFAULT_CAPTION_RECT.height
        ) {
          return prev;
        }
        return DEFAULT_CAPTION_RECT;
      });
      return;
    }
    setInternalCaptionRect((prev) => {
      if (
        prev.x === captionRect.x &&
        prev.y === captionRect.y &&
        prev.width === captionRect.width &&
        prev.height === captionRect.height
      ) {
        return prev;
      }
      return captionRect;
    });
  }, [captionRect?.x, captionRect?.y, captionRect?.width, captionRect?.height]);

  const activeCaptionStyle = internalCaptionStyle;
  const activeCaptionRect = internalCaptionRect;

  const handleSelectCaptionStyle = (style: string) => {
    setInternalCaptionStyle(style);
    onChangeCaptionStyle?.(style);
  };

  const handleSelectCaptionRect = (rect: NormalizedRect) => {
    setInternalCaptionRect(rect);
    onChangeCaptionRect?.(rect);
  };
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

  const handleUpdateGameplayRoi = (roi: NormalizedRect) => {
    setPreviewGameplayRoi(roi);
    onChangeGameplayRoi?.(roi);
  };

  const handleUpdateHookHeadingRect = (rect: NormalizedRect) => {
    const clampedY = Math.max(0.02, Math.min(0.25, rect.y));
    onChangeHookHeadingRect?.({ ...rect, y: clampedY });
  };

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

  // Toggle between clean HTML5 proxy stream and YouTube embed
  const [streamDisplayMode, setStreamDisplayMode] = useState<'stream' | 'youtube'>('stream');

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
              if (isVod && !videoRef.current.seeking) {
                const diff = ytTime - videoRef.current.currentTime;
                const absDiff = Math.abs(diff);

                if (absDiff > 2.5) {
                  // User scrubbed or jumped: seek directly to align
                  videoRef.current.currentTime = ytTime;
                  videoRef.current.playbackRate = 1.0;
                } else if (absDiff > 0.3) {
                  // Minor natural drift: gently adjust playbackRate without seeking to prevent stutter/glitching
                  videoRef.current.playbackRate = diff > 0 ? 1.05 : 0.95;
                } else {
                  videoRef.current.playbackRate = 1.0;
                }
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
      let frameData: string | null = null;
      let timestamp = 0;

      const video = videoRef.current;
      if (video) {
        if (!isNaN(video.currentTime) && video.currentTime > 0) {
          timestamp = video.currentTime;
        }

        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          try {
            const canvas = document.createElement('canvas');
            let w = video.videoWidth;
            let h = video.videoHeight;
            const maxDim = 1280;
            if (w > maxDim || h > maxDim) {
              if (w >= h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              frameData = canvas.toDataURL('image/jpeg', 0.85);
            }
          } catch (canvasErr) {
            console.warn('Canvas frame snapshot failed, falling back to stream extraction:', canvasErr);
            frameData = null;
          }
        }
      }

      const res = await autoDetectLiveStreamFacecam(target, timestamp, frameData, facecamRoi);
      if (res && res.success && res.detected) {
        if (res.facecam_roi) onChangeFacecamRoi(res.facecam_roi);
        // Strictly preserve user's primary gameplay ROI (Box 1) - auto-detect only targets secondary facecam (Box 2)
        if (res.facecam_placement) {
          const newRect = getDefaultFacecamOutputRect(res.facecam_placement);
          onChangePlacement(res.facecam_placement, newRect);
        }
        setDetectMsg(res.message || 'Streamer facecam detected successfully!');
        setTimeout(() => setDetectMsg(null), 4500);
      } else if (res && !res.detected) {
        setDetectMsg(res.message || 'No streamer facecam detected in current frame. Preserving current placement.');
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
              w = Math.min(w, 1.0 - x0, (y0 + h0) * normAspect);
              ht = w / normAspect;
              const nY = y0 + h0 - ht;
              resized = { x: x0, y: nY, width: w, height: ht };
              break;
            }
            case 'sw': {
              ht = Math.min(ht, 1.0 - y0, (x0 + w0) / normAspect);
              w = ht * normAspect;
              const nX = x0 + w0 - w;
              resized = { x: nX, y: y0, width: w, height: ht };
              break;
            }
            case 'nw': {
              w = Math.min(w, x0 + w0, (y0 + h0) * normAspect);
              ht = w / normAspect;
              const nX2 = x0 + w0 - w;
              const nY2 = y0 + h0 - ht;
              resized = { x: nX2, y: nY2, width: w, height: ht };
              break;
            }
            case 'n': {
              ht = Math.min(ht, y0 + h0, 1.0, 1.0 / normAspect);
              w = ht * normAspect;
              const cX = x0 + w0 / 2;
              const nX3 = Math.max(0, Math.min(1.0 - w, cX - w / 2));
              const nY3 = y0 + h0 - ht;
              resized = { x: nX3, y: nY3, width: w, height: ht };
              break;
            }
            case 's': {
              ht = Math.min(ht, 1.0 - y0, 1.0 / normAspect);
              w = ht * normAspect;
              const cX2 = x0 + w0 / 2;
              const nX4 = Math.max(0, Math.min(1.0 - w, cX2 - w / 2));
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
        padding: '18px 22px',
        marginBottom: 16,
        boxShadow: '0 12px 40px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* ── 3-Tab Workflow Navigation ── */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        marginBottom: 20,
        padding: '6px',
        background: 'rgba(0, 0, 0, 0.45)',
        borderRadius: 12,
        border: '1px solid rgba(255, 255, 255, 0.08)',
      }}>
        <button
          type="button"
          onClick={() => setActiveWorkflowTab('area')}
          style={{
            flex: 1,
            padding: '10px 16px',
            borderRadius: 8,
            fontSize: 12.5,
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            border: activeWorkflowTab === 'area' ? '2px solid #6366f1' : '1px solid transparent',
            background: activeWorkflowTab === 'area' ? 'rgba(99, 102, 241, 0.25)' : 'transparent',
            color: activeWorkflowTab === 'area' ? '#c7d2fe' : '#94a3b8',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <span>1. 📐 Area Selection</span>
          <span style={{ fontSize: 10, opacity: 0.7 }}>(Source Framing)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveWorkflowTab('hook')}
          style={{
            flex: 1,
            padding: '10px 16px',
            borderRadius: 8,
            fontSize: 12.5,
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            border: activeWorkflowTab === 'hook' ? '2px solid #06b6d4' : '1px solid transparent',
            background: activeWorkflowTab === 'hook' ? 'rgba(6, 182, 212, 0.25)' : 'transparent',
            color: activeWorkflowTab === 'hook' ? '#67e8f9' : '#94a3b8',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <span>2. 🎯 Hook Placement</span>
          <span style={{ fontSize: 10, opacity: 0.7 }}>(Headline Banner)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveWorkflowTab('captions')}
          style={{
            flex: 1,
            padding: '10px 16px',
            borderRadius: 8,
            fontSize: 12.5,
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            border: activeWorkflowTab === 'captions' ? '2px solid #f59e0b' : '1px solid transparent',
            background: activeWorkflowTab === 'captions' ? 'rgba(245, 158, 11, 0.25)' : 'transparent',
            color: activeWorkflowTab === 'captions' ? '#fcd34d' : '#94a3b8',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <span>3. 💬 Captions & Placement</span>
          <span style={{ fontSize: 10, opacity: 0.7 }}>(Styles & Live Demo)</span>
        </button>
      </div>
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

      {/* Reusable 9:16 Shorts Preview Canvas for All Tabs */}
      {(() => null)()}

      {/* ── Main Studio Workspace ── */}
      <div
        id="live-gaming-main-workspace"
        style={
          activeWorkflowTab === 'area'
            ? {
                display: 'grid',
                gridTemplateColumns: 'minmax(320px, 1.35fr) minmax(260px, 285px)',
                gap: 16,
                alignItems: 'start',
              }
            : activeWorkflowTab === 'hook'
            ? {
                display: 'grid',
                gridTemplateColumns: 'minmax(260px, 300px) 1fr',
                gap: 24,
                alignItems: 'start',
                width: '100%',
              }
            : {
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
                width: '100%',
              }
        }
      >
        {/* Left: 16:9 Source Video Region Selector (Kept permanently mounted in DOM to maintain videoRef & 60fps canvas loop) */}
        <div
          id="live-gaming-source-video-wrapper"
          style={
            activeWorkflowTab === 'area'
              ? { display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', width: '100%' }
              : { position: 'absolute', opacity: 0, pointerEvents: 'none', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', zIndex: -1 }
          }
        >
          {/* Source Preview View Mode Switcher (Clean Stream vs YouTube Embed) */}
          {effectiveVideoId && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                maxWidth: 'calc(min(34vh, 320px) * 16 / 9)',
                padding: '0 2px',
                fontSize: 11,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: '#94a3b8', fontSize: 10.5 }}>Source:</span>
                <button
                  type="button"
                  onClick={() => setStreamDisplayMode('stream')}
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    fontSize: 10,
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: streamDisplayMode === 'stream' ? 'rgba(16, 185, 129, 0.25)' : 'rgba(255, 255, 255, 0.05)',
                    color: streamDisplayMode === 'stream' ? '#6ee7b7' : '#94a3b8',
                    border: streamDisplayMode === 'stream' ? '1px solid #10b981' : '1px solid rgba(255, 255, 255, 0.1)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  🎬 Clean Stream
                </button>
                <button
                  type="button"
                  onClick={() => setStreamDisplayMode('youtube')}
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    fontSize: 10,
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: streamDisplayMode === 'youtube' ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.05)',
                    color: streamDisplayMode === 'youtube' ? '#fca5a5' : '#94a3b8',
                    border: streamDisplayMode === 'youtube' ? '1px solid #ef4444' : '1px solid rgba(255, 255, 255, 0.1)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  📺 YouTube Embed
                </button>
              </div>
              <span style={{ color: isPlaying ? '#10b981' : '#94a3b8', fontSize: 10, fontWeight: 600 }}>
                {isPlaying ? '● Live Stream Sync' : 'Playback Sync'}
              </span>
            </div>
          )}

          <div
            ref={videoContainerRef}
            id="live-gaming-source-video-container"
            onClick={handleVideoBackdropClick}
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: 'calc(min(34vh, 320px) * 16 / 9)',
              maxHeight: 'min(34vh, 320px)',
              aspectRatio: '16/9',
              margin: '0 auto',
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
                src={`https://www.youtube.com/embed/${effectiveVideoId}?autoplay=1&mute=1&enablejsapi=1&origin=${encodeURIComponent(typeof window !== 'undefined' ? window.location.origin : '')}&rel=0&playsinline=1&controls=1&modestbranding=1`}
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
                  opacity: streamDisplayMode === 'stream' && isPlaying ? 0 : 1,
                  zIndex: streamDisplayMode === 'stream' && isPlaying ? 0 : 1,
                  transition: 'opacity 0.2s ease',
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

            {/* Hidden/Clean Synchronized HTML5 Video Element (drives live 60fps moving canvas preview) */}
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
                  objectFit: 'contain',
                  opacity: streamDisplayMode === 'stream' && isPlaying ? 1 : 0.001,
                  pointerEvents: 'none',
                  zIndex: streamDisplayMode === 'stream' && isPlaying ? 2 : 0,
                  transition: 'opacity 0.2s ease',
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
                  borderRadius: 2,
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
              width: '100%',
              maxWidth: 'calc(min(48vh, 450px) * 16 / 9)',
              margin: '0 auto',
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

        {/* ── Reusable Shorts Canvas & Pan Slider Helpers ── */}
        {(() => null)()}

        {/* ── WORKFLOW TAB 1: Area Selection (Source Framing + 9:16 Preview) ── */}
        {activeWorkflowTab === 'area' && (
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
                width: 155,
                minHeight: 275,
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
                hookHeadingEnabled={false}
                hookHeadingStyle={hookHeadingStyle}
                hookHeadingRect={hookHeadingRect}
                hookHeadingText={hookHeadingText}
                youtubeVideoId={effectiveVideoId}
                showPresets={false}
                showReset={false}
                onFacecamOutputRectChange={(rect, preset) => {
                  onChangePlacement(preset || 'custom', rect);
                }}
                onGameplayRoiChange={handleUpdateGameplayRoi}
                onChangeHookHeadingRect={handleUpdateHookHeadingRect}
                onChangeHookHeadingText={onChangeHookHeadingText}
              >
                <LiveCaptionPreviewOverlay
                  captionEnabled={false}
                  captionStyle={activeCaptionStyle}
                  captionRect={activeCaptionRect}
                  onChangeCaptionRect={handleSelectCaptionRect}
                  disabled={false}
                />
              </GamingCompositeCanvas>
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
                    handleUpdateGameplayRoi({ ...previewGameplayRoi, x: 0 });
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
                    handleUpdateGameplayRoi({ ...previewGameplayRoi, x: centerX });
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
                    handleUpdateGameplayRoi({ ...previewGameplayRoi, x: rightX });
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
                  handleUpdateGameplayRoi({ ...previewGameplayRoi, x: nextX });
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

            {/* TAB 1 CONTROLS: Area Selection (Facecam shape & position) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
              <div style={{ padding: '8px 10px', borderRadius: 8, background: 'rgba(99, 102, 241, 0.1)', border: '1px solid rgba(99, 102, 241, 0.25)', fontSize: 11, color: '#c7d2fe' }}>
                💡 <strong>Step 1:</strong> Drag Box 1 (Gameplay/Host) and Box 2 (Facecam/Guest) on the widescreen player on the left.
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

              {/* Next Button to Hook Placement */}
              <button
                type="button"
                onClick={() => setActiveWorkflowTab('hook')}
                style={{
                  width: '100%',
                  marginTop: 6,
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #6366f1, #06b6d4)',
                  color: '#fff',
                  fontSize: 12.5,
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  boxShadow: '0 4px 12px rgba(99, 102, 241, 0.3)',
                }}
              >
                <span>Next: Hook Placement →</span>
              </button>
            </div>
          </div>
        )}

        {/* ── WORKFLOW TAB 2: Hook Placement (Clean 9:16 Preview + Hook Headline Studio) ── */}
        {activeWorkflowTab === 'hook' && (
          <>
            {/* Left: 9:16 Preview Container (No 16:9 YouTube source clutter) */}
            <div
              style={{
                background: '#070810',
                border: '1px solid rgba(6, 182, 212, 0.25)',
                borderRadius: 12,
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                boxShadow: '0 8px 30px rgba(0, 0, 0, 0.4)',
              }}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#67e8f9' }}>9:16 Shorts Preview</span>
                <span style={{ fontSize: 10, color: isPlaying ? '#06b6d4' : '#94a3b8', fontWeight: 600 }}>
                  {isPlaying ? '● Live 60fps' : 'Hook Live'}
                </span>
              </div>

              {/* Canvas with Hook Heading Enabled */}
              <div
                style={{
                  width: 250,
                  minHeight: 444,
                  borderRadius: 10,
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
                  hookHeadingEnabled={Boolean(hookHeadingEnabled)}
                  hookHeadingStyle={hookHeadingStyle}
                  hookHeadingRect={hookHeadingRect}
                  hookHeadingText={hookHeadingText}
                  youtubeVideoId={effectiveVideoId}
                  showPresets={false}
                  showReset={false}
                  onFacecamOutputRectChange={(rect, preset) => {
                    onChangePlacement(preset || 'custom', rect);
                  }}
                  onGameplayRoiChange={handleUpdateGameplayRoi}
                  onChangeHookHeadingRect={handleUpdateHookHeadingRect}
                  onChangeHookHeadingText={onChangeHookHeadingText}
                >
                  <LiveCaptionPreviewOverlay
                    captionEnabled={false}
                    captionStyle={activeCaptionStyle}
                    captionRect={activeCaptionRect}
                    onChangeCaptionRect={handleSelectCaptionRect}
                    disabled={false}
                  />
                </GamingCompositeCanvas>
              </div>

              {/* Pan Slider */}
              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={{ fontSize: 11, color: '#34d399', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span>🎮 Gameplay Framing (Pan)</span>
                  </label>
                  <span style={{ fontSize: 10, color: '#64748b', fontFamily: 'monospace' }}>
                    X: {Math.round(previewGameplayRoi.x * 100)}%
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => handleUpdateGameplayRoi({ ...previewGameplayRoi, x: 0 })}
                    style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: 6, padding: '4px 6px', color: '#6ee7b7', fontSize: 10, fontWeight: 600, cursor: 'pointer', textAlign: 'center' }}
                  >
                    ◄ Left
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const centerX = Math.max(0, (1 - previewGameplayRoi.width) / 2);
                      handleUpdateGameplayRoi({ ...previewGameplayRoi, x: centerX });
                    }}
                    style={{ background: 'rgba(16, 185, 129, 0.16)', border: '1px solid rgba(16, 185, 129, 0.5)', borderRadius: 6, padding: '4px 6px', color: '#34d399', fontSize: 10, fontWeight: 700, cursor: 'pointer', textAlign: 'center' }}
                  >
                    ⬍ Center
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const rightX = Math.max(0, 1 - previewGameplayRoi.width);
                      handleUpdateGameplayRoi({ ...previewGameplayRoi, x: rightX });
                    }}
                    style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: 6, padding: '4px 6px', color: '#6ee7b7', fontSize: 10, fontWeight: 600, cursor: 'pointer', textAlign: 'center' }}
                  >
                    Right ►
                  </button>
                </div>
                <input
                  type="range"
                  min="0"
                  max={Math.max(1, Math.round(Math.max(0, 1 - previewGameplayRoi.width) * 1000))}
                  value={Math.round(previewGameplayRoi.x * 1000)}
                  onChange={(e) => {
                    const nextX = Number(e.target.value) / 1000;
                    handleUpdateGameplayRoi({ ...previewGameplayRoi, x: nextX });
                  }}
                  aria-label="Gameplay horizontal framing position"
                  style={{ width: '100%', accentColor: '#10b981', cursor: 'ew-resize', height: 4 }}
                />
              </div>
            </div>

            {/* Right: Dedicated Hook Heading Controls */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(6, 182, 212, 0.1)', border: '1px solid rgba(6, 182, 212, 0.25)', fontSize: 12, color: '#67e8f9' }}>
                💡 <strong>Step 2:</strong> Drag and position Box 3 directly on the 9:16 vertical preview to place your hook headline.
              </div>

              {/* Persistent On-Screen Hook Heading Controls (Box 3) */}
              <div
                id="hook-heading-controls-panel"
                style={{
                  width: '100%',
                  padding: '14px 16px',
                  background: 'rgba(6, 182, 212, 0.08)',
                  borderRadius: 12,
                  border: '1px solid rgba(6, 182, 212, 0.25)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={{ fontSize: 12, color: '#38bdf8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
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
                      padding: '4px 10px',
                      color: hookHeadingEnabled ? '#38bdf8' : '#f87171',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {hookHeadingEnabled ? '✓ Enabled' : '✕ Disabled'}
                  </button>
                </div>
                <p style={{ fontSize: 11, color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>
                  {hookHeadingEnabled
                    ? 'Drag & resize Box 3 on the 9:16 portrait preview to position above or below facecam.'
                    : 'Turned off. No persistent hook heading will be burned on the clip.'}
                </p>
                {hookHeadingEnabled && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button
                      type="button"
                      id="hook-style-white-banner-btn"
                      onClick={() => onChangeHookHeadingStyle?.('white_banner')}
                      style={{
                        background: hookHeadingStyle === 'white_banner' ? 'rgba(255, 255, 255, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                        border: hookHeadingStyle === 'white_banner' ? '1px solid #ffffff' : '1px solid rgba(255, 255, 255, 0.1)',
                        borderRadius: 6,
                        padding: '8px 10px',
                        color: hookHeadingStyle === 'white_banner' ? '#ffffff' : '#cbd5e1',
                        fontSize: 11,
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
                        padding: '8px 10px',
                        color: hookHeadingStyle === 'top_clean' ? '#38bdf8' : '#cbd5e1',
                        fontSize: 11,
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
                {hookHeadingEnabled && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Custom Headline Text:</span>
                      <span style={{ fontSize: 10, color: '#38bdf8' }}>or double-tap Box 3 on preview</span>
                    </div>
                    <input
                      type="text"
                      id="custom-hook-heading-input"
                      value={hookHeadingText || ''}
                      onChange={(e) => onChangeHookHeadingText?.(e.target.value)}
                      placeholder="e.g. IShowSpeed can't believe this happened 💀"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        fontSize: 12,
                        background: 'rgba(0, 0, 0, 0.4)',
                        border: '1px solid rgba(6, 182, 212, 0.4)',
                        borderRadius: 6,
                        color: '#f8fafc',
                        outline: 'none',
                        fontFamily: 'inherit',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Navigation buttons */}
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setActiveWorkflowTab('area')}
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.06)',
                    color: '#94a3b8',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  ← Area Setup
                </button>
                <button
                  type="button"
                  onClick={() => setActiveWorkflowTab('captions')}
                  style={{
                    flex: 1.5,
                    padding: '10px 14px',
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, #06b6d4, #f59e0b)',
                    color: '#fff',
                    fontSize: 12,
                    fontWeight: 700,
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 4px 14px rgba(6, 182, 212, 0.3)',
                  }}
                >
                  Next: Captions Setup →
                </button>
              </div>
            </div>
          </>
        )}

        {/* ── WORKFLOW TAB 3: Captions & Placement (Large 9:16 Preview + Compact Scrollable Caption Options Side-by-Side) ── */}
        {activeWorkflowTab === 'captions' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}>
            {/* Top / Main Section: Large 9:16 Live Preview (Left) + Compact Scrollable Caption Selector (Right) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(300px, 340px) 1fr',
                gap: 20,
                alignItems: 'start',
                width: '100%',
              }}
            >
              {/* Left: 9:16 preview container for subtitle placement (Enlarged for clear typography & animation visibility) */}
              <div
                style={{
                  background: '#070810',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: 14,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
                }}
              >
                <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#fcd34d', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span>📱</span>
                    <span>9:16 Live Preview</span>
                  </span>
                  <span style={{ fontSize: 10, color: isPlaying ? '#10b981' : '#94a3b8', fontWeight: 600, background: isPlaying ? 'rgba(16, 185, 129, 0.15)' : 'rgba(255, 255, 255, 0.05)', padding: '2px 8px', borderRadius: 4 }}>
                    {isPlaying ? '● Live 60fps' : 'Drag Subtitles'}
                  </span>
                </div>

                <div
                  id="step3-large-live-preview-container"
                  style={{
                    width: 265,
                    minHeight: 471,
                    borderRadius: 10,
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)',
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
                    hookHeadingEnabled={false}
                    hookHeadingStyle={hookHeadingStyle}
                    hookHeadingRect={hookHeadingRect}
                    hookHeadingText={hookHeadingText}
                    youtubeVideoId={effectiveVideoId}
                    showPresets={false}
                    showReset={false}
                    onFacecamOutputRectChange={(rect, preset) => {
                      onChangePlacement(preset || 'custom', rect);
                    }}
                    onGameplayRoiChange={handleUpdateGameplayRoi}
                    onChangeHookHeadingRect={handleUpdateHookHeadingRect}
                    onChangeHookHeadingText={onChangeHookHeadingText}
                  >
                    <LiveCaptionPreviewOverlay
                      captionEnabled={true}
                      captionStyle={activeCaptionStyle}
                      captionRect={activeCaptionRect}
                      onChangeCaptionRect={handleSelectCaptionRect}
                      disabled={false}
                    />
                  </GamingCompositeCanvas>
                </div>

                {/* Pan slider */}
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <label style={{ fontSize: 10.5, color: '#34d399', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span>🎮 Gameplay Framing (Pan)</span>
                    </label>
                    <span style={{ fontSize: 9.5, color: '#64748b', fontFamily: 'monospace' }}>
                      X: {Math.round(previewGameplayRoi.x * 100)}%
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                    <button
                      type="button"
                      onClick={() => handleUpdateGameplayRoi({ ...previewGameplayRoi, x: 0 })}
                      style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: 5, padding: '3px 6px', color: '#6ee7b7', fontSize: 9.5, fontWeight: 600, cursor: 'pointer', textAlign: 'center' }}
                    >
                      ◄ Left
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const centerX = Math.max(0, (1 - previewGameplayRoi.width) / 2);
                        handleUpdateGameplayRoi({ ...previewGameplayRoi, x: centerX });
                      }}
                      style={{ background: 'rgba(16, 185, 129, 0.16)', border: '1px solid rgba(16, 185, 129, 0.5)', borderRadius: 5, padding: '3px 6px', color: '#34d399', fontSize: 9.5, fontWeight: 700, cursor: 'pointer', textAlign: 'center' }}
                    >
                      ⬍ Center
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const rightX = Math.max(0, 1 - previewGameplayRoi.width);
                        handleUpdateGameplayRoi({ ...previewGameplayRoi, x: rightX });
                      }}
                      style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: 5, padding: '3px 6px', color: '#6ee7b7', fontSize: 9.5, fontWeight: 600, cursor: 'pointer', textAlign: 'center' }}
                    >
                      Right ►
                    </button>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max={Math.max(1, Math.round(Math.max(0, 1 - previewGameplayRoi.width) * 1000))}
                    value={Math.round(previewGameplayRoi.x * 1000)}
                    onChange={(e) => {
                      const nextX = Number(e.target.value) / 1000;
                      handleUpdateGameplayRoi({ ...previewGameplayRoi, x: nextX });
                    }}
                    aria-label="Gameplay horizontal framing position"
                    style={{ width: '100%', accentColor: '#10b981', cursor: 'ew-resize', height: 4 }}
                  />
                </div>
              </div>

              {/* Right: Caption Options at the side of 9:16 Live Preview (Compact & Scrollable) */}
              <div
                id="step3-caption-selector-scroll-container"
                style={{
                  background: 'rgba(15, 23, 42, 0.55)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  width: '100%',
                  maxHeight: 520,
                  overflowY: 'auto',
                  scrollbarWidth: 'thin',
                  scrollbarColor: 'rgba(99, 102, 241, 0.45) rgba(15, 23, 42, 0.2)',
                }}
              >
                <CaptionPreviewSelector
                  value={activeCaptionStyle}
                  onChange={handleSelectCaptionStyle}
                  label="Caption Style Preset"
                  description="Choose from kinetic ASS and studio presets with real-time typography animation. The active animation renders directly on the large 9:16 phone preview on the left."
                  badge="Live Animated"
                  columns={2}
                  compact={true}
                />
              </div>
            </div>

            {/* Bottom: Instructions, Selected Style Badge, & Action Navigation Controls */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 16,
                padding: '14px 18px',
                borderRadius: 12,
                background: 'rgba(245, 158, 11, 0.06)',
                border: '1px solid rgba(245, 158, 11, 0.22)',
                width: '100%',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12, color: '#fcd34d', lineHeight: 1.4 }}>
                  💡 <strong>Step 3: Subtitle Placement & Style:</strong> Drag the amber caption box directly on the 9:16 vertical preview on the left to adjust subtitle height.
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Active Preset:</span>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: '#fcd34d', background: 'rgba(245, 158, 11, 0.18)', padding: '2px 8px', borderRadius: 6, border: '1px solid rgba(245, 158, 11, 0.35)' }}>
                    {formatCaptionStyleName(activeCaptionStyle)}
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setActiveWorkflowTab('hook')}
                  style={{
                    padding: '9px 16px',
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.06)',
                    color: '#94a3b8',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  ← Back to Hook Placement
                </button>

                {onStartMonitoring && (
                  <button
                    type="button"
                    onClick={onStartMonitoring}
                    disabled={!canStart || isStarting}
                    style={{
                      background: canStart
                        ? 'linear-gradient(135deg, #10b981 0%, #6366f1 100%)'
                        : 'rgba(255, 255, 255, 0.08)',
                      border: 'none',
                      borderRadius: 8,
                      padding: '10px 20px',
                      color: '#fff',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: canStart && !isStarting ? 'pointer' : 'not-allowed',
                      opacity: canStart && !isStarting ? 1 : 0.45,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      boxShadow: canStart ? '0 4px 16px rgba(16, 185, 129, 0.35)' : 'none',
                      transition: 'all 0.2s',
                    }}
                  >
                    {isStarting ? (
                      <>⏳ Starting Pipeline...</>
                    ) : (
                      <>{startLabel || '⚡ Start Clipping Now'}</>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
