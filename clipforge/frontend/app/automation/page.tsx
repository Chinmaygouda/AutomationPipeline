'use client';
import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  listChannels,
  addChannel,
  updateChannel,
  deleteChannel,
  checkChannelNow,
  getDestinations,
  updateChannelDestinations,
  ChannelMappedDestination,
  PublishDestination,
  getChannelVideos,
  processChannelVideo,
  processChannelVideosBatch,
  getPendingDecisions,
  applyDefaultsDecision,
  customizeDecision,
  saveAndProcessDecision,
  cancelDecision,
  getDecisionHistory,
  ChannelProcessingProfile,
  VideoDecision,
  DecisionHistoryItem,
  PaginatedVideosResponse,
  getHistoricalPreview,
  processHistoricalBatch,
  HistoricalSelectionMode,
  HistoricalCandidateItem,
  HistoricalPreviewResponse,
  extractYouTubeVideoId,
} from '@/lib/api';
import LayoutPreviewSelector, { resolveLayoutOptionId, LAYOUT_OPTIONS } from '@/components/LayoutThumbnailSelector';
import { YouTubeVideoThumbnail } from '@/components/automation/YouTubeVideoThumbnail';
import ChannelProfileSettingsModal from '@/components/automation/ChannelProfileSettingsModal';
import ChannelTelemetryCard from '@/components/automation/ChannelTelemetryCard';
import LiveGamingRegionSelector from '@/components/livestream/LiveGamingRegionSelector';
import {
  NormalizedRect,
  getDefaultGameplayRoi,
  getDefaultFacecamRoi,
  getDefaultFacecamOutputRect,
} from '@/lib/gamingCoordinates';
import type { ChannelCategory } from '@/lib/api';

function formatLayoutLabel(layoutId?: string): string {
  const opt = LAYOUT_OPTIONS.find(o => o.id === resolveLayoutOptionId(layoutId));
  return opt ? opt.name : (layoutId || 'Blur');
}

function formatUserFacingError(rawError?: string | null, currentStep?: string | null): string {
  if (!rawError && !currentStep) return 'Processing failed.';
  const err = (rawError || '').trim();
  const step = (currentStep || '').trim();

  // Guard against any technical driver/internal exception traces leaking through
  const isTechnical = /psycopg2|ProgrammingError|OperationalError|DataError|IntegrityError|sqlalchemy|\[SQL:|can't adapt type|Traceback/i.test(err);

  const displayMsg = isTechnical
    ? 'Processing failed. See server logs for diagnostic details.'
    : err || 'Processing failed.';

  return step ? `[${step}] ${displayMsg}` : displayMsg;
}

const DEFAULT_PROFILE: ChannelProcessingProfile = {
  duration_mode: 'adaptive',
  min_clip_duration: 15.0,
  max_clip_duration: 30.0,
  clips_count: 3,
  video_layout: 'fill_blur',
  segmentation_strategy: 'hook_peak_fall',
  scoring_mode: 'ai',
};

export default function AutomationPage() {
  const router = useRouter();

  // ── Channels & Destinations ──────────────────────────────────────────
  const [channels, setChannels] = useState<any[]>([]);
  const [destinations, setDestinations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const monitoredChannels = channels.filter(c => Boolean(c.auto_clip));
  const selectedChannel = monitoredChannels.find(c => c.id === selectedChannelId);
  const [selectedVideo, setSelectedVideo] = useState<{ id: string; url: string; title: string; channelId: string } | null>(null);
  // Multi-video selection: Map of videoId -> video object
  const [selectedVideos, setSelectedVideos] = useState<Record<string, { id: string; url: string; title: string; duration?: number; channelId: string }>>({});
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // ── Add Channel Form ─────────────────────────────────────────────────
  const [form, setForm] = useState<{
    channel_url: string;
    auto_clip: boolean;
    auto_publish: boolean;
    destination_channel_ids: string[];
    publish_destination_id: string;
    profile: ChannelProcessingProfile;
  }>({
    channel_url: '',
    auto_clip: true,
    auto_publish: false,
    destination_channel_ids: [],
    publish_destination_id: '',
    profile: { ...DEFAULT_PROFILE }
  });
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);

  // ── Channel Profile Settings Modal ──────────────────────────────────
  const [profileModalChannel, setProfileModalChannel] = useState<any | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isProfileModalOnboarding, setIsProfileModalOnboarding] = useState(false);

  // ── Area Selection Modal (Gaming/Podcast onboarding step 2) ──────────
  const [isAreaSelectorOpen, setIsAreaSelectorOpen] = useState(false);
  const [areaSelectorChannel, setAreaSelectorChannel] = useState<any | null>(null);
  const [areaSelectorCategory, setAreaSelectorCategory] = useState<ChannelCategory | null>(null);
  const [areaSelectorVideoId, setAreaSelectorVideoId] = useState<string | null>(null);
  const [areaSelectorSaving, setAreaSelectorSaving] = useState(false);
  // Gaming ROI state for area selector
  const [areaGameplayRoi, setAreaGameplayRoi] = useState<NormalizedRect>(getDefaultGameplayRoi());
  const [areaFacecamRoi, setAreaFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [areaFacecamPlacement, setAreaFacecamPlacement] = useState<any>('top_right');
  const [areaFacecamOutputRect, setAreaFacecamOutputRect] = useState<NormalizedRect>(getDefaultFacecamOutputRect());
  const [areaHookHeadingEnabled, setAreaHookHeadingEnabled] = useState(true);
  const [areaHookHeadingStyle, setAreaHookHeadingStyle] = useState<'white_banner' | 'top_clean' | 'none'>('white_banner');
  const [areaHookHeadingRect, setAreaHookHeadingRect] = useState<NormalizedRect>({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
  const [areaHookHeadingText, setAreaHookHeadingText] = useState('');
  const [areaCaptionStyle, setAreaCaptionStyle] = useState<string>('hormozi');
  const [areaCaptionRect, setAreaCaptionRect] = useState<NormalizedRect>({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });

  // ── Paginated Videos State ───────────────────────────────────────────
  const [expandedChannels, setExpandedChannels] = useState<Record<string, boolean>>({});
  const [videoData, setVideoData] = useState<Record<string, PaginatedVideosResponse>>({});
  const [videoPages, setVideoPages] = useState<Record<string, number>>({});
  const [videoSortModes, setVideoSortModes] = useState<Record<string, 'latest' | 'most_viewed'>>({});
  const [loadingVideos, setLoadingVideos] = useState<Record<string, boolean>>({});
  const [processingVideo, setProcessingVideo] = useState<string | null>(null);

  // ── Pending Decisions & Countdown Toast ──────────────────────────────
  const [pendingDecisions, setPendingDecisions] = useState<VideoDecision[]>([]);
  const [activeDecision, setActiveDecision] = useState<VideoDecision | null>(null);
  const [countdownRemaining, setCountdownRemaining] = useState<number>(0);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);

  // ── Per-Video Customization Modal (120s Lease) ────────────────────────
  const [customizingDecision, setCustomizingDecision] = useState<VideoDecision | null>(null);
  const [customOverrides, setCustomOverrides] = useState<ChannelProcessingProfile>({ ...DEFAULT_PROFILE });
  const [savingCustomOverrides, setSavingCustomOverrides] = useState(false);

  // ── Decision History ─────────────────────────────────────────────────
  const [decisionHistory, setDecisionHistory] = useState<DecisionHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // ── Paginated Videos ─────────────────────────────────────────────────
  const fetchChannelVideos = async (channelId: string, page: number = 1, overrideSort?: 'latest' | 'most_viewed') => {
    setLoadingVideos(prev => ({ ...prev, [channelId]: true }));
    const activeSort = overrideSort || videoSortModes[channelId] || 'latest';
    try {
      const res = await getChannelVideos(channelId, page, 8, activeSort, 50);
      setVideoData(prev => ({ ...prev, [channelId]: res }));
      setVideoPages(prev => ({ ...prev, [channelId]: page }));
      setExpandedChannels(prev => ({ ...prev, [channelId]: true }));

      // Restore selected video if previously saved for this channel
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const storedVidId = sp.get('video') || localStorage.getItem('last_automation_video_id');
        if (storedVidId && res.items) {
          const match = res.items.find(v => v.id === storedVidId);
          if (match) {
            setSelectedVideo({
              id: match.id,
              url: match.url,
              title: match.title,
              channelId
            });
          }
        }
      }
    } catch (e: any) {
      console.error('Failed to load channel videos:', e);
      setError(`Failed to retrieve channel videos: ${e.message}`);
    }
    setLoadingVideos(prev => ({ ...prev, [channelId]: false }));
  };

  // ── Historical Video Processing State (Two-Action Model) ───────────────
  const [historicalChannelId, setHistoricalChannelId] = useState<string | null>(null);
  const [historicalPrimaryAction, setHistoricalPrimaryAction] = useState<'recent' | 'old' | 'new_only'>('recent');
  const [historicalOldRanking, setHistoricalOldRanking] = useState<'most_viewed' | 'latest'>('most_viewed');
  const [historicalMode, setHistoricalMode] = useState<HistoricalSelectionMode>('latest');
  const [historicalCount, setHistoricalCount] = useState<number>(3);
  const [historicalSinceDate, setHistoricalSinceDate] = useState<string>('');
  const [historicalSearchDepth, setHistoricalSearchDepth] = useState<number>(50);
  const [showAdvancedHistorical, setShowAdvancedHistorical] = useState<boolean>(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [historicalPreview, setHistoricalPreview] = useState<HistoricalPreviewResponse | null>(null);
  const [showHistoricalModal, setShowHistoricalModal] = useState<boolean>(false);
  const [isSubmittingHistorical, setIsSubmittingHistorical] = useState<boolean>(false);

  const openHistoricalProcessor = (channelId: string, initialAction: 'recent' | 'old' | 'new_only' = 'recent') => {
    setHistoricalChannelId(channelId);
    setHistoricalPrimaryAction(initialAction);
    if (initialAction === 'recent') {
      setHistoricalMode('latest');
      setHistoricalCount(3);
    } else if (initialAction === 'old') {
      setHistoricalMode(historicalOldRanking);
      setHistoricalCount(5);
    } else {
      setHistoricalMode('new_only');
    }
    setHistoricalSinceDate('');
    setHistoricalPreview(null);
    setShowHistoricalModal(true);
  };

  const loadHistoricalPreview = async () => {
    if (!historicalChannelId) return;
    setIsLoadingPreview(true);
    setError('');
    try {
      const res = await getHistoricalPreview(historicalChannelId, {
        mode: historicalMode,
        count: Math.max(1, Math.min(Number(historicalCount) || 3, 20)),
        since_date: historicalSinceDate ? historicalSinceDate : null,
        max_search_depth: Math.max(10, Math.min(Number(historicalSearchDepth) || 50, 250)),
      });
      setHistoricalPreview(res);
    } catch (e: any) {
      setError(`Failed to generate historical preview: ${e.message || 'Server error'}`);
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const executeHistoricalBatch = async () => {
    if (!historicalChannelId) return;
    if (historicalMode !== 'new_only' && !historicalPreview) return;
    setIsSubmittingHistorical(true);
    setError('');
    setMsg('');
    try {
      const targetIds = (historicalPreview?.items || [])
        .filter(item => item.selected_for_queue)
        .map(item => item.id);

      const res = await processHistoricalBatch(historicalChannelId, {
        mode: historicalMode,
        video_ids: targetIds,
      });

      if (historicalMode === 'new_only') {
        setMsg(`✅ ${res.message || 'Auto Monitor active for future uploads.'}`);
      } else {
        let successText = `🚀 Historical batch queued! ${res.queued_count} video(s) queued for processing.`;
        if (res.already_processing_count > 0) {
          successText += ` (${res.already_processing_count} already processing)`;
        }
        setMsg(successText);
      }
      setShowHistoricalModal(false);
      setHistoricalPreview(null);
      fetchChannelVideos(historicalChannelId, videoPages[historicalChannelId] || 1);
      loadHistory();
      load();
    } catch (e: any) {
      setError(`Failed to execute historical batch: ${e.message || 'Server error'}`);
    } finally {
      setIsSubmittingHistorical(false);
    }
  };

  // ── Load Baseline Data ───────────────────────────────────────────────
  const load = () => {
    setLoading(true);
    Promise.all([
      listChannels().catch(() => []),
      getDestinations().catch(() => [])
    ]).then(([channelData, destData]) => {
      setChannels(channelData || []);
      setDestinations(destData || []);
      setLoading(false);
    }).catch(() => setLoading(false));
  };

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const hist = await getDecisionHistory(50);
      setDecisionHistory(hist || []);
    } catch (e: any) {
      console.error('Failed to load decision history:', e);
    }
    setLoadingHistory(false);
  };

  useEffect(() => {
    load();
    loadHistory();

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const urlCh = sp.get('channel') || localStorage.getItem('last_automation_channel_id');
      if (urlCh) {
        setTimeout(() => {
          setSelectedChannelId(urlCh);
          fetchChannelVideos(urlCh, 1);
        }, 0);
      }
    }
  }, []);

  // Auto-deselect if the selected channel is not in monitoredChannels
  useEffect(() => {
    if (selectedChannelId && monitoredChannels.length > 0) {
      if (!monitoredChannels.some(c => c.id === selectedChannelId)) {
        setSelectedChannelId('');
        setSelectedVideo(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('last_automation_channel_id');
          localStorage.removeItem('last_automation_video_id');
        }
      }
    }
  }, [monitoredChannels, selectedChannelId]);

  // ── 20-Second Decision Polling & Realtime Ticking ─────────────────────
  useEffect(() => {
    const pollPending = async () => {
      try {
        const decs = await getPendingDecisions();
        setPendingDecisions(decs || []);

        // Target decision awaiting settings or in customization
        const awaiting = decs.find(d => d.status === 'awaiting_settings' || d.status === 'customizing');
        if (awaiting) {
          setActiveDecision(awaiting);
          setCountdownRemaining(awaiting.remaining_seconds);
        } else {
          setActiveDecision(null);
        }
      } catch (err) {
        // Silent poll error
      }
    };

    pollPending();
    const interval = setInterval(pollPending, 3000);
    return () => clearInterval(interval);
  }, []);

  // Countdown timer tick down every 1 second
  useEffect(() => {
    if (!activeDecision || countdownRemaining <= 0) return;
    const timer = setInterval(() => {
      setCountdownRemaining(prev => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeDecision, countdownRemaining]);

  // ── Add Channel ──────────────────────────────────────────────────────
  const handleAdd = async () => {
    if (!form.channel_url.trim()) return;
    const chosenDests = form.destination_channel_ids.length > 0
      ? form.destination_channel_ids
      : (form.publish_destination_id ? [form.publish_destination_id] : []);
    if (form.auto_publish && chosenDests.length === 0) {
      setError('Cannot enable auto-publish without selecting at least one valid publishing destination.');
      return;
    }
    setAdding(true);
    setError('');
    setMsg('');
    try {
      const res = await addChannel({
        channel_url: form.channel_url.trim(),
        auto_clip: form.auto_clip,
        auto_publish: form.auto_publish,
        destination_channel_ids: chosenDests,
        publish_destination_id: chosenDests[0] || undefined,
        processing_profile: form.profile
      });
      setMsg(`✅ Successfully monitored: ${res.channel_name}`);
      setForm({
        channel_url: '',
        auto_clip: true,
        auto_publish: false,
        destination_channel_ids: [],
        publish_destination_id: '',
        profile: { ...DEFAULT_PROFILE }
      });
      await load();

      setSelectedChannelId(res.id);
      fetchChannelVideos(res.id, 1);
      if (typeof window !== 'undefined') {
        localStorage.setItem('last_automation_channel_id', res.id);
      }

      // Sequential Profile Settings Modal: auto-trigger immediately upon creation
      const createdChannel = {
        id: res.id,
        channel_name: res.channel_name,
        thumbnail_url: res.thumbnail_url || null,
        processing_profile: res.processing_profile || null,
        destinations: res.destinations || [],
        destination_channel_ids: res.destination_channel_ids || [],
        destination_instagram_account_ids: (res as any).destination_instagram_account_ids || (res.processing_profile as any)?.destination_instagram_account_ids || [],
        publish_destination_id: res.publish_destination_id || null,
        auto_publish: res.auto_publish || false,
        auto_publish_youtube: res.auto_publish || (res.processing_profile as any)?.auto_publish_youtube || false,
        auto_publish_instagram: (res as any).auto_publish_instagram || (res.processing_profile as any)?.auto_publish_instagram || false,
      };
      setProfileModalChannel(createdChannel);
      setIsProfileModalOnboarding(true);
      setIsProfileModalOpen(true);
    } catch (e: any) {
      setError(e.message || 'Failed to add channel');
    }
    setAdding(false);
  };

  const handleToggle = async (id: string, field: string, val: any) => {
    const targetCh = channels.find(c => c.id === id);
    const hasDests = (targetCh?.destinations && targetCh.destinations.length > 0) || !!targetCh?.publish_destination_id;
    if (field === 'auto_publish' && val === true && !hasDests) {
      setError('Cannot enable auto-publish: Please map at least one destination channel first.');
      return;
    }
    if (field === 'publish_destination_id' && !val && targetCh?.auto_publish) {
      try {
        await updateChannel(id, { publish_destination_id: null, auto_publish: false });
        setChannels(ch => ch.map(c => c.id === id ? { ...c, publish_destination_id: null, auto_publish: false } : c));
      } catch (e: any) {
        setError(e.message || 'Failed to update destination');
      }
      return;
    }
    try {
      await updateChannel(id, { [field]: val });
      setChannels(ch => ch.map(c => c.id === id ? { ...c, [field]: val } : c));
    } catch (e: any) {
      setError(e.message || `Failed to update ${field}`);
    }
  };

  // ── Area Selector: triggered after profile save for Gaming/Podcast ───
  const handleProfileSaveAndNext = async (
    channelId: string,
    profile: ChannelProcessingProfile,
    category: ChannelCategory,
    destinationIds?: string[],
    autoPublish?: boolean,
    destinationInstagramAccountIds?: string[],
    autoPublishInstagram?: boolean
  ) => {
    // 1. Save the profile first + destination routing
    try {
      const updates: any = { processing_profile: profile as any };
      if (destinationIds !== undefined) {
        updates.destination_channel_ids = destinationIds;
      }
      if (autoPublish !== undefined) {
        updates.auto_publish = autoPublish;
        updates.auto_publish_youtube = autoPublish;
      }
      if (destinationInstagramAccountIds !== undefined) {
        updates.destination_instagram_account_ids = destinationInstagramAccountIds;
      }
      if (autoPublishInstagram !== undefined) {
        updates.auto_publish_instagram = autoPublishInstagram;
      }
      await updateChannel(channelId, updates);

      if (destinationIds && destinationIds.length > 0) {
        await updateChannelDestinations(channelId, destinationIds);
      }

      setChannels(ch => ch.map(c => c.id === channelId ? {
        ...c,
        processing_profile: profile,
        ...(autoPublish !== undefined ? { auto_publish: autoPublish, auto_publish_youtube: autoPublish } : {}),
        ...(autoPublishInstagram !== undefined ? { auto_publish_instagram: autoPublishInstagram } : {}),
        ...(destinationInstagramAccountIds !== undefined ? { destination_instagram_account_ids: destinationInstagramAccountIds } : {}),
      } : c));
    } catch (e: any) {
      throw new Error(e?.message || 'Failed to save profile');
    }
    // 2. Close profile modal
    setIsProfileModalOpen(false);
    // 3. Find most recent video for this channel to load into area selector
    const ch = channels.find(c => c.id === channelId);
    const vids = videoData[channelId];
    const firstVid = vids?.items?.[0];
    const firstVidId = firstVid ? (extractYouTubeVideoId(firstVid.url || '') || firstVid.id) : null;
    // 4. Open area selector
    setAreaSelectorChannel(ch || { id: channelId, channel_name: 'Channel', thumbnail_url: null });
    setAreaSelectorCategory(category);
    setAreaSelectorVideoId(firstVidId);
    // Reset ROI to defaults
    setAreaGameplayRoi(getDefaultGameplayRoi());
    setAreaFacecamRoi(getDefaultFacecamRoi());
    setAreaFacecamPlacement('top_right');
    setAreaFacecamOutputRect(getDefaultFacecamOutputRect());
    setAreaHookHeadingEnabled(true);
    setAreaHookHeadingStyle('white_banner');
    setAreaHookHeadingRect({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
    setAreaHookHeadingText('');
    setIsAreaSelectorOpen(true);
    // Also fetch latest videos if not already loaded
    if (!vids) fetchChannelVideos(channelId, 1);
  };

  const handleAreaSelectorStartMonitoring = async () => {
    if (!areaSelectorChannel) return;
    setAreaSelectorSaving(true);
    // Save area config + captions into the profile category_config
    try {
      const areaConfig = areaSelectorCategory === 'gaming'
        ? {
          gameplay_roi: areaGameplayRoi,
          facecam_roi: areaFacecamRoi,
          facecam_placement: areaFacecamPlacement,
          facecam_output_rect: areaFacecamOutputRect,
          hook_heading_enabled: areaHookHeadingEnabled,
          hook_heading_style: areaHookHeadingStyle,
          hook_heading_rect: areaHookHeadingRect,
          hook_heading_text: areaHookHeadingText,
          caption_style: areaCaptionStyle,
          caption_rect: areaCaptionRect,
        }
        : {
          host_roi: areaGameplayRoi,
          guest_roi: areaFacecamRoi,
          caption_style: areaCaptionStyle,
          caption_rect: areaCaptionRect,
        };

      const existing = channels.find(c => c.id === areaSelectorChannel.id);
      const updatedProfile: ChannelProcessingProfile = {
        ...(existing?.processing_profile || {}),
        category_config: areaConfig,
        caption_style: areaCaptionStyle || existing?.processing_profile?.caption_style,
      };
      await updateChannel(areaSelectorChannel.id, { processing_profile: updatedProfile as any });
      setChannels(ch => ch.map(c => c.id === areaSelectorChannel.id ? { ...c, processing_profile: updatedProfile } : c));
      setIsAreaSelectorOpen(false);

      // ── Auto-clip & publish the single most recent video immediately ──
      const vids = videoData[areaSelectorChannel.id]?.items;
      let targetVid = vids && vids.length > 0 ? vids[0] : null;
      if (!targetVid) {
        try {
          const fetched = await getChannelVideos(areaSelectorChannel.id, 1);
          if (fetched?.items && fetched.items.length > 0) {
            targetVid = fetched.items[0];
          }
        } catch (_) { }
      }

      if (targetVid) {
        try {
          await processChannelVideo(areaSelectorChannel.id, {
            video_id: targetVid.id,
            video_title: targetVid.title,
            video_url: targetVid.url,
          });
          setMsg('🚀 Monitoring active! Automatically launched clipping for latest video: "' + targetVid.title + '". Future uploads will be clipped & published 24/7.');
          fetchChannelVideos(areaSelectorChannel.id, 1);
          loadHistory();
        } catch (clipErr: any) {
          console.error('Initial auto-clipping notice:', clipErr);
          setMsg('✅ Monitoring active for ' + areaSelectorChannel.channel_name + '! Area config saved. 24/7 background monitoring active.');
        }
      } else {
        setMsg('✅ Monitoring active for ' + areaSelectorChannel.channel_name + '! 24/7 background monitoring active.');
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to save area config');
    } finally {
      setAreaSelectorSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Remove this channel from 24/7 monitoring?')) return;
    try {
      await deleteChannel(id);
      setChannels(ch => ch.filter(c => c.id !== id));
      if (selectedChannelId === id) {
        setSelectedChannelId('');
        setSelectedVideo(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('last_automation_channel_id');
          localStorage.removeItem('last_automation_video_id');
        }
      }
      setMsg('Channel removed from monitoring.');
    } catch (e: any) {
      setError(e.message || 'Failed to delete channel');
    }
  };

  const handleCheckNow = async (id: string) => {
    setChecking(id);
    setError('');
    setMsg('');
    try {
      const res = await checkChannelNow(id);
      setMsg(`Found ${res.new_videos_found} new video(s) during check.`);
      if (expandedChannels[id]) {
        fetchChannelVideos(id, videoPages[id] || 1);
      }
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to check channel uploads');
    }
    setChecking(null);
    load();
  };

  const handleToggleSortMode = (channelId: string, mode: 'latest' | 'most_viewed') => {
    setVideoSortModes(prev => ({ ...prev, [channelId]: mode }));
    setVideoPages(prev => ({ ...prev, [channelId]: 1 }));
    fetchChannelVideos(channelId, 1, mode);
  };

  const handleSelectChannel = (channelId: string) => {
    if (selectedChannelId === channelId) {
      // Toggle deselection: deselect channel and return to global overview
      setSelectedChannelId('');
      if (typeof window !== 'undefined') {
        localStorage.removeItem('last_automation_channel_id');
        localStorage.removeItem('last_automation_video_id');
      }
      setSelectedVideo(null);
      return;
    }

    setSelectedChannelId(channelId);
    if (typeof window !== 'undefined') {
      localStorage.setItem('last_automation_channel_id', channelId);
    }
    if (selectedVideo && selectedVideo.channelId !== channelId) {
      setSelectedVideo(null);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('last_automation_video_id');
      }
    }
    fetchChannelVideos(channelId, 1);
  };

  const handleSelectVideo = (channelId: string, vid: any) => {
    if (vid.is_generated_short) {
      return; // Output Shorts cannot be selected as source videos
    }
    setSelectedChannelId(channelId);
    toggleSelectVideo(channelId, vid);
    const videoDataObj = {
      id: vid.id,
      url: vid.url,
      title: vid.title,
      channelId
    };
    setSelectedVideo(videoDataObj);
    if (typeof window !== 'undefined') {
      localStorage.setItem('last_automation_channel_id', channelId);
      localStorage.setItem('last_automation_video_id', videoDataObj.id);
    }
  };

  const toggleSelectVideo = (channelId: string, vid: any) => {
    if (vid.is_generated_short) {
      return; // Output Shorts cannot be selected as source videos
    }
    setSelectedChannelId(channelId);
    setSelectedVideos(prev => {
      const copy = { ...prev };
      if (copy[vid.id]) {
        delete copy[vid.id];
      } else {
        copy[vid.id] = {
          id: vid.id,
          url: vid.url,
          title: vid.title,
          duration: vid.duration,
          channelId
        };
      }
      return copy;
    });
  };

  const selectAllEligibleOnPage = (channelId: string) => {
    const pData = videoData[channelId];
    if (!pData || !pData.items) return;
    setSelectedChannelId(channelId);
    setSelectedVideos(prev => {
      const copy = { ...prev };
      pData.items.forEach((v: any) => {
        const isEligible = !v.is_processed && !v.job_id && !v.is_generated_short;
        if (isEligible) {
          copy[v.id] = {
            id: v.id,
            url: v.url,
            title: v.title,
            duration: v.duration,
            channelId
          };
        }
      });
      return copy;
    });
  };

  const clearSelection = () => {
    setSelectedVideos({});
  };

  // ── Batch Outcome & Selection Reconciliation Helper ────────────────────────
  const reconcileBatchOutcomes = (
    submittedVids: Array<{ id: string; title: string; channelId: string }>,
    res: any
  ) => {
    const succeededIds = new Set<string>();
    const returnedMap = new Map<string, any>();
    if (Array.isArray(res?.items)) {
      res.items.forEach((item: any) => {
        if (item.video_id) returnedMap.set(item.video_id, item);
      });
    }

    let queuedCount = 0;
    let alreadyCount = 0;
    let rejectedCount = 0;
    let failedCount = 0;
    let unresolvedCount = 0;
    const details: string[] = [];

    for (const v of submittedVids) {
      const item = returnedMap.get(v.id);
      if (!item) {
        unresolvedCount++;
        details.push(`"${v.title}": Unresolved (no outcome returned from server)`);
      } else if (item.status === 'queued') {
        queuedCount++;
        succeededIds.add(v.id);
      } else if (item.status === 'already_processing') {
        alreadyCount++;
        succeededIds.add(v.id);
      } else if (item.status === 'rejected') {
        rejectedCount++;
        details.push(`"${v.title}": Rejected (${item.error || 'Validation error'})`);
      } else if (item.status === 'failed') {
        failedCount++;
        details.push(`"${v.title}": Failed (${item.error || 'Dispatch error'})`);
      } else {
        unresolvedCount++;
        details.push(`"${v.title}": Unresolved (status: ${item.status})`);
      }
    }

    return {
      succeededIds,
      queuedCount,
      alreadyCount,
      rejectedCount,
      failedCount,
      unresolvedCount,
      details
    };
  };

  // ── Behavior B: Explicit Channel-Scoped Batch Action ──────────────────────
  const handleProcessChannelBatch = async (channelId: string) => {
    const vids = Object.values(selectedVideos).filter(v => v.channelId === channelId);
    if (vids.length === 0) return;

    setIsBatchProcessing(true);
    setError('');
    setMsg('');

    try {
      const payload = vids.map(v => ({
        video_id: v.id,
        video_url: v.url,
        video_title: v.title,
      }));
      const res = await processChannelVideosBatch(channelId, payload);
      const reconciliation = reconcileBatchOutcomes(vids, res);

      // Remove ONLY confirmed succeeded items for this channel; leave rejected/failed/unresolved items
      setSelectedVideos(prev => {
        const next = { ...prev };
        reconciliation.succeededIds.forEach(id => delete next[id]);
        return next;
      });

      const remainingForChannel = vids.length - reconciliation.succeededIds.size;
      const chObj = channels.find(c => c.id === channelId);
      const chName = chObj?.channel_name || channelId;

      if (reconciliation.rejectedCount > 0 || reconciliation.failedCount > 0 || reconciliation.unresolvedCount > 0) {
        setError(
          `⚠️ ${chName} batch partial result: ${reconciliation.queuedCount} queued, ` +
          `${reconciliation.alreadyCount} already processing. ${remainingForChannel} video(s) remain selected. ` +
          `Issues: [${reconciliation.details.join('; ')}]`
        );
      } else {
        let successMsg = `🚀 ${chName}: ${reconciliation.queuedCount} video${reconciliation.queuedCount === 1 ? '' : 's'} queued for processing!`;
        if (reconciliation.alreadyCount > 0) successMsg += ` (${reconciliation.alreadyCount} already processing)`;
        setMsg(successMsg);
      }

      fetchChannelVideos(channelId, videoPages[channelId] || 1);
      loadHistory();
    } catch (e: any) {
      setError(
        `Failed to dispatch batch for channel: ${e.message || 'Network / server error'}. ` +
        `Outcome uncertain; selection preserved. Retrying is safe against active jobs.`
      );
    }
    setIsBatchProcessing(false);
  };

  // ── Behavior A: Global Sticky Multi-Channel Action ───────────────────────
  const handleProcessGlobalBatch = async () => {
    const entries = Object.values(selectedVideos);
    if (entries.length === 0) return;

    // Group strictly by each video's own stored channelId
    const byChannel: Record<string, typeof entries> = {};
    const unassigned: typeof entries = [];

    entries.forEach(v => {
      if (!v.channelId) {
        unassigned.push(v);
      } else {
        if (!byChannel[v.channelId]) byChannel[v.channelId] = [];
        byChannel[v.channelId].push(v);
      }
    });

    if (unassigned.length > 0) {
      setError(`Cannot process ${unassigned.length} video(s): Missing channel association.`);
      return;
    }

    setIsBatchProcessing(true);
    setError('');
    setMsg('');

    const allSucceededIds = new Set<string>();
    const channelReports: Array<{
      channelId: string;
      channelName: string;
      queued: number;
      already: number;
      rejected: number;
      failed: number;
      unresolved: number;
      error?: string;
      details: string[];
    }> = [];

    for (const [chId, vids] of Object.entries(byChannel)) {
      const chObj = channels.find(c => c.id === chId);
      const chName = chObj?.channel_name || chId;
      try {
        const payload = vids.map(v => ({
          video_id: v.id,
          video_url: v.url,
          video_title: v.title,
        }));
        const res = await processChannelVideosBatch(chId, payload);
        const reconciliation = reconcileBatchOutcomes(vids, res);
        reconciliation.succeededIds.forEach(id => allSucceededIds.add(id));
        channelReports.push({
          channelId: chId,
          channelName: chName,
          queued: reconciliation.queuedCount,
          already: reconciliation.alreadyCount,
          rejected: reconciliation.rejectedCount,
          failed: reconciliation.failedCount,
          unresolved: reconciliation.unresolvedCount,
          details: reconciliation.details,
        });
      } catch (err: any) {
        channelReports.push({
          channelId: chId,
          channelName: chName,
          queued: 0,
          already: 0,
          rejected: 0,
          failed: vids.length,
          unresolved: 0,
          error: err.message || 'Network / server error',
          details: [`All ${vids.length} videos unresolved due to request error`],
        });
      }
    }

    // Reconcile selection state: remove only confirmed succeeded items across all channels
    setSelectedVideos(prev => {
      const next = { ...prev };
      allSucceededIds.forEach(id => delete next[id]);
      return next;
    });

    const totalQueued = channelReports.reduce((acc, r) => acc + r.queued, 0);
    const totalAlready = channelReports.reduce((acc, r) => acc + r.already, 0);
    const hasIssues = channelReports.some(r => r.rejected > 0 || r.failed > 0 || r.unresolved > 0 || r.error);

    if (hasIssues) {
      const remainingCount = entries.length - allSucceededIds.size;
      const issueSummaries = channelReports
        .filter(r => r.rejected > 0 || r.failed > 0 || r.unresolved > 0 || r.error)
        .map(r => {
          if (r.error) return `${r.channelName}: ${r.error} (outcome uncertain)`;
          return `${r.channelName}: ${r.details.join(', ')}`;
        });
      setError(
        `⚠️ Partial batch result: ${totalQueued} queued, ${totalAlready} already processing. ` +
        `Issues: [${issueSummaries.join('; ')}]. ${remainingCount} video(s) remain selected for review/retry.`
      );
    } else {
      let successMsg = `🚀 Successfully queued ${totalQueued} video${totalQueued === 1 ? '' : 's'} across ${Object.keys(byChannel).length} channel(s)!`;
      if (totalAlready > 0) successMsg += ` (${totalAlready} already processing)`;
      setMsg(successMsg);
    }

    // Refresh video lists for channels with successful submissions
    channelReports.filter(r => r.queued > 0 || r.already > 0).forEach(r => {
      fetchChannelVideos(r.channelId, videoPages[r.channelId] || 1);
    });
    loadHistory();
    setIsBatchProcessing(false);
  };

  const openBatchCustomizer = (channel: any) => {
    const channelId = channel.id;
    const vids = channelId === 'global'
      ? Object.values(selectedVideos)
      : Object.values(selectedVideos).filter(v => v.channelId === channelId);
    if (vids.length === 0) return;
    const tempDecision: VideoDecision = {
      id: `batch_${channelId}`,
      channel_id: channelId,
      channel_name: channel.channel_name || 'Channel',
      youtube_id: vids[0].id,
      video_title: `${vids.length} Selected Videos (Batch Overrides)`,
      youtube_url: vids[0].url,
      thumbnail_url: undefined,
      status: 'customizing',
      remaining_seconds: 120,
      channel_profile_snapshot: channel.processing_profile || DEFAULT_PROFILE,
      overrides: {}
    };
    setCustomizingDecision(tempDecision);
    setCustomOverrides({
      ...DEFAULT_PROFILE,
      ...(channel.processing_profile || {})
    });
  };

  const handleSaveBatchCustom = async () => {
    if (!customizingDecision) return;
    const targetChannelId = customizingDecision.channel_id;
    const entries = targetChannelId === 'global'
      ? Object.values(selectedVideos)
      : Object.values(selectedVideos).filter(v => v.channelId === targetChannelId);
    if (entries.length === 0) return;

    setSavingCustomOverrides(true);
    setError('');

    // Group by channel
    const byChannel: Record<string, typeof entries> = {};
    entries.forEach(v => {
      if (v.channelId) {
        if (!byChannel[v.channelId]) byChannel[v.channelId] = [];
        byChannel[v.channelId].push(v);
      }
    });

    const allSucceededIds = new Set<string>();
    const channelReports: Array<{
      channelId: string;
      channelName: string;
      queued: number;
      already: number;
      rejected: number;
      failed: number;
      unresolved: number;
      error?: string;
      details: string[];
    }> = [];

    try {
      for (const [chId, vids] of Object.entries(byChannel)) {
        const chObj = channels.find(c => c.id === chId);
        const chName = chObj?.channel_name || chId;
        try {
          const payload = vids.map(v => ({
            video_id: v.id,
            video_url: v.url,
            video_title: v.title,
          }));
          const res = await processChannelVideosBatch(chId, payload, customOverrides);
          const reconciliation = reconcileBatchOutcomes(vids, res);
          reconciliation.succeededIds.forEach(id => allSucceededIds.add(id));
          channelReports.push({
            channelId: chId,
            channelName: chName,
            queued: reconciliation.queuedCount,
            already: reconciliation.alreadyCount,
            rejected: reconciliation.rejectedCount,
            failed: reconciliation.failedCount,
            unresolved: reconciliation.unresolvedCount,
            details: reconciliation.details,
          });
        } catch (err: any) {
          channelReports.push({
            channelId: chId,
            channelName: chName,
            queued: 0,
            already: 0,
            rejected: 0,
            failed: vids.length,
            unresolved: 0,
            error: err.message || 'Network / server error',
            details: [`All ${vids.length} videos unresolved due to request error`],
          });
        }
      }

      setSelectedVideos(prev => {
        const next = { ...prev };
        allSucceededIds.forEach(id => delete next[id]);
        return next;
      });

      const totalQueued = channelReports.reduce((acc, r) => acc + r.queued, 0);
      const totalAlready = channelReports.reduce((acc, r) => acc + r.already, 0);
      const hasIssues = channelReports.some(r => r.rejected > 0 || r.failed > 0 || r.unresolved > 0 || r.error);

      if (hasIssues) {
        const remainingCount = entries.length - allSucceededIds.size;
        const issueSummaries = channelReports
          .filter(r => r.rejected > 0 || r.failed > 0 || r.unresolved > 0 || r.error)
          .map(r => {
            if (r.error) return `${r.channelName}: ${r.error} (outcome uncertain)`;
            return `${r.channelName}: ${r.details.join(', ')}`;
          });
        setError(
          `⚠️ Partial custom batch: ${totalQueued} queued, ${totalAlready} already processing. ` +
          `Issues: [${issueSummaries.join('; ')}]. ${remainingCount} video(s) remain selected for retry.`
        );
      } else {
        let successMsg = `🚀 Queued ${totalQueued} video${totalQueued === 1 ? '' : 's'} with custom overrides across ${Object.keys(byChannel).length} channel(s)!`;
        if (totalAlready > 0) successMsg += ` (${totalAlready} already processing)`;
        setMsg(successMsg);
      }

      setCustomizingDecision(null);
      channelReports.filter(r => r.queued > 0 || r.already > 0).forEach(r => {
        fetchChannelVideos(r.channelId, videoPages[r.channelId] || 1);
      });
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to dispatch batch custom processing');
    }
    setSavingCustomOverrides(false);
  };

  const toggleDiscoverVideos = (channelId: string) => {
    handleSelectChannel(channelId);
    if (expandedChannels[channelId]) {
      setExpandedChannels(prev => ({ ...prev, [channelId]: false }));
    } else {
      fetchChannelVideos(channelId, videoPages[channelId] || 1);
    }
  };

  const handleProcessVideoDefaults = async (channelId: string, vid: any) => {
    setProcessingVideo(vid.id);
    setError('');
    setMsg('');
    try {
      const res = await processChannelVideo(channelId, {
        video_id: vid.id,
        video_title: vid.title,
        video_url: vid.url,
      });
      if (res.status === 'already_processing') {
        setMsg(`ℹ️ "${vid.title}" is already being processed! (Job: ${res.job_id || 'Active'})`);
      } else {
        setMsg(`🚀 Processing initiated for "${vid.title}" with channel defaults! (Job: ${res.job_id || 'Queued'})`);
      }
      fetchChannelVideos(channelId, videoPages[channelId] || 1);
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to process video');
    }
    setProcessingVideo(null);
  };

  // ── Decision Toast Actions ───────────────────────────────────────────
  const handleApplyDefaultsDecision = async (decisionId: string) => {
    setActionInProgress(decisionId);
    setError('');
    try {
      const res = await applyDefaultsDecision(decisionId);
      setMsg(`✅ Applied defaults for video! Job ${res.job_id} scheduled.`);
      setActiveDecision(null);
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to apply defaults');
    }
    setActionInProgress(null);
  };

  const handleOpenCustomizer = async (decision: VideoDecision) => {
    setActionInProgress(decision.id);
    setError('');
    try {
      // Transition decision to customizing & acquire 120s lease
      const res = await customizeDecision(decision.id, undefined, decision.channel_id);
      setCustomizingDecision({
        ...decision,
        lease_token: res.lease_token,
      });
      const snapshot = decision.channel_profile_snapshot || DEFAULT_PROFILE;
      setCustomOverrides({
        ...DEFAULT_PROFILE,
        ...snapshot,
        ...(decision.overrides || {})
      });
    } catch (e: any) {
      setError(e.message || 'Failed to enter customization mode');
    }
    setActionInProgress(null);
  };

  const handleSaveAndProcessDecision = async () => {
    if (!customizingDecision) return;
    setSavingCustomOverrides(true);
    setError('');
    try {
      const res = await saveAndProcessDecision(
        customizingDecision.id,
        customOverrides,
        {
          lease_token: customizingDecision.lease_token,
          expected_status: 'customizing',
          channelId: customizingDecision.channel_id,
        }
      );
      setMsg(`🚀 Processing initiated with custom overrides! (Job: ${res.job_id})`);
      setCustomizingDecision(null);
      setActiveDecision(null);
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to save and process decision');
    }
    setSavingCustomOverrides(false);
  };

  const handleCancelDecisionAction = async (decisionId: string) => {
    if (!confirm('Are you sure you want to cancel processing for this video?')) return;
    setActionInProgress(decisionId);
    setError('');
    try {
      await cancelDecision(decisionId);
      setMsg('Video processing cancelled.');
      if (customizingDecision?.id === decisionId) {
        setCustomizingDecision(null);
      }
      setActiveDecision(null);
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to cancel decision');
    }
    setActionInProgress(null);
  };

  const openCustomizerFromDiscoveredVideo = (channelOrVid: any, maybeVid?: any) => {
    let channel: any;
    let vid: any;
    if (maybeVid !== undefined) {
      channel = channelOrVid;
      vid = maybeVid;
    } else {
      vid = channelOrVid;
      channel = channels.find(c => c.id === (vid?.channel_id || vid?.channelId || selectedChannelId))
        || channels.find(c => videoData[c.id]?.items?.some((item: any) => item.id === vid?.id))
        || channels[0]
        || { id: 'unknown', channel_name: 'Channel' };
    }
    // Manually create mock/temporary decision state for this discovered video
    const tempDecision: VideoDecision = {
      id: `manual_${vid.id}`,
      channel_id: channel.id,
      channel_name: channel.channel_name || 'Channel',
      youtube_id: vid.id,
      video_title: vid.title,
      youtube_url: vid.url,
      thumbnail_url: vid.thumbnail,
      status: 'customizing',
      remaining_seconds: 120,
      channel_profile_snapshot: channel.processing_profile || DEFAULT_PROFILE,
      overrides: {}
    };
    setCustomizingDecision(tempDecision);
    setCustomOverrides({
      ...DEFAULT_PROFILE,
      ...(channel.processing_profile || {})
    });
  };

  const handleSaveDiscoveredVideoCustom = async () => {
    if (!customizingDecision) return;
    setSavingCustomOverrides(true);
    setError('');
    try {
      if (customizingDecision.id.startsWith('manual_')) {
        const res = await processChannelVideo(
          customizingDecision.channel_id,
          {
            video_id: customizingDecision.youtube_id,
            video_title: customizingDecision.video_title,
            video_url: customizingDecision.youtube_url,
          },
          customOverrides
        );
        setMsg(`🚀 Custom processing queued for "${customizingDecision.video_title}"! (Job: ${res.job_id})`);
      } else {
        await saveAndProcessDecision(customizingDecision.id, customOverrides);
      }
      setCustomizingDecision(null);
      loadHistory();
    } catch (e: any) {
      setError(e.message || 'Failed to dispatch custom video processing');
    }
    setSavingCustomOverrides(false);
  };

  const renderDiscoveredVideos = (ch: any) => {
    const pData = videoData[ch.id];
    const isVidsLoading = !!loadingVideos[ch.id];
    const currentPage = videoPages[ch.id] || 1;

    return (
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: 'rgba(0,0,0,0.4)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: '16px 20px',
          marginBottom: 12
        }}
      >
        {/* ── Historical Video Processing Section ───────────── */}
        <div style={{
          background: 'linear-gradient(135deg, rgba(30,27,75,0.7) 0%, rgba(15,23,42,0.85) 100%)',
          border: '1px solid rgba(139,92,246,0.3)',
          borderRadius: 10,
          padding: '10px 14px',
          marginBottom: 12,
          boxShadow: '0 4px 16px rgba(0,0,0,0.25)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 13 }}>⏳</span>
                <h4 style={{ fontSize: 12.5, fontWeight: 700, color: '#fff', margin: 0 }}>
                  Historical Video Processing
                </h4>
              </div>
              <p style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2, marginBottom: 0 }}>
                Choose which previously uploaded videos to process. New videos will continue to be monitored automatically.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: '#34d399', background: 'rgba(16,185,129,0.08)', padding: '2px 8px', borderRadius: 5, border: '1px solid rgba(16,185,129,0.2)' }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#10b981', display: 'inline-block' }} />
              <span>24/7 Auto Monitor Active</span>
            </div>
          </div>

          {/* Two Primary Action Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 6 }}>
            <div
              onClick={() => openHistoricalProcessor(ch.id, 'recent')}
              style={{
                padding: '8px 12px',
                background: 'linear-gradient(135deg, rgba(99,102,241,0.12) 0%, rgba(255,255,255,0.03) 100%)',
                borderRadius: 8,
                border: '1px solid rgba(99,102,241,0.3)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                display: 'flex',
                flexDirection: 'column',
                gap: 2
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--accent)' }}>⚡ Upload Recent Videos</span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Primary Choice 1 &rarr;</span>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.3 }}>
                Process newest historical uploads with optional count and date cutoff.
              </div>
            </div>

            <div
              onClick={() => openHistoricalProcessor(ch.id, 'old')}
              style={{
                padding: '8px 12px',
                background: 'linear-gradient(135deg, rgba(236,72,153,0.12) 0%, rgba(255,255,255,0.03) 100%)',
                borderRadius: 8,
                border: '1px solid rgba(236,72,153,0.3)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                display: 'flex',
                flexDirection: 'column',
                gap: 2
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#ec4899' }}>⏳ Upload Old Videos</span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Primary Choice 2 &rarr;</span>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.3 }}>
                Backfill earlier uploads, ranked by YouTube view counts or date.
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h4 style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', margin: 0 }}>
              🎥 Discovered Videos from {ch.channel_name} (Page {currentPage})
            </h4>
            {pData && (
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                Showing {pData.items?.length || 0} videos
              </span>
            )}

            {/* Segmented Sort Controls (Latest vs Most Viewed) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 3, background: 'rgba(255,255,255,0.04)', padding: '2px 4px', borderRadius: 6, border: '1px solid var(--border)' }}>
              <button
                type="button"
                onClick={() => handleToggleSortMode(ch.id, 'latest')}
                style={{
                  fontSize: 10,
                  padding: '2px 6px',
                  borderRadius: 4,
                  border: 'none',
                  cursor: 'pointer',
                  background: (videoSortModes[ch.id] || 'latest') === 'latest' ? 'var(--accent)' : 'transparent',
                  color: (videoSortModes[ch.id] || 'latest') === 'latest' ? '#fff' : 'var(--text-muted)',
                  fontWeight: (videoSortModes[ch.id] || 'latest') === 'latest' ? 600 : 400,
                  transition: 'all 0.15s ease'
                }}
              >
                📅 Latest
              </button>
              <button
                type="button"
                onClick={() => handleToggleSortMode(ch.id, 'most_viewed')}
                style={{
                  fontSize: 10,
                  padding: '2px 6px',
                  borderRadius: 4,
                  border: 'none',
                  cursor: 'pointer',
                  background: videoSortModes[ch.id] === 'most_viewed' ? '#ec4899' : 'transparent',
                  color: videoSortModes[ch.id] === 'most_viewed' ? '#fff' : 'var(--text-muted)',
                  fontWeight: videoSortModes[ch.id] === 'most_viewed' ? 600 : 400,
                  transition: 'all 0.15s ease'
                }}
              >
                🔥 Most Viewed
              </button>
            </div>
            {videoSortModes[ch.id] === 'most_viewed' && (
              <span className="badge badge-primary" style={{ fontSize: 9.5, padding: '1px 5px', background: 'rgba(236,72,153,0.15)', color: '#f472b6', border: '1px solid rgba(236,72,153,0.3)' }}>
                Ranked by view count
              </span>
            )}
          </div>

          {/* Pagination & Multi-Selection Controls */}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ fontSize: 10, padding: '3px 6px', color: 'var(--accent)' }}
              onClick={() => selectAllEligibleOnPage(ch.id)}
              title="Select all uncompleted videos on this page"
            >
              ☑️ Select All Eligible
            </button>
            {Object.values(selectedVideos).filter(v => v.channelId === ch.id).length > 0 && (
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 10, padding: '3px 6px' }}
                onClick={clearSelection}
              >
                ✖️ Clear ({Object.values(selectedVideos).filter(v => v.channelId === ch.id).length})
              </button>
            )}
            <div style={{ width: 1, height: 14, background: 'var(--border)', margin: '0 2px' }} />
            <button
              className="btn-ghost"
              style={{ fontSize: 10, padding: '3px 7px' }}
              disabled={currentPage <= 1 || isVidsLoading}
              onClick={() => fetchChannelVideos(ch.id, currentPage - 1)}
            >
              &larr; Prev
            </button>
            <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Page {currentPage}
            </span>
            <button
              className="btn-ghost"
              style={{ fontSize: 10, padding: '3px 7px' }}
              disabled={!pData?.has_more || isVidsLoading}
              onClick={() => fetchChannelVideos(ch.id, currentPage + 1)}
            >
              Next &rarr;
            </button>
            <button
              className="btn-ghost"
              style={{ fontSize: 10, padding: '3px 6px', marginLeft: 2 }}
              onClick={() => fetchChannelVideos(ch.id, currentPage)}
              disabled={isVidsLoading}
              title="Refresh videos"
            >
              🔄
            </button>
          </div>
        </div>

        {/* Channel Batch Action Bar (if videos selected for this channel) */}
        {Object.values(selectedVideos).filter(v => v.channelId === ch.id).length > 0 && (
          <div style={{
            background: 'linear-gradient(135deg, rgba(99,102,241,0.18) 0%, rgba(30,41,59,0.9) 100%)',
            border: '1px solid var(--accent)',
            borderRadius: 8,
            padding: '8px 12px',
            marginBottom: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 14 }}>📌</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                {Object.values(selectedVideos).filter(v => v.channelId === ch.id).length} video(s) selected
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                Ready for batch processing
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 10.5, padding: '4px 10px', borderRadius: 6 }}
                disabled={isBatchProcessing}
                onClick={() => openBatchCustomizer(ch)}
              >
                ⚙️ Customize Batch
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: 10.5, padding: '4px 12px', borderRadius: 6 }}
                disabled={isBatchProcessing}
                onClick={() => handleProcessChannelBatch(ch.id)}
              >
                {isBatchProcessing ? '⏳ Queuing...' : `🚀 Start Processing (${Object.values(selectedVideos).filter(v => v.channelId === ch.id).length})`}
              </button>
            </div>
          </div>
        )}

        {isVidsLoading ? (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 11.5 }}>
            Fetching channel videos with pagination...
          </div>
        ) : !pData || pData.items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-muted)', fontSize: 11.5 }}>
            No videos found on this page. Click &ldquo;Scan RSS&rdquo; above to check for recent uploads.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(205px, 1fr))', gap: 10 }}>
            {pData.items.map((v: any) => {
              const isSelected = !!selectedVideos[v.id] || selectedVideo?.id === v.id;
              const isFailed = v.job_status === 'failed' || v.decision_status === 'failed';
              const isProcessed = v.is_processed || (v.job_status === 'completed');

              return (
                <div
                  key={v.id}
                  onClick={() => {
                    if (!v.is_generated_short) {
                      toggleSelectVideo(ch.id, v);
                    }
                  }}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: isSelected ? 'rgba(99,102,241,0.16)' : 'rgba(255,255,255,0.035)',
                    backdropFilter: 'blur(12px)',
                    border: isSelected ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.08)',
                    boxShadow: isSelected ? '0 0 14px rgba(99,102,241,0.3)' : '0 3px 10px rgba(0,0,0,0.2)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 8,
                    cursor: 'pointer',
                    transition: 'all 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {/* 16:9 YouTube Video Thumbnail */}
                    <YouTubeVideoThumbnail
                      videoId={v.id}
                      title={v.title}
                      thumbnailUrl={v.thumbnail}
                      duration={v.duration}
                    />

                    {/* Title, Checkbox and Badges */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, flex: 1, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={v.is_generated_short}
                          onChange={() => toggleSelectVideo(ch.id, v)}
                          onClick={(e) => e.stopPropagation()}
                          title={v.is_generated_short ? "ClipForge-generated output Short cannot be selected as a source video." : undefined}
                          style={{
                            marginTop: 1,
                            cursor: v.is_generated_short ? 'not-allowed' : 'pointer',
                            accentColor: 'var(--accent)',
                            flexShrink: 0,
                            width: 14,
                            height: 14,
                            opacity: v.is_generated_short ? 0.35 : 1
                          }}
                        />
                        <div
                          title={v.title}
                          style={{
                            fontSize: 11.5,
                            fontWeight: 600,
                            color: 'var(--text-primary)',
                            lineHeight: '1.3',
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            minHeight: '2.5em',
                          }}
                        >
                          {v.title}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                        {v.is_generated_short && (
                          <span
                            className="badge"
                            style={{
                              fontSize: 8.5,
                              padding: '1px 5px',
                              flexShrink: 0,
                              background: 'rgba(168,85,247,0.18)',
                              color: '#c084fc',
                              border: '1px solid rgba(168,85,247,0.4)'
                            }}
                            title={`ClipForge output Short generated from: ${v.parent_source_title || v.parent_source_id || 'source video'}`}
                          >
                            🎬 ClipForge Short
                          </span>
                        )}
                        {isFailed ? (
                          <span
                            className="badge badge-danger"
                            style={{ fontSize: 8.5, padding: '1px 5px', flexShrink: 0 }}
                            title={v.job_error || 'Processing failed'}
                          >
                            {v.is_generated_short ? '❌ Failed' : '❌ Failed'}
                          </span>
                        ) : isProcessed && !v.is_generated_short ? (
                          <span className="badge badge-success" style={{ fontSize: 8.5, padding: '1px 5px', flexShrink: 0 }}>
                            ✓ Done
                          </span>
                        ) : v.job_status ? (
                          <span className="badge badge-warning" style={{ fontSize: 8.5, padding: '1px 5px', flexShrink: 0 }}>
                            ⏳ {v.job_status}
                          </span>
                        ) : v.decision_status ? (
                          <span className="badge badge-warning" style={{ fontSize: 8.5, padding: '1px 5px', flexShrink: 0 }}>
                            {v.decision_status}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {v.is_generated_short && (v.parent_source_title || v.parent_source_id) && (
                      <div style={{ fontSize: 9.5, color: '#c084fc', paddingLeft: 20, display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
                        <span>Origin:</span>
                        {v.parent_source_id ? (
                          <a
                            href={`https://www.youtube.com/watch?v=${v.parent_source_id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={e => e.stopPropagation()}
                            style={{ color: 'var(--accent)', textDecoration: 'underline' }}
                          >
                            {v.parent_source_title || v.parent_source_id}
                          </a>
                        ) : (
                          <span>{v.parent_source_title}</span>
                        )}
                      </div>
                    )}

                    <div style={{ fontSize: 10, color: 'var(--text-muted)', paddingLeft: 20 }}>
                      Duration: {v.duration ? `${Math.round(v.duration)}s` : 'Unknown'} · {v.published_at || 'Recent'}{typeof v.view_count === 'number' ? ` · 👁️ ${v.view_count.toLocaleString()}` : ''}
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingTop: 2 }}>
                    <a
                      href={v.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={e => e.stopPropagation()}
                      style={{ fontSize: 10, color: 'var(--accent)', textDecoration: 'none' }}
                    >
                      🔗 YouTube
                    </a>

                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={processingVideo === v.id || v.is_generated_short}
                        onClick={(e) => {
                          e.stopPropagation();
                          openCustomizerFromDiscoveredVideo(v);
                        }}
                        style={{
                          fontSize: 10,
                          padding: '4px 8px',
                          fontWeight: 600,
                          borderRadius: 6,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          cursor: (processingVideo === v.id || v.is_generated_short) ? 'not-allowed' : 'pointer',
                          opacity: (processingVideo === v.id || v.is_generated_short) ? 0.6 : 1,
                        }}
                      >
                        ⚙️ Customize
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={processingVideo === v.id || v.is_generated_short}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleProcessVideoDefaults(ch.id, v);
                        }}
                        style={{
                          fontSize: 10,
                          padding: '4px 10px',
                          fontWeight: 600,
                          borderRadius: 6,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          cursor: (processingVideo === v.id || v.is_generated_short) ? 'not-allowed' : 'pointer',
                          opacity: (processingVideo === v.id || v.is_generated_short) ? 0.6 : 1,
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {processingVideo === v.id ? '⏳ Processing...' : '🚀 Process Video'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="animate-fade-up" style={{ paddingBottom: 60 }}>
        {/* ── Top Header ──────────────────────────────────────────────── */}
        <div style={{ marginBottom: 24, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 12, background: 'rgba(99, 102, 241, 0.15)', border: '1px solid rgba(129, 140, 248, 0.35)', marginBottom: 8 }}>
              <span style={{ fontSize: 10, fontWeight: 700, color: '#c0c1ff', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                ⚡ Automated Pipeline v4
              </span>
            </div>
            <h1
              style={{
                fontSize: 28,
                fontWeight: 800,
                fontFamily: "'Space Grotesk', sans-serif",
                background: 'linear-gradient(135deg, #ffffff 0%, #c0c1ff 60%, #818cf8 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                margin: 0,
              }}
            >
              🤖 Autonomous Channel Monitoring &amp; Intelligent Pipeline
            </h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 6, maxWidth: 840, lineHeight: 1.5 }}>
              Continuous 24/7 YouTube channel monitoring with persistent channel profiles, 20-second restart-safe configuration countdown, per-video customization overrides, and truthful Shorts duration compliance (&le; 30.0s).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn-ghost" onClick={() => { load(); loadHistory(); }} style={{ fontSize: 13, borderRadius: 8 }}>
              🔄 Refresh Status
            </button>
          </div>
        </div>

        {/* ── 20-Second Decision Countdown Banner Toast ────────────────── */}
        {activeDecision && (
          <div
            id="decision-countdown-toast"
            style={{
              background: 'linear-gradient(135deg, rgba(30, 27, 75, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%)',
              border: '2px solid rgba(129, 140, 248, 0.5)',
              borderRadius: 14,
              padding: '16px 20px',
              marginBottom: 24,
              boxShadow: '0 8px 32px rgba(99, 102, 241, 0.25), 0 0 0 1px rgba(255,255,255,0.05)',
              position: 'relative',
              overflow: 'hidden',
              backdropFilter: 'blur(12px)',
            }}
          >
            {/* Progress Bar */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 4,
                background: 'rgba(255, 255, 255, 0.1)',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${Math.max(0, Math.min(100, (countdownRemaining / (activeDecision.remaining_seconds || 20)) * 100))}%`,
                  background: 'linear-gradient(90deg, #6366f1, #a855f7, #ec4899)',
                  transition: 'width 1s linear',
                }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 12,
                    background: 'rgba(99, 102, 241, 0.2)',
                    border: '1px solid rgba(129, 140, 248, 0.4)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ fontSize: 16, fontWeight: 800, color: '#c0c1ff', fontFamily: 'monospace' }}>
                    {countdownRemaining}s
                  </span>
                  <span style={{ fontSize: 8, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Auto
                  </span>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                    <span className="badge badge-warning" style={{ fontSize: 10, padding: '2px 8px' }}>
                      ⚡ New Video Detected: Decision Pending
                    </span>
                    <span style={{ fontSize: 11, color: '#94a3b8' }}>
                      {activeDecision.channel_name}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      color: '#f8fafc',
                      maxWidth: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={activeDecision.video_title}
                  >
                    {activeDecision.video_title}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    Auto-processing will apply channel defaults in <strong style={{ color: '#c0c1ff' }}>{countdownRemaining}s</strong> unless customized.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={actionInProgress === activeDecision.id}
                  onClick={() => handleApplyDefaultsDecision(activeDecision.id)}
                  style={{
                    fontSize: 12,
                    padding: '8px 16px',
                    fontWeight: 700,
                    borderRadius: 8,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    boxShadow: '0 2px 10px rgba(99, 102, 241, 0.35)',
                  }}
                >
                  {actionInProgress === activeDecision.id ? '⏳ Applying...' : '🚀 Apply Defaults Now'}
                </button>

                <button
                  type="button"
                  className="btn-ghost"
                  disabled={actionInProgress === activeDecision.id}
                  onClick={() => handleOpenCustomizer(activeDecision)}
                  style={{
                    fontSize: 12,
                    padding: '8px 16px',
                    fontWeight: 600,
                    borderRadius: 8,
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  ⚙️ Customize Settings
                </button>

                <button
                  type="button"
                  className="btn-ghost"
                  disabled={actionInProgress === activeDecision.id}
                  onClick={() => handleCancelDecisionAction(activeDecision.id)}
                  style={{
                    fontSize: 12,
                    padding: '8px 12px',
                    color: '#f87171',
                    borderRadius: 8,
                    border: '1px solid rgba(239, 68, 68, 0.2)',
                  }}
                  title="Cancel processing for this video"
                >
                  ✕ Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Feedback Banners ────────────────────────────────────────── */}
        {(msg || error) && (
          <div className="glass" style={{ padding: 16, marginBottom: 24, borderRadius: 14, background: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              {msg && <div style={{ color: 'var(--success)', fontSize: 13, fontWeight: 600 }}>{msg}</div>}
              {error && <div style={{ color: 'var(--danger)', fontSize: 13, fontWeight: 600 }}>⚠️ {error}</div>}
            </div>
            {msg && (msg.includes('queued') || msg.includes('Processing initiated') || msg.includes('scheduled')) && (
              <Link
                href="/"
                className="btn-primary"
                style={{ fontSize: 12, padding: '6px 14px', borderRadius: 8, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                📊 View on Dashboard &rarr;
              </Link>
            )}
          </div>
        )}

        {/* ── Add Monitored Channel ────────────────────────────────────── */}
        <div className="glass" style={{ padding: 24, marginBottom: 28, borderRadius: 16, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)' }}>
          <div style={{ marginBottom: 14 }}>
            <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>➕ Add Monitored Channel</h2>
            <p id="channel-url-helper" style={{ fontSize: 12, color: "var(--text-muted)", margin: '4px 0 0 0' }}>
              Enter a YouTube channel link to start 24/7 automated monitoring. Adding a channel immediately opens profile setup for category, destination channels, and video framing.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <input
              id="channel-url"
              aria-label="YouTube Channel URL"
              aria-describedby="channel-url-helper"
              className="input-field"
              style={{ flex: 1, minWidth: 'min(100%, 260px)', borderRadius: 10 }}
              placeholder="https://www.youtube.com/@ChannelHandle or Channel URL"
              value={form.channel_url}
              onChange={e => setForm(f => ({ ...f, channel_url: e.target.value }))}
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <button className="btn-primary" onClick={handleAdd} disabled={adding || !form.channel_url.trim()} style={{ borderRadius: 10 }}>
              {adding ? '⏳ Adding Channel...' : '➕ Add Channel'}
            </button>
          </div>
        </div>

        {/* ── Monitored Channels List ─────────────────────────────────── */}
        <div className="glass" style={{ padding: 24, marginBottom: 28, borderRadius: 16, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
            <h2 style={{ fontSize: 17, fontWeight: 700 }}>
              📡 Monitored Channels
              <span style={{ marginLeft: 10, fontSize: 13, fontWeight: 400, color: 'var(--text-muted)' }}>
                {monitoredChannels.filter(c => c.is_active).length} active
              </span>
            </h2>
            <button className="btn-ghost" onClick={load} style={{ fontSize: 12, padding: '6px 12px' }}>
              🔄 Refresh Channels
            </button>
          </div>

          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[...Array(3)].map((_, i) => <div key={i} className="skeleton" style={{ height: 80, borderRadius: 10 }} />)}
            </div>
          ) : monitoredChannels.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>📡</div>
              <div style={{ fontSize: 14 }}>No monitored channels active.<br />Add a YouTube channel above or enable Automated Monitoring from Gaming Studio to start automating your clips pipeline.</div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
              {/* ── Left-Side Monitored Channel Profiles Sidebar ── */}
              <div
                style={{
                  width: 310,
                  minWidth: 280,
                  maxWidth: 340,
                  flexShrink: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, padding: '0 4px' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                    Monitored Profiles ({monitoredChannels.length})
                  </span>
                  {selectedChannelId && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChannelId('');
                        if (typeof window !== 'undefined') {
                          localStorage.removeItem('last_automation_channel_id');
                          localStorage.removeItem('last_automation_video_id');
                        }
                        setSelectedVideo(null);
                      }}
                      style={{
                        fontSize: 11,
                        color: 'var(--accent)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        fontWeight: 600,
                      }}
                    >
                      View All Overview
                    </button>
                  )}
                </div>

                {monitoredChannels.map((ch) => {
                  const isSelected = selectedChannelId === ch.id;
                  const initial = (ch.channel_name || 'C').charAt(0).toUpperCase();

                  return (
                    <div
                      key={ch.id}
                      id={"channel-profile-card-" + ch.id}
                      onClick={() => handleSelectChannel(ch.id)}
                      style={{
                        borderRadius: 16,
                        padding: '14px 16px',
                        cursor: 'pointer',
                        transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                        background: isSelected
                          ? 'linear-gradient(135deg, rgba(99, 102, 241, 0.22) 0%, rgba(30, 41, 59, 0.9) 100%)'
                          : 'rgba(15, 23, 42, 0.7)',
                        backdropFilter: 'blur(12px)',
                        border: isSelected
                          ? '2px solid #818cf8'
                          : '1px solid rgba(255, 255, 255, 0.08)',
                        boxShadow: isSelected
                          ? '0 0 18px rgba(99, 102, 241, 0.45), 0 6px 16px rgba(0, 0, 0, 0.5)'
                          : '0 2px 8px rgba(0, 0, 0, 0.2)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        position: 'relative',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {ch.thumbnail_url ? (
                          <img
                            src={ch.thumbnail_url}
                            alt={ch.channel_name}
                            style={{
                              width: 44,
                              height: 44,
                              borderRadius: '50%',
                              objectFit: 'cover',
                              border: isSelected ? '1px solid #818cf8' : '1px solid rgba(255, 255, 255, 0.15)',
                              boxShadow: isSelected
                                ? '0 0 14px rgba(99, 102, 241, 0.5), 0 0 0 2px rgba(129, 140, 248, 0.8)'
                                : ch.is_active
                                  ? '0 0 10px rgba(16, 185, 129, 0.35), 0 0 0 2px rgba(52, 211, 153, 0.6)'
                                  : '0 0 0 2px rgba(255, 255, 255, 0.15)',
                              flexShrink: 0,
                              transition: 'all 0.2s ease',
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: 44,
                              height: 44,
                              borderRadius: '50%',
                              background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
                              color: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: 800,
                              fontSize: 18,
                              border: isSelected ? '1px solid #818cf8' : '1px solid rgba(255, 255, 255, 0.15)',
                              boxShadow: isSelected
                                ? '0 0 14px rgba(99, 102, 241, 0.5), 0 0 0 2px rgba(129, 140, 248, 0.8)'
                                : ch.is_active
                                  ? '0 0 10px rgba(16, 185, 129, 0.35), 0 0 0 2px rgba(52, 211, 153, 0.6)'
                                  : '0 0 0 2px rgba(255, 255, 255, 0.15)',
                              flexShrink: 0,
                              transition: 'all 0.2s ease',
                            }}
                          >
                            {initial}
                          </div>
                        )}

                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: 700,
                              color: isSelected ? '#ffffff' : '#f1f5f9',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                            title={ch.channel_name}
                          >
                            {ch.channel_name}
                          </div>
                          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 600,
                                color: '#94a3b8',
                                background: 'rgba(255, 255, 255, 0.05)',
                                padding: '1px 6px',
                                borderRadius: 8,
                                border: '1px solid rgba(255, 255, 255, 0.08)',
                              }}
                            >
                              {ch.processing_profile?.category === 'gaming'
                                ? '🎮 Gaming'
                                : ch.processing_profile?.category === 'podcast'
                                  ? '🎙️ Podcast'
                                  : '🌐 Others'}
                            </span>
                          </div>

                          {/* Dual-Platform Auto-Publish Status Pills */}
                          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontSize: 9.5,
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: 6,
                                background: (ch.auto_publish || ch.auto_publish_youtube || ch.processing_profile?.auto_publish_youtube) ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255, 255, 255, 0.05)',
                                color: (ch.auto_publish || ch.auto_publish_youtube || ch.processing_profile?.auto_publish_youtube) ? '#34d399' : '#64748b',
                                border: (ch.auto_publish || ch.auto_publish_youtube || ch.processing_profile?.auto_publish_youtube) ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(255, 255, 255, 0.08)',
                              }}
                            >
                              {(ch.auto_publish || ch.auto_publish_youtube || ch.processing_profile?.auto_publish_youtube) ? '▶️ Shorts Auto: ON' : '▶️ Shorts Auto: OFF'}
                            </span>
                            <span
                              style={{
                                fontSize: 9.5,
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: 6,
                                background: (ch.auto_publish_instagram || ch.processing_profile?.auto_publish_instagram) ? 'rgba(236, 72, 153, 0.2)' : 'rgba(255, 255, 255, 0.05)',
                                color: (ch.auto_publish_instagram || ch.processing_profile?.auto_publish_instagram) ? '#f472b6' : '#64748b',
                                border: (ch.auto_publish_instagram || ch.processing_profile?.auto_publish_instagram) ? '1px solid rgba(236, 72, 153, 0.4)' : '1px solid rgba(255, 255, 255, 0.08)',
                              }}
                            >
                              {(ch.auto_publish_instagram || ch.processing_profile?.auto_publish_instagram) ? '📸 Reels Auto: ON' : '📸 Reels Auto: OFF'}
                            </span>
                          </div>

                          {/* Dual Destination Summary */}
                          <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            Destinations: ▶️ {ch.destinations && ch.destinations.length > 0 ? ch.destinations.map((d: any) => d.channel_name).join(', ') : (ch.publish_destination_id ? '1 mapped' : 'None')} · 📸 {(ch.destination_instagram_account_ids?.length || ch.processing_profile?.destination_instagram_account_ids?.length) ? `${ch.destination_instagram_account_ids?.length || ch.processing_profile?.destination_instagram_account_ids?.length} connected` : 'None'}
                          </div>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingTop: 8,
                          borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                        }}
                      >
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '3px 8px',
                            borderRadius: 10,
                            background: ch.is_active ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                            border: ch.is_active ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(245, 158, 11, 0.3)',
                          }}
                        >
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: ch.is_active ? '#10b981' : '#f59e0b',
                              boxShadow: ch.is_active ? '0 0 8px #10b981' : 'none',
                              display: 'inline-block',
                            }}
                          />
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              color: ch.is_active ? '#34d399' : '#fbbf24',
                            }}
                          >
                            {ch.is_active ? 'Active Monitoring' : 'Monitoring Paused'}
                          </span>
                        </div>

                        {isSelected ? (
                          <span
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              color: '#818cf8',
                              background: 'rgba(99, 102, 241, 0.25)',
                              padding: '3px 8px',
                              borderRadius: 8,
                              border: '1px solid rgba(129, 140, 248, 0.5)',
                              letterSpacing: '0.04em',
                            }}
                          >
                            ACTIVE PROFILE
                          </span>
                        ) : (
                          <span
                            style={{
                              fontSize: 10,
                              color: '#64748b',
                              fontWeight: 500,
                            }}
                          >
                            Click to expand
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ── Right-Side Detail Area ── */}
              <div style={{ flex: 1, minWidth: 0 }}>
                {selectedChannel ? (
                  /* Channel Detail Dashboard */
                  <div>
                    {/* Channel Header */}
                    <div
                      style={{
                        background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.85) 0%, rgba(15, 23, 42, 0.95) 100%)',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        borderRadius: 14,
                        padding: '20px 24px',
                        marginBottom: 20,
                        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                          {selectedChannel.thumbnail_url ? (
                            <img
                              src={selectedChannel.thumbnail_url}
                              alt={selectedChannel.channel_name}
                              style={{
                                width: 60,
                                height: 60,
                                borderRadius: 8,
                                objectFit: 'cover',
                                border: '2px solid rgba(255, 255, 255, 0.15)',
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                width: 60,
                                height: 60,
                                borderRadius: 8,
                                background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
                                color: '#fff',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 800,
                                fontSize: 24,
                                border: '2px solid rgba(255, 255, 255, 0.15)',
                              }}
                            >
                              {(selectedChannel.channel_name || 'C').charAt(0).toUpperCase()}
                            </div>
                          )}

                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                              <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0, color: '#f8fafc' }}>
                                {selectedChannel.channel_name}
                              </h2>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: '3px 8px',
                                  borderRadius: 6,
                                  background: selectedChannel.is_active ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                  color: selectedChannel.is_active ? '#34d399' : '#fbbf24',
                                  border: selectedChannel.is_active ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(245, 158, 11, 0.3)',
                                }}
                              >
                                {selectedChannel.is_active ? '● Active Monitoring' : '⏸️ Paused'}
                              </span>
                              <span className="badge" style={{ fontSize: 11, background: 'rgba(99, 102, 241, 0.15)', color: '#818cf8', border: '1px solid rgba(99, 102, 241, 0.3)' }}>
                                {selectedChannel.processing_profile?.category === 'gaming' ? '🎮 Gaming' : (selectedChannel.processing_profile?.category === 'podcast' ? '🎙️ Podcast' : '🌐 Others')}
                              </span>
                            </div>

                            <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12, color: '#94a3b8', flexWrap: 'wrap' }}>
                              <span>📹 Videos: <strong style={{ color: '#cbd5e1' }}>{videoData[selectedChannel.id]?.items?.length ?? selectedChannel.video_count ?? 0}</strong></span>
                              <span>⏱️ Check Interval: <strong style={{ color: '#cbd5e1' }}>Every {selectedChannel.check_interval_minutes || 15}m</strong></span>
                              <span>🔄 Last Sync: <strong style={{ color: '#cbd5e1' }}>{selectedChannel.checked_at_ist || selectedChannel.last_checked_at || 'Recently checked'}</strong></span>
                              <span>🎯 Destinations: <strong style={{ color: '#cbd5e1' }}>▶️ {selectedChannel.destinations?.length || (selectedChannel.publish_destination_id ? 1 : 0)} YouTube · 📸 {selectedChannel.destination_instagram_account_ids?.length || selectedChannel.processing_profile?.destination_instagram_account_ids?.length || 0} Instagram</strong></span>
                            </div>
                          </div>
                        </div>

                        {/* Back / Close (✕) button */}
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => setSelectedChannelId('')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '6px 12px',
                            borderRadius: 8,
                            fontSize: 12,
                            color: '#cbd5e1',
                            border: '1px solid rgba(255, 255, 255, 0.12)',
                            background: 'rgba(255, 255, 255, 0.04)',
                          }}
                          title="Deselect channel and return to global overview"
                        >
                          <span style={{ fontSize: 14 }}>✕</span>
                          <span>Close</span>
                        </button>
                      </div>

                      {/* Quick Action Buttons Toolbar */}
                      <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap', paddingTop: 14, borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ fontSize: 12, padding: '7px 14px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 6 }}
                          onClick={() => {
                            setProfileModalChannel(selectedChannel);
                            setIsProfileModalOnboarding(false);
                            setIsProfileModalOpen(true);
                          }}
                        >
                          <span>⚙️ Profile Settings</span>
                        </button>

                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ fontSize: 12, padding: '7px 14px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 6 }}
                          disabled={checking === selectedChannel.id}
                          onClick={() => handleCheckNow(selectedChannel.id)}
                        >
                          <span>{checking === selectedChannel.id ? '⏳ Scanning...' : '🔄 Scan Now (RSS)'}</span>
                        </button>

                        {/* 🗺️ Area Setup — gaming channels only */}
                        {selectedChannel.processing_profile?.category === 'gaming' && (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ fontSize: 12, padding: '7px 14px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 6 }}
                            onClick={() => {
                              const ch = selectedChannel;
                              const vids = videoData[ch.id];
                              const firstVid = vids?.items?.[0];
                              const firstVidId = firstVid ? (extractYouTubeVideoId(firstVid.url || '') || firstVid.id) : null;
                              const profile = ch.processing_profile;
                              setAreaSelectorChannel(ch);
                              setAreaSelectorCategory('gaming');
                              setAreaSelectorVideoId(firstVidId || null);
                              setAreaGameplayRoi(profile?.gameplay_roi || getDefaultGameplayRoi());
                              setAreaFacecamRoi(profile?.facecam_roi || getDefaultFacecamRoi());
                              setAreaFacecamPlacement(profile?.facecam_placement || 'top-right');
                              setAreaFacecamOutputRect(profile?.facecam_output_rect || getDefaultFacecamOutputRect());
                              setAreaHookHeadingEnabled(profile?.hook_heading_enabled ?? true);
                              setAreaHookHeadingStyle(profile?.hook_heading_style || 'white_banner');
                              setAreaHookHeadingRect(profile?.hook_heading_rect || { x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
                              setAreaHookHeadingText(profile?.hook_heading_text || '');
                              setAreaCaptionStyle(profile?.caption_style || null);
                              setAreaCaptionRect(profile?.caption_rect || { x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
                              setIsAreaSelectorOpen(true);
                            }}
                          >
                            <span>🗺️ Area Setup</span>
                          </button>
                        )}

                        {/* ▶️/⏸️ Toggle Monitoring */}
                        <button
                          type="button"
                          style={{
                            fontSize: 12, padding: '7px 14px', borderRadius: 8,
                            display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer',
                            background: selectedChannel.is_active ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)',
                            border: selectedChannel.is_active ? '1px solid rgba(245,158,11,0.4)' : '1px solid rgba(16,185,129,0.4)',
                            color: selectedChannel.is_active ? '#fbbf24' : '#34d399',
                          }}
                          onClick={() => handleToggle(selectedChannel.id, 'is_active', !selectedChannel.is_active)}
                        >
                          <span>{selectedChannel.is_active ? '⏸️ Pause Monitoring' : '▶️ Resume Monitoring'}</span>
                        </button>

                        {/* 🎬/⏹️ Toggle Auto-Clip */}
                        <button
                          type="button"
                          style={{
                            fontSize: 12, padding: '7px 14px', borderRadius: 8,
                            display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer',
                            background: selectedChannel.auto_clip ? 'rgba(99,102,241,0.15)' : 'rgba(255,255,255,0.05)',
                            border: selectedChannel.auto_clip ? '1px solid rgba(99,102,241,0.4)' : '1px solid rgba(255,255,255,0.12)',
                            color: selectedChannel.auto_clip ? '#a5b4fc' : '#94a3b8',
                          }}
                          onClick={() => handleToggle(selectedChannel.id, 'auto_clip', !selectedChannel.auto_clip)}
                        >
                          <span>{selectedChannel.auto_clip ? '🎬 Auto-Clip ON' : '⏹️ Auto-Clip OFF'}</span>
                        </button>

                        {/* ▶️ Toggle YouTube Shorts Auto-Publish */}
                        <button
                          type="button"
                          style={{
                            fontSize: 12, padding: '7px 14px', borderRadius: 8,
                            display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer',
                            background: (selectedChannel.auto_publish || selectedChannel.processing_profile?.auto_publish_youtube) ? 'rgba(16,185,129,0.15)' : 'rgba(255,255,255,0.05)',
                            border: (selectedChannel.auto_publish || selectedChannel.processing_profile?.auto_publish_youtube) ? '1px solid rgba(16,185,129,0.4)' : '1px solid rgba(255,255,255,0.12)',
                            color: (selectedChannel.auto_publish || selectedChannel.processing_profile?.auto_publish_youtube) ? '#6ee7b7' : '#94a3b8',
                          }}
                          onClick={() => handleToggle(selectedChannel.id, 'auto_publish', !selectedChannel.auto_publish)}
                        >
                          <span>{(selectedChannel.auto_publish || selectedChannel.processing_profile?.auto_publish_youtube) ? '▶️ Shorts Auto ON' : '▶️ Shorts Auto OFF'}</span>
                        </button>

                        {/* 📸 Toggle Instagram Reels Auto-Publish */}
                        <button
                          type="button"
                          style={{
                            fontSize: 12, padding: '7px 14px', borderRadius: 8,
                            display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer',
                            background: (selectedChannel.auto_publish_instagram || selectedChannel.processing_profile?.auto_publish_instagram) ? 'rgba(236,72,153,0.15)' : 'rgba(255,255,255,0.05)',
                            border: (selectedChannel.auto_publish_instagram || selectedChannel.processing_profile?.auto_publish_instagram) ? '1px solid rgba(236,72,153,0.4)' : '1px solid rgba(255,255,255,0.12)',
                            color: (selectedChannel.auto_publish_instagram || selectedChannel.processing_profile?.auto_publish_instagram) ? '#f472b6' : '#94a3b8',
                          }}
                          onClick={async () => {
                            const nextIg = !(selectedChannel.auto_publish_instagram || selectedChannel.processing_profile?.auto_publish_instagram);
                            const updatedProfile = { ...(selectedChannel.processing_profile || {}), auto_publish_instagram: nextIg };
                            try {
                              await updateChannel(selectedChannel.id, {
                                auto_publish_instagram: nextIg,
                                processing_profile: updatedProfile as any,
                              });
                              setChannels(prev => prev.map(c => c.id === selectedChannel.id ? {
                                ...c,
                                auto_publish_instagram: nextIg,
                                processing_profile: updatedProfile as any,
                              } : c));
                            } catch (e: any) {
                              setError(e?.message || 'Failed to toggle Instagram auto-publish');
                            }
                          }}
                        >
                          <span>{(selectedChannel.auto_publish_instagram || selectedChannel.processing_profile?.auto_publish_instagram) ? '📸 Reels Auto ON' : '📸 Reels Auto OFF'}</span>
                        </button>

                        <button
                          type="button"
                          className="btn-danger"
                          style={{ fontSize: 12, padding: '7px 14px', borderRadius: 8, marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}
                          onClick={() => handleDelete(selectedChannel.id)}
                        >
                          <span>🗑️ Remove</span>
                        </button>
                      </div>
                    </div>

                    {/* Monitored Videos List for selected channel */}
                    {renderDiscoveredVideos(selectedChannel)}
                  </div>
                ) : (
                  /* Global Monitoring Summary — Streamlined & De-cluttered */
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                      <div>
                        <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                          📊 Global Monitoring Dashboard
                        </h3>
                        <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 0 0' }}>
                          Continuous 24/7 YouTube channel ingestion, AI clipping, and automated publishing pipeline.
                        </p>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {monitoredChannels.length} channel{monitoredChannels.length === 1 ? '' : 's'} monitored
                      </div>
                    </div>

                    {/* 3 High-Level Metric Tiles */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginBottom: 24 }}>
                      <div style={{ padding: '16px 18px', borderRadius: 16, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)' }}>
                        <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>
                          📡 Monitored Profiles
                        </div>
                        <div style={{ fontSize: 26, fontWeight: 800, color: '#f8fafc', marginTop: 4 }}>
                          {monitoredChannels.length}
                        </div>
                        <div style={{ fontSize: 11, color: '#10b981', marginTop: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }}></span>
                          {monitoredChannels.filter(c => c.is_active).length} Active Monitoring 24/7
                        </div>
                      </div>

                      <div style={{ padding: '16px 18px', borderRadius: 16, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)' }}>
                        <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>
                          ⚡ Auto-Publishing Routing
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
                          <span style={{ fontSize: 26, fontWeight: 800, color: '#818cf8' }}>
                            {monitoredChannels.filter(c => c.auto_publish || c.auto_publish_youtube || c.processing_profile?.auto_publish_youtube || c.auto_publish_instagram || c.processing_profile?.auto_publish_instagram).length}
                          </span>
                          <span style={{ fontSize: 12, color: '#94a3b8' }}>channels active</span>
                        </div>
                        <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11, color: '#cbd5e1' }}>
                          <span style={{ color: '#34d399' }}>
                            ▶️ Shorts: {monitoredChannels.filter(c => c.auto_publish || c.auto_publish_youtube || c.processing_profile?.auto_publish_youtube).length}
                          </span>
                          <span style={{ color: '#f472b6' }}>
                            📸 Reels: {monitoredChannels.filter(c => c.auto_publish_instagram || c.processing_profile?.auto_publish_instagram).length}
                          </span>
                        </div>
                      </div>

                      <div style={{ padding: '16px 18px', borderRadius: 16, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255, 255, 255, 0.08)', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)' }}>
                        <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>
                          🔄 Ingestion Cadence
                        </div>
                        <div style={{ fontSize: 26, fontWeight: 800, color: '#06b6d4', marginTop: 4 }}>
                          15 mins
                        </div>
                        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                          Continuous RSS check frequency
                        </div>
                      </div>
                    </div>

                    {/* Clean Dedicated Selection Prompter */}
                    <div style={{
                      padding: '40px 24px',
                      borderRadius: 16,
                      background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.4) 0%, rgba(15, 23, 42, 0.7) 100%)',
                      backdropFilter: 'blur(12px)',
                      border: '1px dashed rgba(255, 255, 255, 0.15)',
                      textAlign: 'center',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 12,
                    }}>
                      <div style={{ fontSize: 40 }}>👈</div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
                        Select a Channel Profile from the Sidebar
                      </div>
                      <p style={{ fontSize: 13, color: '#94a3b8', maxWidth: 460, margin: 0, lineHeight: 1.5 }}>
                        Click any channel profile card in the left sidebar to open its dedicated dashboard, inspect monitored videos, configure framing, or trigger instant clipping.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ── Sticky Multi-Video Batch Action Bar ──────────────────────── */}
        {Object.keys(selectedVideos).length > 0 && (
          <div style={{
            position: 'sticky',
            bottom: 20,
            zIndex: 90,
            background: 'rgba(15, 23, 42, 0.95)',
            backdropFilter: 'blur(16px)',
            border: '2px solid var(--accent)',
            borderRadius: 14,
            padding: '14px 24px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.6), 0 0 25px rgba(99,102,241,0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            marginBottom: 24,
            flexWrap: 'wrap'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 20 }}>📌</span>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {Object.keys(selectedVideos).length} Video{Object.keys(selectedVideos).length === 1 ? '' : 's'} Selected
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Ready to queue into autonomous clipping and processing pipeline
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 11, padding: '4px 10px', marginLeft: 8 }}
                onClick={clearSelection}
              >
                Clear All
              </button>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 12, padding: '8px 16px', fontWeight: 600 }}
                disabled={isBatchProcessing}
                onClick={() => {
                  const firstChannelId = Object.values(selectedVideos)[0]?.channelId;
                  const channel = channels.find(c => c.id === firstChannelId) || { id: 'global', channel_name: 'All Selected' };
                  openBatchCustomizer(channel);
                }}
              >
                ⚙️ Customize Batch
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: 12, padding: '8px 20px', fontWeight: 700 }}
                disabled={isBatchProcessing}
                onClick={() => handleProcessGlobalBatch()}
              >
                {isBatchProcessing ? '⏳ Queuing Videos...' : `🚀 Start Processing (${Object.keys(selectedVideos).length})`}
              </button>
            </div>
          </div>
        )}

        {/* ── Decision History Audit Table ────────────────────────────── */}
        <div className="glass" style={{ padding: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <h2 style={{ fontSize: 17, fontWeight: 700 }}>
                📜 Decision Lifecycle &amp; Processing History
              </h2>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                Truthful timestamps recorded in Asia/Kolkata (IST). Shows decision resolutions, customization overrides, and background job statuses.
              </p>
            </div>
            <button
              className="btn-ghost"
              style={{ fontSize: 12, padding: '6px 12px' }}
              onClick={loadHistory}
              disabled={loadingHistory}
            >
              {loadingHistory ? '⏳ Loading...' : '🔄 Refresh History'}
            </button>
          </div>

          {loadingHistory && decisionHistory.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '30px 0', color: 'var(--text-muted)' }}>
              Loading audit history...
            </div>
          ) : decisionHistory.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '30px 0', color: 'var(--text-muted)', fontSize: 13 }}>
              No video decisions recorded yet. Decisions are automatically logged when new uploads are discovered.
            </div>
          ) : (
            <div className="table-responsive-wrapper">
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                    <th style={{ padding: '10px 12px' }}>Video / Title</th>
                    <th style={{ padding: '10px 12px' }}>Channel</th>
                    <th style={{ padding: '10px 12px' }}>Decision Status</th>
                    <th style={{ padding: '10px 12px' }}>Settings Used</th>
                    <th style={{ padding: '10px 12px' }}>Job Status</th>
                    <th style={{ padding: '10px 12px' }}>Created (IST)</th>
                    <th style={{ padding: '10px 12px' }}>Pipeline Started (IST)</th>
                    <th style={{ padding: '10px 12px' }}>Completed (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {decisionHistory.map(item => {
                    let statusBadge = <span className="badge badge-info">{item.status}</span>;
                    if (item.status === 'resolved_defaults') {
                      statusBadge = <span className="badge badge-success">✓ Channel Defaults</span>;
                    } else if (item.status === 'resolved_custom') {
                      statusBadge = <span className="badge badge-primary">✨ Custom Overrides</span>;
                    } else if (item.status === 'customizing') {
                      statusBadge = <span className="badge badge-warning">⏳ Customizing</span>;
                    } else if (item.status === 'awaiting_settings') {
                      statusBadge = <span className="badge badge-info">⏱️ Awaiting Decision</span>;
                    } else if (item.status === 'cancelled') {
                      statusBadge = <span className="badge badge-danger">✖ Cancelled</span>;
                    }

                    const ov = item.overrides || {};
                    const settingsSummary = ov.video_layout
                      ? `${formatLayoutLabel(ov.video_layout)} · ${ov.min_clip_duration || 15}-${ov.max_clip_duration || 30}s`
                      : 'Channel Defaults';

                    return (
                      <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                        <td style={{ padding: '12px', minWidth: 260, maxWidth: 320 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {item.thumbnail_url && (
                              <img
                                src={item.thumbnail_url}
                                alt=""
                                style={{ width: 52, height: 32, objectFit: 'cover', borderRadius: 4, flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }}
                              />
                            )}
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{ fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 12.5 }}
                                title={item.source_video_title || item.video_title}
                              >
                                {item.source_video_title || item.video_title}
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                  <span>Source:</span>
                                  <a
                                    href={item.source_youtube_url || item.youtube_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                  >
                                    🔗 {item.source_youtube_id || item.youtube_id}
                                  </a>
                                </div>
                                {item.is_generated_short && item.generated_short_id && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                    <span style={{ color: '#ec4899', fontWeight: 600 }}>Short:</span>
                                    <a
                                      href={item.generated_short_url || `https://www.youtube.com/shorts/${item.generated_short_id}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ color: '#ec4899', textDecoration: 'none' }}
                                      title={item.generated_short_title || undefined}
                                    >
                                      🎬 {item.generated_short_id}
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                          {item.channel_name}
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                          {statusBadge}
                        </td>
                        <td style={{ padding: '12px', color: 'var(--text-secondary)' }}>
                          <span style={{ fontSize: 11 }}>{settingsSummary}</span>
                        </td>
                        <td style={{ padding: '12px', minWidth: 160 }}>
                          {item.job_id ? (
                            <div>
                              <span className={`badge badge-${item.job_status === 'completed' ? 'success' : item.job_status === 'failed' ? 'danger' : 'warning'}`} style={{ fontSize: 10 }}>
                                {item.job_status === 'failed' ? '❌ Failed' : item.job_status === 'completed' ? '✓ Completed' : item.job_status || 'queued'}
                              </span>
                              {item.job_status === 'failed' && (item.error_message || item.job_error) && (
                                <div
                                  style={{
                                    fontSize: 10,
                                    color: '#f87171',
                                    marginTop: 4,
                                    maxWidth: 240,
                                    maxHeight: 64,
                                    overflowY: 'auto',
                                    wordBreak: 'break-word',
                                    background: 'rgba(239,68,68,0.1)',
                                    padding: '4px 6px',
                                    borderRadius: 4,
                                    border: '1px solid rgba(239,68,68,0.2)'
                                  }}
                                  title={formatUserFacingError(item.error_message || item.job_error, item.current_step)}
                                >
                                  {formatUserFacingError(item.error_message || item.job_error, item.current_step)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>&mdash;</span>
                          )}
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                          {item.created_at_ist || item.created_at || '&mdash;'}
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                          {item.pipeline_started_at_ist || item.pipeline_started_at || '&mdash;'}
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                          {item.completed_at_ist || item.completed_at || '&mdash;'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ── Modal: Channel Profile Settings Modal with Mandatory 3-Way Selector ── */}
      <ChannelProfileSettingsModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        channel={profileModalChannel}
        destinations={destinations}
        onSave={async (channelId, updatedProfile, destinationIds, autoPublish, destinationInstagramAccountIds, autoPublishInstagram) => {
          const updates: any = { processing_profile: updatedProfile };
          if (destinationIds !== undefined) {
            updates.destination_channel_ids = destinationIds;
          }
          if (autoPublish !== undefined) {
            updates.auto_publish = autoPublish;
            updates.auto_publish_youtube = autoPublish;
          }
          if (destinationInstagramAccountIds !== undefined) {
            updates.destination_instagram_account_ids = destinationInstagramAccountIds;
          }
          if (autoPublishInstagram !== undefined) {
            updates.auto_publish_instagram = autoPublishInstagram;
          }
          await updateChannel(channelId, updates);
          if (destinationIds && destinationIds.length > 0) {
            await updateChannelDestinations(channelId, destinationIds);
          }
          setChannels(prev => prev.map(c => c.id === channelId ? {
            ...c,
            processing_profile: updatedProfile,
            ...(autoPublish !== undefined ? { auto_publish: autoPublish, auto_publish_youtube: autoPublish } : {}),
            ...(autoPublishInstagram !== undefined ? { auto_publish_instagram: autoPublishInstagram } : {}),
            ...(destinationInstagramAccountIds !== undefined ? { destination_instagram_account_ids: destinationInstagramAccountIds } : {}),
          } : c));
          setMsg('Updated processing profile & destination routing for ' + (profileModalChannel?.channel_name || 'channel'));
          setIsProfileModalOpen(false);
          load();
        }}
        isOnboarding={isProfileModalOnboarding}
        onSaveAndNext={isProfileModalOnboarding ? handleProfileSaveAndNext : undefined}
      />

      {/* ── Modal: Area Selection for Gaming/Podcast onboarding (Step 2) ── */}
      {isAreaSelectorOpen && areaSelectorChannel && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)',
          display: 'flex', flexDirection: 'column', zIndex: 1100,
        }}>
          {/* Header bar */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 24px', background: 'rgba(15,23,42,0.95)', borderBottom: '1px solid rgba(255,255,255,0.08)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 22 }}>{areaSelectorCategory === 'gaming' ? '🎮' : '🎙️'}</span>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
                  {areaSelectorCategory === 'gaming' ? 'Gaming Area Setup' : 'Podcast Area Setup'}
                </div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  Draw boxes to define{' '}
                  {areaSelectorCategory === 'gaming'
                    ? 'Box 1 (Gameplay), Box 2 (Facecam), Box 3 (Hook Heading)'
                    : 'Box 1 (Host), Box 2 (Guest)'}{' '}
                  for <strong style={{ color: '#cbd5e1' }}>{areaSelectorChannel.channel_name}</strong>
                </div>
              </div>
            </div>
            <button type="button" onClick={() => setIsAreaSelectorOpen(false)}
              style={{ background: 'none', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, color: '#94a3b8', fontSize: 18, padding: '4px 12px', cursor: 'pointer' }}>✕</button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '10px 18px' }}>
            <div style={{ maxWidth: 1080, margin: '0 auto', width: '100%' }}>
              <LiveGamingRegionSelector
                youtubeVideoId={areaSelectorVideoId}
                thumbnailUrl={areaSelectorChannel?.thumbnail_url || null}
                gameplayRoi={areaGameplayRoi}
                facecamRoi={areaFacecamRoi}
                facecamPlacement={areaFacecamPlacement}
                facecamOutputRect={areaFacecamOutputRect}
                hookHeadingEnabled={areaSelectorCategory === 'gaming' ? areaHookHeadingEnabled : false}
                hookHeadingStyle={areaHookHeadingStyle}
                hookHeadingRect={areaHookHeadingRect}
                hookHeadingText={areaHookHeadingText}
                captionStyle={areaCaptionStyle}
                captionRect={areaCaptionRect}
                onChangeGameplayRoi={setAreaGameplayRoi}
                onChangeFacecamRoi={setAreaFacecamRoi}
                onChangePlacement={(preset, rect) => { setAreaFacecamPlacement(preset); setAreaFacecamOutputRect(rect); }}
                onChangeHookHeadingEnabled={setAreaHookHeadingEnabled}
                onChangeHookHeadingStyle={setAreaHookHeadingStyle}
                onChangeHookHeadingRect={setAreaHookHeadingRect}
                onChangeHookHeadingText={setAreaHookHeadingText}
                onChangeCaptionStyle={setAreaCaptionStyle}
                onChangeCaptionRect={setAreaCaptionRect}
                onResetBoxes={() => {
                  setAreaGameplayRoi(getDefaultGameplayRoi());
                  setAreaFacecamRoi(getDefaultFacecamRoi());
                  setAreaFacecamPlacement('top_right');
                  setAreaFacecamOutputRect(getDefaultFacecamOutputRect());
                  setAreaHookHeadingRect({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
                  setAreaCaptionRect({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
                }}
                onStartMonitoring={handleAreaSelectorStartMonitoring}
                isStarting={areaSelectorSaving}
                canStart={true}
                startLabel={'💾 Save Area Config & Start Monitoring ' + areaSelectorChannel.channel_name}
              />
            </div>
          </div>
        </div>
      )}


      {/* ── Modal: Customization Modal (Framing & Processing Settings) ── */}
      {customizingDecision && (
        <div
          id="customization-modal"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.85)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1050,
            padding: 16,
          }}
        >
          <div
            className="glass glow-accent"
            style={{
              maxWidth: 640,
              width: '100%',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 14,
              border: '1px solid rgba(129, 140, 248, 0.35)',
              background: 'linear-gradient(180deg, rgba(20,20,35,0.98) 0%, rgba(15,15,25,0.98) 100%)',
              boxShadow: '0 20px 50px rgba(0,0,0,0.7)',
              overflow: 'hidden',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: 'rgba(255,255,255,0.02)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 18 }}>⚙️</span>
                  <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                    Customize Video Framing &amp; Settings
                  </h3>
                  {customizingDecision.lease_token && (
                    <span className="badge badge-warning" style={{ fontSize: 10, padding: '1px 6px' }}>
                      ⏳ Lease Active (120s)
                    </span>
                  )}
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2, marginBottom: 0 }}>
                  {customizingDecision.video_title} ({customizingDecision.channel_name})
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 16, lineHeight: 1, padding: '4px 8px', borderRadius: 4 }}
                onClick={() => setCustomizingDecision(null)}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '16px 20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Customize layout framing, clip duration, and scoring parameters for this video before processing.
              </div>

              <ProfileFormFields
                profile={customOverrides}
                onChange={setCustomOverrides}
              />
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: 'rgba(255,255,255,0.02)',
              }}
            >
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 12, padding: '6px 14px' }}
                onClick={() => setCustomizingDecision(null)}
                disabled={savingCustomOverrides}
              >
                Cancel
              </button>

              <button
                type="button"
                className="btn-primary"
                style={{
                  fontSize: 12,
                  padding: '8px 20px',
                  fontWeight: 700,
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                  boxShadow: '0 2px 10px rgba(99,102,241,0.4)',
                }}
                disabled={savingCustomOverrides}
                onClick={async () => {
                  if (!customizingDecision) return;
                  if (customizingDecision.id.startsWith('batch_')) {
                    await handleSaveBatchCustom();
                  } else if (customizingDecision.id.startsWith('manual_')) {
                    await handleSaveDiscoveredVideoCustom();
                  } else {
                    await handleSaveAndProcessDecision();
                  }
                }}
              >
                {savingCustomOverrides ? '⏳ Dispatching...' : '🚀 Save & Process Video'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Historical Video Processing & Candidate Preview ──── */}
      {showHistoricalModal && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '12px'
        }}>
          <div className="glass glow-accent" style={{
            maxWidth: 680,
            width: '100%',
            maxHeight: '84vh',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: 12,
            border: '1px solid rgba(99,102,241,0.25)',
            background: 'linear-gradient(180deg, rgba(20,20,35,0.98) 0%, rgba(15,15,25,0.98) 100%)',
            boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
            overflow: 'hidden'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '12px 18px',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'rgba(255,255,255,0.02)'
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 16 }}>⏳</span>
                  <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                    Historical Video Processing
                  </h3>
                  {historicalChannelId && (
                    <span className="badge badge-primary" style={{ fontSize: 10, padding: '1px 6px' }}>
                      {channels.find(c => c.id === historicalChannelId)?.channel_name || 'Channel'}
                    </span>
                  )}
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2, marginBottom: 0 }}>
                  Choose which previously uploaded videos to process. New uploads continue automatically.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 14, lineHeight: 1, padding: '3px 6px', borderRadius: 4 }}
                onClick={() => { setShowHistoricalModal(false); setHistoricalPreview(null); }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '12px 18px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>

              {/* Primary Action Selection: Two Clear Choices */}
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
                  Choose Historical Upload Action
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>

                  {/* Primary Action 1: Upload Recent Videos */}
                  <div
                    onClick={() => {
                      setHistoricalPrimaryAction('recent');
                      setHistoricalMode('latest');
                      setHistoricalCount(3);
                      setHistoricalPreview(null);
                    }}
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: historicalPrimaryAction === 'recent' ? '2px solid var(--accent)' : '1px solid var(--border)',
                      background: historicalPrimaryAction === 'recent' ? 'rgba(99,102,241,0.15)' : 'rgba(255,255,255,0.03)',
                      boxShadow: historicalPrimaryAction === 'recent' ? '0 0 12px rgba(99,102,241,0.2)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: historicalPrimaryAction === 'recent' ? 'var(--accent)' : 'var(--text-primary)' }}>
                        ⚡ Upload Recent Videos
                      </span>
                      <input
                        type="radio"
                        name="historical_primary_action"
                        checked={historicalPrimaryAction === 'recent'}
                        onChange={() => {
                          setHistoricalPrimaryAction('recent');
                          setHistoricalMode('latest');
                          setHistoricalCount(3);
                          setHistoricalPreview(null);
                        }}
                        style={{ accentColor: 'var(--accent)' }}
                      />
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2, lineHeight: 1.3 }}>
                      Process newest historical uploads from the channel.
                    </div>
                  </div>

                  {/* Primary Action 2: Upload Old Videos */}
                  <div
                    onClick={() => {
                      setHistoricalPrimaryAction('old');
                      setHistoricalMode(historicalOldRanking);
                      setHistoricalCount(5);
                      setHistoricalPreview(null);
                    }}
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: historicalPrimaryAction === 'old' && historicalMode !== 'new_only' ? '2px solid #ec4899' : '1px solid var(--border)',
                      background: historicalPrimaryAction === 'old' && historicalMode !== 'new_only' ? 'rgba(236,72,153,0.15)' : 'rgba(255,255,255,0.03)',
                      boxShadow: historicalPrimaryAction === 'old' && historicalMode !== 'new_only' ? '0 0 12px rgba(236,72,153,0.2)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: historicalPrimaryAction === 'old' && historicalMode !== 'new_only' ? '#ec4899' : 'var(--text-primary)' }}>
                        ⏳ Upload Old Videos
                      </span>
                      <input
                        type="radio"
                        name="historical_primary_action"
                        checked={historicalPrimaryAction === 'old' && historicalMode !== 'new_only'}
                        onChange={() => {
                          setHistoricalPrimaryAction('old');
                          setHistoricalMode(historicalOldRanking);
                          setHistoricalCount(5);
                          setHistoricalPreview(null);
                        }}
                        style={{ accentColor: '#ec4899' }}
                      />
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2, lineHeight: 1.3 }}>
                      Backfill earlier uploads, ranked by popularity or chronology.
                    </div>
                  </div>

                  {/* Primary Action 3: Continuous Monitoring Only (New Only) */}
                  <div
                    onClick={() => {
                      setHistoricalPrimaryAction('new_only');
                      setHistoricalMode('new_only');
                      setHistoricalPreview(null);
                    }}
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: historicalMode === 'new_only' ? '2px solid #10b981' : '1px solid var(--border)',
                      background: historicalMode === 'new_only' ? 'rgba(16,185,129,0.15)' : 'rgba(255,255,255,0.03)',
                      boxShadow: historicalMode === 'new_only' ? '0 0 12px rgba(16,185,129,0.2)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: historicalMode === 'new_only' ? '#10b981' : 'var(--text-primary)' }}>
                        🟢 Continuous Monitoring Only (New Only)
                      </span>
                      <input
                        type="radio"
                        name="historical_primary_action"
                        checked={historicalMode === 'new_only'}
                        onChange={() => {
                          setHistoricalPrimaryAction('new_only');
                          setHistoricalMode('new_only');
                          setHistoricalPreview(null);
                        }}
                        style={{ accentColor: '#10b981' }}
                      />
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2, lineHeight: 1.3 }}>
                      Continuous monitoring active for future uploads only. Skips past catalog.
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Parameters & Controls */}
              <div style={{
                background: 'rgba(255,255,255,0.02)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '10px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10
              }}>
                {/* Secondary Ranking Preference (Only for Old Videos) */}
                {historicalPrimaryAction === 'old' && (
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6, display: 'block' }}>
                      Old Video Ranking Priority
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                      <div
                        onClick={() => {
                          setHistoricalOldRanking('most_viewed');
                          setHistoricalMode('most_viewed');
                          setHistoricalPreview(null);
                        }}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 6,
                          border: historicalOldRanking === 'most_viewed' ? '2px solid #ec4899' : '1px solid var(--border)',
                          background: historicalOldRanking === 'most_viewed' ? 'rgba(236,72,153,0.12)' : 'rgba(255,255,255,0.02)',
                          cursor: 'pointer'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: historicalOldRanking === 'most_viewed' ? '#ec4899' : 'var(--text-primary)' }}>
                            🔥 Most-Viewed
                          </span>
                          <input
                            type="radio"
                            name="old_ranking"
                            checked={historicalOldRanking === 'most_viewed'}
                            onChange={() => { }}
                            style={{ accentColor: '#ec4899' }}
                          />
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1 }}>
                          Ranked by verified YouTube view counts.
                        </div>
                      </div>

                      <div
                        onClick={() => {
                          setHistoricalOldRanking('latest');
                          setHistoricalMode('latest');
                          setHistoricalPreview(null);
                        }}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 6,
                          border: historicalOldRanking === 'latest' ? '2px solid var(--accent)' : '1px solid var(--border)',
                          background: historicalOldRanking === 'latest' ? 'rgba(99,102,241,0.12)' : 'rgba(255,255,255,0.02)',
                          cursor: 'pointer'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: historicalOldRanking === 'latest' ? 'var(--accent)' : 'var(--text-primary)' }}>
                            📅 Chronological
                          </span>
                          <input
                            type="radio"
                            name="old_ranking"
                            checked={historicalOldRanking === 'latest'}
                            onChange={() => { }}
                            style={{ accentColor: 'var(--accent)' }}
                          />
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1 }}>
                          Processes earlier videos in order of upload date.
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Common Inputs: Count & Scan Depth */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: 2 }}>
                      Number of videos (1–20)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="20"
                      className="input-field"
                      style={{ width: '100%', fontSize: 11.5, height: 32, padding: '4px 8px' }}
                      value={historicalCount}
                      onChange={e => { setHistoricalCount(parseInt(e.target.value) || 1); setHistoricalPreview(null); }}
                    />
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1, display: 'block' }}>
                      {historicalPrimaryAction === 'recent'
                        ? 'Processes N newest eligible uploads.'
                        : historicalOldRanking === 'most_viewed'
                          ? 'Processes top N most-viewed.'
                          : 'Processes N earlier eligible videos.'}
                    </span>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: 2 }}>
                      🔍 Historical Scan Depth
                    </label>
                    <select
                      className="input-field"
                      style={{ width: '100%', fontSize: 11.5, padding: '4px 8px', height: 32 }}
                      value={historicalSearchDepth}
                      onChange={e => { setHistoricalSearchDepth(parseInt(e.target.value) || 50); setHistoricalPreview(null); }}
                    >
                      <option value={30}>30 videos (Fast scan)</option>
                      <option value={50}>50 videos (Default)</option>
                      <option value={100}>100 videos (Deep scan)</option>
                      <option value={200}>200 videos (Extended scan)</option>
                    </select>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1, display: 'block' }}>
                      Scope of channel uploads evaluated.
                    </span>
                  </div>
                </div>

                {/* Collapsible Advanced Filters (Date Cutoff) */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedHistorical(prev => !prev)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent)',
                      fontSize: 11,
                      cursor: 'pointer',
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                  >
                    <span>{showAdvancedHistorical ? '▼' : '▶'}</span>
                    <span>Advanced Filters: Date Cutoff ({historicalSinceDate ? `After ${historicalSinceDate}` : 'None'})</span>
                  </button>

                  {showAdvancedHistorical && (
                    <div style={{ marginTop: 8, padding: '8px 10px', background: 'rgba(255,255,255,0.02)', borderRadius: 6, border: '1px solid var(--border)' }}>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: 2 }}>
                        Uploaded on or after (inclusive, optional)
                      </label>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input
                          type="date"
                          className="input-field"
                          style={{ maxWidth: 180, fontSize: 11.5, height: 30, padding: '3px 6px' }}
                          value={historicalSinceDate}
                          onChange={e => {
                            const val = e.target.value;
                            setHistoricalSinceDate(val);
                            if (val) {
                              setHistoricalMode('uploaded_since');
                            } else {
                              setHistoricalMode(historicalPrimaryAction === 'recent' ? 'latest' : historicalPrimaryAction === 'old' ? historicalOldRanking : 'new_only');
                            }
                            setHistoricalPreview(null);
                          }}
                        />
                        {historicalSinceDate && (
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ fontSize: 10, padding: '3px 6px' }}
                            onClick={() => {
                              setHistoricalSinceDate('');
                              setHistoricalMode(historicalPrimaryAction === 'recent' ? 'latest' : historicalPrimaryAction === 'old' ? historicalOldRanking : 'new_only');
                              setHistoricalPreview(null);
                            }}
                          >
                            ✖ Clear
                          </button>
                        )}
                      </div>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2, display: 'block' }}>
                        Filters out videos uploaded before this date UTC.
                      </span>
                    </div>
                  )}
                </div>

                {/* Continuous 24/7 Monitoring Notice */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 10px',
                  background: 'rgba(16,185,129,0.06)',
                  borderRadius: 6,
                  border: '1px solid rgba(16,185,129,0.25)'
                }}>
                  <span style={{ fontSize: 13 }}>🟢</span>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    <strong style={{ color: '#34d399' }}>24/7 Monitoring Active:</strong> New videos published will continue to be clipped automatically.
                  </div>
                </div>
              </div>

              {/* Preview Trigger Button */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{
                    fontSize: 11,
                    padding: '6px 14px',
                    borderRadius: 6,
                    background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                    fontWeight: 600,
                    boxShadow: '0 2px 8px rgba(99,102,241,0.35)'
                  }}
                  onClick={loadHistoricalPreview}
                  disabled={isLoadingPreview || (historicalMode === 'uploaded_since' && !historicalSinceDate)}
                >
                  {isLoadingPreview ? '⏳ Fetching Candidates...' : '🔍 Preview Candidates & Summary'}
                </button>
              </div>

              {/* Preview Results & Metrics Section */}
              {historicalPreview && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>

                  {/* Summary Metric Cards */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
                    <div style={{ padding: '8px 10px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Requested Count</div>
                      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginTop: 2 }}>
                        {historicalPreview.requested_count}
                      </div>
                    </div>
                    <div style={{ padding: '8px 10px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Eligible Found</div>
                      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginTop: 2 }}>
                        {historicalPreview.eligible_found}
                      </div>
                    </div>
                    <div style={{ padding: '8px 10px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Already Processed</div>
                      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {historicalPreview.already_processed}
                      </div>
                    </div>
                    <div style={{
                      padding: '8px 10px',
                      background: 'rgba(16,185,129,0.12)',
                      borderRadius: 8,
                      border: '1px solid rgba(16,185,129,0.35)',
                      boxShadow: '0 0 10px rgba(16,185,129,0.12)'
                    }}>
                      <div style={{ fontSize: 10, color: '#34d399', fontWeight: 600 }}>Will Actually Queue</div>
                      <div style={{ fontSize: 15, fontWeight: 800, color: '#10b981', marginTop: 2 }}>
                        {historicalPreview.will_queue} video(s)
                      </div>
                    </div>
                  </div>

                  {/* Summary Details & Pipeline Settings Bar */}
                  <div style={{
                    padding: '8px 12px',
                    background: 'rgba(99,102,241,0.08)',
                    borderRadius: 8,
                    border: '1px solid rgba(99,102,241,0.25)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 11
                  }}>
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Channel: </span>
                        <strong>{historicalPreview.channel_name}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Destination: </span>
                        <strong>{historicalPreview.destination_channel_name}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Date Scope: </span>
                        <strong>{historicalPreview.since_date ? `On/after ${historicalPreview.since_date}` : 'All eligible history'}</strong>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span className="badge badge-success" style={{ fontSize: 9.5, fontWeight: 700 }}>
                        🔒 {historicalPreview.effective_privacy.toUpperCase()}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        (Private Upload)
                      </span>
                    </div>
                  </div>

                  {/* Candidate Scope Banner */}
                  {historicalPreview.candidate_scope && (
                    <div style={{
                      padding: '6px 10px',
                      background: historicalPreview.candidate_scope.scope_type === 'exhaustive' ? 'rgba(16,185,129,0.08)' : 'rgba(56,189,248,0.08)',
                      borderRadius: 6,
                      border: `1px solid ${historicalPreview.candidate_scope.scope_type === 'exhaustive' ? 'rgba(16,185,129,0.3)' : 'rgba(56,189,248,0.3)'}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 10.5
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 700, color: historicalPreview.candidate_scope.scope_type === 'exhaustive' ? '#10b981' : '#38bdf8' }}>
                          {historicalPreview.candidate_scope.scope_type === 'exhaustive' ? '✓ Exhaustive Discovery:' : '🔍 Candidate Scope:'}
                        </span>
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {historicalPreview.candidate_scope.description}
                        </span>
                      </div>
                      <span className={`badge ${historicalPreview.candidate_scope.scope_type === 'exhaustive' ? 'badge-success' : 'badge-primary'}`} style={{ fontSize: 9, whiteSpace: 'nowrap' }}>
                        {historicalPreview.candidate_scope.scanned_count} Videos Evaluated
                      </span>
                    </div>
                  )}

                  {/* Limitations Warning (if any) */}
                  {historicalPreview.limitations && historicalPreview.limitations.length > 0 && (
                    <div style={{
                      padding: '8px 10px',
                      background: 'rgba(234,179,8,0.08)',
                      borderRadius: 6,
                      border: '1px solid rgba(234,179,8,0.3)',
                      color: '#fbbf24',
                      fontSize: 10.5
                    }}>
                      <strong>⚠️ Discovery Notice:</strong>
                      <ul style={{ margin: '2px 0 0 14px', padding: 0 }}>
                        {historicalPreview.limitations.map((lim, idx) => (
                          <li key={idx}>{lim}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Candidate Videos List */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <h4 style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', margin: 0 }}>
                        Preview Candidate Videos ({historicalPreview.items.length})
                      </h4>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        Items marked &quot;Will Queue&quot; will be dispatched to Celery
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
                      {historicalPreview.items.map((item) => (
                        <div
                          key={item.id}
                          style={{
                            padding: 8,
                            borderRadius: 8,
                            background: item.selected_for_queue ? 'rgba(99,102,241,0.12)' : 'rgba(255,255,255,0.02)',
                            border: item.selected_for_queue ? '2px solid var(--accent)' : '1px solid var(--border)',
                            boxShadow: item.selected_for_queue ? '0 0 10px rgba(99,102,241,0.2)' : 'none',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <YouTubeVideoThumbnail
                            videoId={item.id}
                            title={item.title}
                            thumbnailUrl={item.thumbnail}
                            duration={item.duration}
                          />
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 4 }}>
                            <div
                              title={item.title}
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: 'var(--text-primary)',
                                lineHeight: '1.25',
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                minHeight: '2.4em'
                              }}
                            >
                              {item.title}
                            </div>
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: 'var(--text-muted)' }}>
                            <span>📅 {item.published_at || 'Recent'}</span>
                            {item.view_count != null && (
                              <span style={{ fontWeight: 600, color: '#ec4899' }}>
                                👁️ {item.view_count.toLocaleString()}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 2 }}>
                            {item.is_generated_short || item.publication_status === 'clipforge_short' ? (
                              <span
                                className="badge"
                                style={{
                                  fontSize: 8.5,
                                  padding: '1px 4px',
                                  background: 'rgba(168,85,247,0.18)',
                                  color: '#c084fc',
                                  border: '1px solid rgba(168,85,247,0.4)'
                                }}
                                title={`ClipForge output Short generated from: ${item.parent_source_title || item.parent_source_id || 'source video'}`}
                              >
                                🎬 Short
                              </span>
                            ) : item.selected_for_queue ? (
                              <span className="badge badge-primary" style={{ fontSize: 8.5, padding: '1px 4px', fontWeight: 700, background: 'var(--accent)' }}>
                                🚀 Will Queue
                              </span>
                            ) : item.is_processed ? (
                              <span className="badge badge-success" style={{ fontSize: 8.5, padding: '1px 4px' }}>
                                ✓ Done
                              </span>
                            ) : item.processing_status === 'processing' ? (
                              <span className="badge badge-warning" style={{ fontSize: 8.5, padding: '1px 4px' }}>
                                ⏳ In Flight
                              </span>
                            ) : (
                              <span className="badge" style={{ fontSize: 8.5, padding: '1px 4px', background: 'rgba(255,255,255,0.06)' }}>
                                Outside Limit
                              </span>
                            )}

                            {item.publication_status && item.publication_status !== 'none' && item.publication_status !== 'clipforge_short' && (
                              <span style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                                Pub: {item.publication_status}
                              </span>
                            )}
                          </div>
                          {item.parent_source_title && (
                            <div style={{ fontSize: 9.5, color: '#c084fc', marginTop: 1 }}>
                              Origin: {item.parent_source_title}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div style={{
              padding: '10px 18px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'rgba(255,255,255,0.02)'
            }}>
              <button
                type="button"
                className="btn-ghost"
                style={{ fontSize: 11, padding: '4px 10px' }}
                onClick={() => { setShowHistoricalModal(false); setHistoricalPreview(null); }}
                disabled={isSubmittingHistorical}
              >
                Cancel
              </button>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {historicalMode === 'new_only' ? (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: 11, padding: '6px 16px', borderRadius: 6, background: '#10b981', fontWeight: 600 }}
                    onClick={executeHistoricalBatch}
                    disabled={isSubmittingHistorical}
                  >
                    {isSubmittingHistorical ? '⏳ Updating...' : '✓ Confirm Continuous Monitoring'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{
                      fontSize: 11,
                      padding: '6px 18px',
                      borderRadius: 6,
                      background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                      fontWeight: 700,
                      boxShadow: '0 2px 10px rgba(99,102,241,0.4)'
                    }}
                    onClick={executeHistoricalBatch}
                    disabled={isSubmittingHistorical || !historicalPreview || historicalPreview.will_queue === 0}
                  >
                    {isSubmittingHistorical
                      ? '⏳ Submitting Batch...'
                      : `🚀 Start Historical Processing (${historicalPreview?.will_queue || 0} videos)`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Reusable Profile Form Component ──────────────────────────────────
function ProfileFormFields({
  profile,
  onChange
}: {
  profile: ChannelProcessingProfile;
  onChange: (p: ChannelProcessingProfile) => void;
}) {
  const updateField = (field: keyof ChannelProcessingProfile, val: any) => {
    onChange({ ...profile, [field]: val });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Interactive Video Layout Preview Gallery */}
      <LayoutPreviewSelector
        value={profile.video_layout || 'fill_blur'}
        onChange={val => updateField('video_layout', val)}
      />

      {/* Duration Range & Shorts Cap Enforcement */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Min Duration ({profile.min_clip_duration || 15}s)
          </label>
          <input
            type="range"
            min="15"
            max={profile.max_clip_duration || 30}
            step="1"
            value={profile.min_clip_duration || 15}
            onChange={e => {
              const val = parseFloat(e.target.value);
              updateField('min_clip_duration', val);
            }}
            style={{ width: '100%' }}
          />
          <span style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>Min: 15.0s</span>
        </div>

        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Max Duration ({profile.max_clip_duration || 30}s &mdash; Shorts Cap)
          </label>
          <input
            type="range"
            min={profile.min_clip_duration || 15}
            max="30"
            step="1"
            value={Math.min(30, profile.max_clip_duration || 30)}
            onChange={e => {
              const val = Math.min(30, parseFloat(e.target.value));
              updateField('max_clip_duration', val);
            }}
            style={{ width: '100%' }}
          />
          <span style={{ fontSize: 9.5, color: 'var(--accent)' }}>Capped at 30.0s for Shorts</span>
        </div>
      </div>

      {/* Target Clips Count & Duration Mode */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Clips Count: {profile.clips_count || 3} clips
          </label>
          <input
            type="range"
            min="1"
            max="10"
            step="1"
            value={profile.clips_count || 3}
            onChange={e => updateField('clips_count', parseInt(e.target.value))}
            style={{ width: '100%' }}
          />
        </div>

        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Duration Mode
          </label>
          <select
            className="input-field"
            style={{ width: '100%', fontSize: 11, padding: '4px 8px', height: 28 }}
            value={profile.duration_mode || 'adaptive'}
            onChange={e => updateField('duration_mode', e.target.value)}
          >
            <option value="adaptive">Adaptive (Content-Aware Length)</option>
            <option value="fixed">Fixed Target Duration</option>
          </select>
        </div>
      </div>

      {/* Segmentation Strategy & Scoring Mode */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Segmentation Strategy
          </label>
          <select
            className="input-field"
            style={{ width: '100%', fontSize: 11, padding: '4px 8px', height: 28 }}
            value={profile.segmentation_strategy || 'hook_peak_fall'}
            onChange={e => updateField('segmentation_strategy', e.target.value)}
          >
            <option value="hook_peak_fall">Hook &rarr; Peak &rarr; Resolution (Smart)</option>
            <option value="equal_splits">Equal Splits (Even Slices)</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', marginBottom: 1 }}>
            Scoring Mode
          </label>
          <select
            className="input-field"
            style={{ width: '100%', fontSize: 11, padding: '4px 8px', height: 28 }}
            value={profile.scoring_mode || 'ai'}
            onChange={e => updateField('scoring_mode', e.target.value)}
          >
            <option value="ai">AI Multimodal Scoring (Gemini)</option>
          </select>
        </div>
      </div>
    </div>
  );
}

// ── Reusable Toggle Component ─────────────────────────────────────────
function Toggle({
  label,
  checked,
  onChange,
  color = 'var(--accent)'
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  color?: string;
}) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
      <div
        onClick={() => onChange(!checked)}
        style={{
          width: 36,
          height: 20,
          borderRadius: 10,
          position: 'relative',
          cursor: 'pointer',
          background: checked ? color : 'var(--border)',
          transition: 'background 0.2s',
        }}
      >
        <div style={{
          position: 'absolute',
          top: 2,
          left: checked ? 18 : 2,
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: 'white',
          transition: 'left 0.2s',
          boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
        }} />
      </div>
      <span style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{label}</span>
    </label>
  );
}
