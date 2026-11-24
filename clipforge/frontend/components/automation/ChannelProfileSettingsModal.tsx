'use client';

import React, { useState, useEffect } from 'react';
import {
  ChannelProcessingProfile,
  ChannelCategory,
  PublishDestination,
  getDestinations,
  InstagramAccount,
  listInstagramAccounts,
} from '@/lib/api';
import LayoutPreviewSelector from './LayoutPreviewSelector';

export interface ChannelProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  channel: {
    id: string;
    channel_name: string;
    thumbnail_url?: string | null;
    processing_profile?: ChannelProcessingProfile | null;
    publish_destination_id?: string | null;
    destinations?: any[];
    auto_publish?: boolean;
    auto_publish_youtube?: boolean;
    auto_publish_instagram?: boolean;
    destination_channel_ids?: string[];
    destination_instagram_account_ids?: string[];
    [key: string]: any;
  } | null;
  destinations?: PublishDestination[];
  onSave: (
    channelId: string,
    profile: ChannelProcessingProfile,
    destinationIds?: string[],
    autoPublish?: boolean,
    destinationInstagramAccountIds?: string[],
    autoPublishInstagram?: boolean
  ) => Promise<void>;
  /** Called instead of onSave+onClose for Gaming/Podcast onboarding — passes saved profile + category + destination info so caller can open area selector */
  onSaveAndNext?: (
    channelId: string,
    profile: ChannelProcessingProfile,
    category: ChannelCategory,
    destinationIds?: string[],
    autoPublish?: boolean,
    destinationInstagramAccountIds?: string[],
    autoPublishInstagram?: boolean
  ) => Promise<void>;
  isOnboarding?: boolean;
}

export default function ChannelProfileSettingsModal({
  isOpen,
  onClose,
  channel,
  destinations,
  onSave,
  onSaveAndNext,
  isOnboarding = false,
}: ChannelProfileSettingsModalProps) {
  // Destination channel routing state
  const [destList, setDestList] = useState<PublishDestination[]>(destinations || []);
  const [selectedDestIds, setSelectedDestIds] = useState<string[]>([]);
  const [autoPublish, setAutoPublish] = useState<boolean>(false);
  const [igAccountsList, setIgAccountsList] = useState<InstagramAccount[]>([]);
  const [selectedIgAccountIds, setSelectedIgAccountIds] = useState<string[]>([]);
  const [autoPublishInstagram, setAutoPublishInstagram] = useState<boolean>(false);
  const [category, setCategory] = useState<ChannelCategory | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Common Profile Settings
  const [durationMode, setDurationMode] = useState<'adaptive' | 'fixed'>('adaptive');
  const [targetDuration, setTargetDuration] = useState<number | 'auto'>('auto');
  const [minDuration, setMinDuration] = useState<number>(15);
  const [maxDuration, setMaxDuration] = useState<number>(60);
  const [clipsCount, setClipsCount] = useState<number | null>(3); // null = 🤖 Auto
  const [captionStyle, setCaptionStyle] = useState<string | null>(null);
  const [videoLayout, setVideoLayout] = useState<string>('center_crop');

  // Gaming Category Sub-Config
  const [facecamDetection, setFacecamDetection] = useState<string>('dynamic_auto');
  const [gameplayFraming, setGameplayFraming] = useState<string>('fill_blur');
  const [hookHeadingEnabled, setHookHeadingEnabled] = useState<boolean>(true);
  const [hookHeadingStyle, setHookHeadingStyle] = useState<string>('white_banner');
  const [hookHeadingText, setHookHeadingText] = useState<string>('');

  // Podcast Category Sub-Config
  const [multiSpeakerDetection, setMultiSpeakerDetection] = useState<boolean>(true);
  const [podcastComposition, setPodcastComposition] = useState<string>('stacked');
  const [podcastClipMode, setPodcastClipMode] = useState<string>('ai_highlights');

  // Others Category Sub-Config
  const [clippingPattern, setClippingPattern] = useState<string>('center_crop');
  const [othersClipMode, setOthersClipMode] = useState<string>('ai_highlights');

  // Initialize state when modal opens or channel changes
  useEffect(() => {
    if (!isOpen || !channel) return;

    const existing = channel.processing_profile;
    if (existing && existing.category) {
      setCategory(existing.category as ChannelCategory);
    } else {
      setCategory(null);
    }

    // Initialize publishing destinations & auto-publish (YouTube & Instagram)
    const initialDestIds = (channel.destinations && channel.destinations.length > 0)
      ? channel.destinations.map((d: any) => d.id || d.channel_id)
      : (channel.publish_destination_id ? [channel.publish_destination_id] : (channel.destination_channel_ids || existing?.destination_channel_ids || []));
    setAutoPublish(Boolean(channel.auto_publish || channel.auto_publish_youtube || existing?.auto_publish_youtube || existing?.auto_publish));

    const initialIgIds = channel.destination_instagram_account_ids || existing?.destination_instagram_account_ids || [];
    setSelectedIgAccountIds(Array.isArray(initialIgIds) ? initialIgIds : []);
    setAutoPublishInstagram(Boolean(channel.auto_publish_instagram || existing?.auto_publish_instagram));

    // Load Instagram accounts
    listInstagramAccounts().then((accounts) => {
      const active = (accounts || []).filter((a) => a.is_active && !a.is_test);
      setIgAccountsList(active);
    }).catch((err) => {
      console.warn('Could not load Instagram accounts:', err);
    });

    const applyDefaultDestIfEmpty = (list: PublishDestination[]) => {
      if (initialDestIds.length === 0 && list.length > 0) {
        const defaultDest = list.find(d => d.channel_name?.toLowerCase().includes('gta') || d.is_default_destination) || list[0];
        if (defaultDest) {
          setSelectedDestIds([defaultDest.id]);
          return;
        }
      }
      setSelectedDestIds(initialDestIds);
    };

    if (destinations && destinations.length > 0) {
      setDestList(destinations);
      applyDefaultDestIfEmpty(destinations);
    } else {
      getDestinations().then(res => {
        const list = res || [];
        setDestList(list);
        applyDefaultDestIfEmpty(list);
      }).catch(() => {
        setSelectedDestIds(initialDestIds);
      });
    }

    if (existing) {
      if (existing.duration_mode) setDurationMode(existing.duration_mode);
      if ((existing.target_duration as any) === 'auto' || existing.target_duration === 0 || existing.target_duration === null) {
        setTargetDuration('auto');
        setMaxDuration(60);
      } else if (existing.target_duration) {
        setTargetDuration(Math.min(60, Math.max(15, Number(existing.target_duration))));
      }
      if (existing.min_clip_duration !== undefined) setMinDuration(Math.max(15, existing.min_clip_duration));
      if (existing.max_clip_duration !== undefined) setMaxDuration(Math.min(60, Math.max(15, existing.max_clip_duration)));
      // null = 🤖 Auto (AI decide), number = fixed count
      setClipsCount(existing.clips_count !== undefined ? existing.clips_count : 3);
      if (existing.video_layout) setVideoLayout(existing.video_layout);
      if (existing.caption_style) setCaptionStyle(existing.caption_style);

      // Gaming
      if (existing.facecam_detection) setFacecamDetection(existing.facecam_detection);
      if (existing.gameplay_framing) setGameplayFraming(existing.gameplay_framing);
      if (existing.hook_heading_enabled !== undefined) setHookHeadingEnabled(existing.hook_heading_enabled);
      if (existing.hook_heading_style) setHookHeadingStyle(existing.hook_heading_style);
      if (existing.hook_heading_text) setHookHeadingText(existing.hook_heading_text);

      // Podcast
      if (existing.multi_speaker_detection !== undefined && existing.multi_speaker_detection !== null) {
        setMultiSpeakerDetection(existing.multi_speaker_detection);
      }
      if (existing.podcast_composition) setPodcastComposition(existing.podcast_composition);
      if (existing.clip_generation_mode && existing.category === 'podcast') {
        setPodcastClipMode(existing.clip_generation_mode);
      }

      // Others
      if (existing.clipping_pattern) setClippingPattern(existing.clipping_pattern);
      if (existing.clip_generation_mode && existing.category === 'others') {
        setOthersClipMode(existing.clip_generation_mode);
      }
    } else {
      // Defaults
      setDurationMode('adaptive');
      setTargetDuration('auto');
      setMinDuration(15);
      setMaxDuration(60);
      setClipsCount(3);
      setCaptionStyle(null);
      setVideoLayout('center_crop');
      setFacecamDetection('dynamic_auto');
      setGameplayFraming('fill_blur');
      setHookHeadingEnabled(true);
      setHookHeadingStyle('white_banner');
      setHookHeadingText('');
      setMultiSpeakerDetection(true);
      setPodcastComposition('stacked');
      setPodcastClipMode('ai_highlights');
      setClippingPattern('center_crop');
      setOthersClipMode('ai_highlights');
    }

    setError(null);
  }, [isOpen, channel]);

  if (!isOpen || !channel) return null;

  const buildProfile = (): ChannelProcessingProfile => {
    const updatedProfile: ChannelProcessingProfile = {
      profile_name: channel.channel_name,
      channel_logo_url: channel.thumbnail_url || undefined,
      category: category!,
      duration_mode: targetDuration === 'auto' ? 'adaptive' : durationMode,
      target_duration: targetDuration === 'auto' ? undefined : (durationMode === 'fixed' ? Math.min(60, Math.max(15, Number(targetDuration))) : undefined),
      min_clip_duration: 15.0,
      max_clip_duration: targetDuration === 'auto' ? 60.0 : (typeof maxDuration === 'number' ? maxDuration : 60.0),
      clips_count: clipsCount, // null = 🤖 Auto (AI-decide)
      scoring_mode: 'ai',
      caption_burn_in: false, // Strict zero caption burn-in invariant
      video_layout: videoLayout,
      caption_style: captionStyle || undefined,
    };

    if (category === 'gaming') {
      updatedProfile.facecam_detection = facecamDetection;
      updatedProfile.gameplay_framing = gameplayFraming;
      updatedProfile.hook_heading_enabled = hookHeadingEnabled;
      updatedProfile.hook_heading_style = hookHeadingEnabled ? (hookHeadingStyle || 'white_banner') : undefined;
      updatedProfile.hook_heading_text = hookHeadingEnabled ? (hookHeadingText || '') : undefined;
      updatedProfile.video_layout = videoLayout || (gameplayFraming === 'fill_blur' ? 'fill_blur' : (gameplayFraming === 'dual_region' ? 'gaming' : 'center_crop'));
      updatedProfile.segmentation_strategy = 'hook_peak_fall';
    } else if (category === 'podcast') {
      updatedProfile.multi_speaker_detection = multiSpeakerDetection;
      updatedProfile.podcast_composition = podcastComposition;
      updatedProfile.clip_generation_mode = podcastClipMode;
      updatedProfile.video_layout = videoLayout || (podcastComposition === 'stacked' ? 'stacked_16_9' : 'center_crop');
      updatedProfile.segmentation_strategy = podcastClipMode === 'equal_split' ? 'equal_splits' : 'hook_peak_fall';
    } else if (category === 'others') {
      updatedProfile.clipping_pattern = clippingPattern;
      updatedProfile.clip_generation_mode = othersClipMode;
      updatedProfile.video_layout = videoLayout || (clippingPattern === 'blur_background' ? 'fill_blur' : (clippingPattern === 'creative_transform' ? 'creative_transform' : 'center_crop'));
      updatedProfile.segmentation_strategy = othersClipMode === 'equal_split' ? 'equal_splits' : 'hook_peak_fall';
    }

    // Persist dual-platform auto-publish and destination configurations
    updatedProfile.auto_publish = autoPublish;
    updatedProfile.auto_publish_youtube = autoPublish;
    updatedProfile.auto_publish_instagram = autoPublishInstagram;
    updatedProfile.destination_channel_ids = selectedDestIds;
    updatedProfile.destination_instagram_account_ids = selectedIgAccountIds;

    return updatedProfile;
  };

  const handleSave = async () => {
    if (!category) {
      setError('Please select a channel category before saving.');
      return;
    }
    if (autoPublish && selectedDestIds.length === 0) {
      setError('Cannot enable auto-publish to YouTube Shorts without at least one selected destination channel.');
      return;
    }
    if (autoPublishInstagram && selectedIgAccountIds.length === 0) {
      setError('Cannot enable auto-publish to Instagram Reels without at least one selected Instagram destination account.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const updatedProfile = buildProfile();
      await onSave(channel.id, updatedProfile, selectedDestIds, autoPublish, selectedIgAccountIds, autoPublishInstagram);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save channel profile');
    } finally {
      setIsSaving(false);
    }
  };

  // For Gaming/Podcast onboarding: save profile then trigger area selector
  const handleSaveAndNext = async () => {
    if (!category) {
      setError('Please select a channel category before saving.');
      return;
    }
    if (autoPublish && selectedDestIds.length === 0) {
      setError('Cannot enable auto-publish to YouTube Shorts without at least one selected destination channel.');
      return;
    }
    if (autoPublishInstagram && selectedIgAccountIds.length === 0) {
      setError('Cannot enable auto-publish to Instagram Reels without at least one selected Instagram destination account.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const updatedProfile = buildProfile();
      if (onSaveAndNext) {
        await onSaveAndNext(channel.id, updatedProfile, category, selectedDestIds, autoPublish, selectedIgAccountIds, autoPublishInstagram);
      } else {
        await onSave(channel.id, updatedProfile, selectedDestIds, autoPublish, selectedIgAccountIds, autoPublishInstagram);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to save channel profile');
    } finally {
      setIsSaving(false);
    }
  };

  // Whether to show "Save & Next →" (Gaming/Podcast onboarding flow needing area selector)
  const showSaveAndNext = isOnboarding && onSaveAndNext && category && (category === 'gaming' || category === 'podcast');

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        className="glass"
        style={{
          maxWidth: 780,
          width: '100%',
          maxHeight: 'min(94vh, 760px)',
          overflowY: 'auto',
          padding: '24px',
          borderRadius: 16,
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 41, 59, 0.9) 100%)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)',
          color: '#f8fafc',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: Displays YouTube Channel Logo & Channel Name as Profile Identity */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {channel.thumbnail_url ? (
              <img
                src={channel.thumbnail_url}
                alt={channel.channel_name}
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 10,
                  objectFit: 'cover',
                  border: '1.5px solid rgba(255, 255, 255, 0.2)',
                  boxShadow: '0 4px 14px rgba(0, 0, 0, 0.4)',
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 22,
                  fontWeight: 800,
                  color: '#fff',
                  boxShadow: '0 4px 14px rgba(99, 102, 241, 0.35)',
                  border: '1.5px solid rgba(255, 255, 255, 0.15)',
                  flexShrink: 0,
                }}
              >
                {(channel.channel_name || 'C').charAt(0).toUpperCase()}
              </div>
            )}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                  {channel.channel_name} Profile
                </h2>
                <span style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 6,
                  background: 'rgba(99, 102, 241, 0.2)',
                  color: '#a5b4fc',
                  border: '1px solid rgba(99, 102, 241, 0.3)'
                }}>
                  {isOnboarding ? '🚀 Initial Setup' : '⚙️ Channel Profile'}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: '#94a3b8', marginTop: 2 }}>
                Monitored YouTube Channel: <strong style={{ color: '#cbd5e1' }}>{channel.channel_name}</strong>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            style={{ fontSize: 18, padding: '4px 10px', borderRadius: 8, color: '#94a3b8' }}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {isOnboarding && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: 'rgba(99, 102, 241, 0.12)',
              border: '1px solid rgba(99, 102, 241, 0.3)',
              marginBottom: 20,
              fontSize: 12.5,
              color: '#c7d2fe',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>💡</span>
            <span>
              <strong>Welcome!</strong> Please specify this channel's primary content category. This ensures uploads are framed and clipped with the optimal AI director pipeline.
            </span>
          </div>
        )}

        {/* STEP 1: Mandatory 3-Way Category Selection */}
        <div style={{ marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <label style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>1. Channel Category</span>
              <span style={{ fontSize: 11, color: '#f43f5e', background: 'rgba(244, 63, 94, 0.15)', padding: '2px 6px', borderRadius: 4 }}>
                MANDATORY
              </span>
            </label>
            {!category && (
              <span style={{ fontSize: 12, color: '#f59e0b', fontWeight: 600 }}>
                ⚠️ Selection Required
              </span>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 12,
            }}
          >
            {/* Gaming Card */}
            <div
              data-testid="category-card-gaming"
              id="category-card-gaming"
              onClick={() => { setCategory('gaming'); setError(null); }}
              style={{
                borderRadius: 12,
                padding: '16px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                border: category === 'gaming' ? '2px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.1)',
                background: category === 'gaming' ? 'rgba(99, 102, 241, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                boxShadow: category === 'gaming' ? '0 0 16px rgba(99, 102, 241, 0.3)' : 'none',
                position: 'relative',
              }}
            >
              {category === 'gaming' && (
                <div style={{ position: 'absolute', top: 10, right: 10, fontSize: 14, color: '#818cf8' }}>
                  ✓
                </div>
              )}
              <div style={{ fontSize: 26, marginBottom: 8 }}>🎮</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#f1f5f9', marginBottom: 4 }}>
                Gaming
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.4 }}>
                Dynamic facecam detection (locates webcam per video), gameplay framing, and hook heading defaults.
              </div>
            </div>

            {/* Podcast Card */}
            <div
              onClick={() => { setCategory('podcast'); setError(null); }}
              style={{
                borderRadius: 12,
                padding: '16px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                border: category === 'podcast' ? '2px solid #a855f7' : '1px solid rgba(255, 255, 255, 0.1)',
                background: category === 'podcast' ? 'rgba(168, 85, 247, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                boxShadow: category === 'podcast' ? '0 0 16px rgba(168, 85, 247, 0.3)' : 'none',
                position: 'relative',
              }}
            >
              {category === 'podcast' && (
                <div style={{ position: 'absolute', top: 10, right: 10, fontSize: 14, color: '#c084fc' }}>
                  ✓
                </div>
              )}
              <div style={{ fontSize: 26, marginBottom: 8 }}>🎙️</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#f1f5f9', marginBottom: 4 }}>
                Podcast
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.4 }}>
                Multi-speaker face detection (vertical 2-up stacking or dynamic active-speaker switching).
              </div>
            </div>

            {/* Others Card */}
            <div
              onClick={() => { setCategory('others'); setError(null); }}
              style={{
                borderRadius: 12,
                padding: '16px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                border: category === 'others' ? '2px solid #06b6d4' : '1px solid rgba(255, 255, 255, 0.1)',
                background: category === 'others' ? 'rgba(6, 182, 212, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                boxShadow: category === 'others' ? '0 0 16px rgba(6, 182, 212, 0.3)' : 'none',
                position: 'relative',
              }}
            >
              {category === 'others' && (
                <div style={{ position: 'absolute', top: 10, right: 10, fontSize: 14, color: '#22d3ee' }}>
                  ✓
                </div>
              )}
              <div style={{ fontSize: 26, marginBottom: 8 }}>🌐</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#f1f5f9', marginBottom: 4 }}>
                Others
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.4 }}>
                Standard clipping pattern (Center Crop, Blur Background, Equal Split / AI Highlights).
              </div>
            </div>
          </div>

          {!category && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 8,
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                fontSize: 12.5,
                color: '#fbbf24',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span>⚠️</span>
              <span><strong>Mandatory Step:</strong> Please select a channel category above before saving profile settings.</span>
            </div>
          )}
        </div>

        {/* Notice for Gaming/Podcast categories: interactive visual framing in Step 2 */}
        {(category === 'gaming' || category === 'podcast') && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 10,
              background: 'rgba(99, 102, 241, 0.12)',
              border: '1px solid rgba(99, 102, 241, 0.3)',
              marginBottom: 20,
              fontSize: 12.5,
              color: '#c7d2fe',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span style={{ fontSize: 18 }}>🎯</span>
            <div>
              <strong>Visual Setup in Next Step:</strong> {category === 'gaming' ? 'Gameplay ROI (Box 1), Facecam (Box 2), Hook Headline (Box 3), and Captions' : 'Host (Box 1), Guest (Box 2), and Captions'} are configured visually with interactive drag & drop on the live video preview in the next step.
            </div>
          </div>
        )}

        {/* STEP 2 (Others): Standard Clipping Sub-Configuration (Only for Others category) */}
        {category === 'others' && (
          <div
            style={{
              padding: '18px',
              borderRadius: 12,
              background: 'rgba(0, 0, 0, 0.25)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              marginBottom: 20,
            }}
          >
            <h4 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 14px 0', color: '#cbd5e1', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>2. 🌐 Standard Clipping Configuration</span>
            </h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                  Standard Clipping Pattern
                </label>
                <select
                  className="input-field"
                  value={clippingPattern}
                  onChange={(e) => setClippingPattern(e.target.value)}
                  style={{ width: '100%', fontSize: 12.5 }}
                >
                  <option value="center_crop">Center Crop Focus (Direct 9:16)</option>
                  <option value="blur_background">Blur Background (Fill Blur)</option>
                  <option value="creative_transform">Creative Transform</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                  Clip Generation Mode
                </label>
                <select
                  className="input-field"
                  value={othersClipMode}
                  onChange={(e) => setOthersClipMode(e.target.value)}
                  style={{ width: '100%', fontSize: 12.5 }}
                >
                  <option value="ai_highlights">AI Highlights (hook_peak_fall)</option>
                  <option value="equal_split">Equal Split (equal_splits)</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Publishing Destination Platforms & Auto-Publish */}
        <div
          style={{
            padding: '18px',
            borderRadius: 12,
            background: 'rgba(0, 0, 0, 0.25)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div>
              <h4 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>📡 Destination Platforms & Auto-Publish</span>
              </h4>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 0 0' }}>
                Select which connected YouTube channel(s) and Instagram account(s) will receive clips generated from this monitored channel.
              </p>
            </div>
          </div>

          {/* Dual Auto-Publish Toggles */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12, marginBottom: 18 }}>
            {/* YouTube Shorts Auto-Publish Toggle */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: autoPublish ? 'rgba(16, 185, 129, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                border: autoPublish ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
              }}
              onClick={() => {
                const next = !autoPublish;
                setAutoPublish(next);
                setError(null);
                if (next && selectedDestIds.length === 0 && destList.length > 0) {
                  const defaultDest = destList.find(d => d.channel_name?.toLowerCase().includes('gta') || d.is_default_destination) || destList[0];
                  if (defaultDest) setSelectedDestIds([defaultDest.id]);
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="checkbox"
                  checked={autoPublish}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAutoPublish(next);
                    setError(null);
                    if (next && selectedDestIds.length === 0 && destList.length > 0) {
                      const defaultDest = destList.find(d => d.channel_name?.toLowerCase().includes('gta') || d.is_default_destination) || destList[0];
                      if (defaultDest) setSelectedDestIds([defaultDest.id]);
                    }
                  }}
                  style={{ width: 16, height: 16, accentColor: '#10b981', cursor: 'pointer' }}
                  onClick={(e) => e.stopPropagation()}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: autoPublish ? '#6ee7b7' : '#f1f5f9' }}>
                    Auto-Publish to YouTube Shorts
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    Automatically dispatch generated 9:16 Shorts with channel outro directly to your selected destination channel(s) when clipping finishes.
                  </div>
                </div>
              </div>
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 6,
                background: autoPublish ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255, 255, 255, 0.06)',
                color: autoPublish ? '#10b981' : '#94a3b8',
                whiteSpace: 'nowrap',
                marginLeft: 8,
              }}>
                {autoPublish ? '⚡ AUTO-ON' : 'MANUAL REVIEW'}
              </span>
            </div>

            {/* Instagram Reels Auto-Publish Toggle */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: autoPublishInstagram ? 'rgba(236, 72, 153, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                border: autoPublishInstagram ? '1px solid rgba(236, 72, 153, 0.35)' : '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
              }}
              onClick={() => {
                const next = !autoPublishInstagram;
                setAutoPublishInstagram(next);
                setError(null);
                if (next && selectedIgAccountIds.length === 0 && igAccountsList.length > 0) {
                  setSelectedIgAccountIds([igAccountsList[0].id]);
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="checkbox"
                  checked={autoPublishInstagram}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAutoPublishInstagram(next);
                    setError(null);
                    if (next && selectedIgAccountIds.length === 0 && igAccountsList.length > 0) {
                      setSelectedIgAccountIds([igAccountsList[0].id]);
                    }
                  }}
                  style={{ width: 16, height: 16, accentColor: '#ec4899', cursor: 'pointer' }}
                  onClick={(e) => e.stopPropagation()}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: autoPublishInstagram ? '#f472b6' : '#f1f5f9' }}>
                    Auto-Publish to Instagram Reels
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    Automatically process through Visual Frame-Aware SEO and dispatch generated Reels directly to your connected Instagram account(s).
                  </div>
                </div>
              </div>
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 6,
                background: autoPublishInstagram ? 'rgba(236, 72, 153, 0.2)' : 'rgba(255, 255, 255, 0.06)',
                color: autoPublishInstagram ? '#ec4899' : '#94a3b8',
                whiteSpace: 'nowrap',
                marginLeft: 8,
              }}>
                {autoPublishInstagram ? '⚡ AUTO-ON' : 'MANUAL REVIEW'}
              </span>
            </div>
          </div>

          {/* Select YouTube Destination Channels */}
          <div style={{ marginBottom: 18 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: 8 }}>
              Select YouTube Destination Channels ({selectedDestIds.length} selected):
              {/* Select Destination Channels */}
            </label>

            {destList.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                {destList.map((d) => {
                  const isChecked = selectedDestIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      onClick={() => {
                        setError(null);
                        if (isChecked) {
                          setSelectedDestIds(prev => prev.filter(id => id !== d.id));
                        } else {
                          setSelectedDestIds(prev => [...prev, d.id]);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: isChecked ? 'rgba(99, 102, 241, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                        border: isChecked ? '1.5px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          setError(null);
                          if (e.target.checked) {
                            setSelectedDestIds(prev => isChecked ? prev : [...prev, d.id]);
                          } else {
                            setSelectedDestIds(prev => prev.filter(id => id !== d.id));
                          }
                        }}
                        style={{ width: 15, height: 15, accentColor: '#6366f1', cursor: 'pointer' }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      {d.thumbnail_url ? (
                        <img
                          src={d.thumbnail_url}
                          alt={d.channel_name}
                          style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover' }}
                        />
                      ) : (
                        <div style={{
                          width: 32,
                          height: 32,
                          borderRadius: 6,
                          background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 14,
                          fontWeight: 700,
                        }}>
                          {(d.channel_name || 'Y').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#f8fafc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {d.channel_name}
                        </div>
                        <div style={{ fontSize: 10.5, color: '#10b981', fontWeight: 600 }}>
                          ● Connected
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: 'rgba(56, 189, 248, 0.08)',
                border: '1px solid rgba(56, 189, 248, 0.25)',
                fontSize: 12,
                color: '#38bdf8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
                <span>ℹ️ No YouTube destination accounts connected yet. You can connect accounts in Publish Channels anytime.</span>
                <a
                  href="/publish"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    background: 'rgba(56, 189, 248, 0.2)',
                    border: '1px solid #38bdf8',
                    borderRadius: 6,
                    padding: '4px 10px',
                    color: '#fff',
                    textDecoration: 'none',
                    fontWeight: 700,
                    fontSize: 11,
                    whiteSpace: 'nowrap',
                    marginLeft: 10,
                  }}
                >
                  Connect YouTube ↗
                </a>
              </div>
            )}
          </div>

          {/* Select Instagram Destination Accounts */}
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: 8 }}>
              Select Instagram Destination Accounts ({selectedIgAccountIds.length} selected):
            </label>

            {igAccountsList.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                {igAccountsList.map((acc) => {
                  const isChecked = selectedIgAccountIds.includes(acc.id);
                  return (
                    <div
                      key={acc.id}
                      onClick={() => {
                        setError(null);
                        if (isChecked) {
                          setSelectedIgAccountIds(prev => prev.filter(id => id !== acc.id));
                        } else {
                          setSelectedIgAccountIds(prev => [...prev, acc.id]);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: isChecked ? 'rgba(236, 72, 153, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                        border: isChecked ? '1.5px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.08)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          setError(null);
                          if (e.target.checked) {
                            setSelectedIgAccountIds(prev => isChecked ? prev : [...prev, acc.id]);
                          } else {
                            setSelectedIgAccountIds(prev => prev.filter(id => id !== acc.id));
                          }
                        }}
                        style={{ width: 15, height: 15, accentColor: '#ec4899', cursor: 'pointer' }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      {acc.profile_picture_url ? (
                        <img
                          src={acc.profile_picture_url}
                          alt={acc.username}
                          style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div style={{
                          width: 32,
                          height: 32,
                          borderRadius: '50%',
                          background: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 14,
                          fontWeight: 700,
                        }}>
                          {(acc.username || 'I').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#f8fafc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          @{acc.username}
                        </div>
                        <div style={{ fontSize: 10.5, color: '#10b981', fontWeight: 600 }}>
                          ● Connected {acc.account_name ? `(${acc.account_name})` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: 'rgba(236, 72, 153, 0.08)',
                border: '1px solid rgba(236, 72, 153, 0.25)',
                fontSize: 12,
                color: '#f472b6',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
                <span>ℹ️ No Instagram professional accounts connected yet. Connect an account in Publish Channels.</span>
                <a
                  href="/publish"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    background: 'rgba(236, 72, 153, 0.2)',
                    border: '1px solid #ec4899',
                    borderRadius: 6,
                    padding: '4px 10px',
                    color: '#fff',
                    textDecoration: 'none',
                    fontWeight: 700,
                    fontSize: 11,
                    whiteSpace: 'nowrap',
                    marginLeft: 10,
                  }}
                >
                  Connect Instagram ↗
                </a>
              </div>
            )}
          </div>
        </div>

        {/* STEP 3: General Parameters (Duration & Clips Count & Layout) */}
        {category && (
          <div
            style={{
              padding: '18px',
              borderRadius: 12,
              background: 'rgba(0, 0, 0, 0.25)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              marginBottom: 20,
            }}
          >
            <h4 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 14px 0', color: '#cbd5e1' }}>
              3. Clip Duration, Target Quantity &amp; Video Layout
            </h4>

            {/* Target Clips Quick Pills */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <label style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>
                  Target Clips Count {clipsCount !== null ? `(${clipsCount} clip${clipsCount === 1 ? '' : 's'})` : '(Auto — AI Decides)'}
                </label>
                <span style={{ fontSize: 11, color: '#64748b' }}>
                  Number of viral moments to extract per video
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {[1, 3, 5, 10].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setClipsCount(count)}
                    style={{
                      flex: 1,
                      minWidth: 56,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: clipsCount === count ? '2px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.1)',
                      background: clipsCount === count ? 'rgba(99, 102, 241, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                      color: clipsCount === count ? '#c7d2fe' : '#cbd5e1',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      textAlign: 'center',
                    }}
                  >
                    {count} {count === 1 ? 'Clip' : 'Clips'}
                  </button>
                ))}
                {/* 🤖 Auto (Let AI Decide) pill */}
                <button
                  type="button"
                  onClick={() => {
                    setClipsCount(null);
                    setTargetDuration('auto');
                    setMaxDuration(60);
                    setDurationMode('adaptive');
                  }}
                  style={{
                    flex: 1,
                    minWidth: 90,
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: clipsCount === null ? '2px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.1)',
                    background: clipsCount === null ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                    color: clipsCount === null ? '#fbbf24' : '#94a3b8',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    textAlign: 'center',
                    boxShadow: clipsCount === null ? '0 0 10px rgba(245, 158, 11, 0.3)' : 'none',
                  }}
                  title="AI analyzes the video and generates clips only for genuinely viral hooks & high-energy moments — no filler"
                >
                  🤖 Auto
                </button>
                {clipsCount !== null && (
                  <input
                    type="number"
                    min={1}
                    max={20}
                    className="input-field"
                    value={clipsCount ?? 3}
                    onChange={(e) => setClipsCount(Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)))}
                    style={{ width: 68, fontSize: 12, textAlign: 'center', padding: '8px 4px' }}
                    title="Custom clips count"
                  />
                )}
              </div>
              {clipsCount === null && (
                <div style={{ marginTop: 8, fontSize: 11.5, color: '#fbbf24', background: 'rgba(245,158,11,0.08)', borderRadius: 6, padding: '6px 10px', border: '1px solid rgba(245,158,11,0.2)' }}>
                  🤖 <strong>AI-Decide Mode:</strong> The AI engine will analyze viral hooks, comedy moments, and high-energy peaks, then generate clips only for genuine moments — no filler clips.
                </div>
              )}
            </div>

            {/* Duration bounds: 15s-60s Shorts Range */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <label style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>
                  Shorts Target Duration (15s – 60s)
                </label>
                <span style={{ fontSize: 11, color: '#10b981', fontWeight: 600 }}>
                  {targetDuration === 'auto' ? '🤖 Auto (15-60s)' : `${targetDuration}s (Adaptive)`}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  id="duration-btn-auto"
                  onClick={() => {
                    setTargetDuration('auto');
                    setMaxDuration(60);
                    setDurationMode('adaptive');
                  }}
                  style={{
                    flex: 1.2,
                    padding: '8px 8px',
                    borderRadius: 8,
                    border: targetDuration === 'auto' ? '2px solid #10b981' : '1px solid rgba(255, 255, 255, 0.1)',
                    background: targetDuration === 'auto' ? 'rgba(16, 185, 129, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                    color: targetDuration === 'auto' ? '#6ee7b7' : '#cbd5e1',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    textAlign: 'center',
                  }}
                >
                  🤖 Auto (15-60s)
                </button>
                {[15, 30, 45, 60].map((dur) => {
                  const isLocked = clipsCount === null;
                  const isSelected = targetDuration === dur || (targetDuration !== 'auto' && maxDuration === dur);
                  return (
                    <button
                      key={dur}
                      type="button"
                      disabled={isLocked}
                      onClick={() => {
                        if (!isLocked) {
                          setTargetDuration(dur);
                          setMaxDuration(dur);
                        }
                      }}
                      style={{
                        flex: 1,
                        padding: '8px 12px',
                        borderRadius: 8,
                        border: isSelected ? '2px solid #10b981' : '1px solid rgba(255, 255, 255, 0.1)',
                        background: isSelected ? 'rgba(16, 185, 129, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                        color: isSelected ? '#6ee7b7' : isLocked ? '#475569' : '#cbd5e1',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: isLocked ? 'not-allowed' : 'pointer',
                        opacity: isLocked ? 0.35 : 1,
                        transition: 'all 0.15s ease',
                        textAlign: 'center',
                      }}
                    >
                      {dur}s
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 11, color: clipsCount === null ? '#10b981' : targetDuration === 'auto' ? '#38bdf8' : '#64748b', marginTop: 6, fontStyle: 'italic' }}>
                {clipsCount === null
                  ? '🤖 Auto duration locked: AI dynamically determines natural story arc boundaries for all genuine viral moments.'
                  : targetDuration === 'auto'
                  ? `🤖 Auto duration: AI dynamically decides natural length (15–60s) for your ${clipsCount} clips.`
                  : 'Dynamic 15s–60s duration allows the AI to determine natural story arc boundaries for algorithmic retention.'}
              </div>
            </div>

            {/* Video Layout Preference Selector - only for standard Others category */}
            {category === 'others' && (
              <div style={{ marginBottom: 16 }}>
                <LayoutPreviewSelector
                  value={videoLayout}
                  onChange={setVideoLayout}
                  title="Video Layout Framing Preference"
                  subtitle="Select how widescreen 16:9 source video is transformed into 9:16 vertical Shorts."
                />
              </div>
            )}




          </div>
        )}

        {/* Error message */}
        {error && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#f87171',
              fontSize: 12.5,
              marginBottom: 16,
            }}
          >
            {error}
          </div>
        )}

        {/* Footer actions */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8 }}>
          <div style={{ fontSize: 12, color: '#64748b' }}>
            {!category ? 'Select a category above to proceed' : `Configured for ${category.toUpperCase()} automation`}
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ fontSize: 12.5, padding: '8px 16px', borderRadius: 8 }}
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </button>

            {showSaveAndNext ? (
              /* Gaming/Podcast onboarding: "Save & Next →" opens area selector */
              <button
                type="button"
                className="btn-primary"
                style={{
                  fontSize: 12.5,
                  padding: '8px 20px',
                  borderRadius: 8,
                  background: !category || isSaving
                    ? 'rgba(255, 255, 255, 0.1)'
                    : 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                  color: !category || isSaving ? 'rgba(255, 255, 255, 0.4)' : '#fff',
                  cursor: !category || isSaving ? 'not-allowed' : 'pointer',
                  border: 'none',
                  fontWeight: 600,
                  boxShadow: !category || isSaving ? 'none' : '0 4px 14px rgba(99, 102, 241, 0.4)',
                  transition: 'all 0.2s ease',
                }}
                onClick={handleSaveAndNext}
                disabled={!category || isSaving}
              >
                {isSaving ? '⏳ Saving...' : 'Save & Next → 🎯 Area Setup'}
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary"
                style={{
                  fontSize: 12.5,
                  padding: '8px 20px',
                  borderRadius: 8,
                  background: !category || isSaving
                    ? 'rgba(255, 255, 255, 0.1)'
                    : 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
                  color: !category || isSaving ? 'rgba(255, 255, 255, 0.4)' : '#fff',
                  cursor: !category || isSaving ? 'not-allowed' : 'pointer',
                  border: 'none',
                  fontWeight: 600,
                  boxShadow: !category || isSaving ? 'none' : '0 4px 14px rgba(99, 102, 241, 0.4)',
                  transition: 'all 0.2s ease',
                }}
                onClick={handleSave}
                disabled={!category || isSaving}
              >
                {isSaving ? '⏳ Saving Profile...' : (isOnboarding ? 'Save & Activate Monitoring' : 'Save Profile Defaults')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}