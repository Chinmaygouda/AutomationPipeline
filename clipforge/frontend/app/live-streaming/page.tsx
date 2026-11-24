'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  validateLiveStreamUrl,
  startLiveStreamMonitoring,
  getLiveStreamJobs,
  getLiveStreamJobDetails,
  stopLiveStreamMonitoring,
  resumeLiveStreamMonitoring,
  checkLiveStreamNow,
  deleteLiveStreamJob,
  extractYouTubeVideoId,
  getYoutubeChannels,
  pauseGracePeriod,
  resumeGracePeriod,
  updateClipDetails,
  burnClipCaptions,
  publishNow,
  deleteClip,
  updateLiveStreamLayout,
  updateLiveStreamSettings,
  listInstagramAccounts,
  type InstagramAccount,
  type GamingLayoutConfig,
  type LiveStreamValidation,
  type LiveStreamJobSummary,
  type LiveStreamJobDetails,
  type LiveStreamClipItem,
  type YouTubeChannelDestination,
} from '@/lib/api';
import LiveGamingRegionSelector from '@/components/livestream/LiveGamingRegionSelector';
import CaptionPreviewSelector, { formatCaptionStyleName } from '@/components/CaptionPreviewSelector';
import {
  NormalizedRect,
  FacecamPreset,
  FacecamShape,
  getDefaultGameplayRoi,
  getDefaultFacecamRoi,
  getDefaultFacecamOutputRect,
  getCenteredPortraitRoi,
} from '@/lib/gamingCoordinates';

const PIPELINE_STAGES = [
  { id: 1, label: 'Inspection', icon: '📡', desc: 'Syncing live metadata' },
  { id: 2, label: 'Capture', icon: '📥', desc: 'Downloading footage slice' },
  { id: 3, label: 'Transcribe', icon: '🎙️', desc: 'Whisper speech-to-text' },
  { id: 4, label: 'Highlights', icon: '🤖', desc: 'AI viral moment detection' },
  { id: 5, label: '9:16 Shorts', icon: '🎬', desc: 'Vertical reframing (1080x1920)' },
  { id: 6, label: 'Library Ready', icon: '✅', desc: 'Saved & ready to publish' },
];

function getActiveStageIndex(step?: string | null, status?: string | null): number {
  if (status === 'completed') return 6;
  const s = (step || '').toLowerCase();
  if (s.includes('rendering') || s.includes('vertical')) return 5;
  if (s.includes('analyzing') || s.includes('highlights') || s.includes('viral')) return 4;
  if (s.includes('transcribing') || s.includes('speech') || s.includes('audio')) return 3;
  if (s.includes('downloading') || s.includes('footage') || s.includes('capture')) return 2;
  if (s.includes('inspecting') || s.includes('starting')) return 1;
  if (s.includes('waiting') || status === 'waiting') return 6;
  return 1;
}

function parseStepProgress(step?: string | null): { pct: number; detail: string } | null {
  if (!step) return null;

  const pctMatch = step.match(/(\d+)%/);
  if (pctMatch) {
    const pct = Math.min(100, Math.max(0, parseInt(pctMatch[1], 10)));
    let detail = '';

    // Look for details after the bullet / percentage
    const parts = step.split('•');
    if (parts.length > 1) {
      const after = parts.slice(1).join('•').trim();
      const parenMatch = after.match(/\(([^)]+)\)/);
      const bracketMatch = after.match(/\[([^\]]+)\]/);
      if (parenMatch && bracketMatch) {
        detail = `${parenMatch[1]} • Speed: ${bracketMatch[1]}`;
      } else if (parenMatch) {
        detail = parenMatch[1];
      } else {
        detail = parts[0].trim();
      }
    } else {
      const parenMatch = step.match(/\(([^)]+)\)/);
      detail = parenMatch ? parenMatch[1] : step.trim();
    }
    return { pct, detail };
  }

  // 2. Check for ratio: e.g. "Rendering 9:16 vertical short 1 of 10..."
  const ratioMatch = step.match(/(\d+)\s+of\s+(\d+)/i);
  if (ratioMatch) {
    const current = parseInt(ratioMatch[1], 10);
    const total = parseInt(ratioMatch[2], 10);
    const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((current / total) * 100))) : 0;
    return { pct, detail: `Short ${current} of ${total} processing` };
  }

  return null;
}

function formatSeconds(sec: number): string {
  if (!sec || isNaN(sec) || sec <= 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function formatRelativeTime(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const date = new Date(isoString);
    const now = new Date();
    const diffSec = Math.floor((date.getTime() - now.getTime()) / 1000);

    if (diffSec > 0) {
      if (diffSec < 60) return `in ${diffSec}s`;
      const min = Math.ceil(diffSec / 60);
      return `in ~${min}m`;
    }

    const pastSec = Math.abs(diffSec);
    if (pastSec < 60) return `${pastSec}s ago`;
    const pastMin = Math.floor(pastSec / 60);
    if (pastMin < 60) return `${pastMin}m ago`;
    const hours = Math.floor(pastMin / 60);
    return `${hours}h ago`;
  } catch {
    return isoString;
  }
}

function formatCountdownDisplay(totalSec: number): string {
  if (totalSec <= 0) return '0s';
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins > 0) {
    return `${mins}m ${secs.toString().padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

function ClipCountdownBadge({
  clip,
  onPauseEdit,
  onResume,
}: {
  clip: LiveStreamClipItem;
  onPauseEdit: () => void;
  onResume: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  useEffect(() => {
    if (clip.publish_stage !== 'grace_period' || !clip.grace_period_expires_at) {
      setSecondsLeft(null);
      return;
    }
    const updateCountdown = () => {
      const diff = Math.max(0, Math.ceil((new Date(clip.grace_period_expires_at!).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 500);
    return () => clearInterval(interval);
  }, [clip.publish_stage, clip.grace_period_expires_at]);

  if (clip.publish_status === 'published' || clip.publish_stage === 'published') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#34d399', fontWeight: 700, background: 'rgba(52, 211, 153, 0.12)', border: '1px solid rgba(52, 211, 153, 0.3)', borderRadius: 8, padding: '4px 8px' }}>
        <span>✓ Published to YouTube (Public)</span>
      </div>
    );
  }

  if (clip.publish_stage === 'paused_for_edit') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'rgba(234, 179, 8, 0.12)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: 8, padding: '4px 8px', fontSize: 11, color: '#fef08a' }}>
        <span>⏸️ Paused for User Review</span>
        <button
          type="button"
          onClick={onResume}
          style={{ background: '#eab308', color: '#000', border: 'none', borderRadius: 4, padding: '2px 6px', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}
        >
          Resume Auto-Publish
        </button>
      </div>
    );
  }

  if (clip.publish_stage === 'grace_period' && secondsLeft !== null) {
    return (
      <div style={{ background: 'rgba(99, 102, 241, 0.12)', border: '1px solid rgba(99, 102, 241, 0.3)', borderRadius: 8, padding: '6px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, fontSize: 11, fontWeight: 700, color: '#a5b4fc' }}>
          <span>⏱️ Auto-publishing in {formatCountdownDisplay(secondsLeft)} (Public)</span>
          <button
            type="button"
            onClick={onPauseEdit}
            style={{ background: 'rgba(255, 255, 255, 0.1)', color: '#fff', border: '1px solid rgba(255, 255, 255, 0.2)', borderRadius: 4, padding: '2px 6px', fontSize: 10, cursor: 'pointer' }}
          >
            Pause / Edit
          </button>
        </div>
        <div style={{ width: '100%', height: 4, background: 'rgba(255, 255, 255, 0.1)', borderRadius: 2, overflow: 'hidden' }}>
          <div
            style={{
              width: '100%',
              height: '100%',
              background: 'linear-gradient(90deg, #6366f1, #ec4899)',
              animation: 'pulse 2s infinite',
            }}
          />
        </div>
      </div>
    );
  }

  return null;
}

function LiveReverseCountdownTimer({ targetIso }: { targetIso: string }) {
  const [mounted, setMounted] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);

  useEffect(() => {
    setMounted(true);
    const tick = () => {
      try {
        const diff = Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000);
        setSecondsRemaining(Math.max(0, diff));
      } catch {
        setSecondsRemaining(0);
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [targetIso]);

  if (!mounted) {
    return (
      <span suppressHydrationWarning style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#fbbf24', fontWeight: 700, fontSize: 12, background: 'rgba(245, 158, 11, 0.15)', padding: '3px 8px', borderRadius: 6, border: '1px solid rgba(245, 158, 11, 0.3)' }}>
        <span>⏱️</span>
        <span>Next Capture: <span style={{ fontFamily: 'monospace', fontSize: 13, letterSpacing: '0.05em', color: '#fef08a' }}>--:--</span></span>
      </span>
    );
  }

  const mins = Math.floor(secondsRemaining / 60);
  const secs = secondsRemaining % 60;
  const timeFormatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  if (secondsRemaining === 0) {
    return (
      <span suppressHydrationWarning style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#34d399', fontWeight: 700, fontSize: 12, background: 'rgba(16, 185, 129, 0.15)', padding: '3px 8px', borderRadius: 6, border: '1px solid rgba(16, 185, 129, 0.3)' }}>
        <span className="pulse-green" style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981', display: 'inline-block' }} />
        ⚡ Triggering next cycle now...
      </span>
    );
  }

  return (
    <span suppressHydrationWarning style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#fbbf24', fontWeight: 700, fontSize: 12, background: 'rgba(245, 158, 11, 0.15)', padding: '3px 8px', borderRadius: 6, border: '1px solid rgba(245, 158, 11, 0.3)' }}>
      <span>⏱️</span>
      <span>Next Capture: <span style={{ fontFamily: 'monospace', fontSize: 13, letterSpacing: '0.05em', color: '#fef08a' }}>{timeFormatted}</span></span>
    </span>
  );
}

export interface ChannelProfile {
  channelKey: string;
  channelName: string;
  channelId?: string | null;
  avatarUrl?: string | null;
  primaryJob: LiveStreamJobSummary;
  allJobs: LiveStreamJobSummary[];
  isActive: boolean;
  totalClipsCount: number;
}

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

export default function LiveStreamingPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Input & validation state
  const [url, setUrl] = useState('');
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<LiveStreamValidation | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Settings state
  const [monitoringInterval, setMonitoringInterval] = useState<number>(20);
  const [clipCountPreset, setClipCountPreset] = useState<'3' | '5' | '10' | '15' | '20' | 'custom'>('10');
  const [customClipCount, setCustomClipCount] = useState('10');
  const [distributionMode, setDistributionMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [reframeMode, setReframeMode] = useState<'gaming' | 'blur'>('gaming');
  const [startOffsetPreset, setStartOffsetPreset] = useState<'0m' | '15m' | '30m' | '45m' | '60m' | 'custom'>('0m');
  const [customStartOffset, setCustomStartOffset] = useState('00:30:00');
  const [gameplayRoi, setGameplayRoi] = useState<NormalizedRect>(getCenteredPortraitRoi(1920, 1080));
  const [facecamRoi, setFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [facecamPlacement, setFacecamPlacement] = useState<FacecamPreset | 'custom'>('top-right');
  const [facecamOutputRect, setFacecamOutputRect] = useState<NormalizedRect>(getDefaultFacecamOutputRect('top-right'));
  const [starting, setStarting] = useState(false);
  const [autoPublish, setAutoPublish] = useState(true);
  const [availableChannels, setAvailableChannels] = useState<YouTubeChannelDestination[]>([]);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [availableInstagramAccounts, setAvailableInstagramAccounts] = useState<InstagramAccount[]>([]);
  const [selectedInstagramAccountIds, setSelectedInstagramAccountIds] = useState<string[]>([]);
  const [customHashtags, setCustomHashtags] = useState('#GTA6 #CarryMinati #GTA #gaming #viral #shorts');
  const [streamCaptionStyle, setStreamCaptionStyle] = useState('hormozi');

  // Smart Adaptive Quality Brain
  const maxAllowedClips = Math.max(1, Math.floor((monitoringInterval * 60) / 35));

  const handleSelectInterval = (minVal: number) => {
    const clamped = Math.max(5, Math.min(120, minVal));
    setMonitoringInterval(clamped);
    const newMax = Math.max(1, Math.floor((clamped * 60) / 35));
    const currentClips = clipCountPreset === 'custom' ? (parseInt(customClipCount, 10) || 10) : parseInt(clipCountPreset, 10);
    if (currentClips > newMax) {
      if (newMax <= 3) {
        setClipCountPreset('3');
      } else if (newMax <= 5) {
        setClipCountPreset('5');
      } else if (newMax <= 10) {
        setClipCountPreset('10');
      } else {
        setClipCountPreset('15');
      }
    }
  };

  const handleResetBoxes = () => {
    setGameplayRoi(getCenteredPortraitRoi(1920, 1080));
    setFacecamRoi(getDefaultFacecamRoi());
    setFacecamPlacement('top-right');
    setFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
  };

  // Load available YouTube destination channels and Instagram accounts
  useEffect(() => {
    getYoutubeChannels()
      .then((channels) => {
        const dests = (channels || []).filter((c) => c.is_destination && c.is_active);
        setAvailableChannels(dests);
        if (dests.length > 0) {
          // Strictly find the GTA channel or default destination, and set selectedChannelIds strictly to [gtaChannel.id]. Never select all channels by default.
          const gtaChannel = dests.find(
            (c) => c.channel_name?.toLowerCase().includes('gta') || c.is_default_destination
          );
          if (gtaChannel) {
            setSelectedChannelIds([gtaChannel.id]);
          } else {
            setSelectedChannelIds([dests[0].id]);
          }
        }
      })
      .catch((err) => console.warn('Could not load destinations:', err));

    listInstagramAccounts()
      .then((accounts) => {
        const dests = (accounts || []).filter((a) => a.is_active && !a.is_test);
        setAvailableInstagramAccounts(dests);
      })
      .catch((err) => console.warn('Could not load Instagram accounts:', err));
  }, []);

  // Monitoring active job state
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobDetails, setJobDetails] = useState<LiveStreamJobDetails | null>(null);
  const [allJobs, setAllJobs] = useState<LiveStreamJobSummary[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Active Profile View toggling & Dynamic layout adjustment
  const [activeProfileViewOpen, setActiveProfileViewOpen] = useState(false);
  const [hoveredProfileKey, setHoveredProfileKey] = useState<string | null>(null);
  const [isRailExpanded, setIsRailExpanded] = useState(false);
  const [isAdjustLayoutModalOpen, setIsAdjustLayoutModalOpen] = useState(false);
  const [adjustGameplayRoi, setAdjustGameplayRoi] = useState<NormalizedRect>(getCenteredPortraitRoi(1920, 1080));
  const [adjustFacecamRoi, setAdjustFacecamRoi] = useState<NormalizedRect>(getDefaultFacecamRoi());
  const [adjustFacecamPlacement, setAdjustFacecamPlacement] = useState<FacecamPreset | 'custom'>('top-right');
  const [adjustFacecamOutputRect, setAdjustFacecamOutputRect] = useState<NormalizedRect>(getDefaultFacecamOutputRect('top-right'));
  const [isSavingLayout, setIsSavingLayout] = useState(false);
  const [roiSaveError, setRoiSaveError] = useState<string | null>(null);
  const [roiSaveSuccess, setRoiSaveSuccess] = useState(false);
  const [adjustFacecamShape, setAdjustFacecamShape] = useState<FacecamShape>('squircle');
  const [adjustHookHeadingEnabled, setAdjustHookHeadingEnabled] = useState<boolean>(true);
  const [adjustHookHeadingStyle, setAdjustHookHeadingStyle] = useState<'white_banner' | 'top_clean' | 'none'>('white_banner');
  const [adjustHookHeadingRect, setAdjustHookHeadingRect] = useState<NormalizedRect>({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
  const [adjustHookHeadingText, setAdjustHookHeadingText] = useState<string>('');
  const [adjustCaptionStyle, setAdjustCaptionStyle] = useState<string>('hormozi');
  const [adjustCaptionRect, setAdjustCaptionRect] = useState<NormalizedRect>({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });

  // Link-only submission state (R3)
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Profile Settings Hub Modal State (R4)
  const [isProfileSettingsModalOpen, setIsProfileSettingsModalOpen] = useState(false);
  const [settingsIntervalMinutes, setSettingsIntervalMinutes] = useState(20);
  const [settingsClipsCount, setSettingsClipsCount] = useState<number | null>(null);
  const [settingsClipDuration, setSettingsClipDuration] = useState<number | 'auto'>('auto');
  const [settingsClipGenMode, setSettingsClipGenMode] = useState<'ai_highlights' | 'equal_split'>('ai_highlights');
  const [settingsCaptionStyle, setSettingsCaptionStyle] = useState('hormozi');
  const [settingsCustomHashtags, setSettingsCustomHashtags] = useState('');
  const [settingsDestinationChannelIds, setSettingsDestinationChannelIds] = useState<string[]>([]);
  const [settingsInstagramAccountIds, setSettingsInstagramAccountIds] = useState<string[]>([]);
  const [settingsAutoPublishInstagram, setSettingsAutoPublishInstagram] = useState(false);
  const [settingsFacecamShape, setSettingsFacecamShape] = useState<FacecamShape>('squircle');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSaveSuccess, setSettingsSaveSuccess] = useState(false);
  const [isOnboardingNewProfile, setIsOnboardingNewProfile] = useState(false);
  const isOnboardingRef = useRef(false);
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null);

  // Stop confirmation modal
  const [showStopModal, setShowStopModal] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [triggeringCheck, setTriggeringCheck] = useState(false);

  // Preview video modal
  const [previewClip, setPreviewClip] = useState<LiveStreamClipItem | null>(null);

  // Clip actions state: deletion, one-click public publish, and review window timer
  const [deletingClipId, setDeletingClipId] = useState<string | null>(null);
  const [publishingClipId, setPublishingClipId] = useState<string | null>(null);
  const [reviewSecondsRemaining, setReviewSecondsRemaining] = useState<number | null>(null);

  // Edit Clip & Captions modal state
  const [editingClip, setEditingClip] = useState<LiveStreamClipItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editCaptionStyle, setEditCaptionStyle] = useState('hormozi');
  const [editHookHeadline, setEditHookHeadline] = useState('');
  const [editHookStyle, setEditHookStyle] = useState('white_banner');
  const [editTranscript, setEditTranscript] = useState('');
  const [burnCaptions, setBurnCaptions] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editMessage, setEditMessage] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const handleOpenEditClip = async (clip: LiveStreamClipItem) => {
    try {
      if (clip.publish_stage === 'grace_period') {
        await pauseGracePeriod(clip.id);
        if (activeJobId) {
          const updated = await getLiveStreamJobDetails(activeJobId);
          setJobDetails(updated);
        }
      }
    } catch (e) {
      console.warn('Could not pause grace period:', e);
    }

    setEditingClip(clip);
    setEditTitle(clip.title || '');
    setEditDescription(clip.description || '');
    setEditTags(clip.tags ? (clip.tags.startsWith('[') ? JSON.parse(clip.tags).join(', ') : clip.tags) : '');
    setEditCaptionStyle(clip.caption_style || 'hormozi');
    setEditHookHeadline(clip.hook_headline || '');
    setEditHookStyle(clip.hook_style || 'white_banner');

    // Parse transcript segment to readable plain text if stored as timestamped JSON blocks
    let plainTranscript = clip.transcript_segment || '';
    if (plainTranscript.startsWith('[') || plainTranscript.startsWith('{')) {
      try {
        const parsed = JSON.parse(plainTranscript);
        if (Array.isArray(parsed)) {
          plainTranscript = parsed.map((b: any) => b.text || b.word || '').filter(Boolean).join(' ');
        } else if (parsed && Array.isArray(parsed.blocks)) {
          plainTranscript = parsed.blocks.map((b: any) => b.text || b.word || '').filter(Boolean).join(' ');
        }
      } catch {
        // fallback to raw text
      }
    }
    setEditTranscript(plainTranscript);
    setBurnCaptions(false);
    setEditMessage(null);
    setEditError(null);
  };

  const handleSaveAndResume = async (immediatePublish: boolean = false) => {
    if (!editingClip) return;
    setSavingEdit(true);
    setEditMessage(null);
    setEditError(null);

    try {
      const formattedTags = editTags.split(',').map((t) => t.trim()).filter(Boolean);

      // Check whether spoken words were altered
      let existingPlain = editingClip.transcript_segment || '';
      if (existingPlain.startsWith('[') || existingPlain.startsWith('{')) {
        try {
          const parsed = JSON.parse(existingPlain);
          if (Array.isArray(parsed)) {
            existingPlain = parsed.map((b: any) => b.text || b.word || '').filter(Boolean).join(' ');
          }
        } catch {}
      }
      const textChanged = editTranscript.trim() !== existingPlain.trim();
      const styleChanged = editCaptionStyle !== (editingClip.caption_style || 'hormozi');

      // If user did not change words, preserve original timestamped JSON so subtitle timing is never degraded
      const finalTranscript = textChanged
        ? editTranscript.trim()
        : (editingClip.transcript_segment || editTranscript.trim());

      await updateClipDetails(editingClip.id, {
        title: editTitle.trim(),
        description: editDescription.trim(),
        tags: JSON.stringify(formattedTags),
        caption_style: editCaptionStyle,
        transcript_segment: finalTranscript,
        hook_headline: editHookHeadline.trim(),
        hook_style: editHookStyle,
        re_render_hook: true,
      });

      const shouldBurn = burnCaptions || styleChanged || textChanged;

      if (shouldBurn && editTranscript.trim()) {
        setEditMessage('Re-rendering video with updated captions...');
        // If text was NOT changed, pass empty blocks so backend restores authentic word timestamps from clip.transcript_segment
        const blocks: Array<{ start: number; end: number; text: string }> = textChanged
          ? [{ start: 0, end: editingClip.duration || 30, text: editTranscript.trim() }]
          : [];
        await burnClipCaptions(editingClip.id, {
          blocks,
          preset_style: editCaptionStyle,
          full_text: editTranscript.trim(),
          hook_headline: editHookHeadline.trim(),
          hook_style: editHookStyle,
        });
      }

      if (immediatePublish) {
        let targetDestIds: string[] = [];
        if (selectedChannelIds && selectedChannelIds.length > 0) {
          targetDestIds = selectedChannelIds;
        } else if (settingsDestinationChannelIds && settingsDestinationChannelIds.length > 0) {
          targetDestIds = settingsDestinationChannelIds;
        } else if (jobDetails?.destination_channel_ids) {
          try {
            const parsed = typeof jobDetails.destination_channel_ids === 'string'
              ? JSON.parse(jobDetails.destination_channel_ids)
              : jobDetails.destination_channel_ids;
            if (Array.isArray(parsed) && parsed.length > 0) targetDestIds = parsed;
          } catch {
            // fallback
          }
        }
        if (targetDestIds.length === 0 && availableChannels.length > 0) {
          targetDestIds = [availableChannels[0].id];
        }

        const chosenPrivacy =
          (jobDetails?.publish_privacy as 'public' | 'private' | 'unlisted') ||
          (editingClip as any)?.privacy ||
          'public';

        await publishNow({
          clip_id: editingClip.id,
          title: editTitle.trim(),
          description: editDescription.trim(),
          tags: editTags.trim(),
          destination_ids: targetDestIds.length > 0 ? targetDestIds : undefined,
          destination_channel_id: targetDestIds.length > 0 ? targetDestIds[0] : undefined,
          privacy: chosenPrivacy,
          force: true,
        });
        setEditMessage(
          editingClip.publish_status === 'published'
            ? 'Replacing published video on YouTube with updated version...'
            : 'Published immediately to YouTube!'
        );
      } else {
        await resumeGracePeriod(editingClip.id);
        setEditMessage(
          editingClip.publish_status === 'published'
            ? 'Saved! Previous YouTube video will be deleted and updated version published (10s buffer).'
            : 'Saved! Auto-publishing countdown resumed (10s buffer).'
        );
      }

      if (activeJobId) {
        const updated = await getLiveStreamJobDetails(activeJobId);
        setJobDetails(updated);
      }


      setTimeout(() => {
        setEditingClip(null);
        setSavingEdit(false);
      }, 700);
    } catch (err: any) {
      setEditError(err.message || 'Failed to save clip edits.');
      setSavingEdit(false);
    }
  };

  const handleQuickPause = async (clipId: string) => {
    try {
      await pauseGracePeriod(clipId);
      if (activeJobId) {
        const updated = await getLiveStreamJobDetails(activeJobId);
        setJobDetails(updated);
      }
    } catch (err) {
      console.warn('Failed to pause grace period:', err);
    }
  };

  const handleQuickResume = async (clipId: string) => {
    try {
      await resumeGracePeriod(clipId);
      if (activeJobId) {
        const updated = await getLiveStreamJobDetails(activeJobId);
        setJobDetails(updated);
      }
    } catch (err) {
      console.warn('Failed to resume grace period:', err);
    }
  };

  // Review window timer: tracks earliest grace_period_expires_at among generated clips
  useEffect(() => {
    if (!jobDetails?.clips || jobDetails.clips.length === 0) {
      setReviewSecondsRemaining(null);
      return;
    }
    const graceClips = jobDetails.clips.filter(
      (c) => c.publish_stage === 'grace_period' && c.grace_period_expires_at
    );
    if (graceClips.length === 0) {
      setReviewSecondsRemaining(null);
      return;
    }

    const updateReviewTimer = () => {
      const timestamps = graceClips.map((c) => new Date(c.grace_period_expires_at!).getTime());
      const earliest = Math.min(...timestamps);
      const diff = Math.max(0, Math.ceil((earliest - Date.now()) / 1000));
      setReviewSecondsRemaining(diff);
    };

    updateReviewTimer();
    const interval = setInterval(updateReviewTimer, 500);
    return () => clearInterval(interval);
  }, [jobDetails?.clips]);

  const handleDeleteClip = async (clipId: string) => {
    if (!window.confirm('Are you sure you want to delete this clip? This cannot be undone.')) {
      return;
    }
    try {
      setDeletingClipId(clipId);
      await deleteClip(clipId);
      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          clips: (jobDetails.clips || []).filter((c) => c.id !== clipId),
          clips_generated: Math.max(0, (jobDetails.clips_generated || 1) - 1),
        });
      }
    } catch (err: any) {
      console.error('Failed to delete clip:', err);
      alert(err?.message || 'Failed to delete clip');
    } finally {
      setDeletingClipId(null);
    }
  };

  const handleDirectPublishClip = async (clip: LiveStreamClipItem) => {
    try {
      setPublishingClipId(clip.id);
      let targetDestIds: string[] = [];
      if (selectedChannelIds && selectedChannelIds.length > 0) {
        targetDestIds = selectedChannelIds;
      } else if (settingsDestinationChannelIds && settingsDestinationChannelIds.length > 0) {
        targetDestIds = settingsDestinationChannelIds;
      } else if (jobDetails?.destination_channel_ids) {
        try {
          const parsed = typeof jobDetails.destination_channel_ids === 'string'
            ? JSON.parse(jobDetails.destination_channel_ids)
            : jobDetails.destination_channel_ids;
          if (Array.isArray(parsed) && parsed.length > 0) targetDestIds = parsed;
        } catch {
          // fallback
        }
      }
      if (targetDestIds.length === 0 && availableChannels.length > 0) {
        targetDestIds = [availableChannels[0].id];
      }

      if (targetDestIds.length === 0) {
        alert('Please connect or select an authorized destination YouTube channel in Profile Settings before publishing.');
        return;
      }

      await publishNow({
        clip_id: clip.id,
        destination_ids: targetDestIds,
        privacy: 'public',
        title: clip.title,
        description: clip.description || undefined,
        tags: typeof clip.tags === 'string' ? clip.tags : Array.isArray(clip.tags) ? (clip.tags as string[]).join(',') : undefined,
      });

      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          clips: (jobDetails.clips || []).map((c) =>
            c.id === clip.id
              ? { ...c, publish_status: 'published', publish_stage: 'published' }
              : c
          ),
        });
      }
    } catch (err: any) {
      console.error('Direct publishing error:', err);
      alert(err?.message || 'Publishing failed. Please verify your destination channel connection.');
    } finally {
      setPublishingClipId(null);
    }
  };

  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);

  const handleCheckNow = async () => {
    if (!activeJobId) return;
    setTriggeringCheck(true);
    try {
      await checkLiveStreamNow(activeJobId);
      await fetchJobDetails(activeJobId);
      await refreshJobsList();
    } catch (e: any) {
      console.warn('Failed to trigger check now:', e);
    } finally {
      setTriggeringCheck(false);
    }
  };

  // Load all jobs on initial mount
  const refreshJobsList = useCallback(async () => {
    try {
      const res = await getLiveStreamJobs();
      setAllJobs(res.items || []);
      // If no activeJobId is selected, auto-select the first monitoring/processing job
      if (!activeJobId && res.items && res.items.length > 0) {
        const activeOne = res.items.find(j => ['monitoring', 'processing', 'waiting'].includes(j.status));
        if (activeOne) {
          setActiveJobId(activeOne.id);
        } else {
          setActiveJobId(res.items[0].id);
        }
      }
    } catch (e: any) {
      console.warn('Failed to load livestream jobs:', e);
    }
  }, [activeJobId]);

  useEffect(() => {
    refreshJobsList();
  }, [refreshJobsList]);

  // Fetch active job details
  const fetchJobDetails = useCallback(async (jobId: string): Promise<LiveStreamJobDetails | null> => {
    try {
      const details = await getLiveStreamJobDetails(jobId);
      setJobDetails(details);
      return details;
    } catch (e: any) {
      console.warn('Failed to fetch job details:', e);
      return null;
    }
  }, []);

  useEffect(() => {
    if (!activeJobId) {
      setJobDetails(null);
      return;
    }
    fetchJobDetails(activeJobId);

    // Auto-polling when viewing a job
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);

    const isRunning = jobDetails?.status === 'processing' || jobDetails?.status === 'monitoring' || jobDetails?.status === 'configuring';
    const interval = isRunning ? 2000 : 5000;

    pollIntervalRef.current = setInterval(() => {
      fetchJobDetails(activeJobId);
      refreshJobsList();
    }, interval);

    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [activeJobId, jobDetails?.status, fetchJobDetails, refreshJobsList]);

  // Validate URL on click or paste
  const handleValidateUrl = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setValidationError('Please enter a YouTube livestream URL.');
      setValidation(null);
      return;
    }

    setValidating(true);
    setValidationError(null);
    setValidation(null);

    try {
      const res = await validateLiveStreamUrl(trimmed);
      setValidation(res);
      if (res.is_already_monitored && res.existing_job_id) {
        setActiveJobId(res.existing_job_id);
      }
    } catch (e: any) {
      setValidationError(e.message || 'Failed to validate livestream URL.');
    } finally {
      setValidating(false);
    }
  };

  // Start monitoring
  const handleStartMonitoring = async () => {
    const trimmed = url.trim();
    const ytId = extractYouTubeVideoId(trimmed);
    if (validation && (!validation.valid || !validation.is_live)) {
      alert(
        validation.message ||
        'Invalid link: Only active YouTube live streams are accepted in the Live Streaming tab. To process standard uploaded videos, please use the Video Studio.'
      );
      return;
    }

    if (!validation?.valid && !ytId) {
      alert('Please enter a valid YouTube livestream URL.');
      return;
    }

    if (validation?.is_already_monitored && validation.existing_job_id) {
      setActiveJobId(validation.existing_job_id);
      return;
    }

    if (validation?.live_status === 'is_upcoming') {
      alert('This livestream has not started broadcasting yet. Please wait until the broadcast starts.');
      return;
    }

    const count = clipCountPreset === 'custom' ? parseInt(customClipCount, 10) || 10 : parseInt(clipCountPreset, 10);
    setStarting(true);

    try {
      let startOffsetSec = 0;
      if (startOffsetPreset === '15m') startOffsetSec = 15 * 60;
      else if (startOffsetPreset === '30m') startOffsetSec = 30 * 60;
      else if (startOffsetPreset === '45m') startOffsetSec = 45 * 60;
      else if (startOffsetPreset === '60m') startOffsetSec = 60 * 60;
      else if (startOffsetPreset === 'custom') {
        const parts = customStartOffset.trim().split(':').map((p) => parseFloat(p) || 0);
        if (parts.length === 3) startOffsetSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
        else if (parts.length === 2) startOffsetSec = parts[0] * 60 + parts[1];
        else if (parts.length === 1) startOffsetSec = parts[0] * 60;
      }

      const gamingLayoutConfig = reframeMode === 'gaming' ? {
        mode: 'gaming',
        gameplay_roi: gameplayRoi,
        facecam_roi: facecamRoi,
        facecam_placement: facecamPlacement,
        facecam_output_rect: facecamOutputRect,
        canvas_width: 1080,
        canvas_height: 1920,
      } : null;

      const res = await startLiveStreamMonitoring({
        youtube_url: url.trim(),
        clip_count: count,
        clip_generation_mode: distributionMode,
        reframe_mode: reframeMode,
        gaming_layout: gamingLayoutConfig,
        start_offset_seconds: startOffsetSec,
        monitoring_interval_minutes: monitoringInterval,
        auto_publish: autoPublish,
        destination_channel_ids: autoPublish ? selectedChannelIds : [],
        custom_hashtags: customHashtags,
        publish_privacy: 'public',
        caption_style: streamCaptionStyle,
        start_immediately: false,
      });

      setActiveJobId(res.job_id);
      setActiveProfileViewOpen(true);
      setUrl('');
      setValidation(null);
      await refreshJobsList();
      const details = await fetchJobDetails(res.job_id);
      setIsOnboardingNewProfile(true);
      isOnboardingRef.current = true;
      openProfileSettings(details);
    } catch (e: any) {
      alert(`Could not start live monitoring: ${e.message}`);
    } finally {
      setStarting(false);
    }
  };

  // Stop monitoring
  const handleConfirmStop = async () => {
    if (!activeJobId) return;
    setStopping(true);
    try {
      await stopLiveStreamMonitoring(activeJobId);
      setShowStopModal(false);
      await fetchJobDetails(activeJobId);
      await refreshJobsList();
    } catch (e: any) {
      alert(`Failed to stop monitoring: ${e.message}`);
    } finally {
      setStopping(false);
    }
  };

  // Resume monitoring
  const handleResume = async (jobId: string) => {
    setResuming(true);
    try {
      await resumeLiveStreamMonitoring(jobId);
      await fetchJobDetails(jobId);
      await refreshJobsList();
    } catch (e: any) {
      alert(`Failed to resume monitoring: ${e.message}`);
    } finally {
      setResuming(false);
    }
  };

  const handleOpenAdjustLayoutModal = () => {
    setRoiSaveError(null);
    setRoiSaveSuccess(false);
    if (jobDetails?.gaming_layout) {
      const gl = typeof jobDetails.gaming_layout === 'string'
        ? JSON.parse(jobDetails.gaming_layout)
        : jobDetails.gaming_layout;
      if (gl.gameplay_roi) setAdjustGameplayRoi(gl.gameplay_roi);
      if (gl.facecam_roi) setAdjustFacecamRoi(gl.facecam_roi);
      if (gl.facecam_placement) setAdjustFacecamPlacement(gl.facecam_placement);
      if (gl.facecam_output_rect) setAdjustFacecamOutputRect(gl.facecam_output_rect);
      if (gl.facecam_shape) setAdjustFacecamShape(gl.facecam_shape);
      if (gl.hook_heading_enabled !== undefined) setAdjustHookHeadingEnabled(Boolean(gl.hook_heading_enabled));
      if (gl.hook_heading_style) setAdjustHookHeadingStyle(gl.hook_heading_style);
      if (gl.hook_heading_rect) setAdjustHookHeadingRect(gl.hook_heading_rect);
      if (gl.hook_heading_text !== undefined) setAdjustHookHeadingText(gl.hook_heading_text || '');
      else setAdjustHookHeadingText('');
      if (gl.caption_style) setAdjustCaptionStyle(gl.caption_style);
      else if (jobDetails.caption_style) setAdjustCaptionStyle(jobDetails.caption_style);
      if (gl.caption_rect) setAdjustCaptionRect(gl.caption_rect);
    } else {
      setAdjustGameplayRoi(getCenteredPortraitRoi(1920, 1080));
      setAdjustFacecamRoi(getDefaultFacecamRoi());
      setAdjustFacecamPlacement('top-right');
      setAdjustFacecamOutputRect(getDefaultFacecamOutputRect('top-right'));
      setAdjustFacecamShape('squircle');
      setAdjustHookHeadingEnabled(true);
      setAdjustHookHeadingStyle('white_banner');
      setAdjustHookHeadingRect({ x: 0.1, y: 0.04, width: 0.8, height: 0.08 });
      setAdjustHookHeadingText('');
      setAdjustCaptionStyle(jobDetails?.caption_style || 'hormozi');
      setAdjustCaptionRect({ x: 0.1, y: 0.70, width: 0.8, height: 0.12 });
    }
    setIsAdjustLayoutModalOpen(true);
  };

  const handleResetAdjustBoxes = () => {
    setAdjustGameplayRoi(getCenteredPortraitRoi(1920, 1080));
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
  };

  const handleSaveAdjustedLayout = async () => {
    if (!activeJobId) return;
    setIsSavingLayout(true);
    setRoiSaveError(null);
    try {
      const layoutConfig: GamingLayoutConfig = {
        mode: 'gaming',
        gameplay_roi: adjustGameplayRoi,
        facecam_roi: adjustFacecamRoi,
        facecam_placement: adjustFacecamPlacement,
        facecam_output_rect: adjustFacecamOutputRect,
        facecam_shape: adjustFacecamShape,
        canvas_width: 1080,
        canvas_height: 1920,
        hook_heading_enabled: adjustHookHeadingEnabled,
        hook_heading_style: adjustHookHeadingStyle,
        hook_heading_rect: adjustHookHeadingRect,
        hook_heading_text: adjustHookHeadingText || undefined,
        caption_style: adjustCaptionStyle,
        caption_rect: adjustCaptionRect,
      };
      const shouldLaunch = isOnboardingNewProfile || jobDetails?.status === 'configuring';
      const res = await updateLiveStreamLayout(activeJobId, layoutConfig, 'gaming', shouldLaunch);
      setRoiSaveSuccess(true);
      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          reframe_mode: 'gaming',
          gaming_layout: res.gaming_layout || layoutConfig,
          caption_style: adjustCaptionStyle,
          status: shouldLaunch ? 'processing' : jobDetails.status,
        });
      }
      setIsOnboardingNewProfile(false);
      await refreshJobsList();
      setTimeout(() => {
        setIsAdjustLayoutModalOpen(false);
        setRoiSaveSuccess(false);
      }, 1500);
    } catch (err: any) {
      setRoiSaveError(err.message || 'Failed to save updated layout');
    } finally {
      setIsSavingLayout(false);
    }
  };

  // ── Profile Deletion Handler (R1) ──
  const handleDeleteChannelProfile = async (cp: ChannelProfile) => {
    const confirmMsg = `Remove stream profile "${cp.channelName}" and stop active monitoring?`;
    if (!window.confirm(confirmMsg)) return;

    try {
      // Delete all associated jobs on backend (terminates Celery monitoring task and deletes DB row)
      await Promise.all(
        cp.allJobs.map((j) =>
          deleteLiveStreamJob(j.id).catch((err) => console.error('Failed to delete job', j.id, err))
        )
      );

      const isCurrentActive =
        activeChannelProfile?.channelKey === cp.channelKey ||
        cp.allJobs.some((j) => j.id === activeJobId);

      if (isCurrentActive) {
        const remainingProfiles = channelProfiles.filter((p) => p.channelKey !== cp.channelKey);
        if (remainingProfiles.length > 0) {
          const next = remainingProfiles[0];
          setActiveJobId(next.primaryJob.id);
          await fetchJobDetails(next.primaryJob.id);
        } else {
          setActiveJobId(null);
          setActiveProfileViewOpen(false);
          setJobDetails(null);
        }
      }

      await refreshJobsList();
    } catch (err: any) {
      console.error('Failed to remove channel profile:', err);
      alert(`Failed to remove channel profile: ${err?.message || 'Unknown error'}`);
    }
  };

  // ── Ultra-Minimalist Link Submission Handler (R3) ──
  const handleMinimalistSubmit = async () => {
    const rawUrl = url.trim();
    if (!rawUrl) return;

    setIsSubmittingLink(true);
    setSubmitError(null);

    try {
      const valRes = await validateLiveStreamUrl(rawUrl);

      // If already monitored, immediately navigate to the existing profile
      if (valRes.is_already_monitored && valRes.existing_job_id) {
        setActiveJobId(valRes.existing_job_id);
        setActiveProfileViewOpen(true);
        setUrl('');
        await refreshJobsList();
        await fetchJobDetails(valRes.existing_job_id);
        setIsSubmittingLink(false);
        return;
      }

      // Strict Live Stream Check: Reject normal uploaded videos and non-live broadcasts
      if (!valRes.valid || !valRes.is_live) {
        setSubmitError(
          valRes.message ||
          'Invalid link: Only active YouTube live streams are accepted in the Live Streaming tab. To process standard uploaded videos, please use the Video Studio.'
        );
        setIsSubmittingLink(false);
        return;
      }

      const defaultGamingLayout: GamingLayoutConfig = {
        mode: 'gaming',
        gameplay_roi: getCenteredPortraitRoi(1920, 1080),
        facecam_roi: getDefaultFacecamRoi(),
        facecam_placement: 'top-right',
        facecam_shape: 'squircle',
        facecam_output_rect: getDefaultFacecamOutputRect('top-right'),
        hook_heading_enabled: true,
        hook_heading_style: 'white_banner',
        hook_heading_rect: { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
      };

      const startRes = await startLiveStreamMonitoring({
        youtube_url: rawUrl,
        clip_count: 10,
        clip_generation_mode: 'ai_highlights',
        reframe_mode: 'gaming',
        gaming_layout: defaultGamingLayout,
        monitoring_interval_minutes: 20,
        start_offset_seconds: 0,
        auto_publish: availableChannels.length > 0,
        destination_channel_ids: availableChannels.length > 0 ? [availableChannels[0].id] : [],
        custom_hashtags: '#gaming #viral #shorts',
        publish_privacy: 'public',
        caption_style: 'hormozi',
      });

      if (startRes.success && startRes.job_id) {
        setActiveJobId(startRes.job_id);
        setActiveProfileViewOpen(true);
        setUrl('');
        await refreshJobsList();
        const details = await fetchJobDetails(startRes.job_id);
        openProfileSettings(details);
      } else {
        setSubmitError(startRes.message || 'Failed to start live stream monitoring');
      }
    } catch (err: any) {
      console.error('Error starting live stream profile:', err);
      setSubmitError(err?.message || 'Failed to start stream monitoring');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  // ── Profile Settings Hub Handlers (R4 & R6) ──
  const openProfileSettings = (targetDetails?: LiveStreamJobDetails | null) => {
    const active = targetDetails || jobDetails;
    if (!active) return;
    setSettingsSaveError(null);
    setSettingsSaveSuccess(false);

    setSettingsIntervalMinutes(active.monitoring_interval_minutes || 20);
    setSettingsClipsCount(active.clips_count ?? null);
    setSettingsClipGenMode((active.clip_generation_mode as any) || 'ai_highlights');
    setSettingsCaptionStyle(active.caption_style || 'hormozi');
    setSettingsCustomHashtags(active.custom_hashtags || '');

    // Destination channels
    if (active.destination_channel_ids) {
      try {
        const parsed = typeof active.destination_channel_ids === 'string'
          ? JSON.parse(active.destination_channel_ids)
          : active.destination_channel_ids;
        setSettingsDestinationChannelIds(Array.isArray(parsed) ? parsed : []);
      } catch {
        setSettingsDestinationChannelIds([]);
      }
    } else {
      setSettingsDestinationChannelIds([]);
    }

    if ((active as any).destination_instagram_account_ids) {
      try {
        const parsed = typeof (active as any).destination_instagram_account_ids === 'string'
          ? JSON.parse((active as any).destination_instagram_account_ids)
          : (active as any).destination_instagram_account_ids;
        setSettingsInstagramAccountIds(Array.isArray(parsed) ? parsed : []);
      } catch {
        setSettingsInstagramAccountIds([]);
      }
    } else {
      setSettingsInstagramAccountIds([]);
    }
    setSettingsAutoPublishInstagram(Boolean((active as any).auto_publish_instagram));

    // Gaming layout / facecam shape & duration
    if (active.gaming_layout) {
      const gl = typeof active.gaming_layout === 'string'
        ? JSON.parse(active.gaming_layout)
        : active.gaming_layout;
      if (gl.facecam_shape) setSettingsFacecamShape(gl.facecam_shape);
      if (gl.clip_duration) setSettingsClipDuration(gl.clip_duration);
      else setSettingsClipDuration(60);
    } else {
      setSettingsFacecamShape('squircle');
      setSettingsClipDuration(60);
    }

    setIsProfileSettingsModalOpen(true);
  };

  const handleOpenProfileSettingsModal = () => openProfileSettings();

  const handleSaveProfileSettings = async () => {
    if (!jobDetails || !activeJobId) return;
    setIsSavingSettings(true);
    setSettingsSaveError(null);
    setSettingsSaveSuccess(false);

    try {
      let currentGl: any = jobDetails.gaming_layout;
      if (typeof currentGl === 'string') {
        try { currentGl = JSON.parse(currentGl); } catch { currentGl = null; }
      }
      const updatedGl: GamingLayoutConfig = {
        mode: 'gaming',
        gameplay_roi: currentGl?.gameplay_roi || getCenteredPortraitRoi(1920, 1080),
        facecam_roi: currentGl?.facecam_roi || getDefaultFacecamRoi(),
        facecam_placement: currentGl?.facecam_placement || 'top-right',
        facecam_output_rect: currentGl?.facecam_output_rect || getDefaultFacecamOutputRect('top-right'),
        facecam_shape: settingsFacecamShape,
        canvas_width: 1080,
        canvas_height: 1920,
        hook_heading_enabled: currentGl?.hook_heading_enabled ?? true,
        hook_heading_style: currentGl?.hook_heading_style || 'white_banner',
        hook_heading_rect: currentGl?.hook_heading_rect || { x: 0.1, y: 0.04, width: 0.8, height: 0.08 },
      };

      const res = await updateLiveStreamSettings(activeJobId, {
        monitoring_interval_minutes: settingsIntervalMinutes,
        clips_count: settingsClipsCount,
        clip_duration: settingsClipDuration,
        clip_generation_mode: settingsClipGenMode,
        destination_channel_ids: settingsDestinationChannelIds,
        destination_instagram_account_ids: settingsInstagramAccountIds,
        auto_publish_instagram: settingsAutoPublishInstagram,
        caption_style: settingsCaptionStyle,
        custom_hashtags: settingsCustomHashtags,
        publish_privacy: 'public',
        reframe_mode: 'gaming',
        facecam_shape: settingsFacecamShape,
        gaming_layout: updatedGl,
      });

      setSettingsSaveSuccess(true);

      setJobDetails({
        ...jobDetails,
        monitoring_interval_minutes: res.monitoring_interval_minutes,
        clips_count: res.clips_count,
        clip_generation_mode: res.clip_generation_mode,
        caption_style: res.caption_style || undefined,
        custom_hashtags: res.custom_hashtags || undefined,
        destination_channel_ids: JSON.stringify(res.destination_channel_ids),
        reframe_mode: res.reframe_mode,
        gaming_layout: res.gaming_layout || updatedGl,
      });

      await refreshJobsList();
      if (isOnboardingRef.current) {
        isOnboardingRef.current = false;
        setIsOnboardingNewProfile(false);
        setIsProfileSettingsModalOpen(false);
        setSettingsSaveSuccess(false);
        handleOpenAdjustLayoutModal();
      } else {
        setTimeout(() => {
          setIsProfileSettingsModalOpen(false);
          setSettingsSaveSuccess(false);
        }, 900);
      }
    } catch (err: any) {
      console.error('Failed to save profile settings:', err);
      setSettingsSaveError(err?.message || 'Failed to update settings');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Deduplicate allJobs into unique profiles per YouTube channel (1 profile per channel)
  const channelProfiles = useMemo<ChannelProfile[]>(() => {
    const map = new Map<string, ChannelProfile>();

    const sorted = [...allJobs].sort((a, b) => {
      const da = a.created_at ? new Date(a.created_at).getTime() : 0;
      const db = b.created_at ? new Date(b.created_at).getTime() : 0;
      return db - da;
    });

    for (const job of sorted) {
      const key =
        (job.channel_id && job.channel_id.trim()) ||
        (job.channel_name && job.channel_name.trim().toLowerCase()) ||
        job.youtube_id ||
        job.id;

      const isJobActive = ['monitoring', 'processing', 'waiting', 'configuring'].includes(job.status);
      const jobClips = job.clips_generated || 0;

      if (!map.has(key)) {
        map.set(key, {
          channelKey: key,
          channelName: job.channel_name || 'YouTube Channel',
          channelId: job.channel_id,
          avatarUrl: getHighResThumbnailUrl(job.thumbnail_url),
          primaryJob: job,
          allJobs: [job],
          isActive: isJobActive,
          totalClipsCount: jobClips,
        });
      } else {
        const existing = map.get(key)!;
        existing.allJobs.push(job);
        existing.totalClipsCount += jobClips;
        if (!existing.avatarUrl && job.thumbnail_url) {
          existing.avatarUrl = getHighResThumbnailUrl(job.thumbnail_url);
        }
        if (isJobActive && !existing.isActive) {
          existing.primaryJob = job;
          existing.isActive = true;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.isActive && !b.isActive) return -1;
      if (!a.isActive && b.isActive) return 1;
      return a.channelName.localeCompare(b.channelName);
    });
  }, [allJobs]);

  const activeChannelProfile = useMemo(() => {
    if (!activeJobId) return channelProfiles[0] || null;
    return channelProfiles.find((cp: ChannelProfile) => cp.allJobs.some((j: LiveStreamJobSummary) => j.id === activeJobId)) || channelProfiles[0] || null;
  }, [channelProfiles, activeJobId]);

  const channelDisplayName = activeChannelProfile?.channelName || jobDetails?.channel_name || 'Channel Profile';

  const handleSelectChannelProfile = (cp: ChannelProfile) => {
    const targetJobId = cp.primaryJob.id;
    if (activeJobId === targetJobId && activeProfileViewOpen) {
      setActiveProfileViewOpen(false);
    } else {
      setActiveJobId(targetJobId);
      setActiveProfileViewOpen(true);
      fetchJobDetails(targetJobId);
    }
  };

  const handleSelectProfile = (jobId: string) => {
    if (activeJobId === jobId && activeProfileViewOpen) {
      setActiveProfileViewOpen(false);
    } else {
      setActiveJobId(jobId);
      setActiveProfileViewOpen(true);
      fetchJobDetails(jobId);
    }
  };

  const handleNewStreamClick = () => {
    setActiveProfileViewOpen(false);
    setUrl('');
    setValidation(null);
    setValidationError(null);
    const inputEl = document.getElementById('livestream-url-input');
    if (inputEl) {
      inputEl.focus();
      inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const getProfileStatusInfo = (status: string) => {
    if (status === 'configuring') {
      return {
        dotColor: '#38bdf8',
        pulseClass: 'pulse-blue',
        label: 'Configuring',
      };
    }
    if (['monitoring', 'waiting'].includes(status)) {
      return {
        dotColor: '#10b981',
        pulseClass: 'pulse-green',
        label: 'Monitoring',
      };
    }
    if (status === 'processing') {
      return {
        dotColor: '#a855f7',
        pulseClass: 'pulse-purple',
        label: 'Processing',
      };
    }
    return {
      dotColor: '#64748b',
      pulseClass: '',
      label: status === 'completed' ? 'Completed' : status === 'stopped' ? 'Stopped' : status,
    };
  };

  // Calculate timeline percentages
  const totalDur = Math.max(jobDetails?.total_duration || 0, jobDetails?.processed_until || 0, 1);
  const processedSec = jobDetails?.processed_until || 0;
  const processedPercent = Math.min(100, Math.max(0, (processedSec / totalDur) * 100));

  const isJobActive = jobDetails && ['monitoring', 'processing', 'waiting', 'configuring'].includes(jobDetails.status);
  const isJobStopped = jobDetails?.status === 'stopped';
  const isJobCompleted = jobDetails?.status === 'completed';

  // Submission & Validation readiness
  const extractedYtId = extractYouTubeVideoId(url.trim());
  const hasValidUrl = Boolean(extractedYtId);
  const isUpcoming = validation?.live_status === 'is_upcoming';
  const isAlreadyMonitored = Boolean(validation?.is_already_monitored);
  const isInvalidStream = Boolean(validation && (!validation.valid || !validation.is_live));
  const canStart = (Boolean(validation && validation.valid && validation.is_live) || (hasValidUrl && !validation)) && !isUpcoming && !starting && !isInvalidStream;

  const startButtonLabel = starting
    ? 'Starting Pipeline...'
    : isAlreadyMonitored
      ? 'View Active Monitoring Job'
      : isUpcoming
        ? 'Livestream Not Started Yet'
        : isInvalidStream
          ? 'Invalid Link: Only Active Streams Accepted'
          : validation?.is_live || validation?.live_status === 'is_live'
            ? 'Start Live Stream Monitoring'
            : 'Start Clipping Stream Video';

  const activeProfileIndex = channelProfiles.findIndex((cp: ChannelProfile) => cp.allJobs.some((j: LiveStreamJobSummary) => j.id === activeJobId)) + 1;
  const profileNumStr = channelDisplayName;

  if (!mounted) {
    return (
      <div suppressHydrationWarning style={{ maxWidth: 1440, margin: '0 auto', padding: '24px 20px 80px', minHeight: '80vh' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #ef4444, #8b5cf6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              boxShadow: '0 0 20px rgba(239, 68, 68, 0.4)',
            }}
          >
            📡
          </div>
          <div>
            <h1 style={{ fontSize: 28, fontWeight: 700, color: '#f8fafc', margin: 0, letterSpacing: '-0.02em' }}>
              Live Streaming Studio
            </h1>
            <p style={{ fontSize: 14, color: '#94a3b8', margin: '4px 0 0' }}>
              Submit a YouTube livestream once. ClipForge will automatically monitor, capture, and generate viral 9:16 shorts as the stream progresses.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div suppressHydrationWarning style={{ maxWidth: 1440, margin: '0 auto', padding: '24px 20px 80px' }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #ef4444, #8b5cf6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              boxShadow: '0 0 20px rgba(239, 68, 68, 0.4)',
            }}
          >
            📡
          </div>
          <div>
            <h1 style={{ fontSize: 28, fontWeight: 700, color: '#f8fafc', margin: 0, letterSpacing: '-0.02em' }}>
              Live Streaming Studio
            </h1>
            <p style={{ fontSize: 14, color: '#94a3b8', margin: '4px 0 0' }}>
              Submit a YouTube livestream once. ClipForge will automatically monitor, capture, and generate viral 9:16 shorts as the stream progresses.
            </p>
          </div>
        </div>
      </div>

      {/* 2-Column Responsive Studio Layout: Left Stream Profiles Rail + Right Main Studio/Dashboard */}
      <div
        suppressHydrationWarning
        style={{
          display: 'grid',
          gridTemplateColumns: channelProfiles.length > 0 ? '88px 1fr' : '1fr',
          gap: 24,
          alignItems: 'start',
        }}
      >
        {/* LEFT COLUMN: Stream Profiles Sidebar Dock (Circular Channel Dock) */}
        {channelProfiles.length > 0 && (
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
            {/* Profiles Dock Header */}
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
                        background: '#22c55e',
                        boxShadow: '0 0 10px #22c55e',
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                      Channels ({channelProfiles.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleNewStreamClick}
                    title="Add another channel stream"
                    style={{
                      background: 'rgba(99, 102, 241, 0.2)',
                      border: '1px solid rgba(99, 102, 241, 0.4)',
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
                  title={`${channelProfiles.length} Channel Profile(s)`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: 'rgba(99, 102, 241, 0.15)',
                    color: '#a5b4fc',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  {channelProfiles.length}
                </div>
              )}
            </div>

            {/* List of Circular Channel Profiles */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {channelProfiles.map((cp: ChannelProfile) => {
                const isSelected = activeChannelProfile?.channelKey === cp.channelKey && activeProfileViewOpen;
                const isHovered = hoveredProfileKey === cp.channelKey;

                return (
                  <div
                    key={cp.channelKey}
                    onClick={() => handleSelectChannelProfile(cp)}
                    onMouseEnter={() => setHoveredProfileKey(cp.channelKey)}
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
                        ? 'rgba(99, 102, 241, 0.18)'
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
                        background: isSelected ? '#6366f1' : '#94a3b8',
                        transition: 'all 0.2s ease',
                        boxShadow: isSelected ? '0 0 10px #6366f1' : 'none',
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
                          ? '2.5px solid #6366f1'
                          : cp.isActive
                            ? '2px solid rgba(34, 197, 94, 0.7)'
                            : '2px solid rgba(255, 255, 255, 0.12)',
                        boxShadow: isSelected
                          ? '0 0 16px rgba(99, 102, 241, 0.5)'
                          : cp.isActive
                            ? '0 0 10px rgba(34, 197, 94, 0.25)'
                            : 'none',
                        transition: 'all 0.2s ease',
                        overflow: 'visible',
                      }}
                    >
                      {cp.avatarUrl ? (
                        <img
                          src={getHighResThumbnailUrl(cp.avatarUrl)}
                          alt={cp.channelName}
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
                          {cp.channelName.slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      {/* Green Dot (Active Monitoring / Processing indicator) - Nothing if stopped! */}
                      {cp.isActive && (
                        <span
                          title="Channel is actively monitoring/processing"
                          style={{
                            position: 'absolute',
                            bottom: 0,
                            right: 0,
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: '#22c55e',
                            border: '2.5px solid #0f172a',
                            boxShadow: '0 0 8px #22c55e',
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
                          {cp.channelName}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: cp.isActive ? '#4ade80' : '#64748b',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            marginTop: 2,
                          }}
                        >
                          <span>{cp.isActive ? '● Live' : 'Stopped'}</span>
                          <span>•</span>
                          <span>{cp.totalClipsCount} clips</span>
                        </div>
                      </div>
                    )}

                    {/* Delete / Remove Profile Button (R1: - button beside profile) */}
                    {isRailExpanded ? (
                      <button
                        type="button"
                        id={`delete-profile-${cp.channelKey}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteChannelProfile(cp);
                        }}
                        title={`Remove ${cp.channelName} profile (-)`}
                        aria-label={`Remove ${cp.channelName} profile`}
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
                          (e.currentTarget as HTMLElement).style.background = 'rgba(239, 68, 68, 0.4)';
                          (e.currentTarget as HTMLElement).style.color = '#ffffff';
                          (e.currentTarget as HTMLElement).style.borderColor = '#ef4444';
                        }}
                        onMouseLeave={(e) => {
                          (e.currentTarget as HTMLElement).style.background = 'rgba(239, 68, 68, 0.15)';
                          (e.currentTarget as HTMLElement).style.color = '#f87171';
                          (e.currentTarget as HTMLElement).style.borderColor = 'rgba(239, 68, 68, 0.35)';
                        }}
                      >
                        −
                      </button>
                    ) : (
                      /* When sidebar rail is collapsed, show remove icon on hover */
                      isHovered && (
                        <button
                          type="button"
                          id={`delete-profile-mini-${cp.channelKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteChannelProfile(cp);
                          }}
                          title={`Remove ${cp.channelName} profile (-)`}
                          aria-label={`Remove ${cp.channelName} profile`}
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
                            zIndex: 40,
                            boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                          }}
                        >
                          −
                        </button>
                      )
                    )}

                    {/* Beside Hover Card (When collapsed or hovered) */}
                    {!isRailExpanded && isHovered && (
                      <div
                        style={{
                          position: 'absolute',
                          left: 68,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          zIndex: 100,
                          background: 'rgba(15, 23, 42, 0.96)',
                          border: '1px solid rgba(99, 102, 241, 0.35)',
                          borderRadius: 10,
                          padding: '8px 14px',
                          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 16px rgba(99, 102, 241, 0.25)',
                          whiteSpace: 'nowrap',
                          pointerEvents: 'none',
                          backdropFilter: 'blur(12px)',
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>
                          {cp.channelName}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, marginTop: 3 }}>
                          {cp.isActive ? (
                            <span style={{ color: '#4ade80', fontWeight: 600 }}>● Active Monitoring</span>
                          ) : (
                            <span style={{ color: '#94a3b8' }}>Stopped / Idle</span>
                          )}
                          <span style={{ color: '#475569' }}>•</span>
                          <span style={{ color: '#a5b4fc', fontWeight: 600 }}>{cp.totalClipsCount} clips</span>
                        </div>
                        <div style={{ fontSize: 10, color: '#6366f1', marginTop: 4, fontWeight: 600 }}>
                          Click to {isSelected ? 'close' : 'open'} profile dashboard →
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* PLUS (+) Button at the end of Circular Profiles */}
              <div
                onClick={handleNewStreamClick}
                onMouseEnter={() => setHoveredProfileKey('__add_channel__')}
                onMouseLeave={() => setHoveredProfileKey(null)}
                title="Add another streaming link / new channel profile"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: isRailExpanded ? '8px 10px' : '4px 0',
                  borderRadius: 14,
                  cursor: 'pointer',
                  position: 'relative',
                  marginTop: 4,
                  background: hoveredProfileKey === '__add_channel__' ? 'rgba(99, 102, 241, 0.1)' : 'transparent',
                  transition: 'all 0.2s ease',
                }}
              >
                <div
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: '50%',
                    border: '2px dashed rgba(99, 102, 241, 0.5)',
                    background: hoveredProfileKey === '__add_channel__' ? 'rgba(99, 102, 241, 0.25)' : 'rgba(99, 102, 241, 0.1)',
                    boxShadow: hoveredProfileKey === '__add_channel__' ? '0 0 16px rgba(99, 102, 241, 0.45)' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                    color: '#a5b4fc',
                    flexShrink: 0,
                    margin: isRailExpanded ? '0' : '0 auto',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <span>+</span>
                </div>

                {isRailExpanded && (
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#c7d2fe' }}>
                      Add New Stream
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>
                      Create channel profile
                    </div>
                  </div>
                )}

                {/* Floating Tooltip Pill Beside Plus Button When Collapsed */}
                {!isRailExpanded && hoveredProfileKey === '__add_channel__' && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 68,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      zIndex: 100,
                      background: 'rgba(15, 23, 42, 0.96)',
                      border: '1px solid rgba(99, 102, 241, 0.4)',
                      borderRadius: 10,
                      padding: '8px 14px',
                      boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 16px rgba(99, 102, 241, 0.3)',
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                      backdropFilter: 'blur(12px)',
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#c7d2fe' }}>
                      ➕ Add Stream Link
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                      Monitor another channel & create profile
                    </div>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

        {/* RIGHT COLUMN: Active Profile Dashboard OR Main Live Studio */}
        <main style={{ minWidth: 0, width: '100%' }}>
          {activeProfileViewOpen && jobDetails ? (
            /* ═══════════════════════════════════════════════════════════
               ACTIVE PROFILE DASHBOARD VIEW
            ═══════════════════════════════════════════════════════════ */
            <div>
              {/* Profile Top Navigation Bar */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'rgba(18, 22, 38, 0.85)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 14,
                  padding: '12px 18px',
                  marginBottom: 20,
                  backdropFilter: 'blur(16px)',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => setActiveProfileViewOpen(false)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      background: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      borderRadius: 8,
                      padding: '8px 14px',
                      color: '#cbd5e1',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                    }}
                  >
                    <span>←</span>
                    <span>Back to Main Studio</span>
                  </button>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {activeChannelProfile?.avatarUrl ? (
                      <img
                        src={getHighResThumbnailUrl(activeChannelProfile.avatarUrl)}
                        alt=""
                        onError={handleThumbnailImgError}
                        onLoad={handleThumbnailImgLoad}
                        style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                      />
                    ) : null}
                    <span
                      style={{
                        background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                        color: '#fff',
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '4px 10px',
                        borderRadius: 6,
                        letterSpacing: 0.5,
                        textTransform: 'uppercase',
                      }}
                    >
                      CHANNEL PROFILE
                    </span>
                    <span style={{ fontSize: 16, fontWeight: 700, color: '#f8fafc' }}>
                      {channelDisplayName}
                    </span>
                  </div>
                </div>

                {/* Quick Actions: Change Selected Area & Profile Settings (R4) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    id="change-framing-btn"
                    onClick={handleOpenAdjustLayoutModal}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(6, 182, 212, 0.2))',
                      border: '1px solid rgba(16, 185, 129, 0.4)',
                      borderRadius: 8,
                      padding: '8px 16px',
                      color: '#6ee7b7',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                    }}
                  >
                    <span>🎮</span>
                    <span>Change Selected Area / Framing</span>
                  </button>

                  <button
                    type="button"
                    id="profile-settings-btn"
                    onClick={handleOpenProfileSettingsModal}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.25), rgba(139, 92, 246, 0.25))',
                      border: '1px solid rgba(99, 102, 241, 0.45)',
                      borderRadius: 8,
                      padding: '8px 16px',
                      color: '#c7d2fe',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                    }}
                  >
                    <span>⚙️</span>
                    <span>Profile Settings</span>
                  </button>
                </div>
              </div>

              {/* Progress Monitoring Dashboard */}
              {jobDetails && (
                <div
                  style={{
                    background: 'rgba(18, 22, 38, 0.9)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: 16,
                    padding: 24,
                    marginBottom: 32,
                    backdropFilter: 'blur(20px)',
                  }}
                >
                  {/* Dashboard Header */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 20 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      {jobDetails.thumbnail_url && (
                        <img
                          src={getHighResThumbnailUrl(jobDetails.thumbnail_url)}
                          alt={jobDetails.video_title}
                          onError={handleThumbnailImgError}
                          onLoad={handleThumbnailImgLoad}
                          style={{ width: 68, height: 42, borderRadius: 8, objectFit: 'cover' }}
                        />
                      )}
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          {/* Status Badge */}
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '3px 10px',
                              borderRadius: 6,
                              textTransform: 'uppercase',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              background: isJobActive
                                ? 'rgba(239, 68, 68, 0.2)'
                                : isJobCompleted
                                  ? 'rgba(16, 185, 129, 0.2)'
                                  : 'rgba(148, 163, 184, 0.2)',
                              color: isJobActive
                                ? '#f87171'
                                : isJobCompleted
                                  ? '#34d399'
                                  : '#94a3b8',
                            }}
                          >
                            {isJobActive && (
                              <span
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: '50%',
                                  background: '#ef4444',
                                  animation: 'pulse 1.5s infinite',
                                }}
                              />
                            )}
                            {jobDetails.status.toUpperCase()}
                          </span>
                          <span style={{ fontSize: 13, color: '#94a3b8' }}>
                            {jobDetails.channel_name || 'YouTube Stream'}
                          </span>
                          {jobDetails.reframe_mode === 'gaming' ? (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 10,
                                background: 'rgba(16, 185, 129, 0.15)',
                                color: '#10b981',
                                border: '1px solid rgba(16, 185, 129, 0.3)',
                              }}
                            >
                              🎮 Dual-Region Gaming
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 10,
                                background: 'rgba(99, 102, 241, 0.15)',
                                color: '#a5b4fc',
                                border: '1px solid rgba(99, 102, 241, 0.3)',
                              }}
                            >
                              📱 Smart Vertical
                            </span>
                          )}
                        </div>
                        <h2 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                          {jobDetails.video_title}
                        </h2>
                      </div>
                    </div>

                    {/* Actions: Stop / Resume / Clips Library */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        type="button"
                        onClick={handleOpenAdjustLayoutModal}
                        style={{
                          background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(6, 182, 212, 0.2))',
                          border: '1px solid rgba(16, 185, 129, 0.4)',
                          color: '#6ee7b7',
                          borderRadius: 8,
                          padding: '8px 14px',
                          fontSize: 13,
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        🎮 Adjust Framing (ROI)
                      </button>
                      {isJobActive && (
                        <button
                          type="button"
                          onClick={() => setShowStopModal(true)}
                          style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            border: '1px solid rgba(239, 68, 68, 0.4)',
                            color: '#f87171',
                            borderRadius: 8,
                            padding: '8px 16px',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          ⏹️ Stop Monitoring
                        </button>
                      )}

                      {isJobStopped && (
                        <button
                          type="button"
                          onClick={() => handleResume(jobDetails.id)}
                          disabled={resuming}
                          style={{
                            background: 'linear-gradient(135deg, #10b981, #059669)',
                            border: 'none',
                            color: '#fff',
                            borderRadius: 8,
                            padding: '8px 16px',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: resuming ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          ▶️ Resume Monitoring
                        </button>
                      )}

                      {jobDetails.status === 'waiting' && !isJobStopped && (
                        <button
                          type="button"
                          onClick={handleCheckNow}
                          disabled={triggeringCheck}
                          style={{
                            background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                            border: 'none',
                            color: '#fff',
                            borderRadius: 8,
                            padding: '8px 16px',
                            fontSize: 13,
                            fontWeight: 700,
                            cursor: triggeringCheck ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            boxShadow: '0 2px 8px rgba(59, 130, 246, 0.3)',
                          }}
                        >
                          {triggeringCheck ? '⏳ Triggering...' : '⚡ Process Next Footage Now'}
                        </button>
                      )}

                      <Link
                        href="/clips"
                        style={{
                          background: 'rgba(255, 255, 255, 0.05)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          color: '#cbd5e1',
                          borderRadius: 8,
                          padding: '8px 16px',
                          fontSize: 13,
                          fontWeight: 600,
                          textDecoration: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        🎬 View Clips Library
                      </Link>
                    </div>
                  </div>

                  {/* Visual Timeline Progress Bar */}
                  <div style={{ marginBottom: 20 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
                      <span>Already Processed: <strong style={{ color: '#a5b4fc' }}>{formatSeconds(jobDetails.processed_until)}</strong></span>
                      <span>Total Available Footage: <strong style={{ color: '#f8fafc' }}>{formatSeconds(jobDetails.total_duration)}</strong></span>
                    </div>

                    <div
                      style={{
                        height: 12,
                        borderRadius: 6,
                        background: 'rgba(0, 0, 0, 0.5)',
                        border: '1px solid rgba(255, 255, 255, 0.08)',
                        overflow: 'hidden',
                        position: 'relative',
                      }}
                    >
                      <div
                        style={{
                          width: `${processedPercent}%`,
                          height: '100%',
                          background: 'linear-gradient(90deg, #6366f1, #8b5cf6)',
                          borderRadius: 6,
                          transition: 'width 0.4s ease',
                        }}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#64748b', marginTop: 4 }}>
                      <span>00:00:00 (Stream Start)</span>
                      <span>Checkpoint: {formatSeconds(jobDetails.processed_until)}</span>
                      <span>Stream Live Edge</span>
                    </div>
                  </div>

                  {/* Active Processing Stage Stepper & Live Status Ticker */}
                  <div
                    style={{
                      background: 'rgba(0, 0, 0, 0.4)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '16px 20px',
                      marginBottom: 20,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: isJobActive ? '#10b981' : '#64748b',
                            boxShadow: isJobActive ? '0 0 8px #10b981' : 'none',
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                          Live Pipeline Steps & Real-Time Status
                        </span>
                        {isJobActive && (
                          <span
                            style={{
                              fontSize: 11,
                              color: '#a5b4fc',
                              background: 'rgba(99, 102, 241, 0.15)',
                              padding: '2px 8px',
                              borderRadius: 12,
                              border: '1px solid rgba(99, 102, 241, 0.3)',
                            }}
                          >
                            Live Auto-Polling (2s)
                          </span>
                        )}
                      </div>

                      {jobDetails.next_check_at && isJobActive && jobDetails.status === 'waiting' && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <LiveReverseCountdownTimer targetIso={jobDetails.next_check_at} />
                          <span style={{ fontSize: 11, color: '#94a3b8' }}>
                            ({formatRelativeTime(jobDetails.next_check_at)})
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Current Step Banner with Status & Real-Time Download Progress */}
                    <div
                      style={{
                        padding: '12px 16px',
                        borderRadius: 10,
                        background: isJobActive ? 'rgba(99, 102, 241, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                        border: isJobActive ? '1px solid rgba(99, 102, 241, 0.3)' : '1px solid rgba(255, 255, 255, 0.06)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 18 }}>
                          {jobDetails.status === 'processing' ? '⚙️' : jobDetails.status === 'waiting' ? '⏳' : isJobCompleted ? '✅' : '⏹️'}
                        </span>
                        <span style={{ fontSize: 14, color: '#e2e8f0', fontWeight: 600 }}>
                          {jobDetails.status === 'waiting' && !jobDetails.current_step?.toLowerCase().startsWith('waiting')
                            ? `Monitoring active. Waiting for next cycle (${jobDetails.next_check_at ? formatRelativeTime(jobDetails.next_check_at) : 'scheduled'})...`
                            : jobDetails.current_step || 'Monitoring stream status...'}
                        </span>
                      </div>

                      {/* Real-time Streaming Download & Pipeline Progress Bar (0% to 100% across all stages) */}
                      {(() => {
                        const prog = parseStepProgress(jobDetails.current_step);
                        if (!prog) return null;
                        return (
                          <div style={{ marginTop: 4, width: '100%' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4, color: '#a5b4fc', fontFamily: 'monospace' }}>
                              <span>⚡ {prog.detail}</span>
                              <span style={{ fontWeight: 700, color: '#34d399' }}>{prog.pct}%</span>
                            </div>
                            <div style={{ width: '100%', height: 6, background: 'rgba(255, 255, 255, 0.1)', borderRadius: 4, overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${prog.pct}%`,
                                  height: '100%',
                                  background: 'linear-gradient(90deg, #6366f1 0%, #10b981 100%)',
                                  borderRadius: 4,
                                  transition: 'width 0.4s ease',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* 6 Step Progress Stepper Pills */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                      {PIPELINE_STAGES.map((stg) => {
                        const activeIdx = getActiveStageIndex(jobDetails.current_step, jobDetails.status);
                        const isCompleted = activeIdx > stg.id || (stg.id === 6 && jobDetails.clips_generated_count > 0);
                        const isCurrent = activeIdx === stg.id && jobDetails.status === 'processing';
                        const stageProgress = isCurrent ? parseStepProgress(jobDetails.current_step) : null;
                        const cardPct = isCompleted ? 100 : stageProgress ? stageProgress.pct : null;
                        return (
                          <div
                            key={stg.id}
                            style={{
                              background: isCurrent
                                ? 'rgba(99, 102, 241, 0.18)'
                                : isCompleted
                                  ? 'rgba(16, 185, 129, 0.08)'
                                  : 'rgba(255, 255, 255, 0.02)',
                              border: isCurrent
                                ? '1px solid #818cf8'
                                : isCompleted
                                  ? '1px solid rgba(16, 185, 129, 0.3)'
                                  : '1px solid rgba(255, 255, 255, 0.05)',
                              borderRadius: 8,
                              padding: '8px 10px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 2,
                              position: 'relative',
                              overflow: 'hidden',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontSize: 13 }}>{stg.icon}</span>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  color: isCurrent ? '#a5b4fc' : isCompleted ? '#34d399' : '#64748b',
                                }}
                              >
                                {isCompleted ? '✓ Done 100%' : isCurrent ? `● Active ${cardPct !== null ? `${cardPct}%` : ''}` : `Step ${stg.id}`}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: isCurrent ? '#fff' : isCompleted ? '#e2e8f0' : '#94a3b8' }}>
                              {stg.label}
                            </div>
                            <div style={{ fontSize: 10, color: '#64748b' }}>
                              {stg.desc}
                            </div>
                            {/* Mini real-time progress indicator for active stage */}
                            {isCurrent && cardPct !== null && (
                              <div style={{ width: '100%', height: 3, background: 'rgba(255, 255, 255, 0.08)', borderRadius: 2, overflow: 'hidden', marginTop: 4 }}>
                                <div
                                  style={{
                                    width: `${cardPct}%`,
                                    height: '100%',
                                    background: 'linear-gradient(90deg, #818cf8 0%, #34d399 100%)',
                                    borderRadius: 2,
                                    transition: 'width 0.3s ease',
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Stats Metrics Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>TOTAL CLIPS GENERATED</div>
                      <div style={{ fontSize: 22, fontWeight: 700, color: '#a5b4fc', display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <span>{jobDetails.clips_generated_count} Total</span>
                        <span style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>({jobDetails.clips_count ? `${jobDetails.clips_count} / cycle` : '🤖 Auto / cycle'})</span>
                      </div>
                    </div>

                    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>CHECKPOINT SECONDS</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: '#f8fafc' }}>
                        {formatSeconds(jobDetails.processed_until)}
                      </div>
                    </div>

                    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>CHECK INTERVAL</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: '#f8fafc' }}>
                        {jobDetails.monitoring_interval_minutes}m
                      </div>
                      {jobDetails.next_check_at && isJobActive && jobDetails.status === 'waiting' && (
                        <div style={{ marginTop: 6 }}>
                          <LiveReverseCountdownTimer targetIso={jobDetails.next_check_at} />
                        </div>
                      )}
                    </div>

                    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>DISTRIBUTION MODE</div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: '#cbd5e1', textTransform: 'capitalize' }}>
                        {jobDetails.clip_generation_mode === 'equal_split' ? 'Evenly Distributed' : 'AI Highlights'}
                      </div>
                    </div>

                    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, padding: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                        <div style={{ fontSize: 11, color: '#94a3b8' }}>FRAMING MODE</div>
                        <button
                          type="button"
                          onClick={handleOpenAdjustLayoutModal}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#34d399',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                            textDecoration: 'underline',
                          }}
                        >
                          ✏️ Change Area
                        </button>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: jobDetails.reframe_mode === 'gaming' ? '#34d399' : '#a5b4fc', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {jobDetails.reframe_mode === 'gaming' ? '🎮 Dual-Region Gaming' : '📱 Smart Vertical'}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Generated Clips in Current Session */}
              {jobDetails && jobDetails.clips && jobDetails.clips.length > 0 && (
                <div style={{ marginBottom: 40 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                    <h2 style={{ fontSize: 20, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                      Generated 9:16 Shorts ({jobDetails.clips.length})
                    </h2>
                    <Link
                      href="/clips"
                      style={{ color: '#a5b4fc', fontSize: 13, textDecoration: 'none', fontWeight: 600 }}
                    >
                      Manage in Clips Library →
                    </Link>
                  </div>

                  {/* 4-Minute Review Window & Staggered Auto-Publish Banner */}
                  {reviewSecondsRemaining !== null && reviewSecondsRemaining > 0 ? (
                    <div
                      style={{
                        background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.18), rgba(168, 85, 247, 0.15))',
                        border: '1px solid rgba(139, 92, 246, 0.4)',
                        borderRadius: 14,
                        padding: '16px 20px',
                        marginBottom: 20,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                        boxShadow: '0 8px 24px rgba(99, 102, 241, 0.15)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                        <div
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: 12,
                            background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.3), rgba(236, 72, 153, 0.3))',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 22,
                            border: '1px solid rgba(255, 255, 255, 0.15)',
                          }}
                        >
                          ⏱️
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
                              4-Minute Clip Review Window
                            </h4>
                            <span
                              style={{
                                background: 'linear-gradient(135deg, #ec4899, #8b5cf6)',
                                color: '#ffffff',
                                borderRadius: 6,
                                padding: '3px 10px',
                                fontSize: 12,
                                fontWeight: 800,
                                letterSpacing: '0.04em',
                                boxShadow: '0 2px 8px rgba(236, 72, 153, 0.35)',
                              }}
                            >
                              {formatCountdownDisplay(reviewSecondsRemaining)} left
                            </span>
                          </div>
                          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#cbd5e1', lineHeight: 1.4 }}>
                            You have 4 minutes to review, edit captions/titles, or delete unwanted clips. After this review window, all remaining clips will automatically publish to YouTube in <strong>Public</strong> mode, spaced <strong>2 minutes apart</strong>.
                          </p>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: '#a5b4fc',
                            background: 'rgba(255, 255, 255, 0.06)',
                            padding: '8px 14px',
                            borderRadius: 8,
                            border: '1px solid rgba(255, 255, 255, 0.1)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          ⚡ Auto-Delay: 2 min / clip (Public)
                        </span>
                      </div>
                    </div>
                  ) : (
                    jobDetails.clips.some((c) => c.publish_stage === 'grace_period') && (
                      <div
                        style={{
                          background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(6, 182, 212, 0.12))',
                          border: '1px solid rgba(16, 185, 129, 0.3)',
                          borderRadius: 14,
                          padding: '14px 20px',
                          marginBottom: 20,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 16,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span style={{ fontSize: 24 }}>🚀</span>
                          <div>
                            <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: '#34d399' }}>
                              Staggered Public Auto-Publishing in Progress
                            </h4>
                            <p style={{ margin: '2px 0 0', fontSize: 12, color: '#cbd5e1' }}>
                              Review window completed. Remaining clips are publishing automatically to YouTube in Public mode spaced 2 minutes apart.
                            </p>
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: '#6ee7b7',
                            background: 'rgba(16, 185, 129, 0.2)',
                            padding: '4px 12px',
                            borderRadius: 6,
                            border: '1px solid rgba(16, 185, 129, 0.35)',
                          }}
                        >
                          Public Visibility
                        </span>
                      </div>
                    )
                  )}

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                      gap: 20,
                    }}
                  >
                    {jobDetails.clips.map((clip) => (
                      <div
                        key={clip.id}
                        style={{
                          background: 'rgba(18, 22, 38, 0.85)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                          borderRadius: 14,
                          overflow: 'hidden',
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                      >
                        {/* 9:16 Vertical Thumbnail Preview */}
                        <div
                          style={{
                            position: 'relative',
                            aspectRatio: '9/16',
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
                              top: 10,
                              right: 10,
                              background: 'rgba(0, 0, 0, 0.75)',
                              backdropFilter: 'blur(8px)',
                              color: '#fbbf24',
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '3px 8px',
                              borderRadius: 6,
                              border: '1px solid rgba(251, 191, 36, 0.4)',
                            }}
                          >
                            ★ {clip.score?.toFixed(1) || '8.5'}
                          </span>

                          {/* Timestamp & Duration Badge */}
                          <span
                            style={{
                              position: 'absolute',
                              bottom: 10,
                              left: 10,
                              background: 'rgba(0, 0, 0, 0.75)',
                              color: '#f8fafc',
                              fontSize: 11,
                              fontWeight: 600,
                              padding: '2px 6px',
                              borderRadius: 4,
                            }}
                          >
                            {formatSeconds(clip.duration)}
                          </span>
                        </div>

                        <div style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                          <div>
                            {/* Persistent Viral Hook Heading Overlay Badge */}
                            {clip.hook_headline && (
                              <div
                                style={{
                                  background: clip.hook_style === 'top_clean'
                                    ? 'rgba(255, 255, 255, 0.08)'
                                    : 'linear-gradient(135deg, rgba(255,255,255,0.95), rgba(241,245,249,0.9))',
                                  color: clip.hook_style === 'top_clean' ? '#f8fafc' : '#0f172a',
                                  padding: '5px 8px',
                                  borderRadius: 6,
                                  fontSize: 12,
                                  fontWeight: 800,
                                  marginBottom: 8,
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  border: '1px solid rgba(255,255,255,0.2)',
                                  cursor: 'pointer',
                                }}
                                onClick={() => handleOpenEditClip(clip)}
                                title="Click to edit persistent on-screen hook heading"
                              >
                                <span style={{ fontSize: 13 }}>🔥</span>
                                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {clip.hook_headline}
                                </span>
                                <span
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    background: clip.hook_style === 'top_clean' ? 'rgba(99,102,241,0.3)' : 'rgba(0,0,0,0.1)',
                                    color: clip.hook_style === 'top_clean' ? '#a5b4fc' : '#475569',
                                    padding: '2px 4px',
                                    borderRadius: 4,
                                  }}
                                >
                                  {clip.hook_style === 'top_clean' ? 'Top Clean' : 'White Card'}
                                </span>
                              </div>
                            )}

                            <h4
                              style={{
                                fontSize: 14,
                                fontWeight: 600,
                                color: '#f8fafc',
                                margin: '0 0 4px',
                                lineHeight: 1.3,
                              }}
                            >
                              {clip.title}
                            </h4>
                            <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 8px' }}>
                              Range: {formatSeconds(clip.start_time)} - {formatSeconds(clip.end_time)}
                            </p>

                            {/* Caption Style Chip */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  textTransform: 'uppercase',
                                  background: 'rgba(99, 102, 241, 0.15)',
                                  color: '#a5b4fc',
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  border: '1px solid rgba(99, 102, 241, 0.3)',
                                }}
                              >
                                Style: {formatCaptionStyleName(clip.caption_style)}
                              </span>
                            </div>

                            {/* 10-Second Auto-Publish Countdown & Pause Buffer */}
                            <ClipCountdownBadge
                              clip={clip}
                              onPauseEdit={() => handleOpenEditClip(clip)}
                              onResume={() => handleQuickResume(clip.id)}
                            />
                          </div>

                          <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
                            <button
                              type="button"
                              onClick={() => setPreviewClip(clip)}
                              style={{
                                flex: 1,
                                background: 'rgba(255, 255, 255, 0.05)',
                                border: '1px solid rgba(255, 255, 255, 0.12)',
                                borderRadius: 8,
                                padding: '7px 6px',
                                color: '#fff',
                                fontSize: 11,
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
                                flex: 1.2,
                                background: 'rgba(99, 102, 241, 0.2)',
                                border: '1px solid rgba(99, 102, 241, 0.4)',
                                borderRadius: 8,
                                padding: '7px 6px',
                                color: '#c7d2fe',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              ✏️ Edit &amp; Captions
                            </button>
                          </div>

                          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                            <button
                              type="button"
                              onClick={() => handleDirectPublishClip(clip)}
                              disabled={publishingClipId === clip.id || clip.publish_status === 'published' || clip.publish_stage === 'published'}
                              style={{
                                flex: 1,
                                background: (clip.publish_status === 'published' || clip.publish_stage === 'published')
                                  ? 'rgba(52, 211, 153, 0.15)'
                                  : 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                                border: (clip.publish_status === 'published' || clip.publish_stage === 'published')
                                  ? '1px solid rgba(52, 211, 153, 0.35)'
                                  : 'none',
                                borderRadius: 8,
                                padding: '7px 10px',
                                color: (clip.publish_status === 'published' || clip.publish_stage === 'published') ? '#34d399' : '#fff',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: (publishingClipId === clip.id || clip.publish_status === 'published' || clip.publish_stage === 'published') ? 'default' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                opacity: publishingClipId === clip.id ? 0.7 : 1,
                              }}
                              title={clip.publish_status === 'published' ? 'Already published to YouTube' : 'Publish to YouTube immediately in Public mode'}
                            >
                              {publishingClipId === clip.id
                                ? '⏳ Publishing...'
                                : (clip.publish_status === 'published' || clip.publish_stage === 'published')
                                  ? '✓ Published'
                                  : '🚀 Publish'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteClip(clip.id)}
                              disabled={deletingClipId === clip.id}
                              style={{
                                background: 'rgba(239, 68, 68, 0.12)',
                                border: '1px solid rgba(239, 68, 68, 0.3)',
                                borderRadius: 8,
                                padding: '7px 12px',
                                color: '#f87171',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: deletingClipId === clip.id ? 'default' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                                opacity: deletingClipId === clip.id ? 0.6 : 1,
                              }}
                              title="Delete this clip"
                            >
                              {deletingClipId === clip.id ? '⏳' : '🗑️ Delete'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          ) : (
            /* ═══════════════════════════════════════════════════════════
               MAIN LIVE STREAMING STUDIO (URL Input & Initial Framing)
            ═══════════════════════════════════════════════════════════ */
            <div>
              {/* Ultra-Minimalist Link-Only Main Interface (R3) */}
              <div style={{ maxWidth: 760, margin: '48px auto 60px auto', width: '100%' }}>
                <div
                  style={{
                    background: 'rgba(18, 22, 38, 0.9)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: 24,
                    padding: '40px 36px',
                    backdropFilter: 'blur(20px)',
                    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 24,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 14,
                        background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.2), rgba(244, 63, 94, 0.2))',
                        border: '1px solid rgba(239, 68, 68, 0.4)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 22,
                      }}
                    >
                      🔴
                    </div>
                    <div>
                      <h2 style={{ fontSize: 22, fontWeight: 700, color: '#f8fafc', margin: 0, letterSpacing: '-0.02em' }}>
                        Live Stream Studio
                      </h2>
                      <p style={{ fontSize: 13, color: '#94a3b8', margin: '4px 0 0 0' }}>
                        Paste any YouTube livestream URL to instantly start automated 9:16 short clipping.
                      </p>
                    </div>
                  </div>

                  {/* Ultra-Minimalist: URL Input + Submit Button */}
                  <div style={{ display: 'flex', gap: 12, alignItems: 'stretch' }}>
                    <input
                      id="livestream-url-input"
                      suppressHydrationWarning
                      type="text"
                      value={url}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        setSubmitError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && handleMinimalistSubmit()}
                      placeholder="Paste YouTube livestream link (e.g., https://www.youtube.com/watch?v=... or /live/...)"
                      disabled={isSubmittingLink}
                      style={{
                        flex: 1,
                        background: 'rgba(0, 0, 0, 0.4)',
                        border: '1px solid rgba(255, 255, 255, 0.16)',
                        borderRadius: 14,
                        padding: '14px 18px',
                        color: '#fff',
                        fontSize: 15,
                        outline: 'none',
                        transition: 'border-color 0.2s',
                      }}
                    />
                    <button
                      type="button"
                      id="livestream-submit-btn"
                      onClick={handleMinimalistSubmit}
                      disabled={!url.trim() || isSubmittingLink}
                      style={{
                        background: url.trim() && !isSubmittingLink
                          ? 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)'
                          : 'rgba(255, 255, 255, 0.08)',
                        border: 'none',
                        borderRadius: 14,
                        padding: '0 28px',
                        color: '#fff',
                        fontSize: 14,
                        fontWeight: 700,
                        cursor: url.trim() && !isSubmittingLink ? 'pointer' : 'not-allowed',
                        opacity: url.trim() && !isSubmittingLink ? 1 : 0.45,
                        boxShadow: url.trim() && !isSubmittingLink ? '0 4px 20px rgba(99, 102, 241, 0.4)' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        whiteSpace: 'nowrap',
                        transition: 'all 0.2s',
                      }}
                    >
                      {isSubmittingLink ? (
                        <>
                          <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>⏳</span>
                          <span>Creating Profile...</span>
                        </>
                      ) : (
                        <>
                          <span>🚀</span>
                          <span>Start Monitoring</span>
                        </>
                      )}
                    </button>
                  </div>

                  {submitError && (
                    <div
                      style={{
                        background: 'rgba(239, 68, 68, 0.12)',
                        border: '1px solid rgba(239, 68, 68, 0.35)',
                        borderRadius: 12,
                        padding: '12px 16px',
                        color: '#f87171',
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <span>⚠️</span>
                      <span>{submitError}</span>
                    </div>
                  )}

                  {allJobs.length > 0 && (
                    <div
                      style={{
                        background: 'rgba(99, 102, 241, 0.08)',
                        border: '1px solid rgba(99, 102, 241, 0.2)',
                        borderRadius: 12,
                        padding: '12px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <span>💡</span>
                      <span style={{ fontSize: 13, color: '#c7d2fe' }}>
                        You have <strong>{channelProfiles.length} active channel profile(s)</strong> in your left sidebar dock. Click any profile to view its real-time clips or adjust settings.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Stop Monitoring Confirmation Modal */}
      {showStopModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
            backdropFilter: 'blur(8px)',
          }}
        >
          <div
            style={{
              background: '#121626',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: 16,
              padding: 24,
              maxWidth: 440,
              width: '100%',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.6)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <span style={{ fontSize: 22 }}>⚠️</span>
              <h3 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                Stop Monitoring Livestream?
              </h3>
            </div>
            <p style={{ fontSize: 14, color: '#cbd5e1', lineHeight: 1.5, marginBottom: 20 }}>
              This will pause future 20-minute checks. All clips generated so far and the current timestamp checkpoint will be safely preserved. You can resume monitoring anytime.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setShowStopModal(false)}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: 'none',
                  borderRadius: 8,
                  padding: '10px 16px',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmStop}
                disabled={stopping}
                style={{
                  background: '#ef4444',
                  border: 'none',
                  borderRadius: 8,
                  padding: '10px 18px',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: stopping ? 'not-allowed' : 'pointer',
                }}
              >
                {stopping ? 'Stopping...' : 'Yes, Stop Monitoring'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clip Preview Modal */}
      {previewClip && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
            backdropFilter: 'blur(10px)',
          }}
          onClick={() => setPreviewClip(null)}
        >
          <div
            style={{
              background: '#121626',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: 16,
              padding: 20,
              maxWidth: 420,
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                {previewClip.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewClip(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 18, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ width: '100%', aspectRatio: '9/16', background: '#000', borderRadius: 12, overflow: 'hidden' }}>
              <video
                src={`/api/clips/${previewClip.id}/download`}
                controls
                autoPlay
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Clip-Level Caption & SEO Override Modal */}
      {editingClip && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
            backdropFilter: 'blur(10px)',
          }}
          onClick={() => !savingEdit && setEditingClip(null)}
        >
          <div
            style={{
              background: '#121626',
              border: '1px solid rgba(99, 102, 241, 0.3)',
              borderRadius: 18,
              padding: 24,
              maxWidth: 580,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px rgba(0, 0, 0, 0.7)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div>
                <h3 style={{ fontSize: 17, fontWeight: 700, color: '#f8fafc', margin: '0 0 4px' }}>
                  ✏️ Edit Clip Captions &amp; Shorts SEO
                </h3>
                <p style={{ fontSize: 12, color: '#94a3b8', margin: 0 }}>
                  Modify caption style, transcript text, and algorithm SEO metadata before publishing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !savingEdit && setEditingClip(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 20, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            {/* Alert banner */}
            {editingClip.publish_status === 'published' ? (
              <div
                style={{
                  background: 'rgba(56, 189, 248, 0.12)',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  marginBottom: 16,
                  fontSize: 12,
                  color: '#7dd3fc',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span>🔄</span>
                <span>
                  <strong>Already Published to YouTube:</strong> Saving your edits will automatically delete the previously published video from YouTube and upload this updated version.
                </span>
              </div>
            ) : (
              <div
                style={{
                  background: 'rgba(234, 179, 8, 0.1)',
                  border: '1px solid rgba(234, 179, 8, 0.3)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  marginBottom: 16,
                  fontSize: 12,
                  color: '#fef08a',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span>⏸️</span>
                <span>
                  <strong>10-Second Auto-Publish Paused:</strong> Take your time to modify captions or SEO. When you click &ldquo;Save &amp; Auto-Publish&rdquo;, the 10-second timer will resume.
                </span>
              </div>
            )}

            {editError && (
              <div style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.4)', borderRadius: 8, padding: 10, color: '#fca5a5', fontSize: 12, marginBottom: 14 }}>
                {editError}
              </div>
            )}
            {editMessage && (
              <div style={{ background: 'rgba(52, 211, 153, 0.15)', border: '1px solid rgba(52, 211, 153, 0.4)', borderRadius: 8, padding: 10, color: '#6ee7b7', fontSize: 12, marginBottom: 14 }}>
                {editMessage}
              </div>
            )}

            {/* Persistent Viral Hook Heading Overlay (Reels/Shorts Format) */}
            <div
              style={{
                marginBottom: 18,
                background: 'rgba(99, 102, 241, 0.08)',
                border: '1px solid rgba(99, 102, 241, 0.3)',
                borderRadius: 12,
                padding: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>🔥 Persistent On-Screen Hook Heading</span>
                </label>
                <span style={{ fontSize: 11, color: '#a5b4fc', fontWeight: 600 }}>
                  {editHookHeadline.length}/80 chars
                </span>
              </div>
              <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 10px' }}>
                Displayed permanently throughout the clip (matching viral Kai Cenat &amp; Speed GTA 6 Reels formats).
              </p>
              <input
                type="text"
                value={editHookHeadline}
                onChange={(e) => setEditHookHeadline(e.target.value)}
                maxLength={80}
                style={{
                  width: '100%',
                  background: 'rgba(255, 255, 255, 0.06)',
                  border: '1px solid rgba(99, 102, 241, 0.4)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  outline: 'none',
                  marginBottom: 10,
                }}
                placeholder="e.g. Chicken fight in GTA 6 😭 or Speed can't believe GTA Added Family Shop 🤯🔥"
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setEditHookStyle('white_banner')}
                  style={{
                    flex: 1,
                    padding: '7px 10px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: editHookStyle === 'white_banner' ? '#fff' : 'rgba(255,255,255,0.05)',
                    color: editHookStyle === 'white_banner' ? '#0f172a' : '#cbd5e1',
                    border: `1px solid ${editHookStyle === 'white_banner' ? '#fff' : 'rgba(255,255,255,0.1)'}`,
                  }}
                >
                  🏷️ White Card Banner
                </button>
                <button
                  type="button"
                  onClick={() => setEditHookStyle('top_clean')}
                  style={{
                    flex: 1,
                    padding: '7px 10px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: editHookStyle === 'top_clean' ? 'rgba(99, 102, 241, 0.3)' : 'rgba(255,255,255,0.05)',
                    color: editHookStyle === 'top_clean' ? '#a5b4fc' : '#cbd5e1',
                    border: `1px solid ${editHookStyle === 'top_clean' ? '#6366f1' : 'rgba(255,255,255,0.1)'}`,
                  }}
                >
                  ✨ Top Clean Text
                </button>
                <button
                  type="button"
                  onClick={() => setEditHookStyle('none')}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: editHookStyle === 'none' ? 'rgba(239, 68, 68, 0.2)' : 'rgba(255,255,255,0.05)',
                    color: editHookStyle === 'none' ? '#fca5a5' : '#64748b',
                    border: `1px solid ${editHookStyle === 'none' ? '#ef4444' : 'rgba(255,255,255,0.1)'}`,
                  }}
                >
                  Off
                </button>
              </div>
            </div>

            {/* Title Input with SEO Counter */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: '#cbd5e1' }}>
                  YouTube Shorts Hook Title (<span style={{ color: editTitle.length > 70 ? '#ef4444' : '#34d399' }}>{editTitle.length}/70 chars</span>)
                </label>
                <span style={{ fontSize: 11, color: '#6366f1', fontWeight: 600 }}>Algorithm Hook</span>
              </div>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                maxLength={90}
                style={{
                  width: '100%',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: `1px solid ${editTitle.length > 70 ? 'rgba(239, 68, 68, 0.6)' : 'rgba(255, 255, 255, 0.15)'}`,
                  borderRadius: 8,
                  padding: '10px 12px',
                  color: '#f8fafc',
                  fontSize: 13,
                  outline: 'none',
                }}
                placeholder="High CTR Curiosity-Gap Title #Shorts"
              />
            </div>

            {/* Caption Style Visual Preview */}
            <div style={{ marginBottom: 16 }}>
              <CaptionPreviewSelector
                value={editCaptionStyle}
                onChange={(newStyle) => {
                  setEditCaptionStyle(newStyle);
                  setBurnCaptions(true);
                }}
                label="Caption Style Preset"
                description="Choose the visual typography and kinetic animation used when burning subtitles into this clip."
                badge="Kinetic ASS"
              />
            </div>

            {/* Transcript / Caption Text */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                Spoken Transcript &amp; Caption Text
              </label>
              <textarea
                value={editTranscript}
                onChange={(e) => {
                  setEditTranscript(e.target.value);
                  setBurnCaptions(true);
                }}
                rows={3}
                style={{
                  width: '100%',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  color: '#f8fafc',
                  fontSize: 12,
                  outline: 'none',
                  resize: 'vertical',
                }}
                placeholder="Editable speech text for this clip segment..."
              />
            </div>

            {/* Description Textarea */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                Description (Search Hook &amp; Attribution)
              </label>
              <textarea
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                rows={3}
                style={{
                  width: '100%',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  color: '#f8fafc',
                  fontSize: 12,
                  outline: 'none',
                  resize: 'vertical',
                }}
                placeholder="Search hook and viral hashtags..."
              />
            </div>

            {/* Tags / Custom Hashtags */}
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                Tags &amp; Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                style={{
                  width: '100%',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  color: '#f8fafc',
                  fontSize: 12,
                  outline: 'none',
                }}
                placeholder="Shorts, GTA 6, gaming, viral, trending"
              />
            </div>

            {/* Burn Captions Checkbox */}
            <div style={{ marginBottom: 22, display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="checkbox"
                id="burnCaptionsCheck"
                checked={burnCaptions}
                onChange={(e) => setBurnCaptions(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: '#6366f1', cursor: 'pointer' }}
              />
              <label htmlFor="burnCaptionsCheck" style={{ fontSize: 12, color: '#cbd5e1', cursor: 'pointer' }}>
                Re-render and burn selected caption style directly into video file (libass)
              </label>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => !savingEdit && setEditingClip(null)}
                disabled={savingEdit}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: 'none',
                  borderRadius: 8,
                  padding: '10px 16px',
                  color: '#cbd5e1',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: savingEdit ? 'not-allowed' : 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveAndResume(false)}
                disabled={savingEdit}
                style={{
                  background: 'linear-gradient(135deg, #4f46e5, #6366f1)',
                  border: 'none',
                  borderRadius: 8,
                  padding: '10px 18px',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: savingEdit ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {savingEdit
                  ? 'Saving...'
                  : editingClip.publish_status === 'published'
                    ? '💾 Replace & Auto-Publish (10s)'
                    : '💾 Save & Auto-Publish (10s)'}
              </button>
              <button
                type="button"
                onClick={() => handleSaveAndResume(true)}
                disabled={savingEdit}
                style={{
                  background: 'linear-gradient(135deg, #10b981, #059669)',
                  border: 'none',
                  borderRadius: 8,
                  padding: '10px 18px',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: savingEdit ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {savingEdit
                  ? 'Publishing...'
                  : editingClip.publish_status === 'published'
                    ? '🚀 Replace & Publish Now'
                    : '🚀 Publish Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          DYNAMIC ON-THE-FLY REFRAMING MODAL (Change Selected Area)
      ═══════════════════════════════════════════════════════════ */}
      {isAdjustLayoutModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(10px)',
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
              borderRadius: 20,
              maxWidth: 1200,
              width: '100%',
              maxHeight: '94vh',
              overflowY: 'auto',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.8)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '20px 24px',
                borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'rgba(18, 22, 38, 0.6)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <span
                    style={{
                      background: 'linear-gradient(135deg, #10b981, #06b6d4)',
                      color: '#fff',
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: 6,
                    }}
                  >
                    {isOnboardingNewProfile ? 'STEP 2 OF 2: VIDEO FRAMING' : 'ON-THE-FLY RE-FRAMING'}
                  </span>
                  <h2 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    Change Selected Area — {profileNumStr}: {jobDetails?.channel_name || 'Streamer'}
                  </h2>
                </div>
                <p style={{ fontSize: 12, color: '#94a3b8', margin: 0 }}>
                  {isOnboardingNewProfile
                    ? 'Select the Gameplay area (Box 1), Facecam region (Box 2), and Hook Heading (Box 3). Once saved, live stream monitoring and clip generation will start automatically!'
                    : 'Reposition and resize Gameplay (Box 1), Facecam (Box 2), and Hook Heading (Box 3) on the stream video below. Saved changes will immediately apply to all future clip cycles!'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsAdjustLayoutModalOpen(false);
                  setIsOnboardingNewProfile(false);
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

            {/* Modal Body: Interactive LiveGamingRegionSelector */}
            <div style={{ padding: '20px 24px' }}>
              <LiveGamingRegionSelector
                youtubeUrl={jobDetails?.youtube_url || ''}
                youtubeVideoId={jobDetails?.youtube_id || extractYouTubeVideoId(jobDetails?.youtube_url || '')}
                thumbnailUrl={getHighResThumbnailUrl(jobDetails?.thumbnail_url)}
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
                onResetBoxes={handleResetAdjustBoxes}
                isStarting={isSavingLayout}
                canStart={true}
                startLabel={
                  isSavingLayout
                    ? 'Saving & Starting...'
                    : isOnboardingNewProfile
                    ? '💾 Save Framing & Start Monitoring'
                    : '💾 Save & Apply New Framing'
                }
                onStartMonitoring={handleSaveAdjustedLayout}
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
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <div>
                {roiSaveSuccess && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#34d399', fontSize: 13, fontWeight: 600 }}>
                    <span>✅</span>
                    <span>
                      {isOnboardingNewProfile
                        ? 'Framing confirmed! Live monitoring pipeline started.'
                        : 'Layout updated successfully! Future 20-minute cycle clips will use this framing.'}
                    </span>
                  </div>
                )}
                {roiSaveError && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#f87171', fontSize: 13, fontWeight: 600 }}>
                    <span>❌</span>
                    <span>{roiSaveError}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 12 }}>
                <button
                  type="button"
                  onClick={() => {
                    setIsAdjustLayoutModalOpen(false);
                    setIsOnboardingNewProfile(false);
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
                  onClick={handleSaveAdjustedLayout}
                  disabled={isSavingLayout}
                  style={{
                    background: 'linear-gradient(135deg, #10b981, #059669)',
                    border: 'none',
                    borderRadius: 8,
                    padding: '10px 22px',
                    color: '#fff',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isSavingLayout ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: '0 4px 14px rgba(16, 185, 129, 0.4)',
                  }}
                >
                  {isSavingLayout
                    ? 'Saving & Starting...'
                    : isOnboardingNewProfile
                    ? '💾 Save Framing & Start Monitoring'
                    : '💾 Save & Apply New Framing'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          PROFILE SETTINGS HUB MODAL (R4)
      ═══════════════════════════════════════════════════════════ */}
      {isProfileSettingsModalOpen && (
        <div
          id="profile-settings-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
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
              maxWidth: 720,
              width: '100%',
              maxHeight: '92vh',
              overflowY: 'auto',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.85)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '20px 24px',
                borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'rgba(18, 22, 38, 0.7)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <span
                    style={{
                      background: isOnboardingNewProfile
                        ? 'linear-gradient(135deg, #059669, #10b981)'
                        : 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                      color: '#fff',
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: 6,
                    }}
                  >
                    {isOnboardingNewProfile ? 'STEP 1 OF 2: PROFILE CONFIGURATION' : 'PROFILE CONFIGURATION'}
                  </span>
                  <h2 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                    ⚙️ Settings — {channelDisplayName}
                  </h2>
                </div>
                <p style={{ fontSize: 12, color: '#94a3b8', margin: 0 }}>
                  {isOnboardingNewProfile
                    ? 'Configure your clipping interval, clip count, caption style, and destination channels. Next, you will select your video framing regions.'
                    : 'Fine-tune automated clipping, AI highlight strategy, destination channels, and video styling for this profile.'}
                </p>
              </div>

              <button
                type="button"
                id="close-profile-settings-btn"
                onClick={() => {
                  setIsProfileSettingsModalOpen(false);
                  setIsOnboardingNewProfile(false);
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
            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: 22 }}>
              {/* 1. Connected Destination Platforms (YouTube Shorts & Instagram Reels) */}
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>
                  1. Connected Destination Platforms (YouTube Shorts & Instagram Reels)
                  {/* 1. Connected YouTube Destination Channel(s) */}
                </label>
                <p style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 14px 0' }}>
                  Select which authorized YouTube channel(s) and Instagram account(s) newly generated clips will be routed to.
                </p>

                {/* Sub-section 1: YouTube Channels */}
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>▶️ YouTube Destination Channels</span>
                    <span style={{ fontSize: 10.5, color: '#94a3b8' }}>({settingsDestinationChannelIds.length} selected)</span>
                  </div>
                  {availableChannels.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#cbd5e1', background: 'rgba(255,255,255,0.04)', padding: '10px 14px', borderRadius: 8 }}>
                      No authorized YouTube destination channels connected.{' '}
                      <Link href="/youtube-channels" style={{ color: '#38bdf8', textDecoration: 'underline' }}>
                        Connect a channel
                      </Link>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
                      {availableChannels.map((ch) => {
                        const isSelected = settingsDestinationChannelIds.includes(ch.id);
                        return (
                          <div
                            key={ch.id}
                            onClick={() => {
                              setSettingsDestinationChannelIds((prev) =>
                                isSelected ? prev.filter((id) => id !== ch.id) : [...prev, ch.id]
                              );
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 12px',
                              borderRadius: 10,
                              background: isSelected ? 'rgba(99, 102, 241, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                              border: isSelected ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => { }}
                              style={{ cursor: 'pointer', width: 14, height: 14, accentColor: '#6366f1' }}
                            />
                            {ch.thumbnail_url ? (
                              <img
                                src={getHighResThumbnailUrl(ch.thumbnail_url)}
                                alt=""
                                onError={handleThumbnailImgError}
                                onLoad={handleThumbnailImgLoad}
                                style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover' }}
                              />
                            ) : (
                              <span style={{ fontSize: 16 }}>📺</span>
                            )}
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: '#f8fafc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {ch.channel_name}
                              </div>
                              {ch.is_default_destination && (
                                <span style={{ fontSize: 9, color: '#eab308' }}>Default Destination</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sub-section 2: Instagram Accounts */}
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>📸 Instagram Destination Accounts</span>
                    <span style={{ fontSize: 10.5, color: '#94a3b8' }}>({settingsInstagramAccountIds.length} selected)</span>
                  </div>
                  {availableInstagramAccounts.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#cbd5e1', background: 'rgba(255,255,255,0.04)', padding: '10px 14px', borderRadius: 8 }}>
                      No connected Instagram professional accounts.{' '}
                      <Link href="/publish" style={{ color: '#ec4899', textDecoration: 'underline' }}>
                        Connect Instagram account
                      </Link>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
                      {availableInstagramAccounts.map((acc) => {
                        const isSelected = settingsInstagramAccountIds.includes(acc.id);
                        return (
                          <div
                            key={acc.id}
                            onClick={() => {
                              setSettingsInstagramAccountIds((prev) =>
                                isSelected ? prev.filter((id) => id !== acc.id) : [...prev, acc.id]
                              );
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 12px',
                              borderRadius: 10,
                              background: isSelected ? 'rgba(236, 72, 153, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                              border: isSelected ? '1px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.08)',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => { }}
                              style={{ cursor: 'pointer', width: 14, height: 14, accentColor: '#ec4899' }}
                            />
                            {acc.profile_picture_url ? (
                              <img
                                src={acc.profile_picture_url}
                                alt=""
                                style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover' }}
                              />
                            ) : (
                              <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700 }}>
                                {(acc.username || 'I').charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: '#f8fafc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                @{acc.username}
                              </div>
                              <span style={{ fontSize: 9.5, color: '#10b981' }}>
                                ● Connected {acc.account_name ? `(${acc.account_name})` : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 2. Secondary Area Shape Styling & Framing */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <label style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>
                    2. Secondary Area (Facecam) Shape & Framing
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsProfileSettingsModalOpen(false);
                      handleOpenAdjustLayoutModal();
                    }}
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      borderRadius: 6,
                      padding: '4px 10px',
                      color: '#6ee7b7',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Adjust ROI Placement →
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  {([
                    { key: 'squircle', label: '🔲 Squircle', desc: 'Smooth Curve' },
                    { key: 'circle', label: '⚪ Circle', desc: 'Round Disc' },
                    { key: 'chamfer', label: '⚡ Cyber Chamfer', desc: '45° Esports' },
                    { key: 'rectangle', label: '⏹️ Classic Box', desc: 'Straight Edge' },
                  ] as const).map(({ key, label, desc }) => {
                    const isSelected = settingsFacecamShape === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        id={`settings-shape-${key}`}
                        onClick={() => setSettingsFacecamShape(key)}
                        style={{
                          background: isSelected ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                          border: isSelected ? '1px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.08)',
                          borderRadius: 8,
                          padding: '10px 8px',
                          color: isSelected ? '#fbbf24' : '#cbd5e1',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 4,
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 700 }}>{label}</span>
                        <span style={{ fontSize: 10, color: '#94a3b8' }}>{desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Check Interval & Clip Target */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
                    3. Check & Download Interval
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {[10, 15, 20, 30, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setSettingsIntervalMinutes(mins)}
                        style={{
                          background: settingsIntervalMinutes === mins ? 'rgba(56, 189, 248, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                          border: settingsIntervalMinutes === mins ? '1px solid #38bdf8' : '1px solid rgba(255, 255, 255, 0.08)',
                          borderRadius: 6,
                          padding: '6px 12px',
                          color: settingsIntervalMinutes === mins ? '#7dd3fc' : '#cbd5e1',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {mins}m
                      </button>
                    ))}
                  </div>
                  <p style={{ fontSize: 11, color: '#94a3b8', margin: '6px 0 0 0' }}>
                    Downloads and slices newly broadcasted stream video every {settingsIntervalMinutes} minutes.
                  </p>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
                    4. Target Clips & Duration
                  </label>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                      <span style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Clips / Cycle:</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsClipsCount(null);
                            setSettingsClipDuration('auto');
                          }}
                          style={{
                            background: settingsClipsCount === null ? 'rgba(167, 139, 250, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                            border: settingsClipsCount === null ? '1px solid #a78bfa' : '1px solid rgba(255, 255, 255, 0.08)',
                            borderRadius: 6,
                            padding: '5px 8px',
                            color: settingsClipsCount === null ? '#c4b5fd' : '#cbd5e1',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            flex: 1.2,
                          }}
                        >
                          🤖 Auto
                        </button>
                        {[3, 5, 10, 15, 20].map((count) => (
                          <button
                            key={count}
                            type="button"
                            onClick={() => setSettingsClipsCount(count)}
                            style={{
                              background: settingsClipsCount === count ? 'rgba(167, 139, 250, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                              border: settingsClipsCount === count ? '1px solid #a78bfa' : '1px solid rgba(255, 255, 255, 0.08)',
                              borderRadius: 6,
                              padding: '5px 8px',
                              color: settingsClipsCount === count ? '#c4b5fd' : '#cbd5e1',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer',
                              flex: 1,
                            }}
                          >
                            {count}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Length (sec):</span>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <button
                          type="button"
                          id="duration-btn-auto"
                          onClick={() => setSettingsClipDuration('auto')}
                          style={{
                            background: settingsClipDuration === 'auto' ? 'rgba(56, 189, 248, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                            border: settingsClipDuration === 'auto' ? '1px solid #38bdf8' : '1px solid rgba(255, 255, 255, 0.08)',
                            borderRadius: 6,
                            padding: '5px 8px',
                            color: settingsClipDuration === 'auto' ? '#7dd3fc' : '#cbd5e1',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          🤖 Auto (15-60s)
                        </button>
                        {settingsClipDuration !== 'auto' ? (
                          <input
                            type="number"
                            min={15}
                            max={180}
                            disabled={settingsClipsCount === null}
                            value={settingsClipDuration}
                            onChange={(e) => setSettingsClipDuration(Math.max(15, Math.min(180, parseInt(e.target.value, 10) || 60)))}
                            style={{
                              width: 60,
                              background: 'rgba(0, 0, 0, 0.35)',
                              border: '1px solid rgba(255, 255, 255, 0.15)',
                              borderRadius: 6,
                              padding: '5px 8px',
                              color: '#fff',
                              fontSize: 12,
                              opacity: settingsClipsCount === null ? 0.35 : 1,
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            disabled={settingsClipsCount === null}
                            onClick={() => settingsClipsCount !== null && setSettingsClipDuration(60)}
                            style={{
                              background: 'rgba(255, 255, 255, 0.04)',
                              border: '1px solid rgba(255, 255, 255, 0.08)',
                              borderRadius: 6,
                              padding: '5px 8px',
                              color: settingsClipsCount === null ? '#475569' : '#94a3b8',
                              fontSize: 11,
                              cursor: settingsClipsCount === null ? 'not-allowed' : 'pointer',
                              opacity: settingsClipsCount === null ? 0.35 : 1,
                            }}
                            title={settingsClipsCount === null ? "Locked to Auto when Auto clips count is selected" : "Set custom duration"}
                          >
                            Custom
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 5. Clip Generation Strategy */}
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
                  5. Clip Generation Strategy
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div
                    onClick={() => setSettingsClipGenMode('ai_highlights')}
                    style={{
                      background: settingsClipGenMode === 'ai_highlights' ? 'rgba(99, 102, 241, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                      border: settingsClipGenMode === 'ai_highlights' ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 10,
                      padding: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <span>⚡</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: '#f8fafc' }}>AI Highlights</span>
                    </div>
                    <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                      Prioritizes moments with highest speech energy, engagement, and viral potential.
                    </p>
                  </div>

                  <div
                    onClick={() => setSettingsClipGenMode('equal_split')}
                    style={{
                      background: settingsClipGenMode === 'equal_split' ? 'rgba(99, 102, 241, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                      border: settingsClipGenMode === 'equal_split' ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 10,
                      padding: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <span>⏱️</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: '#f8fafc' }}>Evenly Distributed</span>
                    </div>
                    <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                      Evenly spaces clip extractions across the entire stream slice duration.
                    </p>
                  </div>
                </div>
              </div>

              {/* 6. Caption Styling & Template Presets */}
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
                  6. Caption Styling & Template Presets
                </label>
                <CaptionPreviewSelector
                  value={settingsCaptionStyle}
                  onChange={(st) => setSettingsCaptionStyle(st)}
                  label="Caption Preset"
                  description="Choose typography, colors, and animation for automatic subtitles."
                />

                <div style={{ marginTop: 12 }}>
                  <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1', marginBottom: 4, fontWeight: 600 }}>
                    Custom Viral Hashtags (Appended to title & description):
                  </label>
                  <input
                    type="text"
                    value={settingsCustomHashtags}
                    onChange={(e) => setSettingsCustomHashtags(e.target.value)}
                    placeholder="#gaming #viral #shorts"
                    style={{
                      width: '100%',
                      background: 'rgba(0,0,0,0.3)',
                      border: '1px solid rgba(255,255,255,0.15)',
                      borderRadius: 8,
                      padding: '7px 12px',
                      color: '#fff',
                      fontSize: 12,
                      fontFamily: 'monospace',
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '16px 24px',
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                background: 'rgba(18, 22, 38, 0.7)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                {settingsSaveSuccess && (
                  <span style={{ color: '#34d399', fontSize: 13, fontWeight: 600 }}>
                    ✅ Profile settings saved successfully!
                  </span>
                )}
                {settingsSaveError && (
                  <span style={{ color: '#f87171', fontSize: 13, fontWeight: 600 }}>
                    ❌ {settingsSaveError}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => {
                    setIsProfileSettingsModalOpen(false);
                    setIsOnboardingNewProfile(false);
                  }}
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: 'none',
                    borderRadius: 8,
                    padding: '9px 18px',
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
                  id="save-profile-settings-btn"
                  onClick={handleSaveProfileSettings}
                  disabled={isSavingSettings}
                  style={{
                    background: isOnboardingNewProfile
                      ? 'linear-gradient(135deg, #10b981, #059669)'
                      : 'linear-gradient(135deg, #6366f1, #4f46e5)',
                    border: 'none',
                    borderRadius: 8,
                    padding: '9px 24px',
                    color: '#fff',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isSavingSettings ? 'not-allowed' : 'pointer',
                    boxShadow: isOnboardingNewProfile
                      ? '0 4px 14px rgba(16, 185, 129, 0.4)'
                      : '0 4px 14px rgba(99, 102, 241, 0.4)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  {isSavingSettings
                    ? 'Saving...'
                    : isOnboardingNewProfile
                    ? 'Save & Continue to Video Framing →'
                    : '💾 Save Settings'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
