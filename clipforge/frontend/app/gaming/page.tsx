'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import GamingSelectionModal, { GamingProcessingConfig } from '@/components/gaming/GamingSelectionModal';
import GamingProfileSettingsModal, {
  GamingProfileSettings,
  DEFAULT_GAMING_PROFILE_SETTINGS,
  getClipStyleDisplay,
} from '@/components/gaming/GamingProfileSettingsModal';
import LiveGamingRegionSelector from '@/components/livestream/LiveGamingRegionSelector';
import {
  submitYouTubeUrl,
  uploadVideoFile,
  extractYouTubeVideoId,
  listClips,
  getYoutubeChannels,
  getJob,
  getActiveJobs,
  cancelJob,
  downloadClipUrl,
  getClipStreamUrl,
  resolveProfile,
  getChannelVideos,
  processChannelVideo,
  updateChannel,
  type Clip,
  type Job,
} from '@/lib/api';
import {
  getDefaultGameplayRoi,
  getDefaultFacecamRoi,
  getDefaultFacecamOutputRect,
  NormalizedRect,
  FacecamPreset,
  FacecamShape,
} from '@/lib/gamingCoordinates';

export interface GamingChannelProfile {
  id: string;
  name: string;
  sourceType: 'url' | 'file';
  url?: string;
  fileName?: string;
  avatarUrl?: string;
  totalClipsCount: number;
  status: 'idle' | 'processing' | 'ready' | 'error';
  progress?: number;
  currentStep?: string;
  jobId?: string;
  videoId?: string;
  channelId?: string;
  youtubeChannelId?: string;
  auto_clip?: boolean;
  gameplayRoi: NormalizedRect;
  facecamRoi: NormalizedRect;
  facecamPlacement: FacecamPreset | 'custom';
  facecamOutputRect: NormalizedRect;
  hookHeadingEnabled?: boolean;
  hookHeadingStyle?: 'white_banner' | 'top_clean' | 'none';
  hookHeadingRect?: NormalizedRect;
  hookHeadingText?: string;
  settings: GamingProfileSettings;
}

const GAMING_PROFILES_STORAGE_KEY = 'cf_gaming_profiles_v1';

/**
 * Resolves a high-resolution candidate thumbnail URL for YouTube videos.
 * Upgrades hqdefault.jpg / mqdefault.jpg to maxresdefault.jpg.
 */
function getHighResThumbnailUrl(url?: string | null): string {
  if (!url) return '';
  if (url.includes('maxresdefault.jpg')) return url;
  const m = url.match(/(?:img\.youtube\.com|i\.ytimg\.com)\/vi\/([a-zA-Z0-9_-]{11})/);
  if (m && m[1]) {
    return `https://img.youtube.com/vi/${m[1]}/maxresdefault.jpg`;
  }
  return url;
}

/**
 * Handles graceful error cascading: maxresdefault -> sddefault -> hqdefault
 */
function handleThumbnailImgError(e: React.SyntheticEvent<HTMLImageElement, Event>) {
  const target = e.currentTarget;
  const src = target.src;
  if (src.includes('maxresdefault.jpg')) {
    target.src = src.replace('maxresdefault.jpg', 'sddefault.jpg');
  } else if (src.includes('sddefault.jpg')) {
    target.src = src.replace('sddefault.jpg', 'hqdefault.jpg');
  }
}

/**
 * Handles YouTube's 120x90 dummy placeholder (returned with HTTP 200 when maxres is absent)
 */
function handleThumbnailImgLoad(e: React.SyntheticEvent<HTMLImageElement, Event>) {
  const target = e.currentTarget;
  if (target.naturalWidth > 0 && target.naturalWidth <= 120 && target.naturalHeight <= 90) {
    const src = target.src;
    if (src.includes('maxresdefault.jpg')) {
      target.src = src.replace('maxresdefault.jpg', 'sddefault.jpg');
    } else if (src.includes('sddefault.jpg')) {
      target.src = src.replace('sddefault.jpg', 'hqdefault.jpg');
    }
  }
}

function formatDurationSeconds(sec?: number | null): string {
  if (!sec || isNaN(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export default function GamingStudioPage() {
  const router = useRouter();

  // Ingestion state
  const [ingestMode, setIngestMode] = useState<'url' | 'upload'>('url');
  const [url, setUrl] = useState('');
  const [activeUrl, setActiveUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Channels Profiles Dock & Active Profile state
  const [profiles, setProfiles] = useState<GamingChannelProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [activeProfileViewOpen, setActiveProfileViewOpen] = useState(false);
  const [isRailExpanded, setIsRailExpanded] = useState(false);
  const [hoveredProfileKey, setHoveredProfileKey] = useState<string | null>(null);

  // Modals state
  const [isProfileSettingsModalOpen, setIsProfileSettingsModalOpen] = useState(false);
  const [isAdjustFramingModalOpen, setIsAdjustFramingModalOpen] = useState(false);
  const [previewClip, setPreviewClip] = useState<Clip | null>(null);
  const [previewVideoError, setPreviewVideoError] = useState(false);
  const [isDirectSelectionModalOpen, setIsDirectSelectionModalOpen] = useState(false);
  const [editClip, setEditClip] = useState<Clip | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editHeadline, setEditHeadline] = useState('');

  // Onboarding sequential flow state
  const [isGamingOnboarding, setIsGamingOnboarding] = useState(false);
  const isGamingOnboardingRef = useRef(false);

  // Channel Video Catalog & 24/7 Monitoring state
  const [catalogVideos, setCatalogVideos] = useState<any[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogSort, setCatalogSort] = useState<'latest' | 'most_viewed'>('latest');
  const [catalogPageSize, setCatalogPageSize] = useState<number>(6);
  const [catalogPage, setCatalogPage] = useState<number>(1);
  const [catalogHasMore, setCatalogHasMore] = useState<boolean>(false);
  const [processingVideoId, setProcessingVideoId] = useState<string | null>(null);
  const isSlicingDispatchRef = useRef(false);
  const [activeJobs, setActiveJobs] = useState<Job[]>([]);
  const previousActiveJobIdsRef = useRef<Set<string>>(new Set());

  // Framing modal state
  const [framingVideo, setFramingVideo] = useState<any | null>(null);
  const [adjustGameplayRoi, setAdjustGameplayRoi] = useState<NormalizedRect>(getDefaultGameplayRoi());
  const [adjustFacecamRoi, setAdjustFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [adjustFacecamPlacement, setAdjustFacecamPlacement] = useState<FacecamPreset | 'custom'>('top-right');
  const [adjustFacecamOutputRect, setAdjustFacecamOutputRect] = useState<NormalizedRect>(
    getDefaultFacecamOutputRect('top-right')
  );
  const [adjustFacecamShape, setAdjustFacecamShape] = useState<FacecamShape>('squircle');
  const [adjustHookHeadingEnabled, setAdjustHookHeadingEnabled] = useState<boolean>(true);
  const [adjustHookHeadingStyle, setAdjustHookHeadingStyle] = useState<'white_banner' | 'top_clean' | 'none'>('white_banner');
  const [adjustHookHeadingRect, setAdjustHookHeadingRect] = useState<NormalizedRect>({
    x: 0.1,
    y: 0.04,
    width: 0.8,
    height: 0.08,
  });
  const [adjustHookHeadingText, setAdjustHookHeadingText] = useState<string>('');
  const [adjustCaptionStyle, setAdjustCaptionStyle] = useState<string>('hormozi');
  const [adjustCaptionRect, setAdjustCaptionRect] = useState<NormalizedRect>({
    x: 0.1,
    y: 0.70,
    width: 0.8,
    height: 0.12,
  });
  const [isSavingFraming, setIsSavingFraming] = useState(false);
  const [framingSaveSuccess, setFramingSaveSuccess] = useState(false);

  // Profile clips state
  const [profileClips, setProfileClips] = useState<Clip[]>([]);
  const [isLoadingClips, setIsLoadingClips] = useState(false);

  // Active profile memo
  const selectedProfile = useMemo(() => {
    if (!activeProfileId) return profiles[0] || null;
    return profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;
  }, [profiles, activeProfileId]);

  // Load profiles from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(GAMING_PROFILES_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setProfiles(parsed);
          setActiveProfileId(parsed[0].id);
          setActiveProfileViewOpen(true);
        }
      }
    } catch {
      // Local storage unreadable, fallback to clean state
    }
  }, []);

  // Save profiles to localStorage when updated
  const persistProfiles = (updatedProfiles: GamingChannelProfile[]) => {
    setProfiles(updatedProfiles);
    try {
      localStorage.setItem(GAMING_PROFILES_STORAGE_KEY, JSON.stringify(updatedProfiles));
    } catch {
      // Best-effort storage
    }
  };

  // Sync framing modal state when opening
  useEffect(() => {
    if (selectedProfile && isAdjustFramingModalOpen && !framingVideo) {
      setAdjustGameplayRoi(selectedProfile.gameplayRoi || getDefaultGameplayRoi());
      setAdjustFacecamRoi(selectedProfile.facecamRoi || getDefaultFacecamRoi());
      setAdjustFacecamPlacement(selectedProfile.facecamPlacement || 'top-right');
      setAdjustFacecamOutputRect(
        selectedProfile.facecamOutputRect || getDefaultFacecamOutputRect('top-right')
      );
      setAdjustFacecamShape(selectedProfile.settings?.facecamShape || 'squircle');
      setAdjustHookHeadingEnabled(
        selectedProfile.hookHeadingEnabled !== undefined ? selectedProfile.hookHeadingEnabled : true
      );
      setAdjustHookHeadingStyle(selectedProfile.hookHeadingStyle || 'white_banner');
      setAdjustHookHeadingRect(
        selectedProfile.hookHeadingRect || { x: 0.1, y: 0.04, width: 0.8, height: 0.08 }
      );
      setAdjustHookHeadingText(selectedProfile.hookHeadingText || '');
      setFramingSaveSuccess(false);
    }
  }, [selectedProfile, isAdjustFramingModalOpen, framingVideo]);

  // Fetch clips for selected profile
  useEffect(() => {
    if (!selectedProfile) {
      setProfileClips([]);
      return;
    }

    const profYtId = selectedProfile.url ? extractYouTubeVideoId(selectedProfile.url) : null;
    const channelFilter = selectedProfile.channelId || selectedProfile.youtubeChannelId;
    const videoFilter = selectedProfile.videoId || profYtId;

    // Strict profile isolation: if a profile has no associated channelId or videoId,
    // it has 0 generated clips. NEVER fetch all global clips without filters!
    if (!channelFilter && !videoFilter) {
      setProfileClips([]);
      setIsLoadingClips(false);
      return;
    }

    setIsLoadingClips(true);
    listClips({
      ...(channelFilter ? { channel_id: channelFilter } : {}),
      ...(videoFilter ? { video_id: videoFilter } : {}),
    })
      .then((clips) => {
        if (Array.isArray(clips)) {
          // Strict defensive barrier: keep clips that belong to this profile
          const scopedClips = clips.filter((c) => {
            if (channelFilter && (c.channel_id === channelFilter || (c as any).youtube_channel_id === channelFilter)) return true;
            if (selectedProfile.youtubeChannelId && ((c as any).youtube_channel_id === selectedProfile.youtubeChannelId || c.channel_id === selectedProfile.youtubeChannelId)) return true;
            if (selectedProfile.channelId && (c.channel_id === selectedProfile.channelId || (c as any).youtube_channel_id === selectedProfile.channelId)) return true;
            if (videoFilter && (c.video_id === videoFilter || (c as any).youtube_id === videoFilter)) return true;
            if (
              selectedProfile.name &&
              c.source_channel_name &&
              c.source_channel_name.trim().toLowerCase() === selectedProfile.name.trim().toLowerCase()
            ) {
              return true;
            }
            const clipYtId = (c as any).youtube_id || (c.source_url ? extractYouTubeVideoId(c.source_url) : null);
            if (profYtId && clipYtId && profYtId === clipYtId) return true;
            if (
              catalogVideos.some((v) => {
                const vYtId = v.id || (v.url ? extractYouTubeVideoId(v.url) : null);
                if (clipYtId && vYtId && clipYtId === vYtId) return true;
                if (v.id === c.video_id || (v as any).video_id === c.video_id || (c as any).youtube_id === v.id) return true;
                if (c.source_title && v.title && c.source_title.trim().toLowerCase() === v.title.trim().toLowerCase()) return true;
                return false;
              })
            ) {
              return true;
            }
            return false;
          });
          setProfileClips(scopedClips);
          if (scopedClips.length !== selectedProfile.totalClipsCount) {
            const updated = profiles.map((p) =>
              p.id === selectedProfile.id ? { ...p, totalClipsCount: scopedClips.length } : p
            );
            persistProfiles(updated);
          }
        } else {
          setProfileClips([]);
        }
      })
      .catch(() => {
        setProfileClips([]);
      })
      .finally(() => {
        setIsLoadingClips(false);
      });
  }, [selectedProfile?.id, selectedProfile?.channelId, selectedProfile?.youtubeChannelId, selectedProfile?.videoId, catalogVideos]);

  // Poll job status if profile is actively processing
  useEffect(() => {
    if (!selectedProfile?.jobId || selectedProfile.status !== 'processing') return;

    const interval = setInterval(async () => {
      try {
        const job = await getJob(selectedProfile.jobId!);
        if (job) {
          const isDone = job.status === 'completed' || job.status === 'ready';
          const isFailed = job.status === 'failed' || job.status === 'error';

          if (isDone || isFailed || job.progress !== selectedProfile.progress) {
            const updated = profiles.map((p) => {
              if (p.id === selectedProfile.id) {
                return {
                  ...p,
                  status: isDone ? ('ready' as const) : isFailed ? ('error' as const) : ('processing' as const),
                  progress: job.progress || 0,
                  currentStep: job.current_step || undefined,
                  videoId: job.video_id || p.videoId,
                };
              }
              return p;
            });
            persistProfiles(updated);
          }

          if (isDone && job.video_id) {
            const freshClips = await listClips({ video_id: job.video_id });
            if (Array.isArray(freshClips)) {
              setProfileClips(freshClips);
            }
          }
        }
      } catch {
        // Polling retry
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [selectedProfile?.jobId, selectedProfile?.status]);

  // Load channel catalog and resolve channel ID
  const loadChannelAndVideos = async (
    prof: GamingChannelProfile,
    sort = catalogSort,
    page = catalogPage,
    pageSize = catalogPageSize
  ) => {
    if (!prof || prof.sourceType !== 'url' || !prof.url) return;
    try {
      setIsLoadingCatalog(true);
      setCatalogError('');

      let chId = prof.channelId;
      let isMonitored = prof.auto_clip;

      if (!chId) {
        const res = await resolveProfile(prof.url);
        if (res && res.channel) {
          chId = res.channel.id;
          isMonitored = res.channel.auto_clip;
          const updated = profiles.map((p) =>
            p.id === prof.id
              ? { ...p, channelId: chId, auto_clip: isMonitored, youtubeChannelId: res.channel.youtube_channel_id }
              : p
          );
          setProfiles(updated);
          persistProfiles(updated);
        }
      }

      if (chId) {
        const safePageSize = Math.min(Math.max(Number(pageSize) || 6, 4), 8);
        let vidRes: any = null;
        let lastErr: any = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            vidRes = await getChannelVideos(chId, page, safePageSize, sort, 50);
            if (vidRes && Array.isArray(vidRes.items)) {
              setCatalogVideos(vidRes.items);
              setCatalogHasMore(Boolean(vidRes.has_more));
              return;
            }
            break;
          } catch (vidErr: any) {
            lastErr = vidErr;
            // If channel was not found (404), re-resolve via profile URL and retry
            if (vidErr.message?.includes('404') || vidErr.message?.includes('not found') || vidErr.status === 404) {
              try {
                const res = await resolveProfile(prof.url);
                if (res && res.channel) {
                  const newChId = res.channel.id;
                  const newMon = res.channel.auto_clip;
                  const updated = profiles.map((p) =>
                    p.id === prof.id
                      ? { ...p, channelId: newChId, auto_clip: newMon, youtubeChannelId: res.channel.youtube_channel_id }
                      : p
                  );
                  setProfiles(updated);
                  persistProfiles(updated);
                  const retryVid = await getChannelVideos(newChId, page, safePageSize, sort, 50);
                  if (retryVid && Array.isArray(retryVid.items)) {
                    setCatalogVideos(retryVid.items);
                    setCatalogHasMore(Boolean(retryVid.has_more));
                    return;
                  }
                }
              } catch (reResolveErr) {
                console.error('Failed to re-resolve channel after 404:', reResolveErr);
              }
              break;
            }

            // On transient proxy/network hiccup (500 or timeout), backoff briefly and retry once
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 600));
              continue;
            }
          }
        }
        if (lastErr) {
          throw lastErr;
        }
      }
    } catch (err: any) {
      console.error('Failed to load channel catalog:', err);
      setCatalogError(err.message || 'Failed to load channel videos');
    } finally {
      setIsLoadingCatalog(false);
    }
  };

  useEffect(() => {
    if (selectedProfile && selectedProfile.sourceType === 'url') {
      loadChannelAndVideos(selectedProfile, catalogSort, catalogPage, catalogPageSize);
    } else {
      setCatalogVideos([]);
    }
  }, [selectedProfile?.id, selectedProfile?.channelId, selectedProfile?.url, catalogSort, catalogPage, catalogPageSize]);

  // Refresh active pipeline jobs from backend
  const refreshActiveJobs = React.useCallback(async () => {
    try {
      const jobs = await getActiveJobs();
      if (Array.isArray(jobs)) {
        setActiveJobs(jobs);

        const currentIds = new Set(jobs.map((j) => j.id));
        const prevIds = previousActiveJobIdsRef.current;
        let hasCompleted = false;

        if (prevIds.size > 0) {
          for (const pid of prevIds) {
            if (!currentIds.has(pid)) {
              hasCompleted = true;
              break;
            }
          }
        }
        previousActiveJobIdsRef.current = currentIds;
        return { jobs, hasCompleted };
      }
    } catch {
      // Non-blocking transient network glitch
    }
    return { jobs: [], hasCompleted: false };
  }, []);

  // One-click job cancellation
  const handleCancelJob = async (jobId: string) => {
    const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm('Are you sure you want to cancel this processing job?')
      : true;
    if (!confirmed) return;

    try {
      await cancelJob(jobId);
      await refreshActiveJobs();

      if (selectedProfile) {
        if (selectedProfile.jobId === jobId) {
          const updated = profiles.map((p) =>
            p.id === selectedProfile.id
              ? { ...p, status: 'ready' as const, currentStep: 'Cancelled' }
              : p
          );
          setProfiles(updated);
          persistProfiles(updated);
        }
        if (selectedProfile.channelId) {
          const vidRes = await getChannelVideos(selectedProfile.channelId, catalogPage, catalogPageSize, catalogSort, 50);
          if (vidRes && Array.isArray(vidRes.items)) {
            setCatalogVideos(vidRes.items);
            setCatalogHasMore(Boolean(vidRes.has_more));
          }
        }
      }
    } catch (err: any) {
      console.error('Failed to cancel job:', err);
      alert(err.message || 'Failed to cancel job');
    }
  };

  // Dynamic polling for live active Celery jobs (2.5s active, 7s idle)
  useEffect(() => {
    let isMounted = true;
    let timer: NodeJS.Timeout | null = null;

    const poll = async () => {
      const { jobs, hasCompleted } = await refreshActiveJobs();
      if (!isMounted) return;

      // When a running job completes, automatically refresh catalog videos and clips
      if (hasCompleted && selectedProfile) {
        if (selectedProfile.channelId) {
          getChannelVideos(selectedProfile.channelId, catalogPage, catalogPageSize, catalogSort, 50)
            .then((vidRes) => {
              if (isMounted && vidRes && Array.isArray(vidRes.items)) {
                setCatalogVideos(vidRes.items);
                setCatalogHasMore(Boolean(vidRes.has_more));
              }
            })
            .catch(() => {});
        }
        if (selectedProfile.id) {
          listClips({
            channel_id: selectedProfile.channelId,
            youtube_channel_id: selectedProfile.youtubeChannelId,
            video_id: selectedProfile.videoId,
          })
            .then((freshClips) => {
              if (isMounted && Array.isArray(freshClips)) {
                setProfileClips(freshClips);
                const updated = profiles.map((p) =>
                  p.id === selectedProfile.id ? { ...p, totalClipsCount: freshClips.length } : p
                );
                setProfiles(updated);
                persistProfiles(updated);
              }
            })
            .catch(() => {});
        }
      }

      // Fast polling (2.5s) if any job is active or dispatching; idle polling (7s) otherwise
      const hasActive = (jobs && jobs.length > 0) || Boolean(processingVideoId) || selectedProfile?.status === 'processing';
      const delay = hasActive ? 2500 : 7000;
      timer = setTimeout(poll, delay);
    };

    poll();

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
    };
  }, [
    refreshActiveJobs,
    processingVideoId,
    selectedProfile?.id,
    selectedProfile?.channelId,
    selectedProfile?.youtubeChannelId,
    selectedProfile?.videoId,
    selectedProfile?.status,
    catalogPage,
    catalogPageSize,
    catalogSort,
  ]);

  // Resolve live active job for selected channel/profile
  const profileActiveJob = useMemo(() => {
    if (!selectedProfile) return null;
    return activeJobs.find((j) => {
      if (selectedProfile.jobId && j.id === selectedProfile.jobId) return true;
      const jChanId = (j as any).channel_id || j.config?.channel_id || j.config?.channelId;
      if (selectedProfile.channelId && jChanId === selectedProfile.channelId) return true;
      if (selectedProfile.sourceType === 'url' && selectedProfile.url) {
        const profYtId = extractYouTubeVideoId(selectedProfile.url);
        if (profYtId && j.source_url && extractYouTubeVideoId(j.source_url) === profYtId) return true;
        if (j.source_url && j.source_url === selectedProfile.url) return true;
      }
      if (selectedProfile.sourceType === 'file' && selectedProfile.fileName && j.source_title === selectedProfile.fileName) return true;
      if (catalogVideos.some((v) => v.id === j.video_id || (j.source_url && extractYouTubeVideoId(j.source_url) === v.id) || (v.job_id && v.job_id === j.id))) {
        return true;
      }
      return false;
    });
  }, [selectedProfile, activeJobs, catalogVideos]);

  const isProfileProcessing = Boolean(
    profileActiveJob &&
      !['completed', 'completed_with_failures', 'failed', 'failure', 'cancelled', 'canceled', 'cancelling', 'canceling', 'error', 'revoked'].includes(
        String(profileActiveJob.status || '').trim().toLowerCase()
      )
  );

  const currentStepDisplay = profileActiveJob?.current_step || null;

  const currentProgressDisplay = profileActiveJob?.progress ?? 0;

  // Self-heal stale localStorage profile status when no active background Celery task exists
  useEffect(() => {
    if (selectedProfile && selectedProfile.status === 'processing' && !isProfileProcessing) {
      const updated = profiles.map((p) =>
        p.id === selectedProfile.id ? { ...p, status: 'ready' as const, currentStep: undefined, progress: 0 } : p
      );
      setProfiles(updated);
      persistProfiles(updated);
    }
  }, [selectedProfile?.id, selectedProfile?.status, isProfileProcessing]);

  const handleToggleMonitoring = async () => {
    if (!selectedProfile?.channelId) return;
    const nextVal = !selectedProfile.auto_clip;
    const updated = profiles.map((p) =>
      p.id === selectedProfile.id ? { ...p, auto_clip: nextVal } : p
    );
    setProfiles(updated);
    persistProfiles(updated);

    try {
      await updateChannel(selectedProfile.channelId, { auto_clip: nextVal, is_active: nextVal });
    } catch (err) {
      console.error('Failed to toggle monitoring:', err);
      const reverted = profiles.map((p) =>
        p.id === selectedProfile.id ? { ...p, auto_clip: !nextVal } : p
      );
      setProfiles(reverted);
      persistProfiles(reverted);
    }
  };

  const handleOpenVideoFraming = (video: any) => {
    setFramingVideo(video);
    if (selectedProfile) {
      setAdjustGameplayRoi(selectedProfile.gameplayRoi || getDefaultGameplayRoi());
      setAdjustFacecamRoi(selectedProfile.facecamRoi || getDefaultFacecamRoi());
      setAdjustFacecamPlacement(selectedProfile.facecamPlacement || 'top-right');
      setAdjustFacecamOutputRect(
        selectedProfile.facecamOutputRect || getDefaultFacecamOutputRect('top-right')
      );
      setAdjustFacecamShape(selectedProfile.settings?.facecamShape || 'squircle');
      setAdjustHookHeadingEnabled(
        selectedProfile.hookHeadingEnabled !== undefined ? selectedProfile.hookHeadingEnabled : true
      );
      setAdjustHookHeadingStyle(selectedProfile.hookHeadingStyle || 'white_banner');
      setAdjustHookHeadingRect(
        selectedProfile.hookHeadingRect || { x: 0.1, y: 0.04, width: 0.8, height: 0.08 }
      );
      setAdjustHookHeadingText(selectedProfile.hookHeadingText || '');
      setAdjustCaptionStyle(selectedProfile.settings?.stylePreset || 'hormozi');
      setAdjustCaptionRect((selectedProfile as any).captionRect || { x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
    } else {
      setAdjustGameplayRoi(getDefaultGameplayRoi());
      setAdjustFacecamRoi(getDefaultFacecamRoi());
      setAdjustFacecamPlacement('top-right');
      setAdjustFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
      setAdjustFacecamShape('squircle');
      setAdjustHookHeadingEnabled(true);
      setAdjustHookHeadingStyle('white_banner');
      setAdjustHookHeadingRect({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
      setAdjustHookHeadingText('');
      setAdjustCaptionStyle('hormozi');
      setAdjustCaptionRect({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
    }
    setFramingSaveSuccess(false);
    setIsAdjustFramingModalOpen(true);
  };

  const getCustomFramingOverrides = () => ({
    category: 'gaming',
    video_layout: 'gaming',
    facecam_detection: adjustFacecamShape || adjustFacecamPlacement || 'squircle',
    gameplay_framing: 'dual_region',
    hook_heading_enabled: adjustHookHeadingEnabled ?? true,
    hook_heading_style: adjustHookHeadingStyle || 'white_banner',
    hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
    gameplay_roi: adjustGameplayRoi,
    facecam_roi: adjustFacecamRoi,
    facecam_placement: adjustFacecamPlacement,
    facecam_output_rect: adjustFacecamOutputRect,
    facecam_shape: adjustFacecamShape || 'squircle',
    hook_heading_rect: adjustHookHeadingRect,
    caption_style: adjustCaptionStyle,
    caption_rect: adjustCaptionRect,
    caption_burn_in: false,
    category_config: {
      gameplay_roi: adjustGameplayRoi,
      facecam_roi: adjustFacecamRoi,
      facecam_placement: adjustFacecamPlacement,
      facecam_output_rect: adjustFacecamOutputRect,
      facecam_shape: adjustFacecamShape || 'squircle',
      hook_heading_enabled: adjustHookHeadingEnabled ?? true,
      hook_heading_style: adjustHookHeadingStyle || 'white_banner',
      hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
      hook_heading_rect: adjustHookHeadingRect,
      caption_style: adjustCaptionStyle,
      caption_rect: adjustCaptionRect,
      caption_burn_in: false,
    },
  });

  const handleProcessCatalogVideo = async (video: any, customOverrides?: any) => {
    if (!selectedProfile?.channelId || isSlicingDispatchRef.current || processingVideoId) return;
    isSlicingDispatchRef.current = true;
    setProcessingVideoId(video.id);

    try {
      const videoUrl = video.url || `https://www.youtube.com/watch?v=${video.id}`;
      const stylePreset = selectedProfile.settings?.stylePreset || 'hormozi';
      const targetDuration = selectedProfile.settings?.targetDuration === 'auto' ? null : (selectedProfile.settings?.targetDuration || 49);
      const durationMode = selectedProfile.settings?.targetDuration === 'auto' ? 'adaptive' : 'fixed';
      const clipsCount = selectedProfile.settings?.targetClipsCount ?? 3;
      const destinationChannelIds = selectedProfile.settings?.destinationIds || [];

      const overrides: any = customOverrides ? {
        ...customOverrides,
        facecam_output_rect: customOverrides.facecam_output_rect ?? customOverrides.category_config?.facecam_output_rect ?? selectedProfile.facecamOutputRect,
        facecam_placement: customOverrides.facecam_placement ?? customOverrides.category_config?.facecam_placement ?? selectedProfile.facecamPlacement,
        gameplay_roi: customOverrides.gameplay_roi ?? customOverrides.category_config?.gameplay_roi ?? selectedProfile.gameplayRoi,
        facecam_roi: customOverrides.facecam_roi ?? customOverrides.category_config?.facecam_roi ?? selectedProfile.facecamRoi,
        facecam_shape: customOverrides.facecam_shape ?? customOverrides.category_config?.facecam_shape ?? selectedProfile.settings?.facecamShape ?? 'squircle',
        hook_heading_rect: customOverrides.hook_heading_rect ?? customOverrides.category_config?.hook_heading_rect ?? selectedProfile.hookHeadingRect,
        caption_style: customOverrides.caption_style ?? customOverrides.category_config?.caption_style ?? adjustCaptionStyle,
        caption_rect: customOverrides.caption_rect ?? customOverrides.category_config?.caption_rect ?? adjustCaptionRect,
        caption_burn_in: false,
        style_preset: customOverrides.style_preset ?? stylePreset,
        target_duration: customOverrides.target_duration !== undefined ? customOverrides.target_duration : targetDuration,
        duration_mode: customOverrides.duration_mode ?? durationMode,
        clips_count: customOverrides.clips_count !== undefined ? customOverrides.clips_count : clipsCount,
        destination_channel_ids: customOverrides.destination_channel_ids ?? destinationChannelIds,
        category_config: {
          ...(customOverrides.category_config || {}),
          gameplay_roi: customOverrides.category_config?.gameplay_roi ?? customOverrides.gameplay_roi ?? selectedProfile.gameplayRoi,
          facecam_roi: customOverrides.category_config?.facecam_roi ?? customOverrides.facecam_roi ?? selectedProfile.facecamRoi,
          facecam_placement: customOverrides.category_config?.facecam_placement ?? customOverrides.facecam_placement ?? selectedProfile.facecamPlacement,
          facecam_output_rect: customOverrides.category_config?.facecam_output_rect ?? customOverrides.facecam_output_rect ?? selectedProfile.facecamOutputRect,
          facecam_shape: customOverrides.category_config?.facecam_shape ?? customOverrides.facecam_shape ?? selectedProfile.settings?.facecamShape ?? 'squircle',
          hook_heading_rect: customOverrides.category_config?.hook_heading_rect ?? customOverrides.hook_heading_rect ?? selectedProfile.hookHeadingRect,
          caption_style: customOverrides.category_config?.caption_style ?? customOverrides.caption_style ?? adjustCaptionStyle,
          caption_rect: customOverrides.category_config?.caption_rect ?? customOverrides.caption_rect ?? adjustCaptionRect,
          caption_burn_in: false,
          style_preset: customOverrides.category_config?.style_preset ?? stylePreset,
          target_duration: customOverrides.category_config?.target_duration !== undefined ? customOverrides.category_config.target_duration : targetDuration,
          duration_mode: customOverrides.category_config?.duration_mode ?? durationMode,
          clips_count: customOverrides.category_config?.clips_count !== undefined ? customOverrides.category_config.clips_count : clipsCount,
          destination_channel_ids: customOverrides.category_config?.destination_channel_ids ?? destinationChannelIds,
        },
      } : {
        category: 'gaming',
        video_layout: 'gaming',
        facecam_detection: selectedProfile.settings?.facecamShape || selectedProfile.facecamPlacement || 'squircle',
        gameplay_framing: 'dual_region',
        hook_heading_enabled: selectedProfile.hookHeadingEnabled ?? true,
        hook_heading_style: selectedProfile.hookHeadingStyle || 'white_banner',
        hook_heading_text: selectedProfile.hookHeadingText || 'EPIC MOMENT',
        gameplay_roi: selectedProfile.gameplayRoi,
        facecam_roi: selectedProfile.facecamRoi,
        facecam_placement: selectedProfile.facecamPlacement,
        facecam_output_rect: selectedProfile.facecamOutputRect,
        facecam_shape: selectedProfile.settings?.facecamShape || 'squircle',
        hook_heading_rect: selectedProfile.hookHeadingRect,
        caption_style: adjustCaptionStyle,
        caption_rect: adjustCaptionRect,
        caption_burn_in: false,
        style_preset: stylePreset,
        target_duration: targetDuration,
        duration_mode: durationMode,
        clips_count: clipsCount,
        destination_channel_ids: destinationChannelIds,
        category_config: {
          gameplay_roi: selectedProfile.gameplayRoi,
          facecam_roi: selectedProfile.facecamRoi,
          facecam_placement: selectedProfile.facecamPlacement,
          facecam_output_rect: selectedProfile.facecamOutputRect,
          facecam_shape: selectedProfile.settings?.facecamShape || 'squircle',
          hook_heading_enabled: selectedProfile.hookHeadingEnabled ?? true,
          hook_heading_style: selectedProfile.hookHeadingStyle || 'white_banner',
          hook_heading_text: selectedProfile.hookHeadingText || 'EPIC MOMENT',
          hook_heading_rect: selectedProfile.hookHeadingRect,
          caption_style: adjustCaptionStyle,
          caption_rect: adjustCaptionRect,
          caption_burn_in: false,
          style_preset: stylePreset,
          target_duration: targetDuration,
          duration_mode: durationMode,
          clips_count: clipsCount,
          destination_channel_ids: destinationChannelIds,
        },
      };

      await processChannelVideo(
        selectedProfile.channelId,
        {
          video_id: video.id,
          video_title: video.title,
          video_url: videoUrl,
        },
        overrides
      );

      // Immediately sync active Celery jobs
      await refreshActiveJobs();

      // Refresh catalog videos
      const vidRes = await getChannelVideos(selectedProfile.channelId, catalogPage, catalogPageSize, catalogSort, 50);
      if (vidRes && Array.isArray(vidRes.items)) {
        setCatalogVideos(vidRes.items);
        setCatalogHasMore(Boolean(vidRes.has_more));
      }
    } catch (err: any) {
      console.error('Failed to process catalog video:', err);
      alert(err.message || 'Failed to dispatch video processing');
    } finally {
      isSlicingDispatchRef.current = false;
      setProcessingVideoId(null);
    }
  };

  // Helper to resolve video / channel name from YouTube URL
  const resolveYouTubeMetadata = async (ytId: string): Promise<string> => {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ytId}&format=json`;
      const res = await fetch(oembedUrl);
      if (res.ok) {
        const data = await res.json();
        if (data.author_name) return data.author_name;
        if (data.title) return data.title;
      }
    } catch {
      // Network failure, fallback
    }
    return `Gaming Channel (${ytId.slice(0, 6)})`;
  };

  // Launch URL ingestion and create/select profile
  const handleLaunchUrl = async () => {
    setError('');
    const target = url.trim() || activeUrl;
    if (!target) {
      setError('Please enter a YouTube video link');
      return;
    }
    const ytId = extractYouTubeVideoId(target);
    if (!ytId) {
      setError('Invalid YouTube link. Please enter a valid YouTube video link');
      return;
    }

    setSelectedFile(null);
    setActiveUrl(target);

    // Resolve channel metadata upfront
    let chId: string | undefined;
    let ytChId: string | undefined;
    let channelTitle = await resolveYouTubeMetadata(ytId);
    let channelAvatar = `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg`;
    try {
      const res = await resolveProfile(target);
      if (res && res.channel) {
        chId = res.channel.id;
        ytChId = res.channel.youtube_channel_id;
        if (res.channel.channel_name && res.channel.channel_name !== 'Unknown Channel') {
          channelTitle = res.channel.channel_name;
        }
        if (res.channel.thumbnail_url) {
          channelAvatar = res.channel.thumbnail_url;
        }
      }
    } catch (e) {
      console.warn('Failed to resolve channel upfront:', e);
    }

    // Check if profile already exists for this video
    const existing = profiles.find((p) => p.url && extractYouTubeVideoId(p.url) === ytId);
    if (existing) {
      if ((!existing.channelId || !existing.youtubeChannelId) && (chId || ytChId)) {
        existing.channelId = existing.channelId || chId;
        existing.youtubeChannelId = existing.youtubeChannelId || ytChId;
        persistProfiles(profiles);
      }
      setActiveProfileId(existing.id);
      setActiveProfileViewOpen(true);
      return;
    }

    // Create new profile
    const newProfile: GamingChannelProfile = {
      id: `yt_${ytId}`,
      channelId: chId,
      youtubeChannelId: ytChId,
      name: channelTitle,
      sourceType: 'url',
      url: target,
      avatarUrl: channelAvatar,
      totalClipsCount: 0,
      status: 'ready',
      gameplayRoi: getDefaultGameplayRoi(),
      facecamRoi: getDefaultFacecamRoi(),
      facecamPlacement: 'top-right',
      facecamOutputRect: getDefaultFacecamOutputRect('top-right'),
      hookHeadingEnabled: true,
      hookHeadingStyle: 'white_banner',
      hookHeadingRect: { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
      settings: { ...DEFAULT_GAMING_PROFILE_SETTINGS },
    };

    const nextProfiles = [newProfile, ...profiles.filter((p) => p.id !== newProfile.id)];
    persistProfiles(nextProfiles);
    setActiveProfileId(newProfile.id);
    setActiveProfileViewOpen(true);
    // Start onboarding flow: open Profile Settings first
    isGamingOnboardingRef.current = true;
    setIsGamingOnboarding(true);
    setIsProfileSettingsModalOpen(true);
  };

  // Launch File ingestion and create profile
  const handleFileSelection = (file: File) => {
    if (!file.name.match(/\.(mp4|mov|avi|mkv|webm)$/i)) {
      setError('Unsupported format. Please select an MP4, MOV, AVI, MKV, or WebM video file');
      return;
    }
    setError('');
    setSelectedFile(file);
    setUrl('');
    setActiveUrl('');

    const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
    const newProfile: GamingChannelProfile = {
      id: `file_${Date.now()}`,
      name: cleanTitle || 'Local Gaming Video',
      sourceType: 'file',
      fileName: file.name,
      totalClipsCount: 0,
      status: 'ready',
      gameplayRoi: getDefaultGameplayRoi(),
      facecamRoi: getDefaultFacecamRoi(),
      facecamPlacement: 'top-right',
      facecamOutputRect: getDefaultFacecamOutputRect('top-right'),
      hookHeadingEnabled: true,
      hookHeadingStyle: 'white_banner',
      hookHeadingRect: { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
      settings: { ...DEFAULT_GAMING_PROFILE_SETTINGS },
    };

    const nextProfiles = [newProfile, ...profiles];
    persistProfiles(nextProfiles);
    setActiveProfileId(newProfile.id);
    setActiveProfileViewOpen(true);
    // Start onboarding flow: open Profile Settings first
    isGamingOnboardingRef.current = true;
    setIsGamingOnboarding(true);
    setIsProfileSettingsModalOpen(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelection(file);
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileSelection(file);
  };

  // One-click profile deletion
  const handleDeleteProfile = (profileId: string) => {
    const remaining = profiles.filter((p) => p.id !== profileId);
    persistProfiles(remaining);

    if (activeProfileId === profileId) {
      if (remaining.length > 0) {
        setActiveProfileId(remaining[0].id);
        setActiveProfileViewOpen(true);
      } else {
        setActiveProfileId(null);
        setActiveProfileViewOpen(false);
      }
    }
  };

  // Select channel profile from dock
  const handleSelectChannelProfile = (p: GamingChannelProfile) => {
    setActiveProfileId(p.id);
    setActiveProfileViewOpen(true);
    setProfileClips([]);
    setIsLoadingClips(true);
    if (p.url) {
      setActiveUrl(p.url);
      setUrl(p.url);
    }
  };

  // New ingestion button (+ Add)
  const handleNewIngestionClick = () => {
    setActiveProfileViewOpen(false);
    setUrl('');
    setActiveUrl('');
    setSelectedFile(null);
    setProfileClips([]);
  };

  // Save adjusted framing ROIs
  const handleSaveFraming = async () => {
    if (!selectedProfile) return;
    setIsSavingFraming(true);

    const updatedProfile: GamingChannelProfile = {
      ...selectedProfile,
      gameplayRoi: adjustGameplayRoi,
      facecamRoi: adjustFacecamRoi,
      facecamPlacement: adjustFacecamPlacement,
      facecamOutputRect: adjustFacecamOutputRect,
      hookHeadingEnabled: adjustHookHeadingEnabled,
      hookHeadingStyle: adjustHookHeadingStyle,
      hookHeadingRect: adjustHookHeadingRect,
      hookHeadingText: adjustHookHeadingText || undefined,
      settings: {
        ...selectedProfile.settings,
        facecamShape: adjustFacecamShape,
      },
      ...({
        captionStyle: adjustCaptionStyle,
        captionRect: adjustCaptionRect,
      } as any),
    };

    const updated = profiles.map((p) => {
      if (p.id === selectedProfile.id) {
        return updatedProfile;
      }
      return p;
    });

    persistProfiles(updated);
    setFramingSaveSuccess(true);
    setIsSavingFraming(false);

    if (selectedProfile.channelId) {
      updateChannel(selectedProfile.channelId, {
        processing_profile: {
          category: 'gaming',
          video_layout: 'gaming',
          facecam_detection: adjustFacecamShape || adjustFacecamPlacement || 'squircle',
          gameplay_framing: 'dual_region',
          facecam_output_rect: adjustFacecamOutputRect,
          facecam_placement: adjustFacecamPlacement,
          gameplay_roi: adjustGameplayRoi,
          facecam_roi: adjustFacecamRoi,
          facecam_shape: adjustFacecamShape || 'squircle',
          hook_heading_enabled: adjustHookHeadingEnabled ?? true,
          hook_heading_style: adjustHookHeadingStyle || 'white_banner',
          hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
          hook_heading_rect: adjustHookHeadingRect,
          caption_style: adjustCaptionStyle,
          caption_rect: adjustCaptionRect,
          caption_burn_in: false,
          category_config: {
            gameplay_roi: adjustGameplayRoi,
            facecam_roi: adjustFacecamRoi,
            facecam_placement: adjustFacecamPlacement,
            facecam_output_rect: adjustFacecamOutputRect,
            facecam_shape: adjustFacecamShape || 'squircle',
            hook_heading_enabled: adjustHookHeadingEnabled ?? true,
            hook_heading_style: adjustHookHeadingStyle || 'white_banner',
            hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
            hook_heading_rect: adjustHookHeadingRect,
            caption_style: adjustCaptionStyle,
            caption_rect: adjustCaptionRect,
            caption_burn_in: false,
          },
        },
      }).catch((err) => console.warn('Failed to sync framing to backend channel:', err));
    }

    if (framingVideo) {
      const targetVideo = framingVideo;
      const overrides = getCustomFramingOverrides();
      setIsAdjustFramingModalOpen(false);
      setFramingVideo(null);
      await handleProcessCatalogVideo(targetVideo, overrides);
      return;
    }

    if (isGamingOnboardingRef.current) {
      // Onboarding: auto-start processing after framing saved
      isGamingOnboardingRef.current = false;
      setIsGamingOnboarding(false);
      setIsAdjustFramingModalOpen(false);
      handleGenerateShorts(updatedProfile);
    } else {
      setTimeout(() => {
        setIsAdjustFramingModalOpen(false);
      }, 500);
    }
  };

  // Dedicated handler for the "⚡ Start Clipping Now" button in LiveGamingRegionSelector
  const handleStartClippingNow = () => {
    if (!selectedProfile) return;

    if (framingVideo) {
      const targetVideo = framingVideo;
      const overrides = getCustomFramingOverrides();
      setIsAdjustFramingModalOpen(false);
      setFramingVideo(null);
      void handleProcessCatalogVideo(targetVideo, overrides);
      return;
    }

    setIsSavingFraming(true);

    const updatedProfile: GamingChannelProfile = {
      ...selectedProfile,
      gameplayRoi: adjustGameplayRoi,
      facecamRoi: adjustFacecamRoi,
      facecamPlacement: adjustFacecamPlacement,
      facecamOutputRect: adjustFacecamOutputRect,
      hookHeadingEnabled: adjustHookHeadingEnabled,
      hookHeadingStyle: adjustHookHeadingStyle,
      hookHeadingRect: adjustHookHeadingRect,
      hookHeadingText: adjustHookHeadingText || undefined,
      settings: {
        ...selectedProfile.settings,
        facecamShape: adjustFacecamShape,
      },
      ...({
        captionStyle: adjustCaptionStyle,
        captionRect: adjustCaptionRect,
      } as any),
    };

    const updated = profiles.map((p) => (p.id === selectedProfile.id ? updatedProfile : p));
    persistProfiles(updated);
    setFramingSaveSuccess(true);
    setIsSavingFraming(false);

    if (selectedProfile.channelId) {
      updateChannel(selectedProfile.channelId, {
        processing_profile: {
          category: 'gaming',
          video_layout: 'gaming',
          facecam_detection: adjustFacecamShape || adjustFacecamPlacement || 'squircle',
          gameplay_framing: 'dual_region',
          facecam_output_rect: adjustFacecamOutputRect,
          facecam_placement: adjustFacecamPlacement,
          gameplay_roi: adjustGameplayRoi,
          facecam_roi: adjustFacecamRoi,
          facecam_shape: adjustFacecamShape || 'squircle',
          hook_heading_enabled: adjustHookHeadingEnabled ?? true,
          hook_heading_style: adjustHookHeadingStyle || 'white_banner',
          hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
          hook_heading_rect: adjustHookHeadingRect,
          caption_style: adjustCaptionStyle,
          caption_rect: adjustCaptionRect,
          caption_burn_in: false,
          category_config: {
            gameplay_roi: adjustGameplayRoi,
            facecam_roi: adjustFacecamRoi,
            facecam_placement: adjustFacecamPlacement,
            facecam_output_rect: adjustFacecamOutputRect,
            facecam_shape: adjustFacecamShape || 'squircle',
            hook_heading_enabled: adjustHookHeadingEnabled ?? true,
            hook_heading_style: adjustHookHeadingStyle || 'white_banner',
            hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
            hook_heading_rect: adjustHookHeadingRect,
            caption_style: adjustCaptionStyle,
            caption_rect: adjustCaptionRect,
            caption_burn_in: false,
          },
        },
      }).catch((err) => console.warn('Failed to sync framing to backend channel:', err));
    }

    isGamingOnboardingRef.current = false;
    setIsGamingOnboarding(false);
    setIsAdjustFramingModalOpen(false);
    handleGenerateShorts(updatedProfile);
  };

  // Save profile settings
  const handleSaveProfileSettings = (newSettings: GamingProfileSettings) => {
    if (!selectedProfile) return;

    const updated = profiles.map((p) => {
      if (p.id === selectedProfile.id) {
        return {
          ...p,
          settings: newSettings,
        };
      }
      return p;
    });

    persistProfiles(updated);
    setIsProfileSettingsModalOpen(false);

    if (selectedProfile.channelId) {
      updateChannel(selectedProfile.channelId, {
        processing_profile: {
          category: 'gaming',
          video_layout: 'gaming',
          style_preset: newSettings.stylePreset,
          target_duration: newSettings.targetDuration === 'auto' ? null : (newSettings.targetDuration || 49),
          duration_mode: newSettings.targetDuration === 'auto' ? 'adaptive' : 'fixed',
          clips_count: newSettings.targetClipsCount ?? 3,
          destination_channel_ids: newSettings.destinationIds || [],
          facecam_shape: newSettings.facecamShape,
        },
      }).catch((err) => console.warn('Failed to sync profile settings to backend channel:', err));
    }

    if (isGamingOnboardingRef.current) {
      // Onboarding: chain to framing modal (Popup #2)
      setFramingVideo(null);
      setIsAdjustFramingModalOpen(true);
    }
  };

  // Generate Shorts for active profile
  const handleGenerateShorts = async (overrideProfile?: GamingChannelProfile | React.MouseEvent) => {
    const targetProfile = (overrideProfile && 'id' in overrideProfile) ? overrideProfile : selectedProfile;
    if (!targetProfile) return;
    setIsSubmitting(true);
    setError('');

    try {
      const layoutConfig: any = {
        mode: 'gaming' as const,
        gameplay_roi: targetProfile.gameplayRoi,
        facecam_roi: targetProfile.facecamRoi,
        facecam_placement: targetProfile.facecamPlacement,
        facecam_output_rect: targetProfile.facecamOutputRect,
        facecam_shape: targetProfile.settings?.facecamShape || 'circle',
        ambient_blur: true,
        gameplay_framing: 'ambient_blur',
        hook_heading_enabled: targetProfile.hookHeadingEnabled !== false,
        hook_heading_style: targetProfile.hookHeadingStyle || 'white_banner',
        hook_heading_rect: targetProfile.hookHeadingRect,
        hook_heading_text: targetProfile.hookHeadingText || undefined,
        canvas_width: 1080,
        canvas_height: 1920,
      };

      let res: any;
      if (targetProfile.sourceType === 'file' && selectedFile) {
        res = await uploadVideoFile(selectedFile, {
          clipsCount: targetProfile.settings?.targetClipsCount ?? null,
          targetDuration: targetProfile.settings?.targetDuration ?? 'auto',
          clipMode: targetProfile.settings?.generationStrategy === 'equal_split' ? 'equal_split' : 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: layoutConfig,
          destinationIds: targetProfile.settings?.destinationIds,
        });
      } else if (targetProfile.url) {
        res = await submitYouTubeUrl(targetProfile.url, {
          clipsCount: targetProfile.settings?.targetClipsCount ?? null,
          targetDuration: targetProfile.settings?.targetDuration ?? 'auto',
          clipMode: targetProfile.settings?.generationStrategy === 'equal_split' ? 'equal_split' : 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: layoutConfig,
          destinationIds: targetProfile.settings?.destinationIds,
        });
      } else {
        throw new Error('No valid video source found for this profile');
      }

      if (res && res.job_id) {
        const updated = profiles.map((p) =>
          p.id === targetProfile.id
            ? { ...p, jobId: res.job_id, status: 'processing' as const, progress: 10, currentStep: 'Queued' }
            : p
        );
        persistProfiles(updated);
      } else {
        setError(res?.detail || 'Failed to start gaming video processing');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to dispatch gaming video processing');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Inline modal confirm handler
  const handleConfirm = async (config: GamingProcessingConfig) => {
    setIsSubmitting(true);
    setError('');
    try {
      let res: any;
      if (config.sourceType === 'file' && config.file) {
        res = await uploadVideoFile(config.file, {
          clipsCount: config.clipsCount ?? null,
          targetDuration: config.targetDuration ?? 'auto',
          clipMode: config.clipMode || 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: config.gamingLayout,
          destinationIds: config.destinationIds,
        });
      } else if (config.url) {
        res = await submitYouTubeUrl(config.url, {
          clipsCount: config.clipsCount ?? null,
          targetDuration: config.targetDuration ?? 'auto',
          clipMode: config.clipMode || 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: config.gamingLayout,
          destinationIds: config.destinationIds,
        });
      } else {
        throw new Error('No valid source provided');
      }

      if (res && res.job_id) {
        if (selectedProfile) {
          const updated = profiles.map((p) =>
            p.id === selectedProfile.id
              ? { ...p, jobId: res.job_id, status: 'processing' as const, progress: 10, currentStep: 'Queued' }
              : p
          );
          persistProfiles(updated);
        }
        router.push('/');
      } else {
        setError(res?.detail || 'Failed to start gaming video processing');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to submit gaming video');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEditClip = (clip: Clip) => {
    setEditClip(clip);
    setEditTitle(clip.title || '');
    setEditHeadline((clip as any).hook_headline || '');
  };

  return (
    <div className="min-h-screen py-8 px-4 sm:px-8 max-w-[1440px] mx-auto flex flex-col gap-6">
      {/* ══════════════════════════════════════════════════════
          2-COLUMN RESPONSIVE LAYOUT (PROFILES DOCK + STUDIO)
          Anchored 88px 1fr base grid with floating 260px 1fr overlay flyout (0px layout shift)
      ══════════════════════════════════════════════════════ */}
      <div
        suppressHydrationWarning
        style={{
          display: 'grid',
          gridTemplateColumns: profiles.length > 0 ? '88px 1fr' : '1fr',
          gap: 18,
          alignItems: 'start',
        }}
      >
        {/* ── LEFT COLUMN: Channels Profiles Dock (Sidebar Rail) ── */}
        {profiles.length > 0 && (
          <div style={{ position: 'relative', width: 88, minWidth: 88 }}>
            <aside
              onMouseEnter={() => setIsRailExpanded(true)}
              onMouseLeave={() => setIsRailExpanded(false)}
              style={{
                background: 'rgba(18, 22, 38, 0.95)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                borderRadius: 20,
                padding: isRailExpanded ? '16px 14px' : '16px 10px',
                backdropFilter: 'blur(20px)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                position: 'sticky',
                top: 24,
                width: isRailExpanded ? 260 : 88,
                maxHeight: 'calc(100vh - 48px)',
                overflowY: 'auto',
                overflowX: 'hidden',
                transition: 'width 0.22s cubic-bezier(0.4, 0, 0.2, 1), padding 0.22s ease, box-shadow 0.22s ease',
                boxShadow: isRailExpanded ? '0 16px 48px rgba(0, 0, 0, 0.75)' : '0 8px 32px rgba(0, 0, 0, 0.36)',
                zIndex: 50,
              }}
            >
            {/* Dock Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: isRailExpanded ? 'space-between' : 'center',
                paddingBottom: 8,
                borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
              }}
            >
              {isRailExpanded ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: '#10b981',
                        boxShadow: '0 0 10px #10b981',
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                      Channels ({profiles.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleNewIngestionClick}
                    title="Add another channel / video"
                    style={{
                      background: 'rgba(79, 70, 229, 0.2)',
                      border: '1px solid rgba(79, 70, 229, 0.4)',
                      borderRadius: 6,
                      padding: '3px 8px',
                      color: '#c7d2fe',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    + Add
                  </button>
                </>
              ) : (
                <div
                  title={`${profiles.length} Channel Profile(s)`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: 'rgba(79, 70, 229, 0.15)',
                    color: '#a5b4fc',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  {profiles.length}
                </div>
              )}
            </div>

            {/* List of Circular Channel Profiles */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {profiles.map((p) => {
                const isSelected = selectedProfile?.id === p.id && activeProfileViewOpen;
                const isHovered = hoveredProfileKey === p.id;
                const isProcessing =
                  p.status === 'processing' ||
                  activeJobs.some((j) => {
                    if (p.jobId && j.id === p.jobId) return true;
                    const jChan = (j as any).channel_id || j.config?.channel_id || j.config?.channelId;
                    if (p.channelId && jChan === p.channelId) return true;
                    if (p.sourceType === 'url' && p.url) {
                      const pYt = extractYouTubeVideoId(p.url);
                      if (pYt && j.source_url && extractYouTubeVideoId(j.source_url) === pYt) return true;
                    }
                    return false;
                  });

                return (
                  <div
                    key={p.id}
                    onClick={() => handleSelectChannelProfile(p)}
                    onMouseEnter={() => setHoveredProfileKey(p.id)}
                    onMouseLeave={() => setHoveredProfileKey(null)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: isRailExpanded ? '8px 10px' : '4px 0',
                      borderRadius: 14,
                      cursor: 'pointer',
                      transition: 'all 0.2s ease',
                      position: 'relative',
                      background: isSelected
                        ? 'rgba(79, 70, 229, 0.18)'
                        : isHovered
                        ? 'rgba(255, 255, 255, 0.05)'
                        : 'transparent',
                    }}
                  >
                    {/* Active Indicator Bar on Far Left */}
                    <div
                      style={{
                        position: 'absolute',
                        left: isRailExpanded ? -14 : -10,
                        width: 4,
                        height: isSelected ? 36 : isHovered ? 20 : 0,
                        borderRadius: '0 4px 4px 0',
                        background: isSelected ? '#4f46e5' : '#94a3b8',
                        transition: 'all 0.2s ease',
                        boxShadow: isSelected ? '0 0 10px #4f46e5' : 'none',
                      }}
                    />

                    {/* Circular Channel Avatar */}
                    <div
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: '50%',
                        flexShrink: 0,
                        position: 'relative',
                        margin: isRailExpanded ? '0' : '0 auto',
                        border: isSelected
                          ? '2.5px solid #4f46e5'
                          : isProcessing
                          ? '2px solid rgba(16, 185, 129, 0.7)'
                          : '2px solid rgba(255, 255, 255, 0.12)',
                        boxShadow: isSelected
                          ? '0 0 16px rgba(79, 70, 229, 0.5)'
                          : isProcessing
                          ? '0 0 10px rgba(16, 185, 129, 0.25)'
                          : 'none',
                        transition: 'all 0.2s ease',
                        overflow: 'visible',
                      }}
                    >
                      {p.avatarUrl ? (
                        <img
                          src={getHighResThumbnailUrl(p.avatarUrl)}
                          alt={p.name}
                          onError={handleThumbnailImgError}
                          onLoad={handleThumbnailImgLoad}
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: '50%',
                            objectFit: 'cover',
                            display: 'block',
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 16,
                            fontWeight: 700,
                            color: '#fff',
                          }}
                        >
                          {p.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      {/* Active / Ready Pulsing Indicator */}
                      {(isProcessing || p.status === 'ready') && (
                        <span
                          title={isProcessing ? 'Processing Shorts' : 'Ready'}
                          style={{
                            position: 'absolute',
                            bottom: 0,
                            right: 0,
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: isProcessing ? '#fbbf24' : '#10b981',
                            border: '2.5px solid #0f172a',
                            boxShadow: isProcessing ? '0 0 8px #fbbf24' : '0 0 8px #10b981',
                            display: 'block',
                          }}
                        />
                      )}
                    </div>

                    {/* Name Beside It (When sidebar rail is expanded) */}
                    {isRailExpanded && (
                      <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 700,
                            color: isSelected ? '#c7d2fe' : '#f8fafc',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {p.name}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: isProcessing ? '#fbbf24' : '#64748b',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            marginTop: 2,
                          }}
                        >
                          <span>{isProcessing ? '● Active' : '● Ready'}</span>
                          <span>•</span>
                          <span>{p.totalClipsCount} clips</span>
                        </div>
                      </div>
                    )}

                    {/* Delete / Remove Profile Button (One-click deletion −) */}
                    {isRailExpanded ? (
                      <button
                        type="button"
                        id={`delete-profile-${p.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteProfile(p.id);
                        }}
                        title={`Remove ${p.name} profile (-)`}
                        aria-label={`Remove ${p.name} profile`}
                        style={{
                          background: 'rgba(239, 68, 68, 0.15)',
                          border: '1px solid rgba(239, 68, 68, 0.35)',
                          borderRadius: '50%',
                          width: 24,
                          height: 24,
                          color: '#f87171',
                          fontSize: 16,
                          fontWeight: 700,
                          lineHeight: 1,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          flexShrink: 0,
                          transition: 'all 0.15s ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(239, 68, 68, 0.4)';
                          e.currentTarget.style.color = '#ffffff';
                          e.currentTarget.style.borderColor = '#ef4444';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)';
                          e.currentTarget.style.color = '#f87171';
                          e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.35)';
                        }}
                      >
                        −
                      </button>
                    ) : (
                      /* When sidebar rail is collapsed, show remove icon on hover */
                      isHovered && (
                        <button
                          type="button"
                          id={`delete-profile-mini-${p.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProfile(p.id);
                          }}
                          title={`Remove ${p.name} profile (-)`}
                          aria-label={`Remove ${p.name} profile`}
                          style={{
                            position: 'absolute',
                            top: 2,
                            right: 4,
                            background: 'rgba(239, 68, 68, 0.9)',
                            border: '1px solid #ef4444',
                            borderRadius: '50%',
                            width: 20,
                            height: 20,
                            color: '#ffffff',
                            fontSize: 14,
                            fontWeight: 700,
                            lineHeight: 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            zIndex: 10,
                          }}
                        >
                          −
                        </button>
                      )
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom Add Channel Button */}
            <div style={{ marginTop: 'auto', paddingTop: 8, borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
              {isRailExpanded ? (
                <button
                  type="button"
                  onClick={handleNewIngestionClick}
                  style={{
                    width: '100%',
                    background: 'rgba(255, 255, 255, 0.04)',
                    border: '1px dashed rgba(255, 255, 255, 0.15)',
                    borderRadius: 12,
                    padding: '8px 12px',
                    color: '#94a3b8',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    transition: 'all 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(79, 70, 229, 0.15)';
                    e.currentTarget.style.borderColor = 'rgba(79, 70, 229, 0.4)';
                    e.currentTarget.style.color = '#c7d2fe';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                    e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.15)';
                    e.currentTarget.style.color = '#94a3b8';
                  }}
                >
                  <span>+</span>
                  <span>Add Channel / Video</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleNewIngestionClick}
                  title="Add another channel / video"
                  style={{
                    width: 44,
                    height: 44,
                    margin: '0 auto',
                    borderRadius: '50%',
                    background: 'rgba(255, 255, 255, 0.04)',
                    border: '1px dashed rgba(255, 255, 255, 0.15)',
                    color: '#94a3b8',
                    fontSize: 18,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  +
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

        {/* ── RIGHT COLUMN: Studio Dashboard or Ingestion View ── */}
        <div className="flex flex-col gap-6 min-w-0">
          {/* ══════════════════════════════════════════════════════
              HEADER + SOURCE INGESTION (VIEW B)
          ══════════════════════════════════════════════════════ */}
          <div className="animate-fade-up">
            <div
              className="rounded-2xl p-6 sm:p-8 flex flex-col gap-6"
              style={{
                background: 'linear-gradient(135deg, #0f1017 0%, #0d0e14 100%)',
                border: '1px solid rgba(255,255,255,0.06)',
                boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
              }}
            >
              {/* Studio identity */}
              <div className="flex items-start justify-between gap-6 flex-wrap">
                <div className="flex items-center gap-4">
                  <div
                    className="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl shrink-0"
                    style={{
                      background: 'linear-gradient(135deg, rgba(79,70,229,0.2) 0%, rgba(16,185,129,0.1) 100%)',
                      border: '1px solid rgba(79,70,229,0.2)',
                      boxShadow: '0 8px 24px rgba(79,70,229,0.2)',
                    }}
                  >
                    🎮
                  </div>
                  <div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                        Dual-Region Gaming Studio
                      </h1>
                      <span
                        className="text-xs font-bold px-3 py-1 rounded-full"
                        style={{
                          background: 'rgba(16,185,129,0.1)',
                          color: '#10b981',
                          border: '1px solid rgba(16,185,129,0.2)',
                        }}
                      >
                        9:16 Shorts
                      </span>
                    </div>
                    <p className="text-sm mt-1" style={{ color: '#475569' }}>
                      Frame high-energy gameplay and facecam overlays into vertical shorts.
                    </p>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold shrink-0 self-start"
                  style={{
                    background: 'rgba(16,185,129,0.06)',
                    border: '1px solid rgba(16,185,129,0.15)',
                    color: '#10b981',
                  }}
                >
                  <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: '#10b981' }} />
                  Clean Gameplay Focus · Verified Codec Parity
                </div>
              </div>

              {/* Minimalist Ingestion bar (when in ingestion view or when no profile is active) */}
              {(!activeProfileViewOpen || !selectedProfile) && (
                <div
                  className="flex flex-col gap-5 pt-6"
                  style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}
                >
                  {/* Source type selector */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        background: 'rgba(10, 11, 16, 0.85)',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        borderRadius: 14,
                        padding: 4,
                        gap: 4,
                      }}
                    >
                      <button
                        id="gaming-tab-url-btn"
                        type="button"
                        onClick={() => {
                          setIngestMode('url');
                          setError('');
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          height: 40,
                          padding: '0 20px',
                          borderRadius: 10,
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: 'pointer',
                          transition: 'all 0.2s ease',
                          border: 'none',
                          background: ingestMode === 'url' ? 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)' : 'transparent',
                          color: ingestMode === 'url' ? '#ffffff' : '#94a3b8',
                          boxShadow: ingestMode === 'url' ? '0 2px 10px rgba(79, 70, 229, 0.4)' : 'none',
                        }}
                        onMouseEnter={(e) => {
                          if (ingestMode !== 'url') e.currentTarget.style.color = '#f8fafc';
                        }}
                        onMouseLeave={(e) => {
                          if (ingestMode !== 'url') e.currentTarget.style.color = '#94a3b8';
                        }}
                      >
                        <span style={{ fontSize: 14 }}>🔗</span>
                        <span>YouTube URL</span>
                      </button>
                      <button
                        id="gaming-tab-upload-btn"
                        type="button"
                        onClick={() => {
                          setIngestMode('upload');
                          setError('');
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          height: 40,
                          padding: '0 20px',
                          borderRadius: 10,
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: 'pointer',
                          transition: 'all 0.2s ease',
                          border: 'none',
                          background: ingestMode === 'upload' ? 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)' : 'transparent',
                          color: ingestMode === 'upload' ? '#ffffff' : '#94a3b8',
                          boxShadow: ingestMode === 'upload' ? '0 2px 10px rgba(79, 70, 229, 0.4)' : 'none',
                        }}
                        onMouseEnter={(e) => {
                          if (ingestMode !== 'upload') e.currentTarget.style.color = '#f8fafc';
                        }}
                        onMouseLeave={(e) => {
                          if (ingestMode !== 'upload') e.currentTarget.style.color = '#94a3b8';
                        }}
                      >
                        <span style={{ fontSize: 14 }}>📁</span>
                        <span>Upload Local Video</span>
                      </button>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#64748b' }}>
                      <span>Mode:</span>
                      <span style={{ color: '#cbd5e1', fontWeight: 600 }}>
                        {ingestMode === 'url' ? 'Paste YouTube Channel or Video' : 'Direct MP4/MOV Upload'}
                      </span>
                    </div>
                  </div>

                  {/* Input area */}
                  {ingestMode === 'url' ? (
                    <div>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                        <div className="relative flex-1">
                          <div className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none">
                            <span style={{ color: '#ef4444', fontSize: '16px' }}>▶</span>
                          </div>
                          <input
                            id="gaming-youtube-url-input"
                            className="w-full h-14 text-sm font-medium rounded-2xl focus:outline-none transition-all"
                            style={{
                              background: '#0a0b10',
                              border: '1px solid rgba(255,255,255,0.08)',
                              color: '#e2e8f0',
                              paddingLeft: '52px',
                              paddingRight: '16px',
                            }}
                            placeholder="Paste YouTube video link (e.g., https://www.youtube.com/watch?v=...)"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleLaunchUrl();
                            }}
                            onFocus={(e) => {
                              e.currentTarget.style.borderColor = 'rgba(79,70,229,0.5)';
                            }}
                            onBlur={(e) => {
                              e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)';
                            }}
                          />
                        </div>
                        <button
                          id="open-gaming-studio-url-btn"
                          type="button"
                          onClick={handleLaunchUrl}
                          className="flex items-center justify-center gap-2 h-14 px-7 rounded-2xl text-sm font-extrabold transition-all active:scale-[0.98] whitespace-nowrap shrink-0"
                          style={{
                            background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
                            color: '#fff',
                            boxShadow: '0 4px 20px rgba(79,70,229,0.5)',
                            minWidth: '144px',
                          }}
                        >
                          <span>⚡</span>
                          <span>Load Video</span>
                        </button>
                      </div>

                      {/* Quick suggestions */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b' }}>Quick examples:</span>
                        {['https://www.youtube.com/@Simpzyy', 'https://www.youtube.com/@Shroud', 'https://www.youtube.com/@Tfue'].map((sampleUrl) => {
                          const label = sampleUrl.split('/').pop() || sampleUrl;
                          return (
                            <button
                              key={sampleUrl}
                              type="button"
                              onClick={() => {
                                setUrl(sampleUrl);
                                setError('');
                              }}
                              style={{
                                background: 'rgba(255, 255, 255, 0.04)',
                                border: '1px solid rgba(255, 255, 255, 0.09)',
                                borderRadius: 8,
                                padding: '3px 10px',
                                fontSize: 11.5,
                                fontWeight: 600,
                                color: '#a5b4fc',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div
                      id="gaming-file-dropzone"
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={handleFileDrop}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full cursor-pointer rounded-2xl transition-all"
                      style={{
                        minHeight: '100px',
                        padding: '20px 24px',
                        border: dragOver ? '2px solid #4f46e5' : '2px dashed rgba(255,255,255,0.1)',
                        background: dragOver ? 'rgba(79,70,229,0.08)' : 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '16px',
                      }}
                    >
                      <div className="flex items-center gap-4">
                        <div
                          className="w-12 h-12 rounded-xl flex items-center justify-center text-xl shrink-0"
                          style={{
                            background: 'rgba(79,70,229,0.1)',
                            border: '1px solid rgba(79,70,229,0.2)',
                            color: '#818cf8',
                          }}
                        >
                          📁
                        </div>
                        <div>
                          <div className="text-sm font-bold" style={{ color: '#e2e8f0' }}>
                            {selectedFile ? `Selected: ${selectedFile.name}` : 'Click or drop video file here'}
                          </div>
                          <p className="text-xs mt-1" style={{ color: '#374151' }}>
                            Supports MP4, MOV, MKV, AVI, WebM (Max 2GB)
                          </p>
                        </div>
                      </div>
                      <span
                        className="shrink-0 px-5 py-2.5 rounded-xl text-sm font-bold transition-all"
                        style={{
                          background: '#161820',
                          border: '1px solid rgba(255,255,255,0.08)',
                          color: '#94a3b8',
                        }}
                      >
                        Browse
                      </span>
                      <input
                        ref={fileInputRef}
                        id="gaming-file-input"
                        type="file"
                        accept=".mp4,.mov,.avi,.mkv,.webm"
                        style={{ display: 'none' }}
                        onChange={handleFileChange}
                      />
                    </div>
                  )}

                  {/* Error banner */}
                  {error && (
                    <div
                      id="gaming-error-banner"
                      className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold"
                      style={{
                        background: 'rgba(239,68,68,0.08)',
                        border: '1px solid rgba(239,68,68,0.2)',
                        color: '#f87171',
                      }}
                    >
                      <span>⚠️</span>
                      <span>{error}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════
              LANDING SHOWCASE: Studio Capabilities
          ══════════════════════════════════════════════════════ */}
          {(!activeProfileViewOpen || !selectedProfile) && (
            <div className="flex flex-col gap-6">
              {/* 3-Step Feature Highlights */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                  gap: 16,
                }}
              >
                {/* Feature 1 */}
                <div
                  style={{
                    background: 'rgba(15, 17, 26, 0.6)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    borderRadius: 16,
                    padding: 20,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: 'rgba(79, 70, 229, 0.15)',
                      border: '1px solid rgba(79, 70, 229, 0.25)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 20,
                    }}
                  >
                    🎯
                  </div>
                  <h4 style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    Dual-Region Framing
                  </h4>
                  <p style={{ fontSize: 12.5, color: '#94a3b8', margin: 0, lineHeight: 1.5 }}>
                    Crop and stack high-energy gameplay with streamer facecam overlays simultaneously into vertical 9:16 Shorts.
                  </p>
                </div>

                {/* Feature 2 */}
                <div
                  style={{
                    background: 'rgba(15, 17, 26, 0.6)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    borderRadius: 16,
                    padding: 20,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: 'rgba(234, 179, 8, 0.15)',
                      border: '1px solid rgba(234, 179, 8, 0.25)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 20,
                    }}
                  >
                    🔥
                  </div>
                  <h4 style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    Viral Moment Detection
                  </h4>
                  <p style={{ fontSize: 12.5, color: '#94a3b8', margin: 0, lineHeight: 1.5 }}>
                    Automatically identify clutches, boss defeats, comedic reactions, and peak game volume spikes.
                  </p>
                </div>

                {/* Feature 3 */}
                <div
                  style={{
                    background: 'rgba(15, 17, 26, 0.6)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    borderRadius: 16,
                    padding: 20,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid rgba(16, 185, 129, 0.25)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 20,
                    }}
                  >
                    ⚡
                  </div>
                  <h4 style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    24/7 Channel Monitoring
                  </h4>
                  <p style={{ fontSize: 12.5, color: '#94a3b8', margin: 0, lineHeight: 1.5 }}>
                    Enable automated RSS background monitoring to automatically cut new Shorts every time the streamer uploads.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════
              INSIDE PROFILE DASHBOARD (VIEW A)
          ══════════════════════════════════════════════════════ */}
          {activeProfileViewOpen && selectedProfile && (
            <div className="flex flex-col gap-4" data-testid="gaming-profile-dashboard">
              {/* Profile Top Action Bar */}
              <div
                style={{
                  background: 'rgba(18, 22, 38, 0.85)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 14,
                  padding: '10px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button
                    type="button"
                    id="back-to-studio-btn"
                    onClick={() => setActiveProfileViewOpen(false)}
                    style={{
                      background: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      borderRadius: 8,
                      padding: '5px 10px',
                      color: '#cbd5e1',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <span>←</span>
                    <span>Back to Studio</span>
                  </button>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        overflow: 'hidden',
                        border: '2px solid #4f46e5',
                      }}
                    >
                      {selectedProfile.avatarUrl ? (
                        <img
                          src={getHighResThumbnailUrl(selectedProfile.avatarUrl)}
                          alt={selectedProfile.name}
                          onError={handleThumbnailImgError}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            background: '#4f46e5',
                            color: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                          }}
                        >
                          {selectedProfile.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <h3 style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                          {selectedProfile.name}
                        </h3>
                        {selectedProfile.sourceType === 'url' && Boolean(selectedProfile.auto_clip) && (
                          <span
                            data-testid="channel-monitored-badge"
                            style={{
                              padding: '2px 8px',
                              fontSize: 11,
                              fontWeight: 600,
                              background: 'rgba(16, 185, 129, 0.2)',
                              color: '#34d399',
                              border: '1px solid rgba(16, 185, 129, 0.4)',
                              borderRadius: 9999,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <span>🟢 Monitored 24/7</span>
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                        <span style={{ fontSize: 11, color: '#94a3b8' }}>
                          {selectedProfile.sourceType === 'url' ? 'YouTube Channel' : 'Local Video File'} ·{' '}
                          {selectedProfile.totalClipsCount} clips generated
                        </span>
                        {selectedProfile.sourceType === 'url' && Boolean(selectedProfile.auto_clip) && (
                          <Link
                            href={`/automation?channel_id=${selectedProfile.channelId || selectedProfile.id}`}
                            id="view-in-automation-link"
                            style={{
                              fontSize: 11,
                              color: '#818cf8',
                              textDecoration: 'underline',
                              fontWeight: 600,
                            }}
                          >
                            View in Automation →
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {/* Automated Monitoring Toggle Switch */}
                  {selectedProfile.sourceType === 'url' && (
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        cursor: 'pointer',
                        fontSize: 12,
                        fontWeight: 600,
                        color: selectedProfile.auto_clip ? '#34d399' : '#e2e8f0',
                        background: selectedProfile.auto_clip ? 'rgba(16, 185, 129, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                        padding: '5px 10px',
                        borderRadius: 8,
                        border: selectedProfile.auto_clip ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(255, 255, 255, 0.12)',
                        transition: 'all 0.2s ease',
                      }}
                    >
                      <span>Automated Monitoring</span>
                      <input
                        type="checkbox"
                        id="gaming-monitor-channel-toggle"
                        checked={Boolean(selectedProfile.auto_clip)}
                        onChange={handleToggleMonitoring}
                        style={{ cursor: 'pointer', accentColor: '#10b981', width: 15, height: 15 }}
                      />
                    </label>
                  )}

                  {/* Change Selected Area / Framing Button */}
                  <button
                    type="button"
                    id="open-adjust-framing-btn"
                    onClick={() => {
                      setFramingVideo(null);
                      setIsAdjustFramingModalOpen(true);
                    }}
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      borderRadius: 8,
                      padding: '6px 12px',
                      color: '#6ee7b7',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span>🎮</span>
                    <span>Change Selected Area / Framing</span>
                  </button>

                  {/* Profile Settings Hub Modal Button */}
                  <button
                    type="button"
                    id="open-profile-settings-btn"
                    onClick={() => setIsProfileSettingsModalOpen(true)}
                    style={{
                      background: 'rgba(79, 70, 229, 0.15)',
                      border: '1px solid rgba(79, 70, 229, 0.3)',
                      borderRadius: 8,
                      padding: '6px 12px',
                      color: '#c7d2fe',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span>⚙️</span>
                    <span>Profile Settings</span>
                  </button>

                  {/* One-Click Delete Profile Button */}
                  <button
                    type="button"
                    id="delete-profile-header-btn"
                    onClick={() => handleDeleteProfile(selectedProfile.id)}
                    title="Delete profile (-)"
                    style={{
                      background: 'rgba(239, 68, 68, 0.15)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      borderRadius: 8,
                      padding: '6px 10px',
                      color: '#f87171',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <span>−</span>
                    <span>Delete</span>
                  </button>

                  {/* Generate Shorts Button */}
                  <button
                    type="button"
                    id="generate-shorts-btn"
                    onClick={handleGenerateShorts}
                    disabled={isSubmitting}
                    style={{
                      background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
                      border: 'none',
                      borderRadius: 8,
                      padding: '6px 14px',
                      color: '#fff',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: isSubmitting ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      boxShadow: '0 2px 10px rgba(79, 70, 229, 0.4)',
                    }}
                  >
                    <span>⚡</span>
                    <span>{isSubmitting ? 'Processing...' : 'Generate Shorts'}</span>
                  </button>
                </div>
              </div>

              {/* Status / Pipeline Progress Banner */}
              <div
                style={{
                  background: 'rgba(18, 22, 38, 0.75)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 14,
                  padding: '10px 16px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 auto' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: isProfileProcessing ? '#fbbf24' : '#10b981',
                        boxShadow:
                          isProfileProcessing ? '0 0 8px #fbbf24' : '0 0 8px #10b981',
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#f8fafc', whiteSpace: 'nowrap' }}>
                      Pipeline Status: {isProfileProcessing ? 'Processing Video' : 'Ready'}
                    </span>
                    {isProfileProcessing && currentStepDisplay && (
                      <span
                        title={currentStepDisplay}
                        style={{
                          fontSize: 11,
                          color: '#94a3b8',
                          maxWidth: 380,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          background: 'rgba(255, 255, 255, 0.04)',
                          padding: '2px 8px',
                          borderRadius: 6,
                          border: '1px solid rgba(255, 255, 255, 0.06)',
                        }}
                      >
                        {currentStepDisplay}
                      </span>
                    )}
                    {isProfileProcessing && profileActiveJob?.id && (
                      <button
                        type="button"
                        data-testid="banner-cancel-job-btn"
                        onClick={() => handleCancelJob(profileActiveJob.id)}
                        style={{
                          background: 'rgba(239, 68, 68, 0.15)',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          borderRadius: 6,
                          padding: '2px 8px',
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#f87171',
                          cursor: 'pointer',
                        }}
                      >
                        ✕ Cancel
                      </button>
                    )}
                  </div>
                  <span style={{ fontSize: 11, color: '#94a3b8', whiteSpace: 'nowrap' }}>
                    Clips Goal: {selectedProfile.settings?.targetClipsCount === null ? 'Auto (AI Decides)' : (selectedProfile.settings?.targetClipsCount || selectedProfile.totalClipsCount || 5)} · Length: {selectedProfile.settings?.targetDuration === 'auto' ? 'Auto (15-60s)' : `${selectedProfile.settings?.targetDuration || 60}s`}
                  </span>
                </div>

                {/* Progress bar when active */}
                {isProfileProcessing && (
                  <div
                    style={{
                      width: '100%',
                      height: 5,
                      background: 'rgba(255, 255, 255, 0.08)',
                      borderRadius: 3,
                      overflow: 'hidden',
                      marginBottom: 8,
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.max(currentProgressDisplay || 15, 5)}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #4f46e5 0%, #10b981 100%)',
                        borderRadius: 3,
                        transition: 'width 0.4s ease',
                      }}
                    />
                  </div>
                )}

                {/* Metrics row */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '6px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.04)' }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', letterSpacing: '0.04em' }}>CLIPS TARGET</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#c7d2fe', marginTop: 2 }}>
                      {selectedProfile.settings?.targetClipsCount === null ? 'Auto' : (selectedProfile.settings?.targetClipsCount || selectedProfile.totalClipsCount || 5)} Shorts
                    </div>
                  </div>
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '6px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.04)' }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', letterSpacing: '0.04em' }}>CLIP DURATION</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', marginTop: 2 }}>
                      {selectedProfile.settings?.targetDuration === 'auto' ? 'Auto (15-60s)' : `${selectedProfile.settings?.targetDuration || 60}s`}
                    </div>
                  </div>
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '6px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.04)' }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', letterSpacing: '0.04em' }}>STRATEGY</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#38bdf8', textTransform: 'capitalize', marginTop: 2 }}>
                      {(selectedProfile.settings?.generationStrategy || 'smart_hybrid').replace('_', ' ')}
                    </div>
                  </div>
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '6px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.04)' }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', letterSpacing: '0.04em' }}>FRAMING SHAPE</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24', textTransform: 'capitalize', marginTop: 2 }}>
                      {selectedProfile.settings?.facecamShape || selectedProfile.facecamPlacement || 'circle'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Channel Video Catalog Section (YouTube Channels Only) */}
              {selectedProfile.sourceType === 'url' && (
                <div style={{ marginBottom: 28 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
                    <div>
                      <h2 style={{ fontSize: 20, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                        Channel Video Catalog ({catalogVideos.length})
                      </h2>
                      <span style={{ fontSize: 12, color: '#94a3b8' }}>
                        Select any YouTube video from {selectedProfile.name} to cut Shorts or preview existing clips
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      {/* Videos Per Page Selector (Options: 4, 6, 8 - Capped at max 8) */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(255, 255, 255, 0.04)', padding: '3px 8px', borderRadius: 8, border: '1px solid rgba(255, 255, 255, 0.08)' }}>
                        <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Show:</span>
                        {[4, 6, 8].map((size) => (
                          <button
                            key={size}
                            type="button"
                            id={`catalog-page-size-${size}-btn`}
                            onClick={() => {
                              setCatalogPageSize(size);
                              setCatalogPage(1);
                              loadChannelAndVideos(selectedProfile, catalogSort, 1, size);
                            }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: 5,
                              fontSize: 11,
                              fontWeight: 700,
                              border: 'none',
                              cursor: 'pointer',
                              background: catalogPageSize === size ? '#6366f1' : 'transparent',
                              color: catalogPageSize === size ? '#ffffff' : '#94a3b8',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            {size}
                          </button>
                        ))}
                      </div>

                      {/* Sort Pills */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setCatalogSort('latest');
                            setCatalogPage(1);
                            loadChannelAndVideos(selectedProfile, 'latest', 1, catalogPageSize);
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            border: 'none',
                            cursor: 'pointer',
                            background: catalogSort === 'latest' ? '#4f46e5' : 'rgba(255,255,255,0.06)',
                            color: catalogSort === 'latest' ? '#fff' : '#94a3b8',
                          }}
                        >
                          Latest
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCatalogSort('most_viewed');
                            setCatalogPage(1);
                            loadChannelAndVideos(selectedProfile, 'most_viewed', 1, catalogPageSize);
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            border: 'none',
                            cursor: 'pointer',
                            background: catalogSort === 'most_viewed' ? '#4f46e5' : 'rgba(255,255,255,0.06)',
                            color: catalogSort === 'most_viewed' ? '#fff' : '#94a3b8',
                          }}
                        >
                          Most Viewed
                        </button>
                      </div>
                    </div>
                  </div>

                  {catalogError ? (
                    <div
                      data-testid="catalog-error-banner"
                      style={{
                        background: 'rgba(127, 29, 29, 0.5)',
                        border: '1px solid rgba(239, 68, 68, 0.4)',
                        borderRadius: 12,
                        padding: '16px 20px',
                        color: '#fca5a5',
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span>{catalogError}</span>
                      <button
                        type="button"
                        data-testid="retry-catalog-fetch-btn"
                        onClick={() => loadChannelAndVideos(selectedProfile, catalogSort, catalogPage, catalogPageSize)}
                        style={{
                          background: '#dc2626',
                          color: '#fff',
                          border: 'none',
                          padding: '6px 14px',
                          borderRadius: 6,
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Retry
                      </button>
                    </div>
                  ) : isLoadingCatalog ? (
                    <div style={{ padding: '30px 20px', textAlign: 'center', color: '#94a3b8' }}>
                      Loading channel videos...
                    </div>
                  ) : catalogVideos.length === 0 ? (
                    <div
                      data-testid="catalog-empty-state"
                      style={{
                        background: 'rgba(18, 22, 38, 0.5)',
                        border: '1px dashed rgba(255, 255, 255, 0.12)',
                        borderRadius: 16,
                        padding: '40px 20px',
                        textAlign: 'center',
                        color: '#94a3b8',
                      }}
                    >
                      No videos found for this channel.
                    </div>
                  ) : (
                    <div>
                      {/* Fixed Layout Scrollable Container */}
                      <div
                        style={{
                          maxHeight: '520px',
                          overflowY: 'auto',
                          paddingRight: '6px',
                          borderRadius: 14,
                        }}
                      >
                        <div
                          data-testid="gaming-video-catalog-grid"
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                            gap: 16,
                          }}
                        >
                          {catalogVideos.map((video) => {
                            const isCurrentlyDispatching = processingVideoId === video.id;

                            // Look up active Celery job for this specific video
                            const activeJob = activeJobs.find((j) => {
                              if (video.job_id && j.id === video.job_id) return true;
                              if (j.id === video.id || j.video_id === video.id) return true;
                              if (video.id && j.source_url && extractYouTubeVideoId(j.source_url) === video.id) return true;
                              if (video.url && j.source_url && video.url === j.source_url) return true;
                              return false;
                            });

                            const isJobActive = Boolean(
                              activeJob &&
                              !['completed', 'completed_with_failures', 'failed', 'failure', 'cancelled', 'canceled', 'cancelling', 'canceling', 'error', 'revoked'].includes(
                                String(activeJob.status || '').trim().toLowerCase()
                              )
                            );

                            const isLiveRunning = isCurrentlyDispatching || isJobActive;

                            const jobStatus = String(activeJob?.status || video.job_status || '').trim().toLowerCase();
                            const decisionStatus = String(video.decision_status || '').trim().toLowerCase();
                            const videoStatus = String(video.status || '').trim().toLowerCase();
                            const pipelineStatus = String(video.pipeline_status || '').trim().toLowerCase();
                            const processingStatus = String(video.processing_status || '').trim().toLowerCase();

                            const cancelStatuses = ['cancelled', 'canceled', 'cancelling', 'canceling', 'revoked'];
                            const isCancelled =
                              !isLiveRunning &&
                              (cancelStatuses.includes(jobStatus) ||
                                cancelStatuses.includes(decisionStatus) ||
                                cancelStatuses.includes(videoStatus) ||
                                cancelStatuses.includes(pipelineStatus) ||
                                cancelStatuses.includes(processingStatus));

                            const hasClips =
                              (Array.isArray(video.clips) && video.clips.length > 0) ||
                              (typeof video.clips_count === 'number' && video.clips_count > 0) ||
                              (typeof video.total_clips === 'number' && video.total_clips > 0) ||
                              (typeof video.clip_count === 'number' && video.clip_count > 0) ||
                              (typeof video.clips_produced === 'number' && video.clips_produced > 0);

                            const hasZeroClips =
                              !hasClips &&
                              ((Array.isArray(video.clips) && video.clips.length === 0) ||
                                video.clips_count === 0 ||
                                video.total_clips === 0 ||
                                video.clip_count === 0 ||
                                video.clips_produced === 0);

                            const hasAttemptedProcessing =
                              video.is_processed === true ||
                              jobStatus === 'completed' ||
                              jobStatus === 'completed_with_failures' ||
                              videoStatus === 'completed' ||
                              videoStatus === 'completed_with_failures' ||
                              processingStatus === 'completed' ||
                              processingStatus === 'completed_with_failures' ||
                              pipelineStatus === 'completed' ||
                              pipelineStatus === 'completed_with_failures' ||
                              decisionStatus === 'completed' ||
                              decisionStatus === 'completed_with_failures';

                            const failureStatuses = ['failed', 'error', 'failure'];
                            const isFailed =
                              !isLiveRunning &&
                              !isCancelled &&
                              (failureStatuses.includes(jobStatus) ||
                                failureStatuses.includes(decisionStatus) ||
                                failureStatuses.includes(videoStatus) ||
                                failureStatuses.includes(pipelineStatus) ||
                                failureStatuses.includes(processingStatus) ||
                                Boolean(video.job_error || video.error) ||
                                (hasAttemptedProcessing && hasZeroClips));

                            const inProgressStatuses = [
                              'queued',
                              'pending',
                              'processing',
                              'uploading',
                              'downloading',
                              'validating',
                              'transcribing',
                              'analyzing',
                              'selecting',
                              'scoring',
                              'clipping_in_progress',
                              'running',
                              'retrying',
                              'retry_queued',
                            ];

                            const isQueued =
                              isLiveRunning ||
                              (!isCancelled &&
                                !isFailed &&
                                (inProgressStatuses.includes(jobStatus) ||
                                  inProgressStatuses.includes(videoStatus) ||
                                  inProgressStatuses.includes(pipelineStatus) ||
                                  inProgressStatuses.includes(processingStatus)));

                            const isProcessed =
                              !isLiveRunning &&
                              !isCancelled &&
                              !isFailed &&
                              !isQueued &&
                              !hasZeroClips &&
                              hasAttemptedProcessing;

                            const durationFormatted = formatDurationSeconds(video.duration);
                            const thumbUrl = getHighResThumbnailUrl(video.thumbnail);

                            return (
                              <div
                                key={video.id}
                                data-testid={`video-card-${video.id}`}
                                style={{
                                  background: 'rgba(18, 22, 38, 0.75)',
                                  border: isProcessed
                                    ? '1px solid rgba(16, 185, 129, 0.3)'
                                    : isQueued
                                    ? '1px solid rgba(59, 130, 246, 0.3)'
                                    : isCancelled || isFailed
                                    ? '1px solid rgba(239, 68, 68, 0.3)'
                                    : '1px solid rgba(255, 255, 255, 0.08)',
                                  borderRadius: 14,
                                  overflow: 'hidden',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  justifyContent: 'space-between',
                                  padding: 12,
                                }}
                              >
                                <div>
                                  <div
                                    style={{
                                      position: 'relative',
                                      aspectRatio: '16/9',
                                      background: '#090d16',
                                      borderRadius: 8,
                                      overflow: 'hidden',
                                    }}
                                  >
                                    <img
                                      src={thumbUrl || '/placeholder-video.png'}
                                      alt={video.title}
                                      data-testid={`video-thumbnail-${video.id}`}
                                      onError={handleThumbnailImgError}
                                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    />
                                    <span
                                      style={{
                                        position: 'absolute',
                                        bottom: 6,
                                        right: 6,
                                        background: 'rgba(0, 0, 0, 0.8)',
                                        color: '#f8fafc',
                                        fontSize: 11,
                                        fontWeight: 600,
                                        padding: '2px 6px',
                                        borderRadius: 4,
                                      }}
                                    >
                                      {durationFormatted}
                                    </span>
                                  </div>
                                  <h4
                                    title={video.title}
                                    style={{
                                      fontSize: 13,
                                      fontWeight: 600,
                                      color: '#f8fafc',
                                      marginTop: 10,
                                      marginBottom: 6,
                                      display: '-webkit-box',
                                      WebkitLineClamp: 2,
                                      WebkitBoxOrient: 'vertical',
                                      overflow: 'hidden',
                                      lineHeight: 1.4,
                                    }}
                                  >
                                    {video.title}
                                  </h4>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
                                  {isProcessed ? (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                      <span
                                        data-testid={`status-badge-${video.id}`}
                                        className="badge-processed"
                                        style={{
                                          padding: '3px 7px',
                                          fontSize: 11,
                                          fontWeight: 600,
                                          borderRadius: 6,
                                          background: 'rgba(16, 185, 129, 0.2)',
                                          color: '#34d399',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        ✓ Processed
                                      </span>
                                    </div>
                                  ) : isCancelled ? (
                                    <span
                                      data-testid={`status-badge-${video.id}`}
                                      className="badge-cancelled"
                                      style={{
                                        padding: '3px 7px',
                                        fontSize: 11,
                                        fontWeight: 600,
                                        borderRadius: 6,
                                        background: 'rgba(239, 68, 68, 0.2)',
                                        color: '#f87171',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      Cancelled
                                    </span>
                                  ) : isFailed ? (
                                    <span
                                      data-testid={`status-badge-${video.id}`}
                                      className="badge-failed"
                                      style={{
                                        padding: '3px 7px',
                                        fontSize: 11,
                                        fontWeight: 600,
                                        borderRadius: 6,
                                        background: 'rgba(239, 68, 68, 0.2)',
                                        color: '#f87171',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      Failed
                                    </span>
                                  ) : isQueued ? (
                                    <span
                                      data-testid={`status-badge-${video.id}`}
                                      className="badge-queued"
                                      style={{
                                        padding: '3px 7px',
                                        fontSize: 11,
                                        fontWeight: 600,
                                        borderRadius: 6,
                                        background: 'rgba(59, 130, 246, 0.2)',
                                        color: '#60a5fa',
                                        maxWidth: 220,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        display: 'inline-block',
                                      }}
                                      title={activeJob?.current_step || 'Queued / Processing'}
                                    >
                                      {activeJob?.current_step
                                        ? `⏳ ${activeJob.current_step}`
                                        : activeJob?.progress
                                        ? `⏳ Processing (${activeJob.progress}%)`
                                        : 'Queued / Processing'}
                                    </span>
                                  ) : (
                                    <span
                                      data-testid={`status-badge-${video.id}`}
                                      className="badge-unprocessed"
                                      style={{
                                        padding: '3px 7px',
                                        fontSize: 11,
                                        fontWeight: 600,
                                        borderRadius: 6,
                                        background: 'rgba(245, 158, 11, 0.2)',
                                        color: '#fbbf24',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      Ready to Process
                                    </span>
                                  )}

                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginLeft: 'auto' }}>
                                    {isQueued && activeJob?.id && (
                                      <button
                                        type="button"
                                        data-testid={`cancel-job-btn-${video.id}`}
                                        onClick={() => handleCancelJob(activeJob.id)}
                                        style={{
                                          background: 'rgba(239, 68, 68, 0.15)',
                                          border: '1px solid rgba(239, 68, 68, 0.3)',
                                          borderRadius: 6,
                                          padding: '5px 10px',
                                          color: '#f87171',
                                          fontSize: 11,
                                          fontWeight: 600,
                                          cursor: 'pointer',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        ✕ Cancel
                                      </button>
                                    )}

                                    {!isQueued && (
                                      <>
                                        <button
                                          type="button"
                                          data-testid={`adjust-framing-btn-${video.id}`}
                                          onClick={() => handleOpenVideoFraming(video)}
                                          disabled={Boolean(processingVideoId)}
                                          style={{
                                            background: 'rgba(255, 255, 255, 0.08)',
                                            border: '1px solid rgba(255, 255, 255, 0.16)',
                                            borderRadius: 6,
                                            padding: '5px 9px',
                                            color: '#f8fafc',
                                            fontSize: 11,
                                            fontWeight: 700,
                                            cursor: processingVideoId ? 'not-allowed' : 'pointer',
                                            whiteSpace: 'nowrap',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 4,
                                          }}
                                        >
                                          🎮 Adjust Framing
                                        </button>
                                        <button
                                          type="button"
                                          data-testid={`process-video-btn-${video.id}`}
                                          onClick={() => handleProcessCatalogVideo(video)}
                                          disabled={Boolean(processingVideoId)}
                                          style={{
                                            background: isProcessed
                                              ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)'
                                              : 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
                                            border: 'none',
                                            borderRadius: 6,
                                            padding: '5px 10px',
                                            color: '#fff',
                                            fontSize: 11,
                                            fontWeight: 700,
                                            cursor: processingVideoId ? 'not-allowed' : 'pointer',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          {isProcessed
                                            ? '⚡ Re-process Video'
                                            : isCancelled || isFailed
                                            ? 'Process Video'
                                            : '⚡ Process Video'}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Pagination Navigation Bar */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginTop: 14,
                          padding: '10px 16px',
                          background: 'rgba(18, 22, 38, 0.6)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                          borderRadius: 10,
                        }}
                      >
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>
                          Page {catalogPage} · Showing {catalogVideos.length} of max {catalogPageSize} videos
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <button
                            type="button"
                            id="catalog-prev-page-btn"
                            disabled={catalogPage <= 1 || isLoadingCatalog}
                            onClick={() => {
                              const prev = Math.max(1, catalogPage - 1);
                              setCatalogPage(prev);
                              loadChannelAndVideos(selectedProfile, catalogSort, prev, catalogPageSize);
                            }}
                            style={{
                              padding: '5px 12px',
                              fontSize: 12,
                              fontWeight: 600,
                              borderRadius: 6,
                              border: '1px solid rgba(255, 255, 255, 0.1)',
                              background: catalogPage <= 1 ? 'rgba(255, 255, 255, 0.02)' : 'rgba(255, 255, 255, 0.08)',
                              color: catalogPage <= 1 ? '#64748b' : '#f8fafc',
                              cursor: catalogPage <= 1 ? 'not-allowed' : 'pointer',
                            }}
                          >
                            ← Previous
                          </button>
                          <button
                            type="button"
                            id="catalog-next-page-btn"
                            disabled={!catalogHasMore || isLoadingCatalog}
                            onClick={() => {
                              const next = catalogPage + 1;
                              setCatalogPage(next);
                              loadChannelAndVideos(selectedProfile, catalogSort, next, catalogPageSize);
                            }}
                            style={{
                              padding: '5px 12px',
                              fontSize: 12,
                              fontWeight: 600,
                              borderRadius: 6,
                              border: '1px solid rgba(255, 255, 255, 0.1)',
                              background: !catalogHasMore ? 'rgba(255, 255, 255, 0.02)' : 'rgba(79, 70, 229, 0.3)',
                              color: !catalogHasMore ? '#64748b' : '#c7d2fe',
                              cursor: !catalogHasMore ? 'not-allowed' : 'pointer',
                            }}
                          >
                            Next →
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Generated 9:16 Shorts Grid */}
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    Generated 9:16 Shorts ({profileClips.length})
                  </h2>
                  <Link href="/clips" style={{ color: '#a5b4fc', fontSize: 13, textDecoration: 'none', fontWeight: 600 }}>
                    Manage in Clips Library →
                  </Link>
                </div>

                {isLoadingClips ? (
                  <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>
                    Loading generated Shorts...
                  </div>
                ) : profileClips.length === 0 ? (
                  <div
                    style={{
                      background: 'rgba(18, 22, 38, 0.5)',
                      border: '1px dashed rgba(255, 255, 255, 0.12)',
                      borderRadius: 16,
                      padding: '40px 20px',
                      textAlign: 'center',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <div style={{ fontSize: 32 }}>🎬</div>
                    <h4 style={{ fontSize: 16, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                      No Shorts generated yet for this profile
                    </h4>
                    <p style={{ fontSize: 12, color: '#94a3b8', maxWidth: 420, margin: 0 }}>
                      Fine-tune your dual-region framing and profile settings above, then click Generate Shorts to extract viral vertical clips.
                    </p>
                    <button
                      type="button"
                      onClick={handleGenerateShorts}
                      disabled={isSubmitting}
                      style={{
                        background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
                        border: 'none',
                        borderRadius: 8,
                        padding: '10px 20px',
                        color: '#fff',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: isSubmitting ? 'not-allowed' : 'pointer',
                        marginTop: 6,
                      }}
                    >
                      ⚡ Generate First Shorts
                    </button>
                  </div>
                ) : (
                  <div
                    style={{
                      maxHeight: '440px',
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      paddingRight: '6px',
                    }}
                  >
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
                        gap: 14,
                      }}
                    >
                      {profileClips.map((clip) => (
                        <div
                          key={clip.id}
                          style={{
                            background: 'rgba(18, 22, 38, 0.85)',
                            border: '1px solid rgba(255, 255, 255, 0.08)',
                            borderRadius: 12,
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.25)',
                          }}
                        >
                          {/* 9:16 Vertical Thumbnail Preview */}
                          <div
                            style={{
                              position: 'relative',
                              aspectRatio: '9/16',
                              maxHeight: '260px',
                              background: '#000',
                              overflow: 'hidden',
                            }}
                          >
                            {clip.thumbnail_path ? (
                              <img
                                src={`/api/clips/${clip.id}/thumbnail`}
                                alt={clip.title}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                                🎬
                              </div>
                            )}

                            {/* Viral Score Badge */}
                            <span
                              style={{
                                position: 'absolute',
                                top: 8,
                                right: 8,
                                background: 'rgba(0, 0, 0, 0.75)',
                                backdropFilter: 'blur(8px)',
                                color: '#fbbf24',
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: 5,
                                border: '1px solid rgba(251, 191, 36, 0.4)',
                              }}
                            >
                              ★ {clip.score?.toFixed(1) || '8.8'}
                            </span>

                            {/* Duration Badge */}
                            <span
                              style={{
                                position: 'absolute',
                                bottom: 8,
                                left: 8,
                                background: 'rgba(0, 0, 0, 0.75)',
                                color: '#f8fafc',
                                fontSize: 10,
                                fontWeight: 600,
                                padding: '2px 5px',
                                borderRadius: 4,
                              }}
                            >
                              {formatDurationSeconds(clip.duration)}
                            </span>
                          </div>

                          {/* Card Info & Actions */}
                          <div style={{ padding: 10, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 6 }}>
                            <div>
                              {/* Hook Headline Overlay Badge */}
                              {(clip as any).hook_headline && (
                                <div
                                  style={{
                                    background: 'linear-gradient(135deg, rgba(255,255,255,0.95), rgba(241,245,249,0.9))',
                                    color: '#0f172a',
                                    padding: '3px 6px',
                                    borderRadius: 5,
                                    fontSize: 10.5,
                                    fontWeight: 800,
                                    marginBottom: 6,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    border: '1px solid rgba(255,255,255,0.2)',
                                  }}
                                >
                                  <span>🔥</span>
                                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {(clip as any).hook_headline}
                                  </span>
                                </div>
                              )}

                              <h4
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: 600,
                                  color: '#f8fafc',
                                  margin: '0 0 3px',
                                  lineHeight: 1.25,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={clip.title}
                              >
                                {clip.title}
                              </h4>
                              <p style={{ fontSize: 10, color: '#94a3b8', margin: '0 0 5px' }}>
                                Range: {formatDurationSeconds(clip.start_time)} - {formatDurationSeconds(clip.end_time)}
                              </p>

                              {/* Template Style Chip */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                                <span
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    background: 'rgba(79, 70, 229, 0.15)',
                                    color: '#a5b4fc',
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                    border: '1px solid rgba(79, 70, 229, 0.3)',
                                  }}
                                >
                                  Style: {getClipStyleDisplay((clip as any).style || selectedProfile.settings?.stylePreset || 'HOMMIES_BOLD')}
                                </span>
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewClip(clip);
                                  setPreviewVideoError(false);
                                }}
                                style={{
                                  flex: 1,
                                  background: 'rgba(255, 255, 255, 0.05)',
                                  border: '1px solid rgba(255, 255, 255, 0.12)',
                                  borderRadius: 6,
                                  padding: '5px 2px',
                                  color: '#fff',
                                  fontSize: 10,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                ▶ Preview
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditClip(clip)}
                                style={{
                                  flex: 1.1,
                                  background: 'rgba(79, 70, 229, 0.2)',
                                  border: '1px solid rgba(79, 70, 229, 0.4)',
                                  borderRadius: 6,
                                  padding: '5px 2px',
                                  color: '#c7d2fe',
                                  fontSize: 10,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                ✏️ Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => router.push(`/publish?clip=${clip.id}`)}
                                style={{
                                  flex: 1,
                                  background: 'linear-gradient(135deg, #10b981, #059669)',
                                  border: 'none',
                                  borderRadius: 6,
                                  padding: '5px 2px',
                                  color: '#fff',
                                  fontSize: 10,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                🚀 Publish
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════
          ADJUST FRAMING MODAL (Dual-Region LiveGamingRegionSelector)
      ══════════════════════════════════════════════════════ */}
      {isAdjustFramingModalOpen && selectedProfile && (
        <div
          id="adjust-framing-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.88)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
            backdropFilter: 'blur(10px)',
          }}
        >
          <div
            style={{
              background: '#0d1117',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: 20,
              maxWidth: 960,
              width: '100%',
              maxHeight: '94vh',
              overflowY: 'auto',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.85)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '18px 24px',
                borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'rgba(18, 22, 38, 0.7)',
              }}
            >
              <div>
                <h3 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                  🎮 Adjust Dual-Region Framing — {framingVideo ? framingVideo.title : selectedProfile.name}
                </h3>
                <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 0' }}>
                  {framingVideo
                    ? 'Custom framing for this video before processing. Live preview and adjustments will be used when clipping.'
                    : 'Position gameplay crop and secondary facecam overlay. Changes will apply to all newly generated Shorts.'}
                </p>
              </div>
              <button
                type="button"
                id="close-framing-modal-btn"
                onClick={() => {
                  isGamingOnboardingRef.current = false;
                  setIsGamingOnboarding(false);
                  setIsAdjustFramingModalOpen(false);
                  setFramingVideo(null);
                }}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: 'none',
                  borderRadius: '50%',
                  width: 32,
                  height: 32,
                  color: '#94a3b8',
                  fontSize: 16,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '20px 24px' }}>
              <LiveGamingRegionSelector
                youtubeUrl={
                  framingVideo
                    ? (framingVideo.url || `https://www.youtube.com/watch?v=${framingVideo.id}`)
                    : (selectedProfile.url || '')
                }
                youtubeVideoId={
                  framingVideo
                    ? framingVideo.id
                    : extractYouTubeVideoId(selectedProfile.url || '')
                }
                thumbnailUrl={
                  framingVideo
                    ? (framingVideo.thumbnail || getHighResThumbnailUrl(`https://img.youtube.com/vi/${framingVideo.id}/maxresdefault.jpg`))
                    : getHighResThumbnailUrl(selectedProfile.avatarUrl)
                }
                gameplayRoi={adjustGameplayRoi}
                facecamRoi={adjustFacecamRoi}
                facecamPlacement={adjustFacecamPlacement}
                facecamOutputRect={adjustFacecamOutputRect}
                facecamShape={adjustFacecamShape}
                hookHeadingEnabled={adjustHookHeadingEnabled}
                hookHeadingStyle={adjustHookHeadingStyle}
                hookHeadingRect={adjustHookHeadingRect}
                hookHeadingText={adjustHookHeadingText}
                captionStyle={adjustCaptionStyle}
                captionRect={adjustCaptionRect}
                onChangeGameplayRoi={setAdjustGameplayRoi}
                onChangeFacecamRoi={setAdjustFacecamRoi}
                onChangeFacecamShape={setAdjustFacecamShape}
                onChangeHookHeadingEnabled={setAdjustHookHeadingEnabled}
                onChangeHookHeadingStyle={setAdjustHookHeadingStyle}
                onChangeHookHeadingRect={setAdjustHookHeadingRect}
                onChangeHookHeadingText={setAdjustHookHeadingText}
                onChangeCaptionStyle={setAdjustCaptionStyle}
                onChangeCaptionRect={setAdjustCaptionRect}
                onChangePlacement={(preset, rect) => {
                  setAdjustFacecamPlacement(preset);
                  setAdjustFacecamOutputRect(rect);
                }}
                onResetBoxes={() => {
                  setAdjustGameplayRoi(getDefaultGameplayRoi());
                  setAdjustFacecamRoi(getDefaultFacecamRoi());
                  setAdjustFacecamPlacement('top-right');
                  setAdjustFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
                  setAdjustFacecamShape('squircle');
                  setAdjustHookHeadingEnabled(true);
                  setAdjustHookHeadingStyle('white_banner');
                  setAdjustHookHeadingRect({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
                  setAdjustHookHeadingText('');
                  setAdjustCaptionStyle('hormozi');
                  setAdjustCaptionRect({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
                }}
                isStarting={isSavingFraming || isSubmitting}
                canStart={true}
                startLabel={isSavingFraming || isSubmitting ? 'Starting...' : '⚡ Start Clipping Now'}
                onStartMonitoring={handleStartClippingNow}
              />
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '16px 24px',
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                background: 'rgba(18, 22, 38, 0.6)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                {framingSaveSuccess && (
                  <span style={{ color: '#34d399', fontSize: 13, fontWeight: 600 }}>
                    ✅ Framing saved and applied to profile!
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 12 }}>
                <button
                  type="button"
                  onClick={() => {
                    isGamingOnboardingRef.current = false;
                    setIsGamingOnboarding(false);
                    setIsAdjustFramingModalOpen(false);
                    setFramingVideo(null);
                  }}
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: 'none',
                    borderRadius: 8,
                    padding: '10px 18px',
                    color: '#cbd5e1',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  id="save-framing-btn"
                  onClick={handleSaveFraming}
                  disabled={isSavingFraming}
                  style={{
                    background: 'linear-gradient(135deg, #10b981, #059669)',
                    border: 'none',
                    borderRadius: 8,
                    padding: '10px 22px',
                    color: '#fff',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isSavingFraming ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: '0 4px 14px rgba(16, 185, 129, 0.4)',
                  }}
                >
                  {isSavingFraming ? 'Saving...' : isGamingOnboarding ? '💾 Save Framing & Start Processing' : '💾 Save & Apply Framing'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          PROFILE SETTINGS HUB MODAL
      ══════════════════════════════════════════════════════ */}
      {selectedProfile && (
        <GamingProfileSettingsModal
          isOpen={isProfileSettingsModalOpen}
          onClose={() => {
            isGamingOnboardingRef.current = false;
            setIsGamingOnboarding(false);
            setIsProfileSettingsModalOpen(false);
          }}
          channelName={selectedProfile.name}
          settings={selectedProfile.settings || DEFAULT_GAMING_PROFILE_SETTINGS}
          onSave={handleSaveProfileSettings}
          isOnboarding={isGamingOnboarding}
          onOpenFramingModal={() => {
            setFramingVideo(null);
            setIsProfileSettingsModalOpen(false);
            setIsAdjustFramingModalOpen(true);
          }}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          PREVIEW VIDEO MODAL
      ══════════════════════════════════════════════════════ */}
      {previewClip && (
        <div
          id="preview-clip-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.9)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: 20,
          }}
        >
          <div
            style={{
              background: '#0d1117',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: 16,
              overflow: 'hidden',
              maxWidth: 420,
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>{previewClip.title}</span>
              <button
                type="button"
                onClick={() => {
                  setPreviewClip(null);
                  setPreviewVideoError(false);
                }}
                style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 16, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            <div style={{ aspectRatio: '9/16', background: '#000', width: '100%', position: 'relative' }}>
              {!previewVideoError ? (
                <video
                  key={previewClip.id}
                  src={previewClip.video_url || getClipStreamUrl(previewClip.id)}
                  controls
                  autoPlay
                  playsInline
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  onError={() => setPreviewVideoError(true)}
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
                    padding: 20,
                    textAlign: 'center',
                    color: '#94a3b8',
                  }}
                >
                  <span style={{ fontSize: 32, marginBottom: 8 }}>⚠️</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#f8fafc' }}>Preview Unavailable</span>
                  <span style={{ fontSize: 11, marginTop: 4 }}>The clip video stream could not be loaded.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          EDIT CLIP MODAL
      ══════════════════════════════════════════════════════ */}
      {editClip && (
        <div
          id="edit-clip-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: 20,
          }}
        >
          <div
            style={{
              background: '#0d1117',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: 16,
              padding: 24,
              maxWidth: 500,
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: '#fff', margin: 0 }}>Edit Clip Details</h3>
              <button
                type="button"
                onClick={() => setEditClip(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 16, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 4 }}>
                Clip Title:
              </label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                style={{
                  width: '100%',
                  background: 'rgba(0,0,0,0.4)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  color: '#fff',
                  fontSize: 13,
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 4 }}>
                Hook Headline (On-screen text teaser):
              </label>
              <input
                type="text"
                value={editHeadline}
                onChange={(e) => setEditHeadline(e.target.value)}
                placeholder="e.g. INSANE 1v4 CLUTCH!"
                style={{
                  width: '100%',
                  background: 'rgba(0,0,0,0.4)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  color: '#fff',
                  fontSize: 13,
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
              <button
                type="button"
                onClick={() => setEditClip(null)}
                style={{
                  background: 'rgba(255,255,255,0.06)',
                  border: 'none',
                  borderRadius: 8,
                  padding: '8px 16px',
                  color: '#cbd5e1',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileClips((prev) =>
                    prev.map((c) =>
                      c.id === editClip.id
                        ? { ...c, title: editTitle, hook_headline: editHeadline } as any
                        : c
                    )
                  );
                  setEditClip(null);
                }}
                style={{
                  background: '#4f46e5',
                  border: 'none',
                  borderRadius: 8,
                  padding: '8px 18px',
                  color: '#fff',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          STUDIO WORKSPACE — direct selection modal
      ══════════════════════════════════════════════════════ */}
      {isDirectSelectionModalOpen && (
        <GamingSelectionModal
          isOpen={isDirectSelectionModalOpen}
          isInline={false}
          initialUrl={activeUrl}
          initialFile={selectedFile}
          onConfirm={handleConfirm}
          isSubmitting={isSubmitting}
          errorMessage={error}
        />
      )}
    </div>
  );
}
