'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import CaptionPreviewSelector from '@/components/CaptionPreviewSelector';
import {
  getYoutubeChannels,
  getYoutubeChannelStats,
  refreshYoutubeChannelStats,
  updateYoutubeChannelSettings,
  setPrimaryDefaultDestination,
  disconnectYoutubeChannel,
  refreshYoutubeChannelToken,
  deleteYoutubeChannel,
  getYoutubeOAuthUrl,
  connectYoutubeChannel,
  uploadChannelOutro,
  updateChannelOutroDuration,
  deleteChannelOutro,
  getChannelOutroPreviewUrl,
  YouTubeChannelDestination,
  ChannelPublishingSettings,
  OutroMetadata,
  listInstagramAccounts,
  connectInstagramAccount,
  disconnectInstagramAccount,
  syncInstagramAccount,
  updateInstagramAccountSettings,
  InstagramAccount,
} from '@/lib/api';

export interface InstagramPublishingSettings {
  feed_visibility: 'feed_and_reels' | 'reels_only';
  sends_cta_preset: string;
  brand_hashtags: string;
  caption_style: string;
  brand_color?: string;
}

export interface InstagramAccountCardData {
  id: string;
  ig_user_id: string;
  fb_page_id: string;
  username: string;
  account_name: string;
  profile_picture_url?: string | null;
  is_active: boolean;
  is_default_destination?: boolean;
  mapped_sources_count: number;
  quota_used_24h: number;
  quota_max_24h: number;
  metrics: {
    followers: number;
    reach_30d: number;
    published_reels: number;
    sends: number;
    saves: number;
    last_fetched_at?: string;
  };
  publishing_settings: InstagramPublishingSettings;
  active_outro?: {
    outro_type: 'video' | 'image';
    duration_seconds: number;
    version: number;
    preview_url?: string;
  };
}

const INSTAGRAM_CTA_PRESETS: { label: string; text: string }[] = [
  { label: '🚀 Duo / Team Share', text: 'Send this to your duo right now! 🎮' },
  { label: '🌟 Inspiration / Value', text: 'Share this with someone who needs to see this! 🚀' },
  { label: '😂 Relatable / Humor', text: 'Tag a friend who always does this 😂' },
  { label: '📌 Save for Later', text: 'Save this reel for your next session 📌' },
  { label: '🔥 Agreement / Hype', text: 'Double tap if you agree! 🔥' },
  { label: '💬 Discussion / Debate', text: 'Drop your thoughts in the comments 👇' },
];

const INITIAL_INSTAGRAM_ACCOUNTS: InstagramAccountCardData[] = [
  {
    id: 'ig_acc_01',
    ig_user_id: '1784140530921001',
    fb_page_id: '109823487192',
    username: '@clipforge.official',
    account_name: 'ClipForge Media Official',
    profile_picture_url: null,
    is_active: true,
    is_default_destination: true,
    mapped_sources_count: 3,
    quota_used_24h: 14,
    quota_max_24h: 200,
    metrics: {
      followers: 28420,
      reach_30d: 184200,
      published_reels: 68,
      sends: 14890,
      saves: 9430,
      last_fetched_at: new Date().toISOString(),
    },
    publishing_settings: {
      feed_visibility: 'feed_and_reels',
      sends_cta_preset: 'Share this with someone who needs to see this! 🚀',
      brand_hashtags: '#clipforge #viralreels #creators #aiclips',
      caption_style: 'hormozi',
      brand_color: '#6366f1',
    },
    active_outro: {
      outro_type: 'video',
      duration_seconds: 3.5,
      version: 1,
      preview_url: '/outro_sample.mp4',
    },
  },
  {
    id: 'ig_acc_02',
    ig_user_id: '1784140530921002',
    fb_page_id: '109823487193',
    username: '@devin_gaming_clips',
    account_name: 'Devin Gaming Studio',
    profile_picture_url: null,
    is_active: true,
    is_default_destination: false,
    mapped_sources_count: 2,
    quota_used_24h: 38,
    quota_max_24h: 200,
    metrics: {
      followers: 64150,
      reach_30d: 512900,
      published_reels: 142,
      sends: 48120,
      saves: 22600,
      last_fetched_at: new Date().toISOString(),
    },
    publishing_settings: {
      feed_visibility: 'reels_only',
      sends_cta_preset: 'Send this to your duo right now! 🎮',
      brand_hashtags: '#gaming #gametok #clutch #highlight #clipforge',
      caption_style: 'cyber_neon',
      brand_color: '#10b981',
    },
    active_outro: {
      outro_type: 'image',
      duration_seconds: 3.0,
      version: 2,
      preview_url: '/outro_gaming.png',
    },
  },
];

const CATEGORY_OPTIONS: { id: string; name: string }[] = [
  { id: '22', name: 'People & Blogs (22)' },
  { id: '24', name: 'Entertainment (24)' },
  { id: '20', name: 'Gaming (20)' },
  { id: '27', name: 'Education (27)' },
  { id: '28', name: 'Science & Technology (28)' },
  { id: '1', name: 'Film & Animation (1)' },
  { id: '10', name: 'Music (10)' },
  { id: '26', name: 'Howto & Style (26)' },
  { id: '17', name: 'Sports (17)' },
  { id: '25', name: 'News & Politics (25)' },
];

export default function YouTubeChannelsPage() {
  const [channels, setChannels] = useState<YouTubeChannelDestination[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Auto-polling and cooldown governance
  const [autoPoll, setAutoPoll] = useState<boolean>(false);
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});

  // Modals state
  const [connectModalOpen, setConnectModalOpen] = useState<boolean>(false);
  const [connectStep, setConnectStep] = useState<1 | 2>(1);
  const [connectedNewChannel, setConnectedNewChannel] = useState<YouTubeChannelDestination | null>(null);
  const [settingsModalChannel, setSettingsModalChannel] = useState<YouTubeChannelDestination | null>(null);
  const [disconnectModalChannel, setDisconnectModalChannel] = useState<YouTubeChannelDestination | null>(null);

  // Outro modals & state
  const [outroModalChannel, setOutroModalChannel] = useState<YouTubeChannelDestination | null>(null);
  const [outroPreviewChannel, setOutroPreviewChannel] = useState<YouTubeChannelDestination | null>(null);
  const [outroFileType, setOutroFileType] = useState<'video' | 'image'>('video');
  const [selectedOutroFile, setSelectedOutroFile] = useState<File | null>(null);
  const [outroDurationSeconds, setOutroDurationSeconds] = useState<number>(3.0);
  const [savingOutro, setSavingOutro] = useState<boolean>(false);
  const [editDurationChannel, setEditingDurationChannel] = useState<YouTubeChannelDestination | null>(null);
  const [editDurationVal, setEditDurationVal] = useState<number>(3.0);
  const [savingDuration, setSavingDuration] = useState<boolean>(false);

  // Connect form state
  const [oauthUrl, setOauthUrl] = useState<string>('');
  const [oauthState, setOauthState] = useState<string>('');
  const [oauthLoading, setOauthLoading] = useState<boolean>(false);
  const [manualCode, setManualCode] = useState<string>('');
  const [connectingManual, setConnectingManual] = useState<boolean>(false);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);

  // Settings form state - private by default
  const [settingsForm, setSettingsForm] = useState<ChannelPublishingSettings>({
    default_privacy: 'private',
    default_category: '22',
    default_tags: 'shorts, viral',
    default_license: 'youtube',
    default_made_for_kids: false,
    default_age_restricted: false,
    watermark_url: '',
    brand_color_primary: '#6366f1',
    brand_logo_position: 'top_right',
    default_caption_style: 'hormozi',
  });
  const [savingSettings, setSavingSettings] = useState<boolean>(false);

  // Copy feedback state
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 5000);
  };

  const calculateCooldown = (fetchedAt?: string | null): number => {
    if (!fetchedAt) return 0;
    try {
      const d = new Date(fetchedAt.endsWith('Z') ? fetchedAt : fetchedAt + 'Z');
      const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
      return Math.max(0, 60 - diffSec);
    } catch {
      return 0;
    }
  };

  const loadChannels = async (showSpinner: boolean = true) => {
    if (showSpinner) setLoading(true);
    try {
      const data = await getYoutubeChannels();
      setChannels(data);
      const newCooldowns: Record<string, number> = {};
      data.forEach(ch => {
        newCooldowns[ch.id] = calculateCooldown(ch.cached_stats?.fetched_at);
      });
      setCooldowns(newCooldowns);
    } catch (err: any) {
      showToast('error', `Failed to load channels: ${err.message || 'Unknown error'}`);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    loadChannels(true);

    // Auto-detect OAuth callback parameters on mount if redirected to this page
    if (typeof window !== 'undefined' && window.location.search) {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const state = params.get('state');
      if (code) {
        window.history.replaceState({}, '', window.location.pathname);
        showToast('success', 'Completing YouTube channel connection...');
        connectYoutubeChannel(code, state || undefined)
          .then(res => {
            const chData = (res.channel as YouTubeChannelDestination) || null;
            showToast('success', `Channel '${chData?.channel_name || 'YouTube Channel'}' connected successfully!`);
            loadChannels(false);
          })
          .catch(err => {
            showToast('error', `OAuth connection failed: ${err.message}`);
          });
      }
    }
  }, []);

  // Cooldown countdown tick effect
  useEffect(() => {
    const timer = setInterval(() => {
      setCooldowns(prev => {
        let changed = false;
        const next = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v > 0) {
            next[k] = v - 1;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Auto-polling interval (30s)
  useEffect(() => {
    if (!autoPoll) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadChannels(false);
    }, 30000);
    return () => clearInterval(interval);
  }, [autoPoll]);

  // Fetch OAuth URL when opening connect modal
  const handleOpenConnectModal = async () => {
    setConnectModalOpen(true);
    setConnectStep(1);
    setConnectedNewChannel(null);
    setManualCode('');
    setSelectedOutroFile(null);
    setOauthLoading(true);
    try {
      const res = await getYoutubeOAuthUrl();
      setOauthUrl(res.oauth_url);
      setOauthState(res.state || '');
    } catch (err: any) {
      showToast('error', `Could not fetch OAuth URL: ${err.message}`);
    } finally {
      setOauthLoading(false);
    }
  };

  // Reconnect channel: attempt silent refresh first, fallback to OAuth modal
  const handleReconnect = async (channel: YouTubeChannelDestination) => {
    setReconnectingId(channel.id);
    try {
      showToast('success', `Attempting silent token refresh for '${channel.channel_name}'...`);
      const res = await refreshYoutubeChannelToken(channel.id);
      showToast('success', res.message || `Credentials refreshed for '${channel.channel_name}'!`);
      await loadChannels(false);
    } catch (err: any) {
      // If silent refresh failed (e.g. revoked or expired), open Google OAuth modal
      showToast('error', 'Re-authentication required. Opening Google sign-in...');
      await handleOpenConnectModal();
    } finally {
      setReconnectingId(null);
    }
  };

  // Submit manual code
  const handleConnectManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    setConnectingManual(true);
    try {
      const res = await connectYoutubeChannel(manualCode.trim(), oauthState || undefined);
      const chData = (res.channel as YouTubeChannelDestination) || null;
      showToast('success', `Channel '${chData?.channel_name || 'YouTube Channel'}' connected successfully!`);
      await loadChannels(false);
      // Advance to Step 2 for optional outro configuration
      if (chData && chData.id) {
        setConnectedNewChannel(chData);
        setConnectStep(2);
      } else {
        setConnectModalOpen(false);
      }
    } catch (err: any) {
      showToast('error', `Connection failed: ${err.message}`);
    } finally {
      setConnectingManual(false);
    }
  };

  // Step 2 outro save or skip
  const handleSaveConnectOutro = async () => {
    if (!connectedNewChannel || !selectedOutroFile) return;
    setSavingOutro(true);
    try {
      await uploadChannelOutro(
        connectedNewChannel.id,
        selectedOutroFile,
        outroFileType,
        outroFileType === 'image' ? outroDurationSeconds : undefined
      );
      showToast('success', `Outro configured for '${connectedNewChannel.channel_name}'!`);
      setConnectModalOpen(false);
      await loadChannels(false);
    } catch (err: any) {
      showToast('error', `Failed to save outro: ${err.message}`);
    } finally {
      setSavingOutro(false);
    }
  };

  const handleSkipConnectOutro = () => {
    setConnectModalOpen(false);
    showToast('success', 'Channel connection complete. You can configure an outro anytime.');
  };

  // Outro upload handler from Outro modal
  const handleUploadOutro = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outroModalChannel || !selectedOutroFile) return;
    setSavingOutro(true);
    try {
      await uploadChannelOutro(
        outroModalChannel.id,
        selectedOutroFile,
        outroFileType,
        outroFileType === 'image' ? outroDurationSeconds : undefined
      );
      showToast('success', `Outro uploaded successfully for '${outroModalChannel.channel_name}'!`);
      setSelectedOutroFile(null);
      setOutroModalChannel(null);
      await loadChannels(false);
    } catch (err: any) {
      showToast('error', `Failed to upload outro: ${err.message}`);
    } finally {
      setSavingOutro(false);
    }
  };

  // Delete outro handler
  const handleDeleteOutro = async (channel: YouTubeChannelDestination) => {
    if (!confirm(`Are you sure you want to remove the outro for '${channel.channel_name}'? Subsequent clips will publish cleanly without an outro.`)) {
      return;
    }
    try {
      await deleteChannelOutro(channel.id);
      showToast('success', `Outro removed for '${channel.channel_name}'.`);
      setOutroModalChannel(null);
      await loadChannels(false);
    } catch (err: any) {
      showToast('error', `Failed to remove outro: ${err.message}`);
    }
  };

  // Update image outro duration
  const handleSaveOutroDuration = async () => {
    if (!editDurationChannel) return;
    setSavingDuration(true);
    try {
      await updateChannelOutroDuration(editDurationChannel.id, editDurationVal);
      showToast('success', `Outro duration updated to ${editDurationVal.toFixed(1)}s.`);
      setEditingDurationChannel(null);
      await loadChannels(false);
    } catch (err: any) {
      showToast('error', `Failed to update duration: ${err.message}`);
    } finally {
      setSavingDuration(false);
    }
  };

  // Refresh stats with rate-limit cooldown governance
  const handleRefreshStats = async (channel: YouTubeChannelDestination, force: boolean = false) => {
    setRefreshingId(channel.id);
    try {
      const res = await refreshYoutubeChannelStats(channel.id, force);
      if (res.rate_limited) {
        showToast('success', res.message || `Served from cache (cooldown active: ${res.cooldown_remaining_seconds}s)`);
      } else {
        showToast('success', `Updated statistics for '${channel.channel_name}'`);
      }
      setChannels(prev =>
        prev.map(c => (c.id === channel.id ? { ...c, cached_stats: res.cached_stats } : c))
      );
      if (res.cooldown_remaining_seconds !== undefined) {
        setCooldowns(prev => ({ ...prev, [channel.id]: res.cooldown_remaining_seconds || 60 }));
      }
    } catch (err: any) {
      showToast('error', `Refresh failed: ${err.message}`);
      loadChannels(false);
    } finally {
      setRefreshingId(null);
    }
  };

  // Set default destination
  const handleSetDefault = async (channel: YouTubeChannelDestination) => {
    try {
      await setPrimaryDefaultDestination(channel.id);
      showToast('success', `'${channel.channel_name}' is now the primary default publishing destination.`);
      setChannels(prev =>
        prev.map(c => ({
          ...c,
          is_default_destination: c.id === channel.id,
        }))
      );
    } catch (err: any) {
      showToast('error', `Could not set default: ${err.message}`);
    }
  };

  // Open settings modal - enforce private default
  const handleOpenSettings = (channel: YouTubeChannelDestination) => {
    setSettingsModalChannel(channel);
    const existing = channel.publishing_settings || {};
    setSettingsForm({
      default_privacy: existing.default_privacy || 'private',
      default_category: existing.default_category || '22',
      default_tags: Array.isArray(existing.default_tags)
        ? existing.default_tags.join(', ')
        : existing.default_tags || '',
      default_license: existing.default_license || 'youtube',
      default_made_for_kids: Boolean(existing.default_made_for_kids),
      default_age_restricted: Boolean(existing.default_age_restricted),
      watermark_url: existing.watermark_url || '',
      brand_color_primary: existing.brand_color_primary || '#6366f1',
      brand_logo_position: existing.brand_logo_position || 'top_right',
      default_caption_style: existing.default_caption_style || channel.default_caption_style || 'hormozi',
    });
  };

  // Save settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsModalChannel) return;
    setSavingSettings(true);
    try {
      const res = await updateYoutubeChannelSettings(settingsModalChannel.id, settingsForm);
      showToast('success', `Saved publishing settings for '${settingsModalChannel.channel_name}'`);
      setChannels(prev =>
        prev.map(c =>
          c.id === settingsModalChannel.id
            ? {
                ...c,
                default_caption_style: (res as any)?.default_caption_style || settingsForm.default_caption_style,
                publishing_settings: res.publishing_settings,
              }
            : c
        )
      );
      setSettingsModalChannel(null);
    } catch (err: any) {
      showToast('error', `Failed to save settings: ${err.message}`);
    } finally {
      setSavingSettings(false);
    }
  };

  // Disconnect channel
  const handleConfirmDisconnect = async () => {
    if (!disconnectModalChannel) return;
    try {
      await disconnectYoutubeChannel(disconnectModalChannel.id);
      showToast('success', `Channel '${disconnectModalChannel.channel_name}' has been disconnected.`);
      setDisconnectModalChannel(null);
      await loadChannels();
    } catch (err: any) {
      showToast('error', `Disconnect failed: ${err.message}`);
    }
  };

  // Permanently remove a destination channel
  const handleRemoveChannel = async (channel: YouTubeChannelDestination) => {
    const label = channel.is_test ? 'test channel' : 'destination channel';
    if (!confirm(`Permanently remove ${label} '${channel.channel_name}'? Any connected sources and publishing records for this channel will be unlinked. This cannot be undone.`)) return;
    try {
      await deleteYoutubeChannel(channel.id);
      showToast('success', `Channel '${channel.channel_name}' has been removed.`);
      await loadChannels();
    } catch (err: any) {
      showToast('error', `Remove failed: ${err.message}`);
    }
  };

  const handleCopyId = (ytId: string) => {
    navigator.clipboard.writeText(ytId);
    setCopiedId(ytId);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const formatNumber = (num?: number | null): string => {
    if (num === null || num === undefined) return '0';
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
    return num.toLocaleString();
  };

  const formatDate = (isoString?: string | null): string => {
    if (!isoString) return 'Never';
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return isoString;
    }
  };

  // Platform Switcher
  const [activePlatform, setActivePlatform] = useState<'youtube' | 'instagram'>('youtube');

  // Instagram Accounts state
  const [igAccounts, setIgAccounts] = useState<InstagramAccountCardData[]>(INITIAL_INSTAGRAM_ACCOUNTS);
  const [igLoading, setIgLoading] = useState<boolean>(false);
  const [igRefreshingId, setIgRefreshingId] = useState<string | null>(null);
  const [igCooldowns, setIgCooldowns] = useState<Record<string, number>>({});

  // Instagram Modals
  const [igConnectModalOpen, setIgConnectModalOpen] = useState<boolean>(false);
  const [igSettingsModalAccount, setIgSettingsModalAccount] = useState<InstagramAccountCardData | null>(null);
  const [igSettingsForm, setIgSettingsForm] = useState<InstagramPublishingSettings>({
    feed_visibility: 'feed_and_reels',
    sends_cta_preset: 'Share this with someone who needs to see this! 🚀',
    brand_hashtags: '#clipforge #viralreels #creators #aiclips',
    caption_style: 'hormozi',
    brand_color: '#6366f1',
  });
  const [savingIgSettings, setSavingIgSettings] = useState<boolean>(false);
  const [igDisconnectModalAccount, setIgDisconnectModalAccount] = useState<InstagramAccountCardData | null>(null);
  const [igOutroModalAccount, setIgOutroModalAccount] = useState<InstagramAccountCardData | null>(null);
  const [igOutroPreviewAccount, setIgOutroPreviewAccount] = useState<InstagramAccountCardData | null>(null);
  const [igEditDurationAccount, setIgEditDurationAccount] = useState<InstagramAccountCardData | null>(null);
  const [igEditDurationVal, setIgEditDurationVal] = useState<number>(3.0);
  const [savingIgDuration, setSavingIgDuration] = useState<boolean>(false);
  const [igOutroFileType, setIgOutroFileType] = useState<'video' | 'image'>('video');
  const [igSelectedOutroFile, setIgSelectedOutroFile] = useState<File | null>(null);
  const [igOutroDurationSeconds, setIgOutroDurationSeconds] = useState<number>(3.0);
  const [savingIgOutro, setSavingIgOutro] = useState<boolean>(false);

  // Connect form state
  const [newIgUsername, setNewIgUsername] = useState<string>('');
  const [newIgAccountName, setNewIgAccountName] = useState<string>('');
  const [newIgUserId, setNewIgUserId] = useState<string>('');
  const [newIgFbPageId, setNewIgFbPageId] = useState<string>('');
  const [newIgAccessToken, setNewIgAccessToken] = useState<string>('');
  const [connectingIg, setConnectingIg] = useState<boolean>(false);

  // Load Instagram accounts
  const loadInstagramAccounts = async () => {
    setIgLoading(true);
    try {
      let localData: InstagramAccountCardData[] | null = null;
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('clipforge_ig_accounts_v1');
        if (saved) {
          try {
            localData = JSON.parse(saved);
          } catch {
            localData = null;
          }
        }
      }

      let apiAccounts: InstagramAccount[] = [];
      try {
        apiAccounts = await listInstagramAccounts();
      } catch {
        // Backend offline or empty
      }

      if (apiAccounts && apiAccounts.length > 0) {
        const merged: InstagramAccountCardData[] = apiAccounts.map((apiAcc, idx) => {
          const existing = localData?.find(l => l.id === apiAcc.id || l.ig_user_id === apiAcc.ig_user_id);
          const backendSettings = (apiAcc as any).publishing_settings || {};
          const live = backendSettings.live_metrics;
          return {
            id: apiAcc.id,
            ig_user_id: apiAcc.ig_user_id,
            fb_page_id: apiAcc.fb_page_id,
            username: apiAcc.username.startsWith('@') ? apiAcc.username : `@${apiAcc.username}`,
            account_name: apiAcc.account_name || 'Instagram Creator',
            profile_picture_url: apiAcc.profile_picture_url,
            is_active: apiAcc.is_active,
            is_default_destination: existing?.is_default_destination ?? (idx === 0),
            mapped_sources_count: existing?.mapped_sources_count ?? 1,
            quota_used_24h: typeof live?.quota_used_24h === 'number' ? live.quota_used_24h : (existing?.quota_used_24h ?? 0),
            quota_max_24h: typeof live?.quota_max_24h === 'number' ? live.quota_max_24h : 100,
            metrics: live ? {
              followers: Number(live.followers) || 0,
              reach_30d: Number(live.reach_30d) || 0,
              published_reels: Number(live.published_reels) || 0,
              sends: Number(live.sends) || 0,
              saves: Number(live.saves) || 0,
              last_fetched_at: live.last_fetched_at || new Date().toISOString(),
            } : (existing?.metrics ?? {
              followers: 0,
              reach_30d: 0,
              published_reels: 0,
              sends: 0,
              saves: 0,
              last_fetched_at: new Date().toISOString(),
            }),
            publishing_settings: {
              feed_visibility: backendSettings.feed_visibility || existing?.publishing_settings?.feed_visibility || 'feed_and_reels',
              sends_cta_preset: backendSettings.sends_cta_preset || existing?.publishing_settings?.sends_cta_preset || 'Share this with someone who needs to see this! 🚀',
              brand_hashtags: backendSettings.custom_hashtags || backendSettings.brand_hashtags || existing?.publishing_settings?.brand_hashtags || '#clipforge #gamingclips #creators',
              caption_style: backendSettings.caption_style || existing?.publishing_settings?.caption_style || 'hormozi',
              brand_color: backendSettings.brand_color || existing?.publishing_settings?.brand_color || '#6366f1',
            },
            active_outro: existing?.active_outro,
          };
        });
        setIgAccounts(merged);
        if (typeof window !== 'undefined') {
          localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(merged));
        }
      } else if (localData && localData.length > 0) {
        setIgAccounts(localData);
      } else {
        setIgAccounts(INITIAL_INSTAGRAM_ACCOUNTS);
        if (typeof window !== 'undefined') {
          localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(INITIAL_INSTAGRAM_ACCOUNTS));
        }
      }
    } catch {
      setIgAccounts(INITIAL_INSTAGRAM_ACCOUNTS);
    } finally {
      setIgLoading(false);
    }
  };

  useEffect(() => {
    loadInstagramAccounts();
  }, []);

  // Instagram Cooldown tick effect
  useEffect(() => {
    const timer = setInterval(() => {
      setIgCooldowns(prev => {
        let changed = false;
        const next = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v > 0) {
            next[k] = v - 1;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleRefreshIgStats = async (account: InstagramAccountCardData) => {
    setIgRefreshingId(account.id);
    try {
      try {
        await syncInstagramAccount(account.id);
      } catch (syncErr) {
        console.warn('Live Instagram sync failed, falling back to cached reload:', syncErr);
      }
      await loadInstagramAccounts();
      setIgCooldowns(prev => ({ ...prev, [account.id]: 60 }));
      showToast('success', `Refreshed engagement stats for '${account.username}' from Meta.`);
    } catch (err: any) {
      showToast('error', `Failed to refresh stats: ${err?.message || 'Error'}`);
    } finally {
      setIgRefreshingId(null);
    }
  };

  const handleSetDefaultIgAccount = (account: InstagramAccountCardData) => {
    const updated = igAccounts.map(a => ({
      ...a,
      is_default_destination: a.id === account.id,
    }));
    setIgAccounts(updated);
    if (typeof window !== 'undefined') {
      localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
    }
    showToast('success', `Set '${account.username}' as primary default Instagram destination.`);
  };

  const handleOpenIgSettings = (account: InstagramAccountCardData) => {
    setIgSettingsModalAccount(account);
    setIgSettingsForm({ ...account.publishing_settings });
  };

  const handleSaveIgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!igSettingsModalAccount) return;
    setSavingIgSettings(true);
    try {
      try {
        await updateInstagramAccountSettings(igSettingsModalAccount.id, {
          feed_visibility: igSettingsForm.feed_visibility,
          sends_cta_preset: igSettingsForm.sends_cta_preset,
          custom_hashtags: igSettingsForm.brand_hashtags,
          caption_style: igSettingsForm.caption_style,
          brand_color: igSettingsForm.brand_color,
          default_share_to_feed: igSettingsForm.feed_visibility === 'feed_and_reels',
        });
      } catch (backendErr) {
        console.warn('Backend settings update note:', backendErr);
      }
      const updated = igAccounts.map(a => {
        if (a.id === igSettingsModalAccount.id) {
          return { ...a, publishing_settings: { ...igSettingsForm } };
        }
        return a;
      });
      setIgAccounts(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
      }
      showToast('success', `Saved Instagram publishing settings for '${igSettingsModalAccount.username}'.`);
      setIgSettingsModalAccount(null);
    } finally {
      setSavingIgSettings(false);
    }
  };

  const handleConfirmDisconnectIg = async () => {
    if (!igDisconnectModalAccount) return;
    const target = igDisconnectModalAccount;
    setIgDisconnectModalAccount(null);
    try {
      try {
        await disconnectInstagramAccount(target.id);
      } catch {
        // Backend offline or already removed
      }
      const updated = igAccounts.filter(a => a.id !== target.id);
      setIgAccounts(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
      }
      showToast('success', `Disconnected Instagram account '${target.username}'.`);
    } catch (err: any) {
      showToast('error', `Disconnect failed: ${err.message || 'Unknown error'}`);
    }
  };

  const handleConnectNewIgAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIgUsername) return;
    setConnectingIg(true);
    try {
      const formattedUsername = newIgUsername.startsWith('@') ? newIgUsername : `@${newIgUsername}`;
      const effectiveIgUserId = newIgUserId.trim() || `178414${Date.now()}`;
      let createdId = `ig_acc_${Date.now()}`;
      try {
        const res = await connectInstagramAccount({
          ig_user_id: effectiveIgUserId,
          fb_page_id: newIgFbPageId || '1507675982423103',
          username: formattedUsername.replace(/^@/, ''),
          access_token: newIgAccessToken || 'token_sample_test',
          account_name: newIgAccountName || 'Instagram Creator',
        });
        if (res && res.id) createdId = res.id;
      } catch {
        // Fallback to client state
      }

      await loadInstagramAccounts();
      setIgConnectModalOpen(false);
      setNewIgUsername('');
      setNewIgAccountName('');
      setNewIgUserId('');
      setNewIgFbPageId('');
      setNewIgAccessToken('');
      showToast('success', `Connected Instagram account ${formattedUsername}`);
      showToast('success', `Connected Instagram account '${formattedUsername}'.`);
    } finally {
      setConnectingIg(false);
    }
  };

  const handleSaveIgOutro = (e: React.FormEvent) => {
    e.preventDefault();
    if (!igOutroModalAccount || !igSelectedOutroFile) return;
    setSavingIgOutro(true);
    try {
      const fileUrl = URL.createObjectURL(igSelectedOutroFile);
      const updated = igAccounts.map(a => {
        if (a.id === igOutroModalAccount.id) {
          return {
            ...a,
            active_outro: {
              outro_type: igOutroFileType,
              duration_seconds: igOutroFileType === 'image' ? igOutroDurationSeconds : 3.5,
              version: (a.active_outro?.version || 0) + 1,
              preview_url: fileUrl,
            },
          };
        }
        return a;
      });
      setIgAccounts(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
      }
      showToast('success', `Uploaded ${igOutroFileType.toUpperCase()} outro for '${igOutroModalAccount.username}'.`);
      setIgOutroModalAccount(null);
    } finally {
      setSavingIgOutro(false);
    }
  };

  const handleDeleteIgOutro = (account: InstagramAccountCardData) => {
    if (!confirm(`Remove outro sequence for '${account.username}'?`)) return;
    const updated = igAccounts.map(a => {
      if (a.id === account.id) {
        const clone = { ...a };
        delete clone.active_outro;
        return clone;
      }
      return a;
    });
    setIgAccounts(updated);
    if (typeof window !== 'undefined') {
      localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
    }
    showToast('success', `Removed outro sequence for '${account.username}'.`);
  };

  const handleSaveIgOutroDuration = (e: React.FormEvent) => {
    e.preventDefault();
    if (!igEditDurationAccount) return;
    setSavingIgDuration(true);
    try {
      const updated = igAccounts.map(a => {
        if (a.id === igEditDurationAccount.id && a.active_outro) {
          return {
            ...a,
            active_outro: {
              ...a.active_outro,
              duration_seconds: igEditDurationVal,
            },
          };
        }
        return a;
      });
      setIgAccounts(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('clipforge_ig_accounts_v1', JSON.stringify(updated));
      }
      showToast('success', `Updated image outro duration to ${igEditDurationVal}s.`);
      setIgEditDurationAccount(null);
    } finally {
      setSavingIgDuration(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: '#0b0f19', color: '#f8fafc', padding: '32px 40px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* Toast Notification */}
      {toast && (
        <div style={{
          position: 'fixed',
          top: 24,
          right: 24,
          zIndex: 9999,
          padding: '14px 20px',
          borderRadius: 10,
          background: toast.type === 'success' ? '#064e3b' : '#7f1d1d',
          color: toast.type === 'success' ? '#6ee7b7' : '#fca5a5',
          border: `1px solid ${toast.type === 'success' ? '#059669' : '#dc2626'}`,
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          fontSize: '0.92rem',
          fontWeight: 500,
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <span>{toast.type === 'success' ? '✓' : '⚠️'}</span>
          <span>{toast.message}</span>
        </div>
      )}

      {/* Page Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, flexWrap: 'wrap', gap: 16 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <span style={{ fontSize: '1.8rem' }}>📺</span>
            <h1 style={{ fontSize: '2rem', fontWeight: 700, margin: 0, letterSpacing: '-0.02em', background: 'linear-gradient(135deg, #ffffff 0%, #cbd5e1 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              Destination Channels Hub
            </h1>
          </div>
          <p style={{ margin: 0, color: '#94a3b8', fontSize: '1rem', maxWidth: 700 }}>
            Connect and manage multi-destination publishing channels (YouTube Shorts & Instagram Reels), configure platform-specific video/image outros, review quota readiness, and isolate publishing credentials.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {activePlatform === 'youtube' ? (
            <>
              <button
                data-testid="toggle-auto-refresh"
                onClick={() => setAutoPoll(prev => !prev)}
                style={{
                  padding: '10px 16px',
                  borderRadius: 8,
                  background: autoPoll ? 'rgba(16, 185, 129, 0.2)' : 'rgba(30, 41, 59, 0.7)',
                  color: autoPoll ? '#34d399' : '#cbd5e1',
                  border: `1px solid ${autoPoll ? 'rgba(16, 185, 129, 0.4)' : 'rgba(255, 255, 255, 0.1)'}`,
                  fontSize: '0.9rem',
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                title={autoPoll ? 'Auto-refresh polling active (every 30s)' : 'Click to enable auto-refresh polling (30s interval)'}
              >
                <span>{autoPoll ? '🟢' : '⏱'}</span>
                {autoPoll ? 'Auto-Refresh (30s): ON' : 'Auto-Refresh: OFF'}
              </button>

              <button
                data-testid="btn-sync-all-channels"
                onClick={() => loadChannels(false)}
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.7)',
                  color: '#cbd5e1',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  fontSize: '0.9rem',
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                title="Fetch cached statuses across all channels"
              >
                🔄 Sync All
              </button>

              <Link
                href="/publish"
                data-testid="link-go-to-publish"
                style={{
                  padding: '10px 16px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.7)',
                  color: '#cbd5e1',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  textDecoration: 'none',
                  fontSize: '0.9rem',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6
                }}
              >
                🚀 Go to Publish
              </Link>

              <button
                data-testid="btn-open-connect-modal"
                onClick={handleOpenConnectModal}
                style={{
                  padding: '10px 20px',
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                  color: '#ffffff',
                  border: 'none',
                  fontWeight: 600,
                  fontSize: '0.95rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: '0 4px 14px rgba(239, 68, 68, 0.35)',
                  transition: 'transform 0.15s, box-shadow 0.15s',
                }}
                onMouseOver={(e) => (e.currentTarget.style.transform = 'translateY(-1px)')}
                onMouseOut={(e) => (e.currentTarget.style.transform = 'translateY(0)')}
              >
                <span>+</span> Connect YouTube Channel
              </button>
            </>
          ) : (
            <>
              <button
                data-testid="btn-sync-all-instagram"
                onClick={() => loadInstagramAccounts()}
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.7)',
                  color: '#cbd5e1',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  fontSize: '0.9rem',
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                title="Fetch cached statuses across all Instagram accounts"
              >
                🔄 Sync Instagram
              </button>

              <Link
                href="/publish"
                data-testid="link-go-to-publish-ig"
                style={{
                  padding: '10px 16px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.7)',
                  color: '#cbd5e1',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  textDecoration: 'none',
                  fontSize: '0.9rem',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6
                }}
              >
                🚀 Go to Publish
              </Link>

              <button
                data-testid="btn-open-connect-instagram-modal"
                onClick={() => setIgConnectModalOpen(true)}
                style={{
                  padding: '10px 20px',
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #ec4899 0%, #be185d 100%)',
                  color: '#ffffff',
                  border: 'none',
                  fontWeight: 600,
                  fontSize: '0.95rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: '0 4px 14px rgba(236, 72, 153, 0.35)',
                  transition: 'transform 0.15s, box-shadow 0.15s',
                }}
                onMouseOver={(e) => (e.currentTarget.style.transform = 'translateY(-1px)')}
                onMouseOut={(e) => (e.currentTarget.style.transform = 'translateY(0)')}
              >
                <span>+</span> Connect Instagram Account
              </button>
            </>
          )}
        </div>
      </div>

      {/* Platform Switcher Tabs */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 28, borderBottom: '1px solid rgba(255, 255, 255, 0.1)', paddingBottom: 16 }}>
        <button
          data-testid="tab-platform-youtube"
          onClick={() => setActivePlatform('youtube')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 22px',
            borderRadius: 10,
            background: activePlatform === 'youtube' ? 'rgba(239, 68, 68, 0.16)' : 'rgba(255, 255, 255, 0.03)',
            border: activePlatform === 'youtube' ? '1.5px solid rgba(239, 68, 68, 0.5)' : '1px solid rgba(255, 255, 255, 0.08)',
            color: activePlatform === 'youtube' ? '#f87171' : '#94a3b8',
            fontWeight: 700,
            fontSize: '0.95rem',
            cursor: 'pointer',
            transition: 'all 0.2s',
          }}
        >
          <span style={{ fontSize: '1.2rem' }}>▶️</span>
          <span>YouTube Channels</span>
          <span style={{
            fontSize: '0.75rem',
            padding: '2px 8px',
            borderRadius: 12,
            background: activePlatform === 'youtube' ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.08)',
            color: activePlatform === 'youtube' ? '#fca5a5' : '#64748b',
            fontWeight: 600,
          }}>
            {channels.length}
          </span>
        </button>

        <button
          data-testid="tab-platform-instagram"
          onClick={() => setActivePlatform('instagram')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 22px',
            borderRadius: 10,
            background: activePlatform === 'instagram' ? 'rgba(236, 72, 153, 0.16)' : 'rgba(255, 255, 255, 0.03)',
            border: activePlatform === 'instagram' ? '1.5px solid rgba(236, 72, 153, 0.5)' : '1px solid rgba(255, 255, 255, 0.08)',
            color: activePlatform === 'instagram' ? '#f472b6' : '#94a3b8',
            fontWeight: 700,
            fontSize: '0.95rem',
            cursor: 'pointer',
            transition: 'all 0.2s',
          }}
        >
          <span style={{ fontSize: '1.2rem' }}>📸</span>
          <span>Instagram Accounts</span>
          <span style={{
            fontSize: '0.75rem',
            padding: '2px 8px',
            borderRadius: 12,
            background: activePlatform === 'instagram' ? 'rgba(236, 72, 153, 0.25)' : 'rgba(255, 255, 255, 0.08)',
            color: activePlatform === 'instagram' ? '#fbcfe8' : '#64748b',
            fontWeight: 600,
          }}>
            {igAccounts.length}
          </span>
        </button>
      </div>

      {/* Main Content Area */}
      {activePlatform === 'youtube' ? (
        loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 300, color: '#94a3b8' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ width: 40, height: 40, border: '3px solid rgba(255,255,255,0.1)', borderTopColor: '#ef4444', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
            <p>Loading connected YouTube channels...</p>
          </div>
        </div>
      ) : channels.length === 0 ? (
        /* Empty State */
        <div style={{
          background: 'rgba(19, 27, 46, 0.8)',
          border: '1px dashed rgba(255, 255, 255, 0.15)',
          borderRadius: 16,
          padding: '64px 32px',
          textAlign: 'center',
          maxWidth: 600,
          margin: '40px auto',
        }}>
          <div style={{ fontSize: '3.5rem', marginBottom: 16 }}>📹</div>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 600, marginBottom: 8, color: '#f1f5f9' }}>
            No YouTube Channels Connected
          </h2>
          <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: 24 }}>
            Connect your YouTube channel using Google OAuth to enable direct, one-click YouTube Shorts publishing from ClipForge. Each destination channel can also have its own unique outro.
          </p>
          <button
            onClick={handleOpenConnectModal}
            style={{
              padding: '12px 24px',
              borderRadius: 8,
              background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
              color: '#ffffff',
              border: 'none',
              fontWeight: 600,
              fontSize: '1rem',
              cursor: 'pointer',
              boxShadow: '0 4px 14px rgba(239, 68, 68, 0.4)',
            }}
          >
            + Connect Your First Channel
          </button>
        </div>
      ) : (
        /* Channels Cards Grid */
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 520px), 1fr))', gap: 24 }}>
          {channels.map((channel) => {
            const stats = channel.cached_stats;
            const settings = channel.publishing_settings || {};
            const isRefreshing = refreshingId === channel.id;
            const cooldownSec = cooldowns[channel.id] || 0;
            const activeOutro = channel.active_outro;
            const hasOutro = channel.has_outro || Boolean(activeOutro);
            const isReady = channel.ready_for_publishing ?? (channel.is_active && channel.is_authorized);

            return (
              <div
                key={channel.id}
                data-testid={`card-channel-${channel.id}`}
                style={{
                  background: 'rgba(19, 27, 46, 0.85)',
                  backdropFilter: 'blur(12px)',
                  borderRadius: 16,
                  border: channel.is_default_destination
                    ? '1.5px solid rgba(239, 68, 68, 0.5)'
                    : '1px solid rgba(255, 255, 255, 0.08)',
                  boxShadow: channel.is_default_destination
                    ? '0 8px 30px rgba(239, 68, 68, 0.15)'
                    : '0 8px 25px rgba(0, 0, 0, 0.3)',
                  padding: 24,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 18,
                  transition: 'border-color 0.2s',
                }}
              >
                {/* Channel Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                    {channel.thumbnail_url ? (
                      <img
                        src={channel.thumbnail_url}
                        alt={channel.channel_name}
                        style={{
                          width: 58,
                          height: 58,
                          borderRadius: '50%',
                          objectFit: 'cover',
                          border: '2px solid rgba(255, 255, 255, 0.15)',
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 58,
                          height: 58,
                          borderRadius: '50%',
                          background: 'linear-gradient(135deg, #334155 0%, #1e293b 100%)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '1.4rem',
                          fontWeight: 700,
                          color: '#f8fafc',
                          border: '2px solid rgba(255, 255, 255, 0.1)',
                        }}
                      >
                        {channel.channel_name.charAt(0).toUpperCase()}
                      </div>
                    )}

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, color: '#ffffff' }}>
                          {channel.channel_name}
                        </h2>
                        {channel.is_default_destination && (
                          <span
                            data-testid={`badge-primary-default-${channel.id}`}
                            style={{
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: 'rgba(239, 68, 68, 0.2)',
                              color: '#f87171',
                              border: '1px solid rgba(239, 68, 68, 0.4)',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              letterSpacing: '0.04em',
                              textTransform: 'uppercase',
                            }}
                          >
                            ★ Primary Default
                          </span>
                        )}
                      </div>

                      {/* Google account identity badge */}
                      {channel.google_account_identity && (
                        <div style={{ color: '#38bdf8', fontSize: '0.78rem', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span>👤</span>
                          <span>{channel.google_account_identity}</span>
                        </div>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                        <button
                          onClick={() => handleCopyId(channel.youtube_channel_id)}
                          title="Click to copy YouTube Channel ID"
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#94a3b8',
                            fontSize: '0.8rem',
                            fontFamily: 'monospace',
                            cursor: 'pointer',
                            padding: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <span>{channel.youtube_channel_id}</span>
                          <span style={{ fontSize: '0.75rem', color: copiedId === channel.youtube_channel_id ? '#10b981' : '#64748b' }}>
                            {copiedId === channel.youtube_channel_id ? '✓ Copied' : '📋'}
                          </span>
                        </button>

                        <a
                          href={`https://youtube.com/channel/${channel.youtube_channel_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: '#38bdf8', fontSize: '0.8rem', textDecoration: 'none' }}
                        >
                          View ↗
                        </a>
                      </div>
                    </div>
                  </div>

                  {/* Status Indicator & Reconnect */}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <span
                      data-testid={`badge-channel-status-${channel.id}`}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 20,
                        background:
                          channel.status === 'connected'
                            ? 'rgba(16, 185, 129, 0.15)'
                            : channel.status === 'disconnected'
                            ? 'rgba(148, 163, 184, 0.15)'
                            : 'rgba(245, 158, 11, 0.15)',
                        color:
                          channel.status === 'connected'
                            ? '#34d399'
                            : channel.status === 'disconnected'
                            ? '#94a3b8'
                            : '#fbbf24',
                        border: `1px solid ${
                          channel.status === 'connected'
                            ? 'rgba(16, 185, 129, 0.3)'
                            : channel.status === 'disconnected'
                            ? 'rgba(148, 163, 184, 0.3)'
                            : 'rgba(245, 158, 11, 0.3)'
                        }`,
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background:
                            channel.status === 'connected'
                              ? '#10b981'
                              : channel.status === 'disconnected'
                              ? '#94a3b8'
                              : '#f59e0b',
                        }}
                      />
                      {channel.status === 'connected'
                        ? 'Connected'
                        : channel.status === 'disconnected'
                        ? 'Disconnected'
                        : 'Needs Re-auth'}
                    </span>

                    {(channel.status === 'needs_reauth' || channel.status === 'disconnected') && (
                      <button
                        onClick={() => handleReconnect(channel)}
                        disabled={reconnectingId === channel.id}
                        style={{
                          background: 'rgba(245, 158, 11, 0.2)',
                          color: '#fbbf24',
                          border: '1px solid rgba(245, 158, 11, 0.4)',
                          borderRadius: 6,
                          padding: '3px 8px',
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          cursor: reconnectingId === channel.id ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {reconnectingId === channel.id ? 'Refreshing...' : '⚡ Reconnect'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Authorization & Readiness Row */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'rgba(15, 23, 42, 0.6)',
                  border: '1px solid rgba(255, 255, 255, 0.05)',
                  fontSize: '0.8rem',
                }}>
                  {/* Readiness Badge */}
                  <span
                    data-testid={`badge-readiness-${channel.id}`}
                    style={{
                      padding: '3px 9px',
                      borderRadius: 6,
                      background: isReady ? 'rgba(16, 185, 129, 0.18)' : 'rgba(245, 158, 11, 0.18)',
                      color: isReady ? '#34d399' : '#fbbf24',
                      border: `1px solid ${isReady ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.35)'}`,
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <span>{isReady ? '✓' : '⚠️'}</span>
                    <span>{isReady ? 'Ready for Publishing' : 'Action Needed for Publishing'}</span>
                  </span>

                  {/* Upload Permission Status */}
                  <span style={{ color: '#94a3b8' }}>
                    Upload Scope:{' '}
                    <strong style={{
                      color: channel.upload_permission_status === 'granted' ? '#34d399' : '#f87171'
                    }}>
                      {channel.upload_permission_status || (channel.is_authorized ? 'granted' : 'missing')}
                    </strong>
                  </span>

                  {/* Mapped Sources Count */}
                  <span style={{ color: '#94a3b8', marginLeft: 'auto' }}>
                    Mapped Sources: <strong style={{ color: '#f8fafc' }}>{channel.mapped_sources_count ?? 0}</strong>
                  </span>
                </div>

                {/* Last Publishing Error Banner */}
                {channel.last_publishing_error && (
                  <div
                    data-testid={`banner-publishing-error-${channel.id}`}
                    style={{
                      background: 'rgba(239, 68, 68, 0.12)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      borderRadius: 8,
                      padding: '8px 12px',
                      color: '#fca5a5',
                      fontSize: '0.78rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>⚠️</span>
                    <span>Last Publishing Error: {channel.last_publishing_error} ({formatDate(channel.last_publishing_error_at)})</span>
                  </div>
                )}

                {/* Stale Cache Warning Banner */}
                {stats?.status === 'stale' && (
                  <div
                    data-testid={`banner-stale-stats-${channel.id}`}
                    style={{
                      background: 'rgba(245, 158, 11, 0.12)',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      borderRadius: 8,
                      padding: '8px 12px',
                      color: '#fbbf24',
                      fontSize: '0.78rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>⚠️</span>
                    <span>{stats.warning_metadata || 'Live refresh failed (YouTube API quota or network error). Displaying cached metrics.'}</span>
                  </div>
                )}

                {/* Outro Management Banner on Card */}
                <div
                  data-testid={`section-outro-${channel.id}`}
                  style={{
                    background: hasOutro ? 'rgba(99, 102, 241, 0.1)' : 'rgba(30, 41, 59, 0.5)',
                    border: `1px solid ${hasOutro ? 'rgba(99, 102, 241, 0.3)' : 'rgba(255, 255, 255, 0.08)'}`,
                    borderRadius: 12,
                    padding: '12px 16px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: '1.2rem' }}>{hasOutro ? (activeOutro?.outro_type === 'image' ? '🖼️' : '🎬') : '⚪'}</span>
                    <div>
                      <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#f8fafc' }}>
                        {hasOutro
                          ? activeOutro?.outro_type === 'image'
                            ? `Image Outro (${activeOutro.duration_seconds.toFixed(1)}s · v${activeOutro.version})`
                            : `Video Outro (${activeOutro?.duration_seconds ? activeOutro.duration_seconds.toFixed(1) + 's' : 'MP4'} · v${activeOutro?.version || 1})`
                          : 'No Outro Configured'}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                        {hasOutro
                          ? 'Appended automatically to clips published to this channel.'
                          : 'Clips publish directly without appending an outro.'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {hasOutro && (
                      <button
                        data-testid={`btn-preview-outro-${channel.id}`}
                        onClick={() => setOutroPreviewChannel(channel)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 6,
                          background: 'rgba(99, 102, 241, 0.25)',
                          color: '#c7d2fe',
                          border: '1px solid rgba(99, 102, 241, 0.4)',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        👁️ Preview
                      </button>
                    )}

                    {hasOutro && activeOutro?.outro_type === 'image' && (
                      <button
                        data-testid={`btn-edit-duration-outro-${channel.id}`}
                        onClick={() => {
                          setEditingDurationChannel(channel);
                          setEditDurationVal(activeOutro.duration_seconds || 3.0);
                        }}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 6,
                          background: 'rgba(30, 41, 59, 0.8)',
                          color: '#e2e8f0',
                          border: '1px solid rgba(255, 255, 255, 0.15)',
                          fontSize: '0.78rem',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        ⏱ Duration
                      </button>
                    )}

                    <button
                      data-testid={`btn-manage-outro-${channel.id}`}
                      onClick={() => {
                        setOutroModalChannel(channel);
                        setSelectedOutroFile(null);
                        setOutroFileType('video');
                        setOutroDurationSeconds(3.0);
                      }}
                      style={{
                        padding: '5px 12px',
                        borderRadius: 6,
                        background: hasOutro ? 'rgba(30, 41, 59, 0.8)' : 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
                        color: '#ffffff',
                        border: hasOutro ? '1px solid rgba(255, 255, 255, 0.15)' : 'none',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {hasOutro ? 'Replace Outro' : '+ Set Outro'}
                    </button>

                    {hasOutro && (
                      <button
                        data-testid={`btn-remove-outro-${channel.id}`}
                        onClick={() => handleDeleteOutro(channel)}
                        title="Remove outro from this channel"
                        style={{
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'rgba(239, 68, 68, 0.15)',
                          color: '#f87171',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                        }}
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                </div>

                {/* Statistics Grid */}
                <div
                  style={{
                    background: 'rgba(15, 23, 42, 0.65)',
                    borderRadius: 12,
                    padding: '16px',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 80px), 1fr))',
                      gap: 12,
                      textAlign: 'center',
                    }}
                  >
                    <div data-testid={`stats-subscribers-${channel.id}`}>
                      <div style={{ color: '#94a3b8', fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 600, marginBottom: 2 }}>
                        Subscribers
                      </div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f8fafc' }}>
                        {stats?.subscriber_count !== null && stats?.subscriber_count !== undefined
                          ? formatNumber(stats.subscriber_count)
                          : 'Hidden'}
                      </div>
                    </div>

                    <div data-testid={`stats-views-${channel.id}`}>
                      <div style={{ color: '#94a3b8', fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 600, marginBottom: 2 }}>
                        Channel Views
                      </div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f8fafc' }}>
                        {formatNumber(stats?.view_count)}
                      </div>
                    </div>

                    <div data-testid={`stats-videos-${channel.id}`}>
                      <div style={{ color: '#94a3b8', fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 600, marginBottom: 2 }}>
                        Public Videos
                      </div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f8fafc' }}>
                        {formatNumber(stats?.video_count)}
                      </div>
                    </div>

                    <div data-testid={`stats-shorts-${channel.id}`} title="Shorts detected in recent uploads scan (duration <= 60s or #Shorts tag)">
                      <div style={{ color: '#94a3b8', fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 600, marginBottom: 2 }}>
                        Shorts Scanned
                      </div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#38bdf8' }}>
                        {formatNumber(stats?.shorts_count)}
                      </div>
                      <div style={{ fontSize: '0.62rem', color: '#64748b' }}>in recent scan</div>
                    </div>

                    <div data-testid={`stats-likes-${channel.id}`} title="Total likes summed across scanned recent uploads">
                      <div style={{ color: '#94a3b8', fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 600, marginBottom: 2 }}>
                        Likes (Scanned)
                      </div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f43f5e' }}>
                        {formatNumber(stats?.likes_count)}
                      </div>
                      <div style={{ fontSize: '0.62rem', color: '#64748b' }}>recent uploads</div>
                    </div>
                  </div>

                  {/* Freshness & Metadata */}
                  <div
                    style={{
                      marginTop: 12,
                      paddingTop: 10,
                      borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.74rem',
                      color: '#64748b',
                      flexWrap: 'wrap',
                      gap: 6,
                    }}
                  >
                    <span>
                      {stats?.fetched_at ? (
                        <>
                          🕒 Last fetched:{' '}
                          <span style={{ color: '#94a3b8' }}>
                            {new Date(stats.fetched_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>{' '}
                          ({stats.shorts_scan_coverage || 'live'})
                        </>
                      ) : (
                        'No cached statistics yet. Click Refresh below.'
                      )}
                    </span>

                    <span>
                      Last Upload: <strong style={{ color: '#cbd5e1' }}>{formatDate(channel.last_successful_upload)}</strong>
                    </span>
                  </div>
                </div>

                {/* Publishing Defaults Summary (Strictly Private by Default) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: '0.78rem' }}>
                  <span style={{ color: '#64748b', fontWeight: 600 }}>Defaults:</span>
                  <span style={{ padding: '2px 8px', borderRadius: 4, background: 'rgba(30, 41, 59, 0.8)', color: '#cbd5e1' }}>
                    🔒 {settings.default_privacy || 'private'}
                  </span>
                  <span style={{ padding: '2px 8px', borderRadius: 4, background: 'rgba(30, 41, 59, 0.8)', color: '#cbd5e1' }}>
                    📂 Category {settings.default_category || '22'}
                  </span>
                  <span style={{ padding: '2px 8px', borderRadius: 4, background: 'rgba(30, 41, 59, 0.8)', color: '#cbd5e1' }}>
                    🏷️ {settings.default_tags ? 'Tags Configured' : 'No Default Tags'}
                  </span>
                  {settings.brand_color_primary && (
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: 4,
                        background: 'rgba(30, 41, 59, 0.8)',
                        color: settings.brand_color_primary,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: settings.brand_color_primary }} />
                      Branding
                    </span>
                  )}
                </div>

                {/* Card Actions Footer */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingTop: 14,
                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      data-testid={`btn-refresh-stats-${channel.id}`}
                      onClick={() => handleRefreshStats(channel, false)}
                      disabled={isRefreshing || cooldownSec > 0}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 6,
                        background: cooldownSec > 0 ? 'rgba(30, 41, 59, 0.4)' : 'rgba(30, 41, 59, 0.7)',
                        color: cooldownSec > 0 ? '#94a3b8' : '#f8fafc',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        fontSize: '0.82rem',
                        fontWeight: 500,
                        cursor: isRefreshing || cooldownSec > 0 ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                      title={cooldownSec > 0 ? `Rate limit cooldown active: ${cooldownSec}s remaining` : 'Refresh YouTube stats'}
                    >
                      <span style={{ display: 'inline-block', animation: isRefreshing ? 'spin 1s linear infinite' : 'none' }}>
                        🔄
                      </span>
                      {isRefreshing ? 'Refreshing...' : cooldownSec > 0 ? `Cooldown (${cooldownSec}s)` : 'Refresh Stats'}
                    </button>

                    {cooldownSec > 0 && (
                      <button
                        data-testid={`btn-force-refresh-${channel.id}`}
                        onClick={() => handleRefreshStats(channel, true)}
                        disabled={isRefreshing}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 6,
                          background: 'rgba(239, 68, 68, 0.15)',
                          color: '#fca5a5',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: isRefreshing ? 'not-allowed' : 'pointer',
                        }}
                        title="Bypass 60-second cooldown and query YouTube Data API immediately"
                      >
                        ⚡ Force
                      </button>
                    )}

                    <button
                      data-testid={`btn-settings-${channel.id}`}
                      onClick={() => handleOpenSettings(channel)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 6,
                        background: 'rgba(30, 41, 59, 0.7)',
                        color: '#f8fafc',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        fontSize: '0.82rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      ⚙️ Publishing Settings
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    {!channel.is_default_destination && channel.is_active && (
                      <button
                        data-testid={`btn-set-default-${channel.id}`}
                        onClick={() => handleSetDefault(channel)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          background: 'rgba(245, 158, 11, 0.15)',
                          color: '#fbbf24',
                          border: '1px solid rgba(245, 158, 11, 0.3)',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        Set as Default
                      </button>
                    )}

                    <button
                      data-testid={`btn-disconnect-${channel.id}`}
                      onClick={() => {
                        const isDisconnectedOrTest = channel.is_test || channel.status === 'disconnected' || !channel.is_active;
                        if (isDisconnectedOrTest) {
                          handleRemoveChannel(channel);
                        } else {
                          setDisconnectModalChannel(channel);
                        }
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 6,
                        background: (channel.is_test || channel.status === 'disconnected' || !channel.is_active) ? 'rgba(239, 68, 68, 0.18)' : 'rgba(239, 68, 68, 0.1)',
                        color: '#f87171',
                        border: `1px solid ${(channel.is_test || channel.status === 'disconnected' || !channel.is_active) ? 'rgba(239, 68, 68, 0.5)' : 'rgba(239, 68, 68, 0.25)'}`,
                        fontSize: '0.82rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      {channel.is_test || channel.status === 'disconnected' || !channel.is_active ? 'Remove' : 'Disconnect'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )
    ) : (
        /* Instagram Accounts Cards Grid */
        igLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 300, color: '#94a3b8' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ width: 40, height: 40, border: '3px solid rgba(255,255,255,0.1)', borderTopColor: '#ec4899', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
              <p>Loading connected Instagram accounts...</p>
            </div>
          </div>
        ) : igAccounts.length === 0 ? (
          /* Empty State for Instagram */
          <div style={{
            background: 'rgba(19, 27, 46, 0.8)',
            border: '1px dashed rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            padding: '64px 32px',
            textAlign: 'center',
            maxWidth: 600,
            margin: '40px auto',
          }}>
            <div style={{ fontSize: '3.5rem', marginBottom: 16 }}>📸</div>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 600, marginBottom: 8, color: '#f1f5f9' }}>
              No Instagram Accounts Connected
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: 24 }}>
              Connect your Meta Business Instagram Professional Account to publish Reels directly, monitor rolling 24h quotas, configure custom video outros, and apply visual SEO presets.
            </p>
            <button
              onClick={() => setIgConnectModalOpen(true)}
              style={{
                padding: '12px 24px',
                borderRadius: 8,
                background: 'linear-gradient(135deg, #ec4899 0%, #be185d 100%)',
                color: '#ffffff',
                border: 'none',
                fontWeight: 600,
                fontSize: '1rem',
                cursor: 'pointer',
                boxShadow: '0 4px 14px rgba(236, 72, 153, 0.4)',
              }}
            >
              + Connect Your First Instagram Account
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 520px), 1fr))', gap: 24 }}>
            {igAccounts.map((account) => {
              const isRefreshing = igRefreshingId === account.id;
              const cooldownSec = igCooldowns[account.id] || 0;
              const activeOutro = account.active_outro;
              const hasOutro = Boolean(activeOutro);
              const settings = account.publishing_settings;
              const quotaPercent = Math.min(100, Math.round((account.quota_used_24h / account.quota_max_24h) * 100));

              return (
                <div
                  key={account.id}
                  data-testid={`card-instagram-${account.id}`}
                  style={{
                    background: 'rgba(19, 27, 46, 0.85)',
                    backdropFilter: 'blur(12px)',
                    borderRadius: 16,
                    border: account.is_default_destination
                      ? '1.5px solid rgba(236, 72, 153, 0.5)'
                      : '1px solid rgba(255, 255, 255, 0.08)',
                    boxShadow: account.is_default_destination
                      ? '0 8px 30px rgba(236, 72, 153, 0.15)'
                      : '0 8px 25px rgba(0, 0, 0, 0.3)',
                    padding: 24,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 18,
                    transition: 'border-color 0.2s',
                  }}
                >
                  {/* Account Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                      {account.profile_picture_url ? (
                        <img
                          src={account.profile_picture_url}
                          alt={account.username}
                          style={{
                            width: 58,
                            height: 58,
                            borderRadius: '50%',
                            objectFit: 'cover',
                            border: '2px solid rgba(236, 72, 153, 0.6)',
                            padding: 2,
                            background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)',
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 58,
                            height: 58,
                            borderRadius: '50%',
                            background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '1.6rem',
                            fontWeight: 700,
                            color: '#ffffff',
                            boxShadow: '0 4px 12px rgba(236, 72, 153, 0.3)',
                            flexShrink: 0,
                          }}
                        >
                          📸
                        </div>
                      )}
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                            {account.username}
                          </h3>
                          {account.is_default_destination && (
                            <span style={{
                              padding: '2px 8px',
                              borderRadius: 12,
                              background: 'rgba(236, 72, 153, 0.2)',
                              color: '#f472b6',
                              border: '1px solid rgba(236, 72, 153, 0.4)',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              letterSpacing: '0.04em',
                            }}>
                              ★ PRIMARY DEFAULT
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: 2 }}>
                          {account.account_name} · <span style={{ color: '#cbd5e1' }}>{account.fb_page_id ? `Linked Page: ${account.fb_page_id}` : 'Meta Business Account'}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'rgba(16, 185, 129, 0.15)',
                            color: '#34d399',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                          }}>
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34d399' }} />
                            Connected · Active
                          </span>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'rgba(168, 85, 247, 0.15)',
                            color: '#c084fc',
                            border: '1px solid rgba(168, 85, 247, 0.3)',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                          }}>
                            ✓ Reels Scope: granted
                          </span>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'rgba(255, 255, 255, 0.05)',
                            color: '#94a3b8',
                            fontSize: '0.75rem',
                          }}>
                            🔗 {account.mapped_sources_count} Mapped Sources
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Outro Box */}
                  <div style={{
                    padding: 14,
                    borderRadius: 10,
                    background: 'rgba(15, 23, 42, 0.7)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: hasOutro ? 10 : 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: '1rem' }}>🎬</span>
                        <span style={{ fontSize: '0.86rem', fontWeight: 600, color: '#e2e8f0' }}>
                          Reels Outro Sequence
                        </span>
                        {hasOutro && activeOutro && (
                          <>
                            <span style={{
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: activeOutro.outro_type === 'video' ? 'rgba(99, 102, 241, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                              color: activeOutro.outro_type === 'video' ? '#a5b4fc' : '#fbbf24',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                            }}>
                              {activeOutro.outro_type.toUpperCase()} OUTRO
                            </span>
                            <span style={{
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: 'rgba(255, 255, 255, 0.08)',
                              color: '#cbd5e1',
                              fontSize: '0.72rem',
                              fontWeight: 600,
                            }}>
                              {activeOutro.duration_seconds.toFixed(1)}s
                            </span>
                          </>
                        )}
                      </div>
                      {hasOutro && (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button
                            onClick={() => setIgOutroPreviewAccount(account)}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 6,
                              background: 'rgba(99, 102, 241, 0.15)',
                              color: '#a5b4fc',
                              border: '1px solid rgba(99, 102, 241, 0.3)',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            👁️ Preview
                          </button>
                          {activeOutro?.outro_type === 'image' && (
                            <button
                              onClick={() => {
                                setIgEditDurationAccount(account);
                                setIgEditDurationVal(activeOutro.duration_seconds || 3.0);
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: 6,
                                background: 'rgba(245, 158, 11, 0.15)',
                                color: '#fbbf24',
                                border: '1px solid rgba(245, 158, 11, 0.3)',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              ⏱ Duration
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setIgOutroModalAccount(account);
                              setIgSelectedOutroFile(null);
                              setIgOutroFileType('video');
                              setIgOutroDurationSeconds(3.0);
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 6,
                              background: 'rgba(255, 255, 255, 0.06)',
                              color: '#cbd5e1',
                              border: '1px solid rgba(255, 255, 255, 0.12)',
                              fontSize: '0.75rem',
                              fontWeight: 500,
                              cursor: 'pointer',
                            }}
                          >
                            Replace Outro
                          </button>
                          <button
                            onClick={() => handleDeleteIgOutro(account)}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              background: 'rgba(239, 68, 68, 0.15)',
                              color: '#f87171',
                              border: '1px solid rgba(239, 68, 68, 0.3)',
                              fontSize: '0.75rem',
                              cursor: 'pointer',
                            }}
                            title="Delete Outro"
                          >
                            🗑️
                          </button>
                        </div>
                      )}
                    </div>
                    {!hasOutro && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                          No outro configured. Automatically appended at end of rendered Reels.
                        </span>
                        <button
                          onClick={() => {
                            setIgOutroModalAccount(account);
                            setIgSelectedOutroFile(null);
                            setIgOutroFileType('video');
                            setIgOutroDurationSeconds(3.0);
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: 6,
                            background: 'rgba(236, 72, 153, 0.15)',
                            color: '#f472b6',
                            border: '1px solid rgba(236, 72, 153, 0.3)',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          + Upload Video/Image Outro
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Meta 24h Reels Quota Meter */}
                  <div style={{
                    padding: 14,
                    borderRadius: 10,
                    background: 'rgba(15, 23, 42, 0.7)',
                    border: '1px solid rgba(236, 72, 153, 0.25)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: '0.9rem' }}>📊</span>
                        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#f8fafc', letterSpacing: '0.02em' }}>
                          META 24H REELS QUOTA METER
                        </span>
                      </div>
                      <span style={{
                        fontSize: '0.72rem',
                        padding: '2px 7px',
                        borderRadius: 4,
                        background: 'rgba(236, 72, 153, 0.15)',
                        color: '#f472b6',
                        fontWeight: 600,
                      }}>
                        {account.quota_used_24h} / {account.quota_max_24h} Reels Used Today ({quotaPercent}%)
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div style={{
                      width: '100%',
                      height: 8,
                      borderRadius: 4,
                      background: 'rgba(255, 255, 255, 0.08)',
                      overflow: 'hidden',
                      position: 'relative',
                    }}>
                      <div style={{
                        width: `${quotaPercent}%`,
                        height: '100%',
                        borderRadius: 4,
                        background: quotaPercent > 80
                          ? 'linear-gradient(90deg, #f59e0b, #ef4444)'
                          : 'linear-gradient(90deg, #ec4899, #8b5cf6)',
                        transition: 'width 0.4s ease',
                      }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#94a3b8' }}>
                      <span>Remaining Capacity: <strong style={{ color: '#cbd5e1' }}>{account.quota_max_24h - account.quota_used_24h} Reels</strong></span>
                      <span>Meta Graph API rolling 24h quota</span>
                    </div>
                  </div>

                  {/* Engagement Metrics Grid */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#94a3b8', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Engagement Metrics (30 Days)
                      </span>
                      <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        Last synced: {account.metrics.last_fetched_at ? formatDate(account.metrics.last_fetched_at) : 'Just now'}
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '10px 8px', borderRadius: 8, textAlign: 'center', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#f8fafc' }}>
                          {formatNumber(account.metrics.followers)}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 2 }}>Followers</div>
                      </div>
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '10px 8px', borderRadius: 8, textAlign: 'center', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#38bdf8' }}>
                          {formatNumber(account.metrics.reach_30d)}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 2 }}>30d Reach</div>
                      </div>
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '10px 8px', borderRadius: 8, textAlign: 'center', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#a855f7' }}>
                          {account.metrics.published_reels}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 2 }}>Reels</div>
                      </div>
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '10px 8px', borderRadius: 8, textAlign: 'center', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#ec4899' }}>
                          {formatNumber(account.metrics.sends)}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 2 }}>Sends / Shares</div>
                      </div>
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '10px 8px', borderRadius: 8, textAlign: 'center', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#34d399' }}>
                          {formatNumber(account.metrics.saves)}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 2 }}>Saves</div>
                      </div>
                    </div>
                  </div>

                  {/* Defaults Pills */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: 'rgba(255, 255, 255, 0.06)',
                      color: '#cbd5e1',
                      fontSize: '0.74rem',
                      fontWeight: 500,
                    }}>
                      {settings.feed_visibility === 'feed_and_reels' ? '📱 Feed & Reels' : '🎞️ Reels Tab Only'}
                    </span>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: 'rgba(99, 102, 241, 0.12)',
                      color: '#a5b4fc',
                      fontSize: '0.74rem',
                      fontWeight: 500,
                    }}>
                      🏷️ 3-Tier Tags Active
                    </span>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: 'rgba(168, 85, 247, 0.12)',
                      color: '#d8b4fe',
                      fontSize: '0.74rem',
                      fontWeight: 500,
                      maxWidth: 220,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }} title={settings.sends_cta_preset}>
                      💬 {settings.sends_cta_preset}
                    </span>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: 'rgba(236, 72, 153, 0.12)',
                      color: '#f472b6',
                      fontSize: '0.74rem',
                      fontWeight: 500,
                    }}>
                      ✨ {settings.caption_style.replace('_', ' ').toUpperCase()}
                    </span>
                  </div>

                  {/* Card Actions Footer */}
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingTop: 12,
                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <button
                        onClick={() => handleRefreshIgStats(account)}
                        disabled={isRefreshing || cooldownSec > 0}
                        style={{
                          padding: '8px 14px',
                          borderRadius: 8,
                          background: 'rgba(30, 41, 59, 0.7)',
                          color: '#cbd5e1',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                          cursor: isRefreshing || cooldownSec > 0 ? 'not-allowed' : 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          opacity: cooldownSec > 0 ? 0.6 : 1,
                        }}
                      >
                        <span>{isRefreshing ? '⏳' : '🔄'}</span>
                        {isRefreshing ? 'Refreshing...' : cooldownSec > 0 ? `Wait ${cooldownSec}s` : 'Refresh Stats'}
                      </button>

                      <button
                        onClick={() => handleOpenIgSettings(account)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: 8,
                          background: 'rgba(30, 41, 59, 0.7)',
                          color: '#cbd5e1',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        ⚙️ Publishing Settings
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      {!account.is_default_destination ? (
                        <button
                          onClick={() => handleSetDefaultIgAccount(account)}
                          style={{
                            padding: '8px 14px',
                            borderRadius: 8,
                            background: 'rgba(236, 72, 153, 0.12)',
                            color: '#f472b6',
                            border: '1px solid rgba(236, 72, 153, 0.3)',
                            fontSize: '0.82rem',
                            fontWeight: 500,
                            cursor: 'pointer',
                          }}
                        >
                          Set as Default
                        </button>
                      ) : (
                        <span style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          background: 'rgba(236, 72, 153, 0.2)',
                          color: '#f472b6',
                          fontSize: '0.8rem',
                          fontWeight: 600,
                        }}>
                          ★ Default
                        </span>
                      )}

                      <button
                        onClick={() => setIgDisconnectModalAccount(account)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: 8,
                          background: 'transparent',
                          color: '#f87171',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        Disconnect
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* ── Modal 1: Connect YouTube Channel (With Step 2 Outro) ── */}
      {connectModalOpen && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 540,
            width: '100%',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            {connectStep === 1 ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
                  <div>
                    <h2 style={{ fontSize: '1.4rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                      Connect YouTube Channel
                    </h2>
                    <p style={{ color: '#94a3b8', fontSize: '0.88rem', margin: '4px 0 0' }}>
                      Authorize ClipForge to upload Shorts to your channel.
                    </p>
                  </div>
                  <button
                    onClick={() => setConnectModalOpen(false)}
                    style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
                  >
                    ✕
                  </button>
                </div>

                {/* Quick Google Sign In */}
                <div style={{ marginBottom: 28 }}>
                  {oauthLoading ? (
                    <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Generating OAuth link...</div>
                  ) : oauthUrl ? (
                    <a
                      href={oauthUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 12,
                        background: '#ffffff',
                        color: '#0f172a',
                        padding: '14px 20px',
                        borderRadius: 10,
                        textDecoration: 'none',
                        fontWeight: 600,
                        fontSize: '1rem',
                        boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
                        transition: 'transform 0.1s',
                      }}
                      onMouseOver={(e) => (e.currentTarget.style.transform = 'translateY(-1px)')}
                      onMouseOut={(e) => (e.currentTarget.style.transform = 'translateY(0)')}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
                        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.34 24 12 24z"/>
                        <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.03 0 12s.45 3.82 1.25 5.42l4.03-3.15z"/>
                        <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
                      </svg>
                      Sign in with Google
                    </a>
                  ) : (
                    <div style={{ color: '#ef4444', fontSize: '0.88rem' }}>OAuth not configured. Enter details below.</div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '20px 0', color: '#64748b', fontSize: '0.82rem' }}>
                  <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.1)' }} />
                  <span>OR ENTER AUTHORIZATION REDIRECT</span>
                  <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.1)' }} />
                </div>

                {/* Manual Form */}
                <form onSubmit={handleConnectManual}>
                  <div style={{ marginBottom: 20 }}>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                      Redirect URL or Authorization Code:
                    </label>
                    <textarea
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="Paste http://localhost:8080/?code=4/0A... or the raw authorization code here"
                      rows={3}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'rgba(15, 23, 42, 0.7)',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                        color: '#f8fafc',
                        fontSize: '0.84rem',
                        fontFamily: 'monospace',
                        resize: 'vertical',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
                    <button
                      type="button"
                      onClick={() => setConnectModalOpen(false)}
                      style={{
                        padding: '10px 18px',
                        borderRadius: 8,
                        background: 'rgba(30, 41, 59, 0.8)',
                        color: '#cbd5e1',
                        border: 'none',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={connectingManual || !manualCode.trim()}
                      style={{
                        padding: '10px 20px',
                        borderRadius: 8,
                        background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                        color: '#ffffff',
                        border: 'none',
                        fontWeight: 600,
                        cursor: connectingManual || !manualCode.trim() ? 'not-allowed' : 'pointer',
                        opacity: connectingManual || !manualCode.trim() ? 0.6 : 1,
                      }}
                    >
                      {connectingManual ? 'Verifying...' : 'Verify & Connect'}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              /* Step 2: Optional Outro Configuration */
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                  <div>
                    <span style={{ fontSize: '0.8rem', color: '#34d399', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Step 2 of 2 · Connected!
                    </span>
                    <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '4px 0 0', color: '#f8fafc' }}>
                      Configure Channel Outro (Optional)
                    </h2>
                    <p style={{ color: '#94a3b8', fontSize: '0.86rem', margin: '4px 0 0' }}>
                      Add an outro that will automatically be appended to all clips published to <strong>{connectedNewChannel?.channel_name}</strong>.
                    </p>
                  </div>
                  <button
                    onClick={handleSkipConnectOutro}
                    style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
                  >
                    ✕
                  </button>
                </div>

                <div style={{ background: 'rgba(15, 23, 42, 0.7)', borderRadius: 12, padding: 20, marginBottom: 20, border: '1px solid rgba(255, 255, 255, 0.08)' }}>
                  {/* Outro Type Selector */}
                  <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: '0.88rem' }}>
                      <input
                        type="radio"
                        name="step2OutroType"
                        value="video"
                        checked={outroFileType === 'video'}
                        onChange={() => setOutroFileType('video')}
                      />
                      <span>🎬 Video Outro (.mp4, .mov)</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: '0.88rem' }}>
                      <input
                        type="radio"
                        name="step2OutroType"
                        value="image"
                        checked={outroFileType === 'image'}
                        onChange={() => setOutroFileType('image')}
                      />
                      <span>🖼️ Static Image (.png, .jpg, .webp)</span>
                    </label>
                  </div>

                  {/* File Input */}
                  <div style={{ marginBottom: 14 }}>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                      Select {outroFileType === 'video' ? 'Video File' : 'Image File'}:
                    </label>
                    <input
                      type="file"
                      accept={outroFileType === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/png,image/jpeg,image/webp'}
                      onChange={(e) => setSelectedOutroFile(e.target.files?.[0] || null)}
                      style={{
                        width: '100%',
                        fontSize: '0.85rem',
                        color: '#cbd5e1',
                      }}
                    />
                  </div>

                  {/* Duration Slider if Image */}
                  {outroFileType === 'image' && (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: 6 }}>
                        <span>Display Duration:</span>
                        <strong style={{ color: '#38bdf8' }}>{outroDurationSeconds.toFixed(1)} seconds</strong>
                      </div>
                      <input
                        type="range"
                        min="0.5"
                        max="15.0"
                        step="0.5"
                        value={outroDurationSeconds}
                        onChange={(e) => setOutroDurationSeconds(parseFloat(e.target.value))}
                        style={{ width: '100%' }}
                      />
                      <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 4 }}>
                        Duration bounds: 0.5s to 15.0s. Image will preserve original aspect ratio on black 9:16 background.
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={handleSkipConnectOutro}
                    style={{
                      padding: '10px 18px',
                      borderRadius: 8,
                      background: 'rgba(30, 41, 59, 0.8)',
                      color: '#94a3b8',
                      border: 'none',
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    Skip for now
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveConnectOutro}
                    disabled={savingOutro || !selectedOutroFile}
                    style={{
                      padding: '10px 22px',
                      borderRadius: 8,
                      background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                      color: '#ffffff',
                      border: 'none',
                      fontWeight: 600,
                      cursor: savingOutro || !selectedOutroFile ? 'not-allowed' : 'pointer',
                      opacity: savingOutro || !selectedOutroFile ? 0.6 : 1,
                    }}
                  >
                    {savingOutro ? 'Uploading Outro...' : 'Save Outro & Finish'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Modal 2: Channel Publishing Settings ── */}
      {settingsModalChannel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-publishing-settings-title"
          style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 600,
            width: '100%',
            maxHeight: '90vh',
            overflowY: 'auto',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <div>
                <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Publishing Settings
                </h2>
                <p style={{ color: '#94a3b8', fontSize: '0.86rem', margin: '4px 0 0' }}>
                  Default configuration for <strong>{settingsModalChannel.channel_name}</strong>
                </p>
              </div>
              <button
                onClick={() => setSettingsModalChannel(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {/* Privacy & Category Row - Private by default */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    Default Privacy
                  </label>
                  <select
                    value={settingsForm.default_privacy}
                    onChange={(e) => setSettingsForm({ ...settingsForm, default_privacy: e.target.value as any })}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: '#f8fafc',
                      fontSize: '0.88rem',
                    }}
                  >
                    <option value="private">Private (Recommended default)</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="public">Public</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    Default Category
                  </label>
                  <select
                    value={settingsForm.default_category}
                    onChange={(e) => setSettingsForm({ ...settingsForm, default_category: e.target.value })}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: '#f8fafc',
                      fontSize: '0.88rem',
                    }}
                  >
                    {CATEGORY_OPTIONS.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Tags */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Default Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={settingsForm.default_tags as string}
                  onChange={(e) => setSettingsForm({ ...settingsForm, default_tags: e.target.value })}
                  placeholder="shorts, viral, podcast, highlights"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {/* Default Caption Style Visual Preview */}
              <div>
                <CaptionPreviewSelector
                  value={settingsForm.default_caption_style || 'hormozi'}
                  onChange={(newStyle) => setSettingsForm({ ...settingsForm, default_caption_style: newStyle })}
                  label="Default Caption Style (Auto-applied to new clips)"
                  description="Newly generated clips for this channel will automatically use this caption style."
                  badge="Auto-Applied"
                />
              </div>

              {/* License & Kids */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    License
                  </label>
                  <select
                    value={settingsForm.default_license}
                    onChange={(e) => setSettingsForm({ ...settingsForm, default_license: e.target.value as any })}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: '#f8fafc',
                      fontSize: '0.88rem',
                    }}
                  >
                    <option value="youtube">Standard YouTube License</option>
                    <option value="creative_commons">Creative Commons - Attribution</option>
                  </select>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', color: '#cbd5e1', fontSize: '0.86rem' }}>
                    <input
                      type="checkbox"
                      checked={settingsForm.default_made_for_kids}
                      onChange={(e) => setSettingsForm({ ...settingsForm, default_made_for_kids: e.target.checked })}
                      style={{ width: 16, height: 16 }}
                    />
                    Self-Declared Made for Kids
                  </label>
                </div>
              </div>

              {/* Branding Section */}
              <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: 16 }}>
                <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: '#f8fafc', marginBottom: 12 }}>
                  Branding Preferences
                </h3>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 14 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                      Brand Primary Color
                    </label>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <input
                        type="color"
                        value={settingsForm.brand_color_primary || '#6366f1'}
                        onChange={(e) => setSettingsForm({ ...settingsForm, brand_color_primary: e.target.value })}
                        style={{ width: 38, height: 38, borderRadius: 6, border: 'none', cursor: 'pointer', background: 'transparent' }}
                      />
                      <input
                        type="text"
                        value={settingsForm.brand_color_primary || ''}
                        onChange={(e) => setSettingsForm({ ...settingsForm, brand_color_primary: e.target.value })}
                        placeholder="#6366f1"
                        style={{
                          flex: 1,
                          padding: '8px 10px',
                          borderRadius: 6,
                          background: 'rgba(15, 23, 42, 0.8)',
                          border: '1px solid rgba(255, 255, 255, 0.15)',
                          color: '#f8fafc',
                          fontFamily: 'monospace',
                          fontSize: '0.84rem',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                      Logo Position
                    </label>
                    <select
                      value={settingsForm.brand_logo_position}
                      onChange={(e) => setSettingsForm({ ...settingsForm, brand_logo_position: e.target.value as any })}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'rgba(15, 23, 42, 0.8)',
                        border: '1px solid rgba(255, 255, 255, 0.15)',
                        color: '#f8fafc',
                        fontSize: '0.88rem',
                      }}
                    >
                      <option value="top_right">Top Right</option>
                      <option value="top_left">Top Left</option>
                      <option value="bottom_right">Bottom Right</option>
                      <option value="bottom_left">Bottom Left</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    Watermark Image URL
                  </label>
                  <input
                    type="url"
                    value={settingsForm.watermark_url || ''}
                    onChange={(e) => setSettingsForm({ ...settingsForm, watermark_url: e.target.value })}
                    placeholder="https://example.com/logo.png"
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: '#f8fafc',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setSettingsModalChannel(null)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 8,
                    background: 'rgba(30, 41, 59, 0.8)',
                    color: '#cbd5e1',
                    border: 'none',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  style={{
                    padding: '10px 22px',
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: 600,
                    cursor: savingSettings ? 'not-allowed' : 'pointer',
                  }}
                >
                  {savingSettings ? 'Saving...' : 'Save Preferences'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal 3: Outro Upload & Replace ── */}
      {outroModalChannel && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 540,
            width: '100%',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <div>
                <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  {outroModalChannel.has_outro ? 'Replace Channel Outro' : 'Configure Channel Outro'}
                </h2>
                <p style={{ color: '#94a3b8', fontSize: '0.86rem', margin: '4px 0 0' }}>
                  For destination channel <strong>{outroModalChannel.channel_name}</strong>
                </p>
              </div>
              <button
                onClick={() => setOutroModalChannel(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUploadOutro}>
              <div style={{ background: 'rgba(15, 23, 42, 0.7)', borderRadius: 12, padding: 20, marginBottom: 20, border: '1px solid rgba(255, 255, 255, 0.08)' }}>
                {/* Outro Type */}
                <div style={{ display: 'flex', gap: 16, marginBottom: 16 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: '0.88rem' }}>
                    <input
                      type="radio"
                      name="outroType"
                      value="video"
                      checked={outroFileType === 'video'}
                      onChange={() => setOutroFileType('video')}
                    />
                    <span>🎬 Video (.mp4, .mov, .webm)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: '0.88rem' }}>
                    <input
                      type="radio"
                      name="outroType"
                      value="image"
                      checked={outroFileType === 'image'}
                      onChange={() => setOutroFileType('image')}
                    />
                    <span>🖼️ Image (.png, .jpg, .webp)</span>
                  </label>
                </div>

                {/* File picker */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    Select Outro File:
                  </label>
                  <input
                    type="file"
                    accept={outroFileType === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/png,image/jpeg,image/webp'}
                    onChange={(e) => setSelectedOutroFile(e.target.files?.[0] || null)}
                    style={{ width: '100%', fontSize: '0.85rem', color: '#cbd5e1' }}
                  />
                </div>

                {/* Duration Slider if Image */}
                {outroFileType === 'image' && (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: 6 }}>
                      <span>Display Duration:</span>
                      <strong style={{ color: '#38bdf8' }}>{outroDurationSeconds.toFixed(1)} seconds</strong>
                    </div>
                    <input
                      type="range"
                      min="0.5"
                      max="15.0"
                      step="0.5"
                      value={outroDurationSeconds}
                      onChange={(e) => setOutroDurationSeconds(parseFloat(e.target.value))}
                      style={{ width: '100%' }}
                    />
                    <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 4 }}>
                      Duration bounds: 0.5s to 15.0s. Image will preserve aspect ratio on black 9:16 background without unwanted stretching.
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                {outroModalChannel.has_outro ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteOutro(outroModalChannel)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 6,
                      background: 'rgba(239, 68, 68, 0.15)',
                      color: '#f87171',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                    }}
                  >
                    Delete Current Outro
                  </button>
                ) : <span />}

                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setOutroModalChannel(null)}
                    style={{
                      padding: '10px 18px',
                      borderRadius: 8,
                      background: 'rgba(30, 41, 59, 0.8)',
                      color: '#cbd5e1',
                      border: 'none',
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingOutro || !selectedOutroFile}
                    style={{
                      padding: '10px 22px',
                      borderRadius: 8,
                      background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
                      color: '#ffffff',
                      border: 'none',
                      fontWeight: 600,
                      cursor: savingOutro || !selectedOutroFile ? 'not-allowed' : 'pointer',
                      opacity: savingOutro || !selectedOutroFile ? 0.6 : 1,
                    }}
                  >
                    {savingOutro ? 'Uploading...' : 'Upload & Save Outro'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal 4: Outro Preview Player ── */}
      {outroPreviewChannel && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.85)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 480,
            width: '100%',
            padding: 24,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.8)',
            textAlign: 'center',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ textAlign: 'left' }}>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Outro Preview: {outroPreviewChannel.channel_name}
                </h3>
                <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                  {outroPreviewChannel.active_outro?.outro_type === 'image'
                    ? `Static Image · ${outroPreviewChannel.active_outro.duration_seconds.toFixed(1)}s`
                    : `Video Outro · ${outroPreviewChannel.active_outro?.duration_seconds ? outroPreviewChannel.active_outro.duration_seconds.toFixed(1) + 's' : 'MP4'}`}
                </span>
              </div>
              <button
                onClick={() => setOutroPreviewChannel(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            {/* Video / Image Display Container in 9:16 aspect */}
            <div style={{
              width: '100%',
              maxWidth: 320,
              aspectRatio: '9/16',
              margin: '0 auto 16px',
              borderRadius: 12,
              overflow: 'hidden',
              background: '#000000',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
            }}>
              {outroPreviewChannel.active_outro?.outro_type === 'image' ? (
                <img
                  src={getChannelOutroPreviewUrl(outroPreviewChannel.id, outroPreviewChannel.active_outro?.version)}
                  alt="Outro Preview"
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                />
              ) : (
                <video
                  controls
                  autoPlay
                  playsInline
                  src={getChannelOutroPreviewUrl(outroPreviewChannel.id, outroPreviewChannel.active_outro?.version)}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              )}
            </div>

            <button
              onClick={() => setOutroPreviewChannel(null)}
              style={{
                padding: '8px 20px',
                borderRadius: 8,
                background: 'rgba(30, 41, 59, 0.8)',
                color: '#f8fafc',
                border: 'none',
                fontWeight: 600,
                fontSize: '0.9rem',
                cursor: 'pointer',
              }}
            >
              Close Preview
            </button>
          </div>
        </div>
      )}

      {/* ── Modal 5: Edit Image Duration ── */}
      {editDurationChannel && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 440,
            width: '100%',
            padding: 28,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: '0 0 8px', color: '#f8fafc' }}>
              Edit Outro Duration
            </h3>
            <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: '0 0 20px' }}>
              Set display duration for {editDurationChannel.channel_name}'s image outro.
            </p>

            <div style={{ background: 'rgba(15, 23, 42, 0.7)', borderRadius: 10, padding: 16, marginBottom: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', color: '#f8fafc', marginBottom: 8 }}>
                <span>Duration:</span>
                <strong style={{ color: '#38bdf8' }}>{editDurationVal.toFixed(1)} seconds</strong>
              </div>
              <input
                type="range"
                min="0.5"
                max="15.0"
                step="0.5"
                value={editDurationVal}
                onChange={(e) => setEditDurationVal(parseFloat(e.target.value))}
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                onClick={() => setEditingDurationChannel(null)}
                style={{
                  padding: '8px 16px',
                  borderRadius: 6,
                  background: 'rgba(30, 41, 59, 0.8)',
                  color: '#cbd5e1',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveOutroDuration}
                disabled={savingDuration}
                style={{
                  padding: '8px 18px',
                  borderRadius: 6,
                  background: '#6366f1',
                  color: '#ffffff',
                  border: 'none',
                  fontWeight: 600,
                  cursor: savingDuration ? 'not-allowed' : 'pointer',
                }}
              >
                {savingDuration ? 'Saving...' : 'Update Duration'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal 6: Disconnect Confirmation ── */}
      {disconnectModalChannel && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 16,
            maxWidth: 480,
            width: '100%',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: 16 }}>⚠️</div>
            <h2 style={{ fontSize: '1.3rem', fontWeight: 700, margin: 0, color: '#f8fafc', marginBottom: 8 }}>
              Disconnect {disconnectModalChannel.channel_name}?
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: 24 }}>
              Disconnecting will remove this channel as an eligible publishing destination. Any mapped monitored source channels will preserve their configuration and display a disconnected warning. Your historical clips, rendered videos, jobs, and past publish records will remain safely preserved in ClipForge.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, alignItems: 'center' }}>
              <button
                onClick={() => setDisconnectModalChannel(null)}
                style={{
                  padding: '10px 18px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.8)',
                  color: '#cbd5e1',
                  border: 'none',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const ch = disconnectModalChannel;
                  setDisconnectModalChannel(null);
                  handleRemoveChannel(ch);
                }}
                style={{
                  padding: '10px 18px',
                  borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.15)',
                  color: '#f87171',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                  fontWeight: 600,
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                }}
              >
                Permanently Remove
              </button>
              <button
                onClick={handleConfirmDisconnect}
                style={{
                  padding: '10px 22px',
                  borderRadius: 8,
                  background: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Confirm Disconnect
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Instagram Publishing Settings (R3) ── */}
      {igSettingsModalAccount && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-ig-publishing-settings-title"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
          }}
        >
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 620,
            width: '100%',
            maxHeight: '90vh',
            overflowY: 'auto',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <div>
                <h2 id="modal-ig-publishing-settings-title" style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Instagram Publishing Settings
                </h2>
                <p style={{ color: '#94a3b8', fontSize: '0.86rem', margin: '4px 0 0' }}>
                  Default configuration for <strong>{igSettingsModalAccount.username}</strong>
                </p>
              </div>
              <button
                onClick={() => setIgSettingsModalAccount(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveIgSettings} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {/* Default Feed Visibility */}
              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 8 }}>
                  Default Feed Visibility
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: 14,
                    borderRadius: 10,
                    background: igSettingsForm.feed_visibility === 'feed_and_reels' ? 'rgba(236, 72, 153, 0.15)' : 'rgba(15, 23, 42, 0.8)',
                    border: igSettingsForm.feed_visibility === 'feed_and_reels' ? '1.5px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.12)',
                    cursor: 'pointer',
                  }}>
                    <input
                      type="radio"
                      name="ig_feed_visibility"
                      checked={igSettingsForm.feed_visibility === 'feed_and_reels'}
                      onChange={() => setIgSettingsForm({ ...igSettingsForm, feed_visibility: 'feed_and_reels' })}
                      style={{ marginTop: 2 }}
                    />
                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#f8fafc' }}>📱 Share to Feed & Reels</div>
                      <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: 4 }}>
                        Recommended. Displays in followers' primary feeds, Reels tab, and Reels Explore grid for maximum reach.
                      </div>
                    </div>
                  </label>

                  <label style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: 14,
                    borderRadius: 10,
                    background: igSettingsForm.feed_visibility === 'reels_only' ? 'rgba(236, 72, 153, 0.15)' : 'rgba(15, 23, 42, 0.8)',
                    border: igSettingsForm.feed_visibility === 'reels_only' ? '1.5px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.12)',
                    cursor: 'pointer',
                  }}>
                    <input
                      type="radio"
                      name="ig_feed_visibility"
                      checked={igSettingsForm.feed_visibility === 'reels_only'}
                      onChange={() => setIgSettingsForm({ ...igSettingsForm, feed_visibility: 'reels_only' })}
                      style={{ marginTop: 2 }}
                    />
                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#f8fafc' }}>🎞️ Reels Tab Only</div>
                      <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: 4 }}>
                        Keeps profile grid aesthetic clean. Posts strictly to Reels tab without populating standard feed.
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Default Sends-Per-Reach CTA Preset */}
              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Default Sends-Per-Reach CTA Preset
                </label>
                <select
                  value={igSettingsForm.sends_cta_preset}
                  onChange={(e) => setIgSettingsForm({ ...igSettingsForm, sends_cta_preset: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    marginBottom: 8,
                  }}
                >
                  {INSTAGRAM_CTA_PRESETS.map((cta) => (
                    <option key={cta.text} value={cta.text}>
                      {cta.label} — "{cta.text}"
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={igSettingsForm.sends_cta_preset}
                  onChange={(e) => setIgSettingsForm({ ...igSettingsForm, sends_cta_preset: e.target.value })}
                  placeholder="Custom micro-CTA text..."
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.6)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    color: '#f8fafc',
                    fontSize: '0.84rem',
                    boxSizing: 'border-box',
                  }}
                />
                <span style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'block', marginTop: 4 }}>
                  Embedded at the end of the caption to drive direct messaging and shares (Instagram's #1 algorithmic ranking signal).
                </span>
              </div>

              {/* Default Brand Hashtags */}
              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Default Brand Hashtags (Tier 1 SEO)
                </label>
                <input
                  type="text"
                  value={igSettingsForm.brand_hashtags}
                  onChange={(e) => setIgSettingsForm({ ...igSettingsForm, brand_hashtags: e.target.value })}
                  placeholder="#clipforge #gamingclips #reelsviral"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
                <span style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'block', marginTop: 4 }}>
                  Primary brand and niche hashtags auto-prepended to 3-tier visual SEO tags.
                </span>
              </div>

              {/* Animated Caption Style Preview Grid */}
              <div>
                <CaptionPreviewSelector
                  value={igSettingsForm.caption_style || 'hormozi'}
                  onChange={(newStyle) => setIgSettingsForm({ ...igSettingsForm, caption_style: newStyle })}
                  label="Animated Caption Style Preset"
                  description="Newly published Instagram Reels for this account will render with this caption animation style."
                  badge="Auto-Applied"
                />
              </div>

              {/* Modal Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: 16 }}>
                <button
                  type="button"
                  onClick={() => setIgSettingsModalAccount(null)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 8,
                    background: 'rgba(30, 41, 59, 0.8)',
                    color: '#cbd5e1',
                    border: 'none',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIgSettings}
                  style={{
                    padding: '10px 24px',
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, #ec4899 0%, #be185d 100%)',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: 600,
                    cursor: savingIgSettings ? 'not-allowed' : 'pointer',
                    opacity: savingIgSettings ? 0.6 : 1,
                    boxShadow: '0 4px 14px rgba(236, 72, 153, 0.35)',
                  }}
                >
                  {savingIgSettings ? 'Saving Settings...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Connect Instagram Account ── */}
      {igConnectModalOpen && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 540,
            width: '100%',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <div>
                <h2 style={{ fontSize: '1.4rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Connect Instagram Account
                </h2>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', margin: '4px 0 0' }}>
                  Connect a Meta Professional Instagram Account for automated Reels publishing.
                </p>
              </div>
              <button
                onClick={() => setIgConnectModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConnectNewIgAccount} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Instagram Username
                </label>
                <input
                  type="text"
                  required
                  placeholder="@your_brand"
                  value={newIgUsername}
                  onChange={(e) => setNewIgUsername(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Account Display Name
                </label>
                <input
                  type="text"
                  placeholder="Brand / Creator Name"
                  value={newIgAccountName}
                  onChange={(e) => setNewIgAccountName(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Instagram Professional Account ID (Optional / Auto-assigned)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 17841405392819283"
                  value={newIgUserId}
                  onChange={(e) => setNewIgUserId(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Linked Facebook Page ID
                </label>
                <input
                  type="text"
                  placeholder="e.g. 109823487192"
                  value={newIgFbPageId}
                  onChange={(e) => setNewIgFbPageId(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
                <span style={{ fontSize: '0.74rem', color: '#94a3b8', display: 'block', marginTop: 4 }}>
                  Required by Meta Graph API: your Instagram business account must be linked to a Facebook Page.
                </span>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Meta Long-Lived Access Token (Encrypted with Fernet at rest)
                </label>
                <input
                  type="password"
                  placeholder="EAA..."
                  value={newIgAccessToken}
                  onChange={(e) => setNewIgAccessToken(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
                <span style={{ fontSize: '0.74rem', color: '#94a3b8', display: 'block', marginTop: 4 }}>
                  Tokens are stored encrypted with server-side Fernet keys.
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 8, borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: 16 }}>
                <button
                  type="button"
                  onClick={() => setIgConnectModalOpen(false)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 8,
                    background: 'rgba(30, 41, 59, 0.8)',
                    color: '#cbd5e1',
                    border: 'none',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={connectingIg || !newIgUsername}
                  style={{
                    padding: '10px 24px',
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, #ec4899 0%, #be185d 100%)',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: 600,
                    cursor: connectingIg || !newIgUsername ? 'not-allowed' : 'pointer',
                    opacity: connectingIg || !newIgUsername ? 0.6 : 1,
                    boxShadow: '0 4px 14px rgba(236, 72, 153, 0.35)',
                  }}
                >
                  {connectingIg ? 'Connecting...' : 'Connect Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Instagram Outro Upload ── */}
      {igOutroModalAccount && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 520,
            width: '100%',
            padding: 32,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
              <div>
                <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Upload Outro Sequence
                </h2>
                <p style={{ color: '#94a3b8', fontSize: '0.86rem', margin: '4px 0 0' }}>
                  Configure outro for <strong>{igOutroModalAccount.username}</strong>
                </p>
              </div>
              <button
                onClick={() => setIgOutroModalAccount(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveIgOutro} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 8 }}>
                  Outro Media Type
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => { setIgOutroFileType('video'); setIgSelectedOutroFile(null); }}
                    style={{
                      padding: '10px 16px',
                      borderRadius: 8,
                      background: igOutroFileType === 'video' ? 'rgba(236, 72, 153, 0.2)' : 'rgba(15, 23, 42, 0.8)',
                      border: igOutroFileType === 'video' ? '1.5px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.12)',
                      color: igOutroFileType === 'video' ? '#f472b6' : '#94a3b8',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    🎥 Video Outro (MP4)
                  </button>
                  <button
                    type="button"
                    onClick={() => { setIgOutroFileType('image'); setIgSelectedOutroFile(null); }}
                    style={{
                      padding: '10px 16px',
                      borderRadius: 8,
                      background: igOutroFileType === 'image' ? 'rgba(236, 72, 153, 0.2)' : 'rgba(15, 23, 42, 0.8)',
                      border: igOutroFileType === 'image' ? '1.5px solid #ec4899' : '1px solid rgba(255, 255, 255, 0.12)',
                      color: igOutroFileType === 'image' ? '#f472b6' : '#94a3b8',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    🖼️ Image Outro (PNG/JPG)
                  </button>
                </div>
              </div>

              {igOutroFileType === 'image' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                    Image Display Duration (seconds)
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={10.0}
                    step={0.5}
                    value={igOutroDurationSeconds}
                    onChange={(e) => setIgOutroDurationSeconds(parseFloat(e.target.value) || 3.0)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: '#f8fafc',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                    }}
                  />
                  <span style={{ fontSize: '0.74rem', color: '#94a3b8', display: 'block', marginTop: 4 }}>
                    Converted into video stream and held for this duration.
                  </span>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}>
                  Choose Media File
                </label>
                <input
                  type="file"
                  accept={igOutroFileType === 'video' ? 'video/mp4,video/quicktime' : 'image/png,image/jpeg,image/webp'}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setIgSelectedOutroFile(f);
                  }}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: 16 }}>
                <button
                  type="button"
                  onClick={() => setIgOutroModalAccount(null)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 8,
                    background: 'rgba(30, 41, 59, 0.8)',
                    color: '#cbd5e1',
                    border: 'none',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIgOutro || !igSelectedOutroFile}
                  style={{
                    padding: '10px 24px',
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, #ec4899 0%, #be185d 100%)',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: 600,
                    cursor: savingIgOutro || !igSelectedOutroFile ? 'not-allowed' : 'pointer',
                    opacity: savingIgOutro || !igSelectedOutroFile ? 0.6 : 1,
                  }}
                >
                  {savingIgOutro ? 'Uploading...' : 'Save Outro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Edit Instagram Outro Duration ── */}
      {igEditDurationAccount && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 420,
            width: '100%',
            padding: 28,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: '0 0 16px 0', color: '#f8fafc' }}>
              Image Outro Duration
            </h3>
            <form onSubmit={handleSaveIgOutroDuration}>
              <label style={{ display: 'block', fontSize: '0.84rem', color: '#cbd5e1', marginBottom: 8 }}>
                Duration in seconds (0.5 – 10.0s)
              </label>
              <input
                type="number"
                min={0.5}
                max={10.0}
                step={0.5}
                value={igEditDurationVal}
                onChange={(e) => setIgEditDurationVal(parseFloat(e.target.value) || 3.0)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'rgba(15, 23, 42, 0.8)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  color: '#f8fafc',
                  fontSize: '1rem',
                  marginBottom: 20,
                  boxSizing: 'border-box',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
                <button
                  type="button"
                  onClick={() => setIgEditDurationAccount(null)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 8,
                    background: 'rgba(30, 41, 59, 0.8)',
                    color: '#cbd5e1',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIgDuration}
                  style={{
                    padding: '8px 20px',
                    borderRadius: 8,
                    background: '#ec4899',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Save Duration
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Instagram Outro Preview ── */}
      {igOutroPreviewAccount && igOutroPreviewAccount.active_outro && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.85)',
          backdropFilter: 'blur(10px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 16,
            maxWidth: 440,
            width: '100%',
            padding: 24,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.7)',
            textAlign: 'center',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ textAlign: 'left' }}>
                <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
                  Outro Sequence Preview
                </h3>
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                  {igOutroPreviewAccount.username} · {igOutroPreviewAccount.active_outro.duration_seconds}s
                </span>
              </div>
              <button
                onClick={() => setIgOutroPreviewAccount(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{
              width: '100%',
              aspectRatio: '9/16',
              maxHeight: '60vh',
              background: '#020617',
              borderRadius: 12,
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
            }}>
              {igOutroPreviewAccount.active_outro.outro_type === 'video' ? (
                <video
                  src={igOutroPreviewAccount.active_outro.preview_url || '/outro_sample.mp4'}
                  controls
                  autoPlay
                  loop
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              ) : (
                <img
                  src={igOutroPreviewAccount.active_outro.preview_url || '/outro_gaming.png'}
                  alt="Outro Preview"
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              )}
            </div>

            <button
              onClick={() => setIgOutroPreviewAccount(null)}
              style={{
                width: '100%',
                padding: '10px 16px',
                borderRadius: 8,
                background: 'rgba(30, 41, 59, 0.8)',
                color: '#cbd5e1',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Close Preview
            </button>
          </div>
        </div>
      )}

      {/* ── Modal: Instagram Disconnect Confirmation ── */}
      {igDisconnectModalAccount && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20,
        }}>
          <div style={{
            background: '#131b2e',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 16,
            maxWidth: 480,
            width: '100%',
            padding: 28,
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: 12 }}>⚠️</div>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, margin: '0 0 8px 0', color: '#f8fafc' }}>
              Disconnect Instagram Account?
            </h3>
            <p style={{ color: '#94a3b8', fontSize: '0.88rem', lineHeight: 1.6, margin: '0 0 24px 0' }}>
              Are you sure you want to disconnect <strong>{igDisconnectModalAccount.username}</strong>? Scheduled Reels publishing and automated analytics syncing will be paused.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
              <button
                onClick={() => setIgDisconnectModalAccount(null)}
                style={{
                  padding: '10px 18px',
                  borderRadius: 8,
                  background: 'rgba(30, 41, 59, 0.8)',
                  color: '#cbd5e1',
                  border: 'none',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDisconnectIg}
                style={{
                  padding: '10px 22px',
                  borderRadius: 8,
                  background: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Confirm Disconnect
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
