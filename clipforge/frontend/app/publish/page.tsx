'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { 
  listClips, 
  publishNow, 
  schedulePublish, 
  getPublishQueue, 
  getAuthStatus, 
  getChannelInfo, 
  getDestinations,
  submitOAuthCode,
  thumbnailUrl,
  cancelPublish,
  retryPublish,
  cancelPublishTarget,
  retryPublishTarget,
  updateClipDestinations,
  getClipDestinationPreviewInfo,
  getClipDestinationPreviewUrl,
  getClipPublishMetadata,
  updateClipPublishMetadata,
  listInstagramAccounts,
  listInstagramPosts,
  clearPublishQueue,
  clearInstagramPosts,
  previewInstagramSEO,
  publishToInstagram as apiPublishToInstagram,
  type InstagramAccount,
  type InstagramSEOPreview,
  type PublishQueueItem,
  type PublishTarget,
  type ClipPublishMetadata,
  type ClipDestinationPreviewInfo
} from '@/lib/api';
import VisualClipPicker, { SquareClipThumbnail } from '@/components/publish/VisualClipPicker';

// SVG Icons
const BackIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5M12 19l-7-7 7-7"/>
  </svg>
);

const ChevronRight = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 18l6-6-6-6"/>
  </svg>
);

const GlobeIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/>
    <line x1="2" y1="12" x2="22" y2="12"/>
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
  </svg>
);

const LockIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
);

const EyeOffIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
    <line x1="1" y1="1" x2="23" y2="23"/>
  </svg>
);

const DescriptionIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="21" y1="10" x2="3" y2="10"/>
    <line x1="21" y1="6" x2="3" y2="6"/>
    <line x1="21" y1="14" x2="3" y2="14"/>
    <line x1="21" y1="18" x2="3" y2="18"/>
  </svg>
);

const AudienceIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
    <circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
    <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
);

const AttributesIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="4" y1="21" x2="4" y2="14"/>
    <line x1="4" y1="10" x2="4" y2="3"/>
    <line x1="12" y1="21" x2="12" y2="12"/>
    <line x1="12" y1="8" x2="12" y2="3"/>
    <line x1="20" y1="21" x2="20" y2="16"/>
    <line x1="20" y1="12" x2="20" y2="3"/>
    <line x1="1" y1="14" x2="7" y2="14"/>
    <line x1="9" y1="8" x2="15" y2="8"/>
    <line x1="17" y1="16" x2="23" y2="16"/>
  </svg>
);

// Instagram Specific Icons
const HeartIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
  </svg>
);

const CommentIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
  </svg>
);

const ShareAirplaneIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="22" y1="2" x2="11" y2="13"/>
    <polygon points="22 2 15 22 11 13 2 9 22 2"/>
  </svg>
);

const DotsIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
    <circle cx="12" cy="12" r="2"/>
    <circle cx="19" cy="12" r="2"/>
    <circle cx="5" cy="12" r="2"/>
  </svg>
);

const CameraIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
    <circle cx="12" cy="13" r="4"/>
  </svg>
);

const HomeNavIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
    <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>
  </svg>
);

const SearchNavIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8"/>
    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
  </svg>
);

const PlusNavIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="5" ry="5"/>
    <line x1="12" y1="8" x2="12" y2="16"/>
    <line x1="8" y1="12" x2="16" y2="12"/>
  </svg>
);

const ReelsNavIcon = ({ active }: { active?: boolean }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? "#fff" : "currentColor"} strokeWidth={active ? "2.5" : "2"} strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2" width="20" height="20" rx="5" ry="5"/>
    <path d="M9.5 8.5l6 3.5-6 3.5v-7z" fill={active ? "#fff" : "none"}/>
    <line x1="2" y1="8" x2="22" y2="8"/>
  </svg>
);

const ProfileNavIcon = () => (
  <div style={{ width: 22, height: 22, borderRadius: '50%', border: '1.5px solid currentColor', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
    </svg>
  </div>
);

// Fallback Mood Matrix constants matching backend
const FALLBACK_MOOD_OPTIONS = [
  {
    value: 'fire_explosion',
    label: '🔥 Explosive Impact (Car launches, collisions)',
    action: 'explosive impact',
    defaultHook: 'Bro survived an impossible explosion 💀🔥',
    microCta: 'Send this to someone who drives like this 🚗💥',
    tier1: ['#gaming', '#reels'],
    tier3: ['#carphysicsfail', '#explosivemoment']
  },
  {
    value: 'neon_cyber',
    label: '⚡ Neon Cyber (High-speed drift, 200MPH escape)',
    action: 'high-speed drift',
    defaultHook: 'Outrunning the entire lobby at 200MPH 💀💨',
    microCta: 'Send this to your duo who needs driving lessons 💀',
    tier1: ['#gaming', '#reels'],
    tier3: ['#midnightdrift', '#cleanlines']
  },
  {
    value: 'night_stealth',
    label: '🌙 Night Stealth (Infiltration, stealth encounter)',
    action: 'stealth infiltration',
    defaultHook: 'He had zero clue what was right behind him 🥶💀',
    microCta: 'Send this to a friend who always gets jump-scared 😱',
    tier1: ['#gaming', '#reels'],
    tier3: ['#stealthfail', '#jumpscare']
  },
  {
    value: 'nature_green',
    label: '🌲 Nature Green (Mountain escape, wild off-road)',
    action: 'mountain escape',
    defaultHook: 'Wildest off-road getaway ever caught live 🏃💨',
    microCta: 'Send this to someone who would never survive this 💀',
    tier1: ['#gaming', '#reels'],
    tier3: ['#wildescape', '#clutchmoment']
  },
  {
    value: 'intense_bright',
    label: '🎯 Intense Bright (Sniper clutch, 1v4 showdown)',
    action: 'sniper clutch',
    defaultHook: '1v4 high noon showdown with 1HP left 💀🏆',
    microCta: "Send this to your squad's dedicated sniper 🎯",
    tier1: ['#gaming', '#reels'],
    tier3: ['#clutchsniper', '#aimbotlevel']
  },
  {
    value: 'action_balanced',
    label: '💥 Action Balanced (Unscripted play, chaos, ragdoll)',
    action: 'unscripted play',
    defaultHook: 'The game literally said NO in this moment 💀😭',
    microCta: 'Send this to someone who plays like this 💀',
    tier1: ['#gaming', '#reels'],
    tier3: ['#ragdollfail', '#funnygaming']
  }
];

const BASE_TIER1_HASHTAGS = ['#gaming', '#reels', '#shorts'];
const BASE_TIER2_HASHTAGS = ['#gta6', '#gtav', '#rockstargames', '#gametok'];
const BASE_TIER3_HASHTAGS = ['#carstunt', '#ragequit', '#clutch', '#carphysicsfail', '#explosivemoment'];

const PREPROCESSING_STEPS = [
  { label: 'Extracting 9:16 Video Keyframes...', detail: 'Sampling vertical keyframes & motion vectors' },
  { label: 'Analyzing Visual Mood & Action Energy...', detail: 'Detecting lighting, high-speed velocity & color grade' },
  { label: 'Engineering Curiosity Hook (<125 chars)...', detail: 'Optimizing high-retention above-the-fold opening' },
  { label: 'Building 3-Tier Instagram Hashtags...', detail: 'Broad category, game niche & micro-action tags' },
  { label: 'Crafting Viral CTA...', detail: 'Maximizing sends-per-reach & algorithmic distribution' },
];

const WAVEFORM_HEIGHTS = [
  35, 52, 42, 65, 80, 95, 72, 55, 62, 85, 92, 75, 60, 48, 65, 88, 96, 84, 70, 62, 78, 90, 85, 68, 52, 40, 56, 72,
  62, 50, 45, 62, 76, 86, 70, 55, 46, 36, 52, 66, 82, 70, 62, 48, 38, 42, 58, 62
];

const getCategoryName = (id: string) => {
  const categories: { [key: string]: string } = {
    '22': 'People & Blogs',
    '24': 'Entertainment',
    '23': 'Comedy',
    '20': 'Gaming',
    '27': 'Education',
    '28': 'Science & Tech',
    '1': 'Film & Animation',
    '2': 'Autos & Vehicles',
    '10': 'Music',
    '17': 'Sports',
  };
  return categories[id] || 'People & Blogs';
};

const getLicenseName = (id: string) => {
  return id === 'youtube' ? 'Standard YouTube License' : 'Creative Commons - Attribution';
};

function PublishPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const clipParam = searchParams.get('clip');
  const channelParam = searchParams.get('channel');
  const oauthSuccess = searchParams.get('oauth');
  const readyParam = searchParams.get('ready');

  // Header platform switcher state
  const [activePlatform, setActivePlatform] = useState<'youtube' | 'instagram'>('youtube');
  const [queueTab, setQueueTab] = useState<'youtube' | 'instagram'>('youtube');

  const [clips, setClips] = useState<any[]>([]);
  const [selectedClip, setSelectedClip] = useState<any>(null);
  const [destinations, setDestinations] = useState<any[]>([]);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>('');
  const [selectedDestinationIds, setSelectedDestinationIds] = useState<string[]>([]);
  const [previewTab, setPreviewTab] = useState<string>('base');
  const [previewInfo, setPreviewInfo] = useState<ClipDestinationPreviewInfo | null>(null);
  const [previewInfoLoading, setPreviewInfoLoading] = useState<boolean>(false);
  const [queue, setQueue] = useState<PublishQueueItem[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<{ [clipId: string]: 'cancel' | 'retry' | null }>({});
  const [targetActionLoading, setTargetActionLoading] = useState<Record<string, 'cancel' | 'retry' | null>>({});
  const [authInfo, setAuthInfo] = useState<{ authenticated: boolean; oauth_url?: string } | null>(null);
  const [channelInfo, setChannelInfo] = useState<{ id: string; title: string; thumbnail: string; subscribers: number } | null>(null);

  // Subscreen navigation inside mobile mockup: 'main' | 'description' | 'visibility' | 'audience' | 'attributes'
  const [activeSubScreen, setActiveSubScreen] = useState<'main' | 'description' | 'visibility' | 'audience' | 'attributes'>('main');

  const [form, setForm] = useState({
    title: '',
    description: '',
    privacy: 'private',
    scheduleDate: '',
    madeForKids: false,
    ageRestricted: false,
    tags: '',
    category: '22',
    license: 'youtube'
  });

  const [publishing, setPublishing] = useState(false);
  const [isSavingMetadata, setIsSavingMetadata] = useState(false);
  const [metadataDirty, setMetadataDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [thumbSrc, setThumbSrc] = useState<string>('');
  
  // OAuth manual code entry
  const [oauthPasteUrl, setOAuthPasteUrl] = useState('');
  const [submitAuthLoading, setSubmitAuthLoading] = useState(false);

  // Target publishing states
  const [publishToYouTube, setPublishToYouTube] = useState<boolean>(true);
  const [publishToInstagram, setPublishToInstagram] = useState<boolean>(false);

  // Instagram state
  const [instagramAccounts, setInstagramAccounts] = useState<InstagramAccount[]>([]);
  const [selectedInstagramAccountId, setSelectedInstagramAccountId] = useState<string>('');
  const [instagramPreview, setInstagramPreview] = useState<InstagramSEOPreview | null>(null);
  const [instagramPreviewLoading, setInstagramPreviewLoading] = useState<boolean>(false);
  const [dismissFallbackNotice, setDismissFallbackNotice] = useState<boolean>(false);
  const [instagramCaption, setInstagramCaption] = useState<string>('');
  const [instagramShareToFeed, setInstagramShareToFeed] = useState<boolean>(true);

  // Instagram Vision SEO state
  const [selectedMood, setSelectedMood] = useState<string>('fire_explosion');
  const [curiosityHook, setCuriosityHook] = useState<string>('Bro survived an impossible explosion 💀🔥');
  const [captionBody, setCaptionBody] = useState<string>('Catastrophic impact caught in 4K. Instant vehicle obliteration on stream.');
  const [microCta, setMicroCta] = useState<string>('Send this to someone who drives like this 🚗💥');
  const [activeHashtagMap, setActiveHashtagMap] = useState<Record<string, boolean>>({
    '#gaming': true,
    '#reels': true,
    '#gta6': true,
    '#gtav': true,
    '#carphysicsfail': true,
    '#explosivemoment': true,
  });
  const [captionExpanded, setCaptionExpanded] = useState<boolean>(false);
  const [instagramPosts, setInstagramPosts] = useState<any[]>([]);

  // Progressive Preprocessing Step state (0 to 4)
  const [preprocessingStep, setPreprocessingStep] = useState<number>(0);
  const activeFetchingClipIdRef = useRef<string | null>(null);

  // Progressive timer when preprocessing keyframes for Instagram
  useEffect(() => {
    if (!instagramPreviewLoading) {
      setPreprocessingStep(0);
      return;
    }
    setPreprocessingStep(0);
    const interval = setInterval(() => {
      setPreprocessingStep(prev => (prev < 4 ? prev + 1 : prev));
    }, 600);
    return () => clearInterval(interval);
  }, [instagramPreviewLoading]);

  // Video player element reference for transport controls
  const videoPlayerRef = useRef<HTMLVideoElement | null>(null);

  // Rebuild the Instagram full caption when hook, body, cta, or tags change
  const buildInstagramCaptionString = (hookText: string, bodyText: string, ctaText: string, activeMap: Record<string, boolean>) => {
    const activeTags = Object.keys(activeMap).filter(tag => activeMap[tag]);
    const parts = [
      hookText.trim(),
      bodyText.trim(),
      ctaText.trim(),
      activeTags.join(' ')
    ].filter(Boolean);
    return parts.join('\n\n');
  };

  // Load Instagram accounts once on mount
  useEffect(() => {
    listInstagramAccounts()
      .then(accs => {
        const list = accs || [];
        setInstagramAccounts(list);
        if (list.length > 0) {
          setSelectedInstagramAccountId(list[0].id);
        }
      })
      .catch(err => {
        console.error('Error fetching Instagram accounts:', err);
      });
  }, []);

  const fetchInstagramSEO = async (clipId: string) => {
    if (!clipId) return;
    activeFetchingClipIdRef.current = clipId;
    setInstagramPreviewLoading(true);
    setInstagramPreview(null);
    setDismissFallbackNotice(false);
    try {
      const data = await previewInstagramSEO(clipId);
      if (activeFetchingClipIdRef.current !== clipId) return;
      setInstagramPreview(data);
      if (data.visual_mood) {
        setSelectedMood(data.visual_mood);
      }
      const hook = data.caption_hook || 'Bro survived an impossible explosion 💀🔥';
      const body = data.caption_body || 'Catastrophic impact caught in 4K. Instant vehicle obliteration on stream.';
      const cta = data.micro_cta || 'Send this to someone who drives like this 🚗💥';
      setCuriosityHook(hook);
      setCaptionBody(body);
      setMicroCta(cta);
      
      const newActiveMap: Record<string, boolean> = {
        '#gaming': true,
        '#reels': true,
        '#gta6': true,
        '#gtav': true,
      };
      if (Array.isArray(data.hashtags)) {
        data.hashtags.forEach(tag => {
          newActiveMap[tag] = true;
        });
      }
      setActiveHashtagMap(newActiveMap);

      const generated = data.full_caption || buildInstagramCaptionString(
        hook,
        body,
        cta,
        newActiveMap
      );
      setInstagramCaption(generated);
    } catch (err: any) {
      console.error('Error fetching Instagram SEO:', err);
      if (activeFetchingClipIdRef.current !== clipId) return;
      // Resilient fallback
      const fb = FALLBACK_MOOD_OPTIONS[0];
      setSelectedMood(fb.value);
      setCuriosityHook(fb.defaultHook);
      setCaptionBody(fb.action);
      setMicroCta(fb.microCta);
      const fbMap: Record<string, boolean> = {
        '#gaming': true,
        '#reels': true,
        '#gta6': true,
        '#gtav': true,
        '#carphysicsfail': true,
        '#explosivemoment': true,
      };
      setActiveHashtagMap(fbMap);
      const fbCaption = buildInstagramCaptionString(fb.defaultHook, fb.action, fb.microCta, fbMap);
      setInstagramCaption(fbCaption);
      setInstagramPreview({
        caption_hook: fb.defaultHook,
        dominant_action: fb.action,
        caption_body: fb.action,
        micro_cta: fb.microCta,
        hashtags: ['#gaming', '#reels', '#gta6', '#gtav', '#carphysicsfail', '#explosivemoment'],
        full_caption: fbCaption,
        visual_mood: fb.value,
        is_ai_generated: false,
        fallback_reason: `API request failed: ${err?.message || 'Connection to backend failed'}`
      });
    } finally {
      if (activeFetchingClipIdRef.current === clipId) {
        setInstagramPreviewLoading(false);
      }
    }
  };

  const handleMoodChange = (newMood: string) => {
    setSelectedMood(newMood);
    const entry = FALLBACK_MOOD_OPTIONS.find(m => m.value === newMood);
    if (entry) {
      setCuriosityHook(entry.defaultHook);
      setCaptionBody(entry.action);
      setMicroCta(entry.microCta);

      const updatedMap = { ...activeHashtagMap };
      entry.tier1.forEach(t => { updatedMap[t] = true; });
      entry.tier3.forEach(t => { updatedMap[t] = true; });
      setActiveHashtagMap(updatedMap);

      setInstagramCaption(buildInstagramCaptionString(entry.defaultHook, entry.action, entry.microCta, updatedMap));
    }
  };

  const handleToggleHashtag = (tag: string) => {
    const updatedMap = { ...activeHashtagMap, [tag]: !activeHashtagMap[tag] };
    setActiveHashtagMap(updatedMap);
    setInstagramCaption(buildInstagramCaptionString(curiosityHook, captionBody, microCta, updatedMap));
  };

  const handleCuriosityHookChange = (newHook: string) => {
    setCuriosityHook(newHook);
    setInstagramCaption(buildInstagramCaptionString(newHook, captionBody, microCta, activeHashtagMap));
  };

  // Header Platform Switching handler
  const handlePlatformSwitch = (platform: 'youtube' | 'instagram') => {
    setActivePlatform(platform);
    if (platform === 'youtube') {
      setPublishToYouTube(true);
      setPublishToInstagram(false);
    } else {
      setPublishToInstagram(true);
      setPublishToYouTube(false);
      if (selectedClip?.id) {
        setInstagramPreview(null);
        setInstagramCaption('');
        fetchInstagramSEO(selectedClip.id);
      }
    }
  };

  // Load destinations once on mount and synchronize with URL / localStorage
  useEffect(() => {
    getDestinations().then(data => {
      const destList = data || [];
      setDestinations(destList);
      
      const storedChannel = typeof window !== 'undefined' ? localStorage.getItem('last_publish_channel_id') : null;
      let initialChannelId = '';

      if (channelParam && destList.some((d: any) => d.id === channelParam)) {
        initialChannelId = channelParam;
      } else if (storedChannel && destList.some((d: any) => d.id === storedChannel)) {
        initialChannelId = storedChannel;
      } else if (storedChannel && !destList.some((d: any) => d.id === storedChannel)) {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('last_publish_channel_id');
        }
      }

      setSelectedDestinationId(initialChannelId);
      if (typeof window !== 'undefined' && initialChannelId) {
        localStorage.setItem('last_publish_channel_id', initialChannelId);
      }
    }).catch(err => {
      console.error('Error fetching destinations:', err);
    });
  }, [channelParam]);

  const fetchQueue = async () => {
    try {
      setQueueLoading(true);
      const [data, igPostsRes, freshClips] = await Promise.all([
        getPublishQueue().catch(() => []),
        listInstagramPosts(20).catch(() => []),
        listClips().catch(() => null)
      ]);
      setQueue(data || []);
      setInstagramPosts(Array.isArray(igPostsRes) ? igPostsRes : []);
      if (Array.isArray(freshClips)) {
        setClips(freshClips);
        setSelectedClip((prev: any) => {
          if (!prev) return prev;
          const updated = freshClips.find(c => c.id === prev.id);
          return updated ? { ...prev, ...updated } : prev;
        });
      }
    } catch (err: any) {
      console.error('Error fetching publish queue:', err);
    } finally {
      setQueueLoading(false);
    }
  };

  const [clearingQueue, setClearingQueue] = useState<boolean>(false);

  const handleClearQueue = async () => {
    try {
      setClearingQueue(true);
      if (queueTab === 'youtube') {
        await clearPublishQueue();
      } else {
        await clearInstagramPosts(true);
      }
      await fetchQueue();
    } catch (err: any) {
      console.error('Error clearing queue:', err);
    } finally {
      setClearingQueue(false);
    }
  };

  useEffect(() => {
    if (oauthSuccess === 'success') {
      setTimeout(() => {
        setMsg('✅ YouTube account connected successfully! You can now publish videos.');
      }, 0);
      getAuthStatus().then(setAuthInfo).catch(() => {});
      getDestinations().then(setDestinations).catch(() => {});
      router.replace('/publish');
      return;
    }

    if (readyParam === '1') {
      setTimeout(() => {
        setMsg('🎬 Captioned video loaded! Review your title and click "Upload Short" below to upload to your channel.');
      }, 0);
    }

    getAuthStatus().then(setAuthInfo).catch(() => {});
    listClips().then(data => {
      const sorted = [...data].sort((a, b) => b.score - a.score);
      setClips(sorted);
      
      const targetId = clipParam || (sorted.length > 0 ? sorted[0].id : null);
      if (targetId) {
        const found = sorted.find(c => c.id === targetId);
        if (found) {
          setSelectedClip(found);
          setThumbSrc(thumbnailUrl(found.id));
          setForm(f => ({
            ...f,
            title: found.title || '',
            description: found.description || '',
            tags: found.tags || '',
            category: found.category || '22',
            license: found.license || 'youtube',
            madeForKids: found.made_for_kids || false,
            ageRestricted: found.age_restricted || false,
            privacy: found.privacy || 'private'
          }));

          const rawInitialDests: string[] = (found.targets && found.targets.length > 0)
            ? found.targets.map((t: any) => t.destination_channel_id || t.destination_id).filter(Boolean)
            : (found.destination_ids && found.destination_ids.length > 0
              ? found.destination_ids
              : (found.publish_destination_id ? [found.publish_destination_id] : []));
          const initialDests: string[] = Array.from(new Set(rawInitialDests.filter(Boolean)));
          setSelectedDestinationIds(initialDests);
          setSelectedDestinationId(initialDests[0] || '');
          setPreviewTab(initialDests[0] || 'base');
        }
      }
    }).catch(err => {
      console.error('Error fetching clips:', err);
    });

    fetchQueue();
  }, [oauthSuccess, readyParam, clipParam, router]);

  // Auto-poll queue every 4 seconds if any active publishing job exists (YouTube or Instagram)
  useEffect(() => {
    const hasActiveYt = queue.some(q => 
      ['queued', 'uploading', 'finalizing', 'publishing', 'cancelling'].includes(q.publish_status)
    );
    const hasActiveIg = instagramPosts.some(p =>
      ['queued', 'creating_container', 'polling'].includes(p.status)
    );
    if (!hasActiveYt && !hasActiveIg) return;

    const interval = setInterval(() => {
      fetchQueue().catch(() => {});
    }, 4000);

    return () => clearInterval(interval);
  }, [queue, instagramPosts]);

  useEffect(() => {
    if (authInfo?.authenticated) {
      getChannelInfo().then(setChannelInfo).catch(err => {
        console.error('Error fetching channel details:', err);
      });
    }
  }, [authInfo]);

  const handleSelectClip = async (clipId: string) => {
    if (!clipId) {
      setSelectedClip(null);
      setThumbSrc('');
      setSelectedDestinationIds([]);
      setSelectedDestinationId('');
      setPreviewTab('base');
      setPreviewInfo(null);
      setInstagramPreview(null);
      setInstagramCaption('');
      setForm({
        title: '',
        description: '',
        privacy: 'private',
        scheduleDate: '',
        madeForKids: false,
        ageRestricted: false,
        tags: '',
        category: '22',
        license: 'youtube'
      });
      setMetadataDirty(false);
      router.push('/publish');
      return;
    }

    const found = clips.find(c => c.id === clipId);
    setSelectedClip(found || { id: clipId, title: 'Selected Clip' });
    setThumbSrc(thumbnailUrl(clipId));
    setActiveSubScreen('main');
    setMsg('');
    setError('');

    // Immediately clear stale Instagram metadata and trigger refresh
    setInstagramPreview(null);
    setInstagramCaption('');
    setCuriosityHook('');
    setCaptionBody('');
    setMicroCta('');

    if (activePlatform === 'instagram' || publishToInstagram) {
      fetchInstagramSEO(clipId);
    }

    const rawInitialDests: string[] = (found?.targets && found.targets.length > 0)
      ? found.targets.map((t: any) => t.destination_channel_id || t.destination_id).filter(Boolean)
      : (found?.destination_ids && found.destination_ids.length > 0
        ? found.destination_ids
        : (found?.publish_destination_id ? [found.publish_destination_id] : []));
    const initialDests: string[] = Array.from(new Set(rawInitialDests.filter(Boolean)));
    setSelectedDestinationIds(initialDests);
    setSelectedDestinationId(initialDests[0] || '');
    setPreviewTab(initialDests[0] || 'base');

    try {
      const meta = await getClipPublishMetadata(clipId);
      if (meta) {
        setForm({
          title: meta.title || '',
          description: meta.description || '',
          privacy: meta.privacy || 'private',
          scheduleDate: meta.scheduled_at ? new Date(meta.scheduled_at).toISOString().slice(0, 16) : '',
          madeForKids: meta.made_for_kids || false,
          ageRestricted: meta.age_restricted || false,
          tags: Array.isArray(meta.tags) ? meta.tags.join(', ') : (meta.tags || ''),
          category: meta.category || '22',
          license: meta.license || 'youtube'
        });

        if (meta.publish_destination_id && !initialDests.includes(meta.publish_destination_id)) {
          const destId = meta.publish_destination_id;
          setSelectedDestinationIds(prev => Array.from(new Set([...prev, destId].filter(Boolean))));
          setSelectedDestinationId(destId);
          setPreviewTab(destId);
        }
      }
    } catch {
      if (found) {
        setForm({
          title: found.title || '',
          description: found.description || '',
          privacy: found.privacy || 'private',
          scheduleDate: found.scheduled_at ? new Date(found.scheduled_at).toISOString().slice(0, 16) : '',
          madeForKids: found.made_for_kids || false,
          ageRestricted: found.age_restricted || false,
          tags: found.tags || '',
          category: found.category || '22',
          license: found.license || 'youtube'
        });
      }
    }

    setMetadataDirty(false);
    const destId = initialDests[0] || found?.publish_destination_id || '';
    const query = [`clip=${clipId}`, destId ? `channel=${destId}` : ''].filter(Boolean).join('&');
    router.push(`/publish?${query}`);
  };

  const handleSaveMetadata = async () => {
    if (!selectedClip) return;
    const cleanTitle = form.title.trim();
    if (!cleanTitle) {
      setError('Title cannot be empty.');
      return;
    }
    if (cleanTitle.length > 100) {
      setError('Title cannot exceed 100 characters.');
      return;
    }
    if (form.description.length > 5000) {
      setError('Description cannot exceed 5000 characters.');
      return;
    }

    setIsSavingMetadata(true);
    setError('');
    setMsg('');

    try {
      const res = await updateClipPublishMetadata(selectedClip.id, {
        title: cleanTitle,
        description: form.description,
        tags: form.tags,
        category: form.category,
        license: form.license,
        privacy: form.privacy,
        made_for_kids: form.madeForKids,
        age_restricted: form.ageRestricted,
        publish_destination_id: selectedDestinationId || null,
      });

      const savedMeta = res.metadata;
      setSelectedClip((prev: any) => prev ? {
        ...prev,
        title: savedMeta.title,
        description: savedMeta.description,
        tags: savedMeta.tags.join(', '),
        category: savedMeta.category,
        license: savedMeta.license,
        privacy: savedMeta.privacy,
        made_for_kids: savedMeta.made_for_kids,
        age_restricted: savedMeta.age_restricted,
        publish_destination_id: savedMeta.publish_destination_id,
      } : prev);

      setClips((prevClips: any[]) => prevClips.map((c: any) =>
        c.id === selectedClip.id
          ? { ...c, title: savedMeta.title, description: savedMeta.description, tags: savedMeta.tags.join(', ') }
          : c
      ));

      setQueue((prevQueue: PublishQueueItem[]) => prevQueue.map(q =>
        q.id === selectedClip.id
          ? { ...q, title: savedMeta.title }
          : q
      ));

      setMsg('💾 Clip metadata saved successfully!');
      setMetadataDirty(false);
    } catch (err: any) {
      setError(err.message || 'Failed to save clip metadata.');
    } finally {
      setIsSavingMetadata(false);
    }
  };

  // Destination preview info for outro breakdown
  useEffect(() => {
    const clipId = selectedClip?.id;
    if (!clipId || !previewTab || previewTab === 'base') {
      setTimeout(() => setPreviewInfo(null), 0);
      return;
    }
    let isCancelled = false;
    setTimeout(() => {
      if (!isCancelled) setPreviewInfoLoading(true);
    }, 0);
    getClipDestinationPreviewInfo(clipId, previewTab)
      .then(info => {
        if (!isCancelled) {
          setPreviewInfo(info);
          setPreviewInfoLoading(false);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setPreviewInfo(null);
          setPreviewInfoLoading(false);
        }
      });
    return () => { isCancelled = true; };
  }, [selectedClip?.id, previewTab]);

  const handleToggleDestination = async (destId: string, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...selectedDestinationIds, destId].filter(Boolean)))
      : selectedDestinationIds.filter(id => id !== destId);
    setSelectedDestinationIds(next);
    setSelectedDestinationId(next[0] || '');
    if (next[0] && previewTab === 'base') {
      setPreviewTab(next[0]);
    } else if (previewTab === destId && !checked) {
      setPreviewTab(next[0] || 'base');
    }
    if (selectedClip) {
      try {
        await updateClipDestinations(selectedClip.id, next);
      } catch (err: any) {
        console.error('Failed to update clip destinations:', err);
      }
    }
  };

  const handleCancelTarget = async (targetId: string) => {
    setTargetActionLoading(prev => ({ ...prev, [targetId]: 'cancel' }));
    try {
      const res = await cancelPublishTarget(targetId);
      setMsg(`Target cancelled: ${res.message}`);
      fetchQueue();
    } catch (err: any) {
      setError(err.message || 'Failed to cancel target');
    } finally {
      setTargetActionLoading(prev => ({ ...prev, [targetId]: null }));
    }
  };

  const handleRetryTarget = async (targetId: string, force: boolean = false) => {
    setTargetActionLoading(prev => ({ ...prev, [targetId]: 'retry' }));
    try {
      const res = await retryPublishTarget(targetId, force);
      setMsg(`Target queued for retry: ${res.message}`);
      fetchQueue();
    } catch (err: any) {
      setError(err.message || 'Failed to retry target');
    } finally {
      setTargetActionLoading(prev => ({ ...prev, [targetId]: null }));
    }
  };

  const handleCancelPublish = async (clipId: string) => {
    setActionLoading(prev => ({ ...prev, [clipId]: 'cancel' }));
    try {
      const res = await cancelPublish(clipId);
      setMsg(`✕ ${res.message || 'Publish job cancelled'}`);
      setQueue(prev => prev.map(item => item.id === clipId ? { ...item, publish_status: res.status || 'cancelled', publish_stage: 'cancelled' } : item));
      await fetchQueue();
    } catch (err: any) {
      setError(err.message || 'Failed to cancel publish job');
    } finally {
      setActionLoading(prev => ({ ...prev, [clipId]: null }));
    }
  };

  const handleRetryPublish = async (clipId: string, force: boolean = false) => {
    setActionLoading(prev => ({ ...prev, [clipId]: 'retry' }));
    try {
      const res = await retryPublish(clipId, force);
      setMsg(`🚀 ${res.message || 'Retry publication queued successfully.'}`);
      setQueue(prev => prev.map(item => item.id === clipId ? { ...item, publish_status: 'queued', publish_stage: 'queued', publish_error: null } : item));
      await fetchQueue();
    } catch (err: any) {
      setError(err.message || 'Failed to retry publish job');
    } finally {
      setActionLoading(prev => ({ ...prev, [clipId]: null }));
    }
  };

  const handleActionSubmit = async () => {
    if (!selectedClip) return;

    if (activePlatform === 'instagram') {
      await handlePublishInstagramReel();
      return;
    }

    if (activePlatform !== 'youtube') {
      setError('Please select a valid publishing platform.');
      return;
    }

    if (selectedDestinationIds.length === 0) {
      setError('Please select at least one publishing destination channel before publishing to YouTube.');
      return;
    }
    const unauthorized = selectedDestinationIds
      .map(id => destinations.find(d => d.id === id))
      .filter(d => !d || d.is_authorized === false);
    if (unauthorized.length > 0) {
      setError(`Destination "${unauthorized[0]?.channel_name || 'selected'}" requires re-authorization.`);
      return;
    }

    setPublishing(true);
    setError('');
    setMsg('');
    const statusMessages: string[] = [];

    // Optimistically update selected clip publish_status so UI reflects immediate activity
    if (selectedClip) {
      const nextStatus = form.scheduleDate ? 'scheduled' : 'queued';
      setSelectedClip((prev: any) => prev ? { ...prev, publish_status: nextStatus } : prev);
      setClips((prev: any[]) => prev.map((c: any) => c.id === selectedClip.id ? { ...c, publish_status: nextStatus } : c));
    }

    try {
      if (form.scheduleDate) {
        await schedulePublish({
          clip_id: selectedClip.id,
          destination_ids: selectedDestinationIds,
          destination_channel_id: selectedDestinationIds[0],
          scheduled_at: new Date(form.scheduleDate).toISOString(),
          title: form.title,
          description: form.description,
          privacy: form.privacy,
          made_for_kids: form.madeForKids,
          age_restricted: form.ageRestricted,
          tags: form.tags,
          category: form.category,
          license: form.license
        });
        statusMessages.push(`📅 YouTube scheduled for ${new Date(form.scheduleDate).toLocaleString()}`);
      } else {
        await publishNow({
          clip_id: selectedClip.id,
          destination_ids: selectedDestinationIds,
          destination_channel_id: selectedDestinationIds[0],
          title: form.title,
          description: form.description,
          privacy: form.privacy,
          made_for_kids: form.madeForKids,
          age_restricted: form.ageRestricted,
          tags: form.tags,
          category: form.category,
          license: form.license,
          force: true
        });
        statusMessages.push('🚀 YouTube Shorts upload queued');
      }

      setMsg(statusMessages.join(' | ') + '. Track real-time upload progress in the Publishing Queue.');
      await fetchQueue();
    } catch (e: any) {
      setError(e.message || 'Publish operations failed');
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishInstagramReel = async () => {
    if (!selectedClip) return;
    const effectiveAccountId = selectedInstagramAccountId || (instagramAccounts[0]?.id);
    if (!effectiveAccountId) {
      setError('No Instagram account connected. Please connect a Meta Professional Instagram account in Channels & Integrations first.');
      return;
    }
    setPublishing(true);
    setError('');
    setMsg('');

    try {
      const igRes = await apiPublishToInstagram(selectedClip.id, {
        account_id: effectiveAccountId,
        caption: instagramCaption || undefined,
        share_to_feed: instagramShareToFeed,
      });
      setMsg(`📸 Instagram Reel queued successfully! (Post: ${igRes.post_id?.slice(0, 8) || 'active'}). Track progress in the Publishing Queue.`);
      await fetchQueue();
    } catch (e: any) {
      setError(e.message || 'Failed to publish to Instagram Reels');
    } finally {
      setPublishing(false);
    }
  };

  const handleSubmitOAuthUrl = async () => {
    const trimmedUrl = oauthPasteUrl.trim();
    if (!trimmedUrl) {
      setError('Please paste the authorization URL or code');
      return;
    }
    
    setSubmitAuthLoading(true);
    setError('');
    setMsg('');
    
    try {
      await submitOAuthCode(trimmedUrl);
      setMsg('✅ YouTube account connected successfully!');
      setOAuthPasteUrl('');
      await getAuthStatus().then(setAuthInfo).catch(() => {});
    } catch (e: any) {
      console.error('[OAuth Error]', e);
      setError(e.message || 'Failed to authenticate with YouTube. Make sure you pasted the complete URL with the code parameter.');
    }
    setSubmitAuthLoading(false);
  };

  const currentPrivacy = form.scheduleDate 
    ? { label: 'Scheduled', icon: <GlobeIcon /> }
    : (form.privacy === 'unlisted' ? { label: 'Unlisted', icon: <EyeOffIcon /> }
       : form.privacy === 'private' ? { label: 'Private', icon: <LockIcon /> }
       : { label: 'Public', icon: <GlobeIcon /> });

  const isSubmitDisabled =
    publishing ||
    !selectedClip ||
    !form.title.trim() ||
    !selectedDestinationId ||
    destinations.find(d => d.id === selectedDestinationId)?.is_authorized === false;

  // Active account for Instagram simulator
  const activeIgAccount = instagramAccounts.find(a => a.id === selectedInstagramAccountId) || (
    instagramAccounts.length > 0 ? instagramAccounts[0] : {
      id: 'mock_ig_account_1',
      username: 'gtavibes_official',
      account_name: 'GTA Vibes Official',
      ig_user_id: '17841400000000',
      fb_page_id: '100000000000',
      is_active: true
    }
  );

  const previewVideoUrl = previewTab === 'base' || !selectedDestinationId
    ? (selectedClip ? `/api/clips/${selectedClip.id}/preview` : '')
    : (selectedClip ? getClipDestinationPreviewUrl(selectedClip.id, previewTab) : '');

  return (
    <div className="animate-fade-up">
      {/* Top Header with Prominent Segmented Platform Switcher */}
      <div style={{ marginBottom: 24, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif", display: 'flex', alignItems: 'center', gap: 10, margin: 0 }} className="gradient-text">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, color: '#818cf8' }}>
              <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>
              <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>
              <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/>
              <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>
            </svg>
            ClipForge
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginTop: 4, margin: '4px 0 0 0' }}>
            Multi-Platform Publish Studio — Short-form syndication across YouTube Shorts &amp; Instagram Reels.
          </p>
        </div>

        {/* Segmented Platform Toggle Pills */}
        <div className="platform-pill-toggle">
          <button
            type="button"
            data-testid="tab-platform-youtube"
            className={`platform-pill-btn ${activePlatform === 'youtube' ? 'youtube-active' : ''}`}
            onClick={() => handlePlatformSwitch('youtube')}
          >
            <span>▶</span>
            <span>YouTube Shorts</span>
          </button>
          <button
            type="button"
            data-testid="tab-platform-instagram"
            className={`platform-pill-btn ${activePlatform === 'instagram' ? 'instagram-active' : ''}`}
            onClick={() => handlePlatformSwitch('instagram')}
          >
            <span>📸</span>
            <span>Instagram Reels</span>
          </button>
        </div>
      </div>

      {/* Prominent Global Top Alert Banner for Success & Errors */}
      {(msg || error) && (
        <div style={{ marginBottom: 24 }}>
          {msg && (
            <div style={{ padding: '14px 20px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)', color: '#10b981', borderRadius: 10, fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span>{msg}</span>
              <button onClick={() => setMsg('')} style={{ background: 'none', border: 'none', color: '#10b981', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>×</button>
            </div>
          )}
          {error && (
            <div style={{ padding: '14px 20px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', borderRadius: 10, fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span>⚠️ {error}</span>
              <button onClick={() => setError('')} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>×</button>
            </div>
          )}
        </div>
      )}

      {/* Auth Notification Block */}
      {activePlatform === 'youtube' && authInfo && !authInfo.authenticated && (
        <div className="glass" style={{ padding: '16px 20px', marginBottom: 28, borderColor: 'rgba(245,158,11,0.3)', background: 'rgba(245,158,11,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: 6 }}>
                ⚠️ YouTube Account Not Connected
              </h3>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
                OAuth credentials required to submit or schedule direct uploads.
              </p>
            </div>
            {authInfo.oauth_url && (
              <a href={authInfo.oauth_url} target="_blank" rel="noopener noreferrer" className="btn-primary" style={{ background: 'var(--warning)', boxShadow: 'none', color: '#0d141d' }}>
                🔗 Connect Google Account
              </a>
            )}
          </div>
        </div>
      )}

      {/* Manual OAuth Code Entry for Desktop Apps */}
      {activePlatform === 'youtube' && authInfo && !authInfo.authenticated && (
        <div className="glass" style={{ padding: 20, marginBottom: 28, borderColor: 'rgba(59,130,246,0.3)', background: 'rgba(59,130,246,0.05)' }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent)' }}>
            💻 Or Paste Authorization Code
          </h3>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
            If you selected "Desktop application" in Google Cloud Console, paste the full redirect URL or authorization code below:
          </p>
          <textarea
            placeholder="Paste the full URL (http://localhost:8080/?code=...) or just the authorization code"
            value={oauthPasteUrl}
            onChange={(e) => setOAuthPasteUrl(e.target.value)}
            style={{
              width: '100%',
              minHeight: '80px',
              padding: '10px 12px',
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              color: 'var(--text-primary)',
              fontFamily: 'monospace',
              fontSize: 12,
              marginBottom: 12,
              resize: 'vertical'
            }}
          />
          <button
            onClick={handleSubmitOAuthUrl}
            disabled={submitAuthLoading || !oauthPasteUrl.trim()}
            style={{
              padding: '8px 16px',
              background: submitAuthLoading ? 'rgba(59,130,246,0.5)' : 'var(--accent)',
              color: '#fff',
              border: 'none',
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 600,
              cursor: submitAuthLoading || !oauthPasteUrl.trim() ? 'not-allowed' : 'pointer',
              opacity: submitAuthLoading || !oauthPasteUrl.trim() ? 0.5 : 1
            }}
          >
            {submitAuthLoading ? '⏳ Authenticating...' : '✓ Submit Authorization Code'}
          </button>
        </div>
      )}

      {/* Responsive 3-Column Studio Grid: minmax(320px, 380px) minmax(380px, 480px) minmax(340px, 1fr) */}
      <div className="publish-page-grid" style={{ minWidth: 0, width: '100%' /* minmax responsive grid columns */ }}>
        
        {/* ========================================================================= */}
        {/* LEFT COLUMN: Setup, Destinations & Vision SEO                              */}
        {/* ========================================================================= */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          
          {/* Selected Clip Card (Rendered in both modes for immediate visibility & selection) */}
          <div className="glass" style={{ padding: 20 }} data-testid="visual-clip-picker">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>🎬</span> Selected Clip
              </h3>
              {selectedClip && (
                <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>
                  ID: {selectedClip.id.slice(0, 8)}
                </span>
              )}
            </div>

            {/* Video thumbnail preview with floating chips */}
            {selectedClip && (
              <div style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', marginBottom: 14, background: '#000', border: '1px solid var(--border)', aspectRatio: '16/9' }}>
                <img
                  src={thumbSrc || (selectedClip ? thumbnailUrl(selectedClip.id) : '')}
                  alt={selectedClip.title || 'Selected clip'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
                
                {/* Top-Right Watermark Chip */}
                <div style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)', padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 700, color: '#fff', border: '1px solid rgba(255,255,255,0.15)' }}>
                  VF8
                </div>

                {/* Bottom-Left Duration Chip */}
                <div style={{ position: 'absolute', bottom: 8, left: 8, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', padding: '2px 8px', borderRadius: 4, fontSize: 10.5, fontWeight: 700, color: '#fff' }}>
                  ⏱ {(selectedClip.duration || 59.4).toFixed(1)}s
                </div>

                {/* Bottom-Right Virality Score Chip */}
                <div style={{ position: 'absolute', bottom: 8, right: 8, background: 'rgba(234, 179, 8, 0.25)', border: '1px solid rgba(245, 158, 11, 0.5)', backdropFilter: 'blur(4px)', padding: '2px 8px', borderRadius: 4, fontSize: 10.5, fontWeight: 700, color: '#fbbf24' }}>
                  ★ {(selectedClip.score || 7.8).toFixed(1)}
                </div>
              </div>
            )}

            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', marginBottom: 12, lineHeight: 1.3 }}>
              {selectedClip ? selectedClip.title : "He's Been Dating Mandy All Along"}
            </div>

            {/* Publication Status & Direct Short Link Banner */}
            {selectedClip && (selectedClip.publish_status === 'published' || selectedClip.youtube_short_id) && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  borderRadius: 6,
                  marginBottom: 12,
                  gap: 8
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#10b981' }}>
                  <span>✓</span>
                  <span>Published to YouTube Shorts</span>
                </div>
                {selectedClip.youtube_short_id && (
                  <a
                    href={`https://youtube.com/shorts/${selectedClip.youtube_short_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#fff',
                      background: '#10b981',
                      padding: '3px 8px',
                      borderRadius: 4,
                      textDecoration: 'none'
                    }}
                  >
                    ▶ View Short ↗
                  </a>
                )}
              </div>
            )}
            {selectedClip && ['queued', 'uploading', 'publishing'].includes(selectedClip.publish_status) && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '9px 12px',
                  background: 'rgba(59, 130, 246, 0.12)',
                  border: '1px solid rgba(59, 130, 246, 0.35)',
                  borderRadius: 6,
                  marginBottom: 12,
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#60a5fa',
                  gap: 6
                }}
              >
                <span>⚡</span>
                <span>Uploading to YouTube Shorts ({selectedClip.publish_stage || 'in progress'})...</span>
              </div>
            )}
            {selectedClip && selectedClip.publish_status === 'failed' && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '9px 12px',
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  borderRadius: 6,
                  marginBottom: 12,
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#ef4444',
                  gap: 6
                }}
              >
                <span>⚠</span>
                <span>Publish failed: {selectedClip.publish_error || 'Check details in queue'}</span>
              </div>
            )}

            {/* Visual Clip Picker */}
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
                Switch Active Clip:
              </label>
              <VisualClipPicker
                clips={clips}
                selectedClipId={selectedClip?.id || null}
                onSelectClip={handleSelectClip}
                selectedDestinationId={selectedDestinationId}
              />
            </div>
          </div>

          {/* YOUTUBE SHORTS LEFT COLUMN CONTROLS */}
          {activePlatform === 'youtube' && (
            <>
              {/* YouTube Destinations Multi-Select Card */}
              <div className="glass" style={{ padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                    🎯 YouTube Destinations ({selectedDestinationIds.length})
                  </h3>
                  <a href="/youtube-channels" style={{ fontSize: 11, color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
                    Manage →
                  </a>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10 }}>
                  Connected channels are multi-select:
                </div>

                {destinations.length === 0 ? (
                  <div style={{ fontSize: 11, color: '#f59e0b', padding: '8px 10px', background: 'rgba(245,158,11,0.08)', borderRadius: 6, border: '1px solid rgba(245,158,11,0.2)' }}>
                    ⚠️ No authorized YouTube channels connected.{' '}
                    <a href="/youtube-channels" style={{ color: '#f59e0b', textDecoration: 'underline', fontWeight: 600 }}>Connect channel</a>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                    {destinations.map(d => {
                      const isChecked = selectedDestinationIds.includes(d.id);
                      const isUnauthorized = d.is_authorized === false;
                      return (
                        <label
                          key={d.id}
                          className="channel-checkbox"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '7px 10px',
                            borderRadius: 6,
                            background: isChecked ? 'rgba(99,102,241,0.12)' : 'rgba(255,255,255,0.02)',
                            border: isChecked ? '1px solid var(--accent)' : '1px solid var(--border)',
                            cursor: isUnauthorized ? 'not-allowed' : 'pointer',
                            opacity: isUnauthorized ? 0.6 : 1,
                            fontSize: 12
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <input
                              type="checkbox"
                              value={d.id}
                              checked={isChecked}
                              disabled={isUnauthorized}
                              onChange={e => handleToggleDestination(d.id, e.target.checked)}
                            />
                            <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              @{d.channel_name || 'Channel'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            {d.has_outro ? (
                              <span className="badge" style={{ fontSize: 9.5, background: 'rgba(99,102,241,0.15)', color: 'var(--accent)' }}>
                                {d.outro_type === 'video' ? '🎬 Video Outro' : '🖼 Image Outro'} · {d.outro_duration || 5}s
                              </span>
                            ) : (
                              <span className="badge" style={{ fontSize: 9.5, background: 'rgba(255,255,255,0.05)', color: 'var(--text-muted)' }}>
                                ⚪ No Outro
                              </span>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* Bottom Meta Pill Row */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.06)', fontSize: 11, color: 'var(--text-secondary)' }}>
                  <span style={{ padding: '3px 8px', borderRadius: 4, background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)' }}>
                    Audience: Not made for kids
                  </span>
                  <span style={{ padding: '3px 8px', borderRadius: 4, background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)' }}>
                    Category: {getCategoryName(form.category)}
                  </span>
                </div>
              </div>
            </>
          )}

          {/* INSTAGRAM REELS LEFT COLUMN CONTROLS */}
          {activePlatform === 'instagram' && (
            <>
              {/* Connected Instagram Account Card */}
              <div className="glass" style={{ padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    📸 Connected Instagram Account
                  </h3>
                  <span className="badge badge-success" style={{ fontSize: 10 }}>
                    ✓ Authorized
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, background: 'rgba(236, 72, 153, 0.08)', borderRadius: 10, border: '1px solid rgba(236, 72, 153, 0.25)' }}>
                  <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)', padding: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <div style={{ width: '100%', height: '100%', borderRadius: '50%', background: '#111', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                      📸
                    </div>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      @{activeIgAccount.username}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {activeIgAccount.account_name || 'Instagram Creator / Business'}
                    </div>
                  </div>
                </div>

                {instagramAccounts.length > 1 && (
                  <div style={{ marginTop: 12 }}>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      Switch Account:
                    </label>
                    <select
                      value={selectedInstagramAccountId}
                      onChange={e => setSelectedInstagramAccountId(e.target.value)}
                      className="input"
                      style={{ width: '100%', fontSize: 12, padding: '6px 10px' }}
                    >
                      {instagramAccounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          @{acc.username} {acc.account_name ? `(${acc.account_name})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </>
          )}

        </div>

        {/* ========================================================================= */}
        {/* CENTER COLUMN: Mobile Phone Simulator (YouTube Shorts / Instagram Reels)  */}
        {/* ========================================================================= */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', maxWidth: '100%' }}>
          
          {/* YOUTUBE SHORTS MOBILE SIMULATOR */}
          {activePlatform === 'youtube' && (
            selectedClip ? (
              <div className="yt-phone-frame" data-testid="yt-phone-simulator">
                {/* Dynamic Island pill notch */}
                <div className="dynamic-island">
                  <div className="dynamic-island-camera" />
                  <div className="dynamic-island-sensor" />
                </div>

                {/* PHONE SCREEN CONTAINER */}
                <div className="yt-phone-screen">
                  
                  {/* 1. MAIN SCREEN */}
                  {activeSubScreen === 'main' && (
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      {/* Header bar */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid #222' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                          <button 
                            style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                            onClick={() => handleSelectClip('')}
                            title="Cancel selection"
                          >
                            <BackIcon />
                          </button>
                          <span style={{ fontSize: 16, fontWeight: 700 }}>Add details</span>
                        </div>
                        
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <button
                            onClick={handleSaveMetadata}
                            disabled={isSavingMetadata || !selectedClip || !form.title.trim()}
                            data-testid="btn-save-metadata"
                            style={{
                              background: metadataDirty ? 'rgba(59, 130, 246, 0.2)' : 'rgba(255, 255, 255, 0.08)',
                              color: metadataDirty ? '#60a5fa' : '#bbb',
                              border: metadataDirty ? '1px solid rgba(59, 130, 246, 0.5)' : '1px solid #444',
                              borderRadius: 18,
                              padding: '6px 12px',
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: isSavingMetadata || !selectedClip || !form.title.trim() ? 'not-allowed' : 'pointer',
                              transition: 'all 0.2s',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4
                            }}
                            title="Save metadata draft to database without publishing"
                          >
                            {isSavingMetadata ? '⏳ Saving...' : (metadataDirty ? '💾 Save Draft •' : '✓ Saved')}
                          </button>

                          <button 
                            onClick={handleActionSubmit}
                            disabled={isSubmitDisabled}
                            style={{
                              background: isSubmitDisabled ? '#333' : '#3ea6ff',
                              color: isSubmitDisabled ? '#777' : '#000',
                              border: 'none',
                              borderRadius: 18,
                              padding: '6px 14px',
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: isSubmitDisabled ? 'not-allowed' : 'pointer',
                              transition: 'all 0.2s'
                            }}
                          >
                            {publishing ? '...' : (form.scheduleDate ? 'Schedule' : (selectedClip?.publish_status === 'published' ? 'RE-UPLOAD' : 'UPLOAD'))}
                          </button>
                        </div>
                      </div>

                      {/* Content Area */}
                      <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 16, overflowY: 'auto' }}>
                        
                        {/* Title & 9:16 Video Frame Section */}
                        <div style={{ display: 'flex', gap: 12, alignItems: 'start' }}>
                          <div style={{ flex: 1, position: 'relative' }}>
                            <textarea
                              data-testid="yt-title-input"
                              value={form.title}
                              onChange={e => {
                                setForm(f => ({ ...f, title: e.target.value.slice(0, 100) }));
                                setMetadataDirty(true);
                              }}
                              placeholder="Title your Short (e.g. #Shorts)"
                              maxLength={100}
                              style={{
                                width: '100%',
                                height: 80,
                                background: 'transparent',
                                border: 'none',
                                borderBottom: '1px solid #333',
                                color: '#fff',
                                fontSize: 14,
                                fontFamily: 'inherit',
                                resize: 'none',
                                outline: 'none',
                                padding: '4px 0',
                                lineHeight: '1.4'
                              }}
                            />
                            <div style={{ position: 'absolute', right: 0, bottom: -18, fontSize: 10, color: '#888' }}>
                              {form.title.length}/100
                            </div>
                          </div>

                          {/* 9:16 Video Frame Thumbnail */}
                          <div style={{ width: 70, height: 110, borderRadius: 8, overflow: 'hidden', background: '#000', position: 'relative', border: '1px solid #333', flexShrink: 0 }}>
                            <img 
                              src={thumbSrc || (selectedClip ? thumbnailUrl(selectedClip.id) : '')} 
                              alt="Short preview" 
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                            <div style={{ position: 'absolute', bottom: 4, right: 4, background: 'rgba(0,0,0,0.8)', padding: '1px 4px', borderRadius: 2, fontSize: 8, fontWeight: 700 }}>
                              9:16
                            </div>
                          </div>
                        </div>

                        {/* Channel selector row */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid #222' }}>
                          <div style={{ width: 32, height: 32, borderRadius: '50%', background: '#444', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            {channelInfo?.thumbnail ? (
                              <img src={channelInfo.thumbnail} alt={channelInfo.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            ) : (
                              <span style={{ fontSize: 16 }}>🎮</span>
                            )}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>
                              {destinations.find(d => d.id === selectedDestinationId)?.channel_name || channelInfo?.title || 'GTA Vibes'}
                            </div>
                            <div style={{ fontSize: 11, color: '#888' }}>
                              {channelInfo?.subscribers ? `${channelInfo.subscribers.toLocaleString()} subscribers` : '14 subscribers'}
                            </div>
                          </div>
                        </div>

                        {/* Interactive Options Rows */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {/* Visibility */}
                          <div 
                            onClick={() => setActiveSubScreen('visibility')}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', cursor: 'pointer', borderBottom: '1px solid #1a1a1a' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                              <span style={{ color: '#aaa' }}>{currentPrivacy.icon}</span>
                              <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>Visibility</div>
                                <div style={{ fontSize: 11, color: '#888' }}>{currentPrivacy.label}</div>
                              </div>
                            </div>
                            <ChevronRight />
                          </div>

                          {/* Audience */}
                          <div 
                            onClick={() => setActiveSubScreen('audience')}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', cursor: 'pointer', borderBottom: '1px solid #1a1a1a' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                              <span style={{ color: '#aaa' }}><AudienceIcon /></span>
                              <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>Select audience</div>
                                <div style={{ fontSize: 11, color: '#888' }}>{form.madeForKids ? 'Yes, made for kids' : 'No, not made for kids'}</div>
                              </div>
                            </div>
                            <ChevronRight />
                          </div>

                          {/* Category */}
                          <div 
                            onClick={() => setActiveSubScreen('attributes')}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', cursor: 'pointer', borderBottom: '1px solid #1a1a1a' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                              <span style={{ color: '#aaa' }}><AttributesIcon /></span>
                              <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>Category</div>
                                <div style={{ fontSize: 11, color: '#888' }}>{getCategoryName(form.category)}</div>
                              </div>
                            </div>
                            <ChevronRight />
                          </div>

                          {/* Description */}
                          <div 
                            onClick={() => setActiveSubScreen('description')}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', cursor: 'pointer' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                              <span style={{ color: '#aaa' }}><DescriptionIcon /></span>
                              <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>Description</div>
                                <div style={{ fontSize: 11, color: '#888', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {form.description || 'Add description'}
                                </div>
                              </div>
                            </div>
                            <ChevronRight />
                          </div>
                        </div>

                      </div>

                      {/* Large Red Gradient 'Upload Short' Action Button */}
                      <div style={{ padding: 14, borderTop: '1px solid #222' }}>
                        <button
                          onClick={handleActionSubmit}
                          disabled={isSubmitDisabled}
                          style={{
                            width: '100%',
                            background: isSubmitDisabled ? '#2c2c2c' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                            color: isSubmitDisabled ? '#666' : '#ffffff',
                            border: 'none',
                            borderRadius: 22,
                            padding: '13px 0',
                            fontSize: 14,
                            fontWeight: 700,
                            cursor: isSubmitDisabled ? 'not-allowed' : 'pointer',
                            transition: 'all 0.2s',
                            boxShadow: isSubmitDisabled ? 'none' : '0 4px 16px rgba(239, 68, 68, 0.4)'
                          }}
                        >
                          {publishing ? 'Publishing Pipeline Active...' : (form.scheduleDate ? 'Schedule Upload' : (selectedClip?.publish_status === 'published' ? 'Re-upload to YouTube' : 'Upload Short'))}
                        </button>
                      </div>

                    </div>
                  )}

                  {/* 2. DESCRIPTION SUBSCREEN */}
                  {activeSubScreen === 'description' && (
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                        <button 
                          style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                          onClick={() => setActiveSubScreen('main')}
                        >
                          <BackIcon />
                        </button>
                        <span style={{ fontSize: 16, fontWeight: 700 }}>Add description</span>
                      </div>
                      <div style={{ flex: 1, padding: 16, position: 'relative' }}>
                        <textarea
                          value={form.description}
                          onChange={e => {
                            setForm(f => ({ ...f, description: e.target.value.slice(0, 5000) }));
                            setMetadataDirty(true);
                          }}
                          placeholder="Describe your short video here..."
                          maxLength={5000}
                          style={{
                            width: '100%',
                            height: '90%',
                            background: 'transparent',
                            border: 'none',
                            color: '#fff',
                            fontSize: 14,
                            fontFamily: 'inherit',
                            resize: 'none',
                            outline: 'none',
                            lineHeight: '1.5'
                          }}
                        />
                        <div style={{ position: 'absolute', right: 16, bottom: 16, fontSize: 11, color: '#888' }}>
                          {form.description.length}/5000
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 3. VISIBILITY SUBSCREEN */}
                  {activeSubScreen === 'visibility' && (
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                        <button 
                          style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                          onClick={() => setActiveSubScreen('main')}
                        >
                          <BackIcon />
                        </button>
                        <span style={{ fontSize: 16, fontWeight: 700 }}>Visibility</span>
                      </div>
                      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 18 }}>
                        <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                          <input 
                            type="radio" 
                            name="privacy" 
                            value="public"
                            checked={form.privacy === 'public'}
                            onChange={() => {
                              setForm(f => ({ ...f, privacy: 'public' }));
                              setMetadataDirty(true);
                            }}
                            style={{ marginTop: 4 }}
                          />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>Public</div>
                            <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Everyone can watch your video</div>
                          </div>
                        </label>
                        <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                          <input 
                            type="radio" 
                            name="privacy" 
                            value="unlisted"
                            checked={form.privacy === 'unlisted'}
                            onChange={() => {
                              setForm(f => ({ ...f, privacy: 'unlisted' }));
                              setMetadataDirty(true);
                            }}
                            style={{ marginTop: 4 }}
                          />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>Unlisted</div>
                            <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Anyone with the link can watch your video</div>
                          </div>
                        </label>
                        <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                          <input 
                            type="radio" 
                            name="privacy" 
                            value="private"
                            checked={form.privacy === 'private'}
                            onChange={() => {
                              setForm(f => ({ ...f, privacy: 'private' }));
                              setMetadataDirty(true);
                            }}
                            style={{ marginTop: 4 }}
                          />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>Private</div>
                            <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Only you and people you choose can watch</div>
                          </div>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* 4. AUDIENCE SUBSCREEN */}
                  {activeSubScreen === 'audience' && (
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                        <button 
                          style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                          onClick={() => setActiveSubScreen('main')}
                        >
                          <BackIcon />
                        </button>
                        <span style={{ fontSize: 16, fontWeight: 700 }}>Audience</span>
                      </div>
                      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 18 }}>
                        <label style={{ display: 'flex', alignItems: 'start', gap: 12, cursor: 'pointer' }}>
                          <input 
                            type="radio" 
                            name="madeForKids" 
                            checked={form.madeForKids === true}
                            onChange={() => {
                              setForm(f => ({ ...f, madeForKids: true }));
                              setMetadataDirty(true);
                            }}
                            style={{ marginTop: 3 }}
                          />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>Yes, it's made for kids</div>
                          </div>
                        </label>
                        <label style={{ display: 'flex', alignItems: 'start', gap: 12, cursor: 'pointer' }}>
                          <input 
                            type="radio" 
                            name="madeForKids" 
                            checked={form.madeForKids === false}
                            onChange={() => {
                              setForm(f => ({ ...f, madeForKids: false }));
                              setMetadataDirty(true);
                            }}
                            style={{ marginTop: 3 }}
                          />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>No, it's not made for kids</div>
                          </div>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* 5. ATTRIBUTES SUBSCREEN */}
                  {activeSubScreen === 'attributes' && (
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                        <button 
                          style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                          onClick={() => setActiveSubScreen('main')}
                        >
                          <BackIcon />
                        </button>
                        <span style={{ fontSize: 16, fontWeight: 700 }}>Attributes</span>
                      </div>
                      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <div>
                          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#aaa', marginBottom: 6 }}>
                            Category
                          </label>
                          <select
                            value={form.category}
                            onChange={e => {
                              setForm(f => ({ ...f, category: e.target.value }));
                              setMetadataDirty(true);
                            }}
                            className="input"
                            style={{ width: '100%', fontSize: 12 }}
                          >
                            <option value="20">Gaming</option>
                            <option value="24">Entertainment</option>
                            <option value="23">Comedy</option>
                            <option value="22">People &amp; Blogs</option>
                            <option value="28">Science &amp; Tech</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#aaa', marginBottom: 6 }}>
                            License
                          </label>
                          <select
                            value={form.license}
                            onChange={e => {
                              setForm(f => ({ ...f, license: e.target.value }));
                              setMetadataDirty(true);
                            }}
                            className="input"
                            style={{ width: '100%', fontSize: 12 }}
                          >
                            <option value="youtube">Standard YouTube License</option>
                            <option value="creativeCommon">Creative Commons - Attribution</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}

                </div>
              </div>
            ) : (
              <div className="glass" style={{ padding: '40px 20px', width: '100%', maxWidth: 360, minHeight: 400, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 48, marginBottom: 16 }}>📱</div>
                <h4 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>Simulator Offline</h4>
                <p style={{ fontSize: 12, lineHeight: 1.4 }}>
                  Select a video clip from the left list to initialize high-fidelity YouTube Mobile screen emulation.
                </p>
              </div>
            )
          )}

          {/* INSTAGRAM REELS AUTHENTIC 9:16 MOBILE SIMULATOR */}
          {activePlatform === 'instagram' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
              <div className="ig-phone-frame" data-testid="ig-phone-simulator">
                {/* Dynamic Island pill notch */}
                <div className="dynamic-island">
                  <div className="dynamic-island-camera" />
                  <div className="dynamic-island-sensor" />
                </div>

                {/* PHONE SCREEN CONTAINER */}
                <div className="ig-phone-screen">
                  
                  {/* Status Bar */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px 4px', fontSize: 12, fontWeight: 700, color: '#fff', zIndex: 30 }}>
                    <span>9:18</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                      <span>5G</span>
                      <span>📶</span>
                      <span>🔋 100%</span>
                    </div>
                  </div>

                  {/* Reels Top Bar */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 16px', zIndex: 30 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 18, fontWeight: 800 }}>
                      <span style={{ fontSize: 16 }}>‹</span>
                      <span>Reels</span>
                    </div>
                    <div style={{ cursor: 'pointer', padding: 4 }}>
                      <CameraIcon />
                    </div>
                  </div>

                  {/* Vertical 9:16 Video Frame with Video / Thumbnail */}
                  <div style={{ position: 'relative', flex: 1, overflow: 'hidden', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {selectedClip ? (
                      <video
                        key={`ig-sim-${selectedClip.id}`}
                        src={`/api/clips/${selectedClip.id}/preview`}
                        poster={thumbSrc}
                        playsInline
                        muted
                        loop
                        autoPlay
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <div style={{ color: '#666', textAlign: 'center', padding: 20 }}>Select a clip to preview Reel</div>
                    )}
                    
                    {/* Bottom gradient overlay for overlay readability */}
                    <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 260, background: 'linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.4) 60%, transparent 100%)', pointerEvents: 'none', zIndex: 10 }} />

                    {/* Right Action Rail */}
                    <div className="ig-reels-action-rail">
                      <div className="ig-action-item">
                        <HeartIcon />
                        <span>229K</span>
                      </div>
                      <div className="ig-action-item">
                        <CommentIcon />
                        <span>365</span>
                      </div>
                      <div className="ig-action-item">
                        <ShareAirplaneIcon />
                        <span>Share</span>
                      </div>
                      <div className="ig-action-item">
                        <DotsIcon />
                      </div>
                      <div className="ig-action-item">
                        <div className="ig-disc-spinning" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <span style={{ fontSize: 10 }}>🎵</span>
                        </div>
                      </div>
                    </div>

                    {/* Bottom-Left Account Overlay */}
                    <div style={{ position: 'absolute', bottom: 16, left: 14, right: 70, zIndex: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {/* Account info row */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)', padding: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <div style={{ width: '100%', height: '100%', borderRadius: '50%', background: '#111', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>
                            📸
                          </div>
                        </div>
                        <span style={{ fontWeight: 700, fontSize: 13, textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>
                          @{activeIgAccount.username}
                        </span>
                        <button style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.7)', color: '#fff', borderRadius: 6, padding: '2px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                          Follow
                        </button>
                      </div>

                      {/* Curiosity Hook caption with ...more */}
                      <div style={{ fontSize: 12, lineHeight: 1.35, textShadow: '0 1px 3px rgba(0,0,0,0.8)', color: '#fff' }}>
                        <span>
                          {captionExpanded ? (instagramCaption || curiosityHook) : (curiosityHook || 'Bro survived an impossible explosion 💀🔥')}
                        </span>
                        <button 
                          onClick={() => setCaptionExpanded(!captionExpanded)} 
                          style={{ background: 'none', border: 'none', color: '#cbd5e1', fontWeight: 600, fontSize: 11, marginLeft: 4, cursor: 'pointer', padding: 0 }}
                        >
                          {captionExpanded ? ' less' : ' ...more'}
                        </button>
                      </div>

                      {/* Audio attribution ticker */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#e2e8f0', textShadow: '0 1px 2px rgba(0,0,0,0.8)' }}>
                        <span>♫</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {activeIgAccount.username} · Original Audio
                        </span>
                      </div>
                    </div>

                  </div>

                  {/* Bottom Phone Navigation Bar */}
                  <div style={{ height: 44, background: '#000', borderTop: '1px solid #1a1a1a', display: 'flex', alignItems: 'center', justifyContent: 'space-around', padding: '0 16px', zIndex: 30 }}>
                    <HomeNavIcon />
                    <SearchNavIcon />
                    <PlusNavIcon />
                    <ReelsNavIcon active />
                    <ProfileNavIcon />
                  </div>

                  {/* Home Indicator Bar */}
                  <div style={{ height: 16, background: '#000', display: 'flex', justifyContent: 'center', alignItems: 'center', paddingBottom: 4 }}>
                    <div style={{ width: 120, height: 4, background: 'rgba(255,255,255,0.4)', borderRadius: 2 }} />
                  </div>

                </div>
              </div>
            </div>
          )}

        </div>

        {/* ========================================================================= */}
        {/* RIGHT COLUMN: HD Video Player (YouTube) / AI Vision SEO Studio (Instagram) & Queue */}
        {/* ========================================================================= */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          
          {/* YOUTUBE MODE: HD Video Player with Outro breakdown */}
          {activePlatform === 'youtube' && (
            <div className="glass" style={{ padding: 20, width: '100%', minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  🎥 HD Video Player
                  <span className="badge" style={{ background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', fontSize: 10 }}>
                    HD 1080p
                  </span>
                </h3>

                {previewInfo && previewInfo.combined_duration != null && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Combined: {(previewInfo.combined_duration || 0).toFixed(1)}s
                  </span>
                )}
              </div>

              {/* YouTube Outro Breakdown Tabs */}
              {selectedClip && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('base')}
                    className={`btn-ghost ${previewTab === 'base' ? 'active' : ''}`}
                    style={{
                      fontSize: 11,
                      padding: '4px 8px',
                      borderRadius: 6,
                      background: previewTab === 'base' ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                      color: previewTab === 'base' ? '#fff' : 'var(--text-secondary)'
                    }}
                  >
                    📹 Base Clip ({selectedClip.duration?.toFixed(1) || '0.0'}s)
                  </button>
                  {Array.from(new Set(selectedDestinationIds.filter(Boolean))).map((destId, idx) => {
                    const dest = destinations.find(d => d.id === destId);
                    const isActive = previewTab === destId;
                    return (
                      <button
                        key={`dest-tab-${destId || idx}`}
                        type="button"
                        onClick={() => setPreviewTab(destId)}
                        className={`btn-ghost ${isActive ? 'active' : ''}`}
                        style={{
                          fontSize: 11,
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                          color: isActive ? '#fff' : 'var(--text-secondary)'
                        }}
                      >
                        🎯 {dest?.channel_name || destId} {dest?.has_outro ? (dest.outro_type === 'video' ? '🎬' : '🖼️') : ''}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Outro preview metadata card if applicable */}
              {previewTab !== 'base' && previewInfo && (
                <div style={{ marginBottom: 10, padding: '8px 10px', background: 'rgba(0,0,0,0.25)', borderRadius: 6, fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Duration Breakdown:</span>
                    <span style={{ fontWeight: 600 }}>
                      Base {(previewInfo.base_duration || 0).toFixed(1)}s + Outro {(previewInfo.outro_duration || 0).toFixed(1)}s = <strong>{((previewInfo.combined_duration != null ? previewInfo.combined_duration : (previewInfo.base_duration || 0) + (previewInfo.outro_duration || 0))).toFixed(1)}s</strong>
                    </span>
                  </div>
                </div>
              )}

              {/* Video Player Display */}
              <div style={{ borderRadius: 8, overflow: 'hidden', background: '#000', maxHeight: 240, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {selectedClip ? (
                  <video
                    ref={videoPlayerRef}
                    key={previewTab + '-youtube'}
                    src={previewVideoUrl}
                    controls
                    playsInline
                    style={{ width: '100%', maxHeight: 240, display: 'block' }}
                  />
                ) : (
                  <div style={{ padding: 40, color: 'var(--text-muted)', fontSize: 12 }}>
                    Select a clip to view HD preview
                  </div>
                )}
              </div>

              {/* Retention Curve / Audio Waveform Visualizer */}
              <div style={{ marginTop: 12, background: 'rgba(0,0,0,0.3)', borderRadius: 8, padding: '8px 12px', border: '1px solid rgba(255,255,255,0.05)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                  <span>Retention Curve / Audio Waveform</span>
                  <span>⏱ {selectedClip ? `${(selectedClip.duration || 59.4).toFixed(1)}s` : '0.0s'}</span>
                </div>
                <div className="waveform-container">
                  {WAVEFORM_HEIGHTS.map((h, i) => (
                    <div
                      key={i}
                      className={`waveform-bar ${i < 28 ? 'played' : ''}`}
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* INSTAGRAM MODE: AI Vision Preprocessing & Structured SEO Studio */}
          {activePlatform === 'instagram' && (
            !selectedClip ? (
              <div className="glass" style={{ padding: '36px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 36, marginBottom: 12 }}>🎯</div>
                <h4 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Frame-Aware Vision SEO Studio
                </h4>
                <p style={{ fontSize: 12, maxWidth: 300, margin: '0 auto', lineHeight: 1.4 }}>
                  Select a video clip from the left to initialize AI Keyframe Preprocessing and generate optimized Instagram Reels metadata.
                </p>
              </div>
            ) : instagramPreviewLoading ? (
              /* Engaging, Animated Live Preprocessing Card */
              <div
                className="glass"
                data-testid="vision-seo-preprocessing"
                style={{
                  padding: 22,
                  border: '1px solid rgba(236, 72, 153, 0.4)',
                  background: 'linear-gradient(135deg, rgba(236, 72, 153, 0.08) 0%, rgba(139, 92, 246, 0.08) 100%)',
                  borderRadius: 14,
                  boxShadow: '0 8px 30px rgba(236, 72, 153, 0.12)'
                }}
              >
                {/* Preprocessing Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      background: 'linear-gradient(135deg, #ec4899, #8b5cf6)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 16,
                      boxShadow: '0 0 12px rgba(236, 72, 153, 0.5)'
                    }}>
                      ✨
                    </div>
                    <div>
                      <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: '#fff' }}>
                        AI Vision Preprocessing
                      </h3>
                      <p style={{ fontSize: 11, color: '#f472b6', margin: '2px 0 0 0', fontWeight: 600 }}>
                        Frame-Aware Vision SEO Pipeline
                      </p>
                    </div>
                  </div>
                  <span className="badge" style={{ background: 'rgba(236, 72, 153, 0.2)', color: '#f472b6', border: '1px solid rgba(236, 72, 153, 0.4)', fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 12 }}>
                    ANALYZING
                  </span>
                </div>

                {/* Live Progress Bar */}
                <div style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
                    <span>Extracting Keyframes &amp; Audience Hooks</span>
                    <span style={{ color: '#f472b6', fontWeight: 700 }}>
                      {Math.min(100, Math.round(((preprocessingStep + 1) / 5) * 100))}%
                    </span>
                  </div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.06)', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{
                      height: '100%',
                      width: `${Math.min(100, Math.round(((preprocessingStep + 1) / 5) * 100))}%`,
                      background: 'linear-gradient(90deg, #ec4899, #8b5cf6, #3b82f6)',
                      borderRadius: 3,
                      transition: 'width 0.4s ease'
                    }} />
                  </div>
                </div>

                {/* Progressive Steps */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {PREPROCESSING_STEPS.map((step, idx) => {
                    const isDone = idx < preprocessingStep;
                    const isCurrent = idx === preprocessingStep;
                    return (
                      <div
                        key={step.label}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '8px 12px',
                          borderRadius: 8,
                          background: isCurrent
                            ? 'rgba(236, 72, 153, 0.12)'
                            : isDone
                              ? 'rgba(16, 185, 129, 0.06)'
                              : 'rgba(255, 255, 255, 0.02)',
                          border: isCurrent
                            ? '1px solid rgba(236, 72, 153, 0.4)'
                            : isDone
                              ? '1px solid rgba(16, 185, 129, 0.2)'
                              : '1px solid rgba(255, 255, 255, 0.04)',
                          transition: 'all 0.25s ease'
                        }}
                      >
                        <div style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 10,
                          fontWeight: 700,
                          flexShrink: 0,
                          background: isDone
                            ? '#10b981'
                            : isCurrent
                              ? 'linear-gradient(135deg, #ec4899, #8b5cf6)'
                              : 'rgba(255, 255, 255, 0.08)',
                          color: '#fff',
                          boxShadow: isCurrent ? '0 0 8px rgba(236, 72, 153, 0.6)' : 'none'
                        }}>
                          {isDone ? '✓' : isCurrent ? '⚡' : (idx + 1)}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: isCurrent ? '#fff' : isDone ? '#e2e8f0' : 'var(--text-muted)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6
                          }}>
                            <span>{step.label}</span>
                            {isCurrent && (
                              <span style={{ fontSize: 9.5, color: '#f472b6', fontWeight: 600 }}>
                                • in progress
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Structured Instagram SEO Studio */
              <div className="glass" style={{ padding: 20 }} data-testid="vision-seo-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 6, color: '#ec4899' }}>
                      <span>🎯 Frame-Aware Vision SEO Studio</span>
                    </h3>
                    {instagramPreview && (
                      instagramPreview.is_ai_generated ? (
                        <span
                          data-testid="vision-ai-active-badge"
                          style={{
                            fontSize: 10,
                            background: 'rgba(16, 185, 129, 0.15)',
                            color: '#10b981',
                            border: '1px solid rgba(16, 185, 129, 0.3)',
                            padding: '2px 8px',
                            borderRadius: 9999,
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <span style={{ fontSize: 8 }}>🟢</span> AI Vision Active
                        </span>
                      ) : (
                        <span
                          data-testid="vision-fallback-badge"
                          style={{
                            fontSize: 10,
                            background: 'rgba(245, 158, 11, 0.15)',
                            color: '#f59e0b',
                            border: '1px solid rgba(245, 158, 11, 0.3)',
                            padding: '2px 8px',
                            borderRadius: 9999,
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <span style={{ fontSize: 8 }}>🟡</span> Fallback Mode
                        </span>
                      )
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => selectedClip && fetchInstagramSEO(selectedClip.id)}
                    disabled={instagramPreviewLoading || !selectedClip}
                    style={{ fontSize: 11, color: 'var(--accent)', background: 'transparent', border: 'none', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
                  >
                    {instagramPreviewLoading ? 'Analyzing frames...' : '🔄 Re-analyze frames'}
                  </button>
                </div>

                {/* Non-AI Fallback Alert Pop-up Banner */}
                {instagramPreview && !instagramPreview.is_ai_generated && !dismissFallbackNotice && (
                  <div
                    data-testid="vision-seo-fallback-alert"
                    role="alert"
                    style={{
                      marginBottom: 16,
                      padding: '12px 14px',
                      background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.15) 0%, rgba(220, 38, 38, 0.1) 100%)',
                      border: '1px solid rgba(245, 158, 11, 0.5)',
                      borderRadius: 10,
                      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.25)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#f59e0b', fontWeight: 700, fontSize: 12 }}>
                        <span>⚠️</span>
                        <span>Heuristic Fallback Mode Engaged</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDismissFallbackNotice(true)}
                        style={{
                          background: 'rgba(255, 255, 255, 0.1)',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          fontSize: 11,
                          padding: '2px 8px',
                          borderRadius: 4,
                        }}
                        title="Dismiss notice"
                      >
                        ✕ Dismiss
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: '#fef3c7', lineHeight: 1.4, marginBottom: 6 }}>
                      <strong>Why Fallback Happened:</strong> {instagramPreview.fallback_reason || 'Cloud Multimodal Vision was unavailable. Local deterministic scene heuristics were applied.'}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)', lineHeight: 1.3 }}>
                      💡 <em>Visual frame-by-frame analysis did not run because of the error above. Verify your API keys and credits in <code>.env</code>.</em>
                    </div>
                  </div>
                )}

                {/* Visual Mood Selector */}
                <div style={{ marginBottom: 14 }}>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Visual Mood (Frame Analysis Matrix):
                  </label>
                  <select
                    value={selectedMood}
                    onChange={e => handleMoodChange(e.target.value)}
                    className="vision-seo-mood-select"
                    data-testid="ig-mood-select"
                    style={{ width: '100%', fontSize: 12, padding: '8px 10px', borderRadius: 8 }}
                  >
                    {FALLBACK_MOOD_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Curiosity Hook Input (<125 chars tracking) */}
                <div style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      Curiosity Hook (Above-the-Fold Cutoff):
                    </label>
                    <span style={{ fontSize: 11, fontWeight: 700, color: curiosityHook.length > 125 ? '#ef4444' : '#10b981' }}>
                      {curiosityHook.length}/125 chars
                    </span>
                  </div>
                  <input
                    type="text"
                    data-testid="ig-hook-input"
                    value={curiosityHook}
                    onChange={e => handleCuriosityHookChange(e.target.value)}
                    className="input"
                    maxLength={125}
                    style={{ width: '100%', fontSize: 12, padding: '8px 10px' }}
                    placeholder="Curiosity hook (<125 chars)..."
                  />
                </div>

                {/* 3-Tier Hashtags with 1-Click Toggling */}
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    3-Tier Hashtags (1-Click Interactive Toggling):
                  </div>
                  
                  {/* Tier 1: Category */}
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 10, color: '#60a5fa', fontWeight: 700, marginBottom: 3 }}>TIER 1 (Broad Category)</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {BASE_TIER1_HASHTAGS.map(tag => (
                        <span
                          key={tag}
                          data-testid={`hashtag-chip-${tag.replace('#', '')}`}
                          className={`hashtag-tier-chip hashtag-tier-1 ${activeHashtagMap[tag] ? 'active' : ''}`}
                          onClick={() => handleToggleHashtag(tag)}
                        >
                          {activeHashtagMap[tag] ? '✓ ' : '+ '}{tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Tier 2: Game / Niche */}
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 10, color: '#c084fc', fontWeight: 700, marginBottom: 3 }}>TIER 2 (Game &amp; Niche)</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {BASE_TIER2_HASHTAGS.map(tag => (
                        <span
                          key={tag}
                          data-testid={`hashtag-chip-${tag.replace('#', '')}`}
                          className={`hashtag-tier-chip hashtag-tier-2 ${activeHashtagMap[tag] ? 'active' : ''}`}
                          onClick={() => handleToggleHashtag(tag)}
                        >
                          {activeHashtagMap[tag] ? '✓ ' : '+ '}{tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Tier 3: Action / Micro */}
                  <div>
                    <div style={{ fontSize: 10, color: '#f472b6', fontWeight: 700, marginBottom: 3 }}>TIER 3 (Action / Emotion)</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {Array.from(new Set([...BASE_TIER3_HASHTAGS, ...(instagramPreview?.hashtags || [])])).map(tag => (
                        <span
                          key={tag}
                          data-testid={`hashtag-chip-${tag.replace('#', '')}`}
                          className={`hashtag-tier-chip hashtag-tier-3 ${activeHashtagMap[tag] ? 'active' : ''}`}
                          onClick={() => handleToggleHashtag(tag)}
                        >
                          {activeHashtagMap[tag] ? '✓ ' : '+ '}{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Sends-Per-Reach Micro CTA */}
                <div style={{ marginBottom: 14, padding: 10, background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, marginBottom: 2 }}>
                    Sends-Per-Reach Viral CTA
                  </div>
                  <div style={{ fontSize: 12, fontStyle: 'italic', color: '#cbd5e1' }}>
                    "{microCta}"
                  </div>
                </div>

                {/* Full Instagram Caption */}
                <div style={{ marginBottom: 12 }}>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>
                    Full Instagram Caption (Editable):
                  </label>
                  <textarea
                    data-testid="ig-caption-input"
                    value={instagramCaption}
                    onChange={e => setInstagramCaption(e.target.value)}
                    rows={4}
                    className="input"
                    style={{ width: '100%', fontSize: 11, resize: 'vertical' }}
                    placeholder="Instagram caption with curiosity hook, body, CTA, and 3-tier hashtags..."
                  />
                </div>

                {/* Share to Profile Feed Toggle */}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer', fontWeight: 600, marginBottom: 14 }}>
                  <input
                    type="checkbox"
                    checked={instagramShareToFeed}
                    onChange={e => setInstagramShareToFeed(e.target.checked)}
                  />
                  <span>Also share Reel to Profile Feed</span>
                </label>

                {/* Estimated Virality Potential meter */}
                <div style={{ marginBottom: 16, padding: '10px 12px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 11 }}>
                    <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Estimated Virality Potential:</span>
                    <span style={{ fontWeight: 700, color: '#fbbf24' }}>★ 9.4 / 10.0 (High Retention)</span>
                  </div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: '94%', background: 'linear-gradient(90deg, #f59e0b, #ec4899)', borderRadius: 3 }} />
                  </div>
                </div>

                {/* Glowing Publish Reel to Instagram button at the bottom of the right panel */}
                <button
                  type="button"
                  onClick={handlePublishInstagramReel}
                  disabled={publishing || !selectedClip}
                  style={{
                    width: '100%',
                    background: publishing ? '#2c2c2c' : 'linear-gradient(135deg, #ec4899, #8b5cf6)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 12,
                    padding: '13px 20px',
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: publishing || !selectedClip ? 'not-allowed' : 'pointer',
                    boxShadow: publishing ? 'none' : '0 0 20px rgba(236, 72, 153, 0.5), 0 4px 15px rgba(139, 92, 246, 0.4)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    transition: 'all 0.2s ease'
                  }}
                >
                  {publishing ? '⏳ Publishing Reel...' : '🚀 Publish Reel to Instagram'}
                </button>
              </div>
            )
          )}

          {/* Bottom Card: Live Publishing Queue */}
          <div className="glass" style={{ padding: 20, width: '100%', minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  📋 Publishing Queue
                  {queue.length > 0 && (
                    <span style={{ fontSize: 11, background: 'rgba(255,255,255,0.08)', padding: '2px 8px', borderRadius: 12, color: 'var(--text-secondary)' }}>
                      {queue.length}
                    </span>
                  )}
                </h3>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#10b981', background: 'rgba(16,185,129,0.12)', padding: '2px 8px', borderRadius: 10, fontWeight: 600 }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
                  Live feed
                </span>
              </div>

              <button
                onClick={fetchQueue}
                disabled={queueLoading}
                data-testid="btn-refresh-queue"
                style={{
                  background: 'transparent',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: '4px 10px',
                  color: 'var(--text-secondary)',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: queueLoading ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.15s ease'
                }}
              >
                <span style={{ display: 'inline-block', transform: queueLoading ? 'rotate(180deg)' : 'none', transition: 'transform 0.4s ease' }}>🔄</span>
                Refresh
              </button>

              <button
                type="button"
                onClick={handleClearQueue}
                disabled={clearingQueue || (queueTab === 'youtube' ? queue.length === 0 : instagramPosts.length === 0)}
                data-testid="btn-clear-queue"
                style={{
                  background: 'rgba(239, 68, 68, 0.08)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: 6,
                  padding: '4px 10px',
                  color: '#f87171',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: (clearingQueue || (queueTab === 'youtube' ? queue.length === 0 : instagramPosts.length === 0)) ? 'not-allowed' : 'pointer',
                  opacity: (queueTab === 'youtube' ? queue.length === 0 : instagramPosts.length === 0) ? 0.45 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.15s ease'
                }}
                title={queueTab === 'youtube' ? 'Clear YouTube Publish Queue' : 'Clear Instagram Post History'}
              >
                <span>🗑️</span>
                {clearingQueue ? 'Clearing...' : 'Clear Queue'}
              </button>
            </div>

            {/* Dedicated Platform Queue Switcher */}
            <div style={{
              display: 'flex',
              gap: 6,
              background: 'rgba(15, 23, 42, 0.45)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              padding: 4,
              borderRadius: 8,
              marginBottom: 14
            }}>
              <button
                type="button"
                onClick={() => setQueueTab('youtube')}
                data-testid="queue-tab-youtube"
                style={{
                  flex: 1,
                  padding: '7px 12px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: queueTab === 'youtube' ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid transparent',
                  background: queueTab === 'youtube' ? 'rgba(239, 68, 68, 0.16)' : 'transparent',
                  color: queueTab === 'youtube' ? '#f87171' : 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  transition: 'all 0.18s ease'
                }}
              >
                <span>📺 YouTube Shorts</span>
                <span style={{
                  fontSize: 10,
                  fontWeight: 800,
                  background: queueTab === 'youtube' ? 'rgba(239, 68, 68, 0.3)' : 'rgba(255,255,255,0.06)',
                  color: queueTab === 'youtube' ? '#ffffff' : 'var(--text-muted)',
                  padding: '1px 6px',
                  borderRadius: 10
                }}>
                  {queue.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setQueueTab('instagram')}
                data-testid="queue-tab-instagram"
                style={{
                  flex: 1,
                  padding: '7px 12px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: queueTab === 'instagram' ? '1px solid rgba(236, 72, 153, 0.4)' : '1px solid transparent',
                  background: queueTab === 'instagram' ? 'rgba(236, 72, 153, 0.16)' : 'transparent',
                  color: queueTab === 'instagram' ? '#ec4899' : 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  transition: 'all 0.18s ease'
                }}
              >
                <span>📸 Instagram Reels</span>
                <span style={{
                  fontSize: 10,
                  fontWeight: 800,
                  background: queueTab === 'instagram' ? 'rgba(236, 72, 153, 0.3)' : 'rgba(255,255,255,0.06)',
                  color: queueTab === 'instagram' ? '#ffffff' : 'var(--text-muted)',
                  padding: '1px 6px',
                  borderRadius: 10
                }}>
                  {instagramPosts.length}
                </span>
              </button>
            </div>
            
            {/* YOUTUBE SHORTS TAB */}
            {queueTab === 'youtube' && (
              queue.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '36px 0', color: 'var(--text-muted)' }}>
                  <div style={{ fontSize: 32, marginBottom: 8 }}>📺</div>
                  <div style={{ fontSize: 12 }}>No YouTube Shorts currently in queue.</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 'calc(100vh - 380px)', overflowY: 'auto', paddingRight: 4 }}>
                  {/* Render YouTube Shorts Publish Queue Items */}
                {queue.map(q => {
                  const matchingClip = clips.find(c => c.id === q.id);
                  const destinationChannel = destinations.find(d => d.id === q.publish_destination_id);
                  const canCancel = ['queued', 'scheduled', 'draft', 'uploading', 'finalizing', 'publishing'].includes(q.publish_status);
                  const canRetry = ['failed', 'cancelled', 'manual_review'].includes(q.publish_status);
                  const isUploading = ['uploading', 'finalizing', 'publishing'].includes(q.publish_status);
                  const isManualReview = q.publish_status === 'manual_review';

                  let badgeClass = 'badge-warning';
                  let badgeIcon = '⏱';
                  let badgeText = q.publish_status;

                  if (q.publish_status === 'published') {
                    badgeClass = 'badge-success';
                    badgeIcon = '✓';
                    badgeText = 'published';
                  } else if (q.publish_status === 'failed') {
                    badgeClass = 'badge-danger';
                    badgeIcon = '⚠';
                    badgeText = 'failed';
                  } else if (q.publish_status === 'cancelled') {
                    badgeClass = '';
                    badgeIcon = '✕';
                    badgeText = 'cancelled';
                  } else if (q.publish_status === 'cancelling') {
                    badgeClass = 'badge-warning';
                    badgeIcon = '⏳';
                    badgeText = 'cancelling...';
                  } else if (q.publish_status === 'manual_review') {
                    badgeClass = 'badge-warning';
                    badgeIcon = '🔍';
                    badgeText = 'manual review';
                  } else if (isUploading) {
                    if (q.publish_stage === 'cadence_wait' || q.publish_stage === 'cooldown') {
                      badgeClass = 'badge-warning';
                      badgeIcon = '⏳';
                      badgeText = 'cooldown / rate limit';
                    } else {
                      badgeClass = '';
                      badgeIcon = '⚡';
                      badgeText = q.publish_stage ? `${q.publish_stage} (${q.publish_progress || 0}%)` : `uploading (${q.publish_progress || 0}%)`;
                    }
                  } else if (q.publish_status === 'scheduled') {
                    badgeClass = '';
                    badgeIcon = '📅';
                    badgeText = 'scheduled';
                  }

                  return (
                    <div 
                      key={q.id} 
                      data-testid={`publish-queue-item-${q.id}`}
                      style={{ 
                        padding: 12, 
                        borderRadius: 10, 
                        background: 'rgba(255,255,255,0.02)', 
                        border: '1px solid var(--border)', 
                        fontSize: 12,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        transition: 'border-color 0.2s ease'
                      }}
                    >
                      {/* Top Row: Square Thumbnail + Details + Badge */}
                      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                        <SquareClipThumbnail
                          clipId={q.id}
                          alt={q.title || 'Published Short'}
                          size={56}
                          youtubeShortId={q.youtube_short_id}
                        />

                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                            <div 
                              style={{ 
                                fontWeight: 600, 
                                color: 'var(--text-primary)', 
                                overflow: 'hidden', 
                                textOverflow: 'ellipsis', 
                                whiteSpace: 'nowrap', 
                                maxWidth: 170,
                                fontSize: 13,
                              }} 
                              title={q.title || 'Untitled Short'}
                            >
                              {q.title || 'Untitled Short'}
                            </div>
                            <span 
                              className={`badge ${badgeClass}`} 
                              style={{ 
                                fontSize: 9, 
                                textTransform: 'uppercase', 
                                letterSpacing: '0.04em',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                                whiteSpace: 'nowrap',
                                padding: '2px 6px',
                                flexShrink: 0
                              }}
                            >
                              <span>{badgeIcon}</span>
                              <span>{badgeText}</span>
                            </span>
                          </div>

                          {/* Source Video Title */}
                          <div 
                            style={{ 
                              fontSize: 11, 
                              color: 'var(--text-muted)', 
                              overflow: 'hidden', 
                              textOverflow: 'ellipsis', 
                              whiteSpace: 'nowrap' 
                            }}
                            title={matchingClip?.source_title ? `Source: ${matchingClip.source_title}` : 'Source video'}
                          >
                            Source: {matchingClip?.source_title || 'Original Video'}
                          </div>

                          {/* Channel & Timestamp Info */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                            <span style={{ padding: '1px 5px', borderRadius: 3, background: 'rgba(239,68,68,0.1)', color: '#ef4444', fontWeight: 600 }}>
                              ▶ Shorts
                            </span>
                            {destinationChannel && (
                              <span style={{ color: 'var(--accent)', fontWeight: 500 }} title={`Target: ${destinationChannel.channel_name}`}>
                                📺 {destinationChannel.channel_name}
                              </span>
                            )}
                            <span>
                              {q.publish_status === 'published'
                                ? (q.published_at ? new Date(q.published_at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : '')
                                : (q.scheduled_at ? new Date(q.scheduled_at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : (
                                  q.publish_started_at ? new Date(q.publish_started_at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : ''
                                ))
                              }
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* In-flight progress bar */}
                      {isUploading && (
                        <div style={{ marginTop: 2, display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ height: 4, width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: 2, overflow: 'hidden' }}>
                            <div 
                              style={{ 
                                height: '100%', 
                                width: `${Math.max(q.publish_progress || 0, 5)}%`, 
                                background: 'linear-gradient(90deg, #3b82f6, #8b5cf6)', 
                                transition: 'width 0.3s ease' 
                              }} 
                            />
                          </div>
                        </div>
                      )}

                      {/* Multi-Destination Targets Section */}
                      {q.targets && q.targets.length > 0 && (
                        <div style={{ marginTop: 4, padding: '8px 10px', background: 'rgba(0,0,0,0.25)', borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)' }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>
                            <span>🎯 Destination Targets ({q.targets.length})</span>
                            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Independent routing &amp; outros</span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {q.targets.map((target: PublishTarget, tIdx: number) => {
                              const tDest = destinations.find(d => d.id === target.destination_id);
                              const tName = target.destination_name || tDest?.channel_name || target.destination_id;
                              const isTargetLoading = targetActionLoading[target.id] !== null && targetActionLoading[target.id] !== undefined;
                              return (
                                <div
                                  key={target.id || `target-${target.destination_id || tIdx}`}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 8,
                                    padding: '6px 8px',
                                    borderRadius: 6,
                                    background: 'rgba(255,255,255,0.02)',
                                    border: '1px solid var(--border)',
                                    fontSize: 11
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      📺 {tName}
                                    </span>
                                    {target.has_outro ? (
                                      <span className="badge" style={{ fontSize: 9, background: 'rgba(99,102,241,0.15)', color: 'var(--accent)' }}>
                                        {target.outro_type === 'video' ? '🎬' : '🖼️'} {target.outro_duration || 5}s
                                      </span>
                                    ) : (
                                      <span className="badge" style={{ fontSize: 9, opacity: 0.6 }}>⚪ No Outro</span>
                                    )}
                                  </div>

                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                    <span
                                      className={`badge ${
                                        target.status === 'published' ? 'badge-success' :
                                        target.status === 'failed' ? 'badge-danger' :
                                        target.status === 'rendering_outro' || target.status === 'publishing' ? 'badge-primary' :
                                        'badge-warning'
                                      }`}
                                      style={{ fontSize: 9.5 }}
                                    >
                                      {target.status === 'published' ? '✓ Published' :
                                       target.status === 'rendering_outro' ? '🎬 Outro Render' :
                                       target.publish_stage === 'cadence_wait' || target.publish_stage === 'cooldown' ? '⏳ Cooldown' :
                                       target.status === 'publishing' ? '🚀 Publishing' :
                                       target.status === 'failed' ? '✕ Failed' :
                                       target.status === 'cancelled' ? 'Cancelled' : '⏳ Pending'}
                                    </span>

                                    {target.youtube_url && (
                                      <a
                                        href={target.youtube_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{ color: '#38bdf8', fontSize: 10, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2 }}
                                      >
                                        🔗 Shorts
                                      </a>
                                    )}

                                    {['failed', 'manual_review'].includes(target.status) && (
                                      <button
                                        type="button"
                                        className="btn-ghost"
                                        style={{ fontSize: 10, padding: '2px 6px', color: target.status === 'manual_review' ? '#f97316' : '#60a5fa' }}
                                        disabled={isTargetLoading}
                                        onClick={() => handleRetryTarget(target.id, target.status === 'manual_review')}
                                      >
                                        {target.status === 'manual_review' ? '⚡ Force Retry' : '🔄 Retry'}
                                      </button>
                                    )}

                                    {['pending', 'rendering_outro'].includes(target.status) && (
                                      <button
                                        type="button"
                                        className="btn-ghost"
                                        style={{ fontSize: 10, padding: '2px 6px', color: '#ef4444' }}
                                        disabled={isTargetLoading}
                                        onClick={() => handleCancelTarget(target.id)}
                                      >
                                        ✕ Cancel
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Error details box */}
                      {q.publish_error && (
                        <div style={{ 
                          padding: '6px 10px', 
                          borderRadius: 6, 
                          background: 'rgba(239, 68, 68, 0.08)', 
                          border: '1px solid rgba(239, 68, 68, 0.2)', 
                          color: '#fca5a5', 
                          fontSize: 11, 
                          lineHeight: 1.35,
                          wordBreak: 'break-word' 
                        }}>
                          <div style={{ fontWeight: 600, fontSize: 10, textTransform: 'uppercase', marginBottom: 2, color: '#ef4444' }}>
                            Error Details
                          </div>
                          {q.publish_error}
                        </div>
                      )}

                      {/* Interactive Controls Row */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          {canCancel && (
                            <button
                              onClick={() => handleCancelPublish(q.id)}
                              disabled={actionLoading[q.id] === 'cancel'}
                              data-testid={`btn-cancel-publish-${q.id}`}
                              style={{
                                background: 'rgba(239, 68, 68, 0.1)',
                                border: '1px solid rgba(239, 68, 68, 0.3)',
                                color: '#ef4444',
                                borderRadius: 6,
                                padding: '4px 10px',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: actionLoading[q.id] === 'cancel' ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4
                              }}
                            >
                              {actionLoading[q.id] === 'cancel' ? '⏳ Cancelling...' : '✕ Cancel'}
                            </button>
                          )}

                          {canRetry && (
                            <button
                              onClick={() => handleRetryPublish(q.id, isManualReview)}
                              disabled={actionLoading[q.id] === 'retry'}
                              data-testid={isManualReview ? `btn-force-retry-${q.id}` : `btn-retry-publish-${q.id}`}
                              title={isManualReview ? 'Force retry after checking YouTube remote state' : 'Retry publication'}
                              style={{
                                background: isManualReview ? 'rgba(249, 115, 22, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                                border: isManualReview ? '1px solid rgba(249, 115, 22, 0.4)' : '1px solid rgba(59, 130, 246, 0.4)',
                                color: isManualReview ? '#f97316' : '#60a5fa',
                                borderRadius: 6,
                                padding: '4px 10px',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: actionLoading[q.id] === 'retry' ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4
                              }}
                            >
                              {actionLoading[q.id] === 'retry' ? '⏳ Queuing...' : (isManualReview ? '⚠️ Force Retry' : '🔄 Retry')}
                            </button>
                          )}

                          {['queued', 'draft', 'failed', 'cancelled', 'manual_review'].includes(q.publish_status) && (
                            <button
                              onClick={() => handleSelectClip(q.id)}
                              data-testid={`btn-edit-metadata-${q.id}`}
                              title="Edit clip metadata in editor"
                              style={{
                                background: 'rgba(255, 255, 255, 0.06)',
                                border: '1px solid rgba(255, 255, 255, 0.15)',
                                color: 'var(--text-secondary)',
                                borderRadius: 6,
                                padding: '4px 10px',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4
                              }}
                            >
                              ✏️ Edit
                            </button>
                          )}
                        </div>

                        {q.youtube_short_id && (
                          <a 
                            href={q.youtube_url || `https://youtube.com/shorts/${q.youtube_short_id}`} 
                            target="_blank" 
                            rel="noopener noreferrer" 
                            data-testid={`link-youtube-${q.id}`}
                            style={{ 
                              color: 'var(--accent)', 
                              textDecoration: 'none', 
                              fontSize: 11, 
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4
                            }}
                          >
                            🔗 View Short
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
                </div>
              )
            )}

            {/* INSTAGRAM REELS QUEUE TAB */}
            {queueTab === 'instagram' && (
              instagramPosts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '36px 0', color: 'var(--text-muted)' }}>
                  <div style={{ fontSize: 32, marginBottom: 8 }}>📸</div>
                  <div style={{ fontSize: 12 }}>No Instagram Reels currently in queue.</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 'calc(100vh - 380px)', overflowY: 'auto', paddingRight: 4 }}>
                  {instagramPosts.map((igPost: any) => {
                    const matchingClip = clips.find(c => c.id === igPost.clip_id);
                    const isPublished = igPost.status === 'published';
                    const isFailed = igPost.status === 'failed' || igPost.status === 'error';
                    const isProcessing = ['in_progress', 'polling', 'uploading', 'creating_container'].includes(igPost.status);

                    let badgeClass = 'badge-warning';
                    let badgeText = '⏳ Queued';
                    let badgeStyle: React.CSSProperties = { fontSize: 9, textTransform: 'uppercase', padding: '2px 6px' };

                    if (isPublished) {
                      badgeClass = 'badge-success';
                      badgeText = '✓ Published';
                    } else if (isFailed) {
                      badgeClass = 'badge-danger';
                      badgeText = '✕ Failed';
                      badgeStyle = {
                        fontSize: 9,
                        textTransform: 'uppercase',
                        padding: '2px 6px',
                        background: 'rgba(239, 68, 68, 0.2)',
                        color: '#ef4444',
                        border: '1px solid rgba(239, 68, 68, 0.35)',
                      };
                    } else if (isProcessing) {
                      badgeClass = 'badge-warning';
                      badgeText = '⚡ Processing';
                      badgeStyle = {
                        fontSize: 9,
                        textTransform: 'uppercase',
                        padding: '2px 6px',
                        background: 'rgba(56, 189, 248, 0.18)',
                        color: '#38bdf8',
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                      };
                    }

                    return (
                      <div
                        key={`ig-post-${igPost.id}`}
                        data-testid={`publish-queue-item-${igPost.id}`}
                        data-instagram-queue-item={`instagram-queue-item-${igPost.id}`}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          background: isFailed ? 'rgba(239, 68, 68, 0.04)' : 'rgba(236, 72, 153, 0.04)',
                          border: isFailed ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid rgba(236, 72, 153, 0.25)',
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10
                        }}
                      >
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <SquareClipThumbnail
                            clipId={igPost.clip_id || selectedClip?.id || ''}
                            alt="Published Reel"
                            size={56}
                          />

                          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                                {matchingClip?.title || 'Instagram Reel'}
                              </div>
                              <span
                                className={`badge ${badgeClass}`}
                                style={badgeStyle}
                              >
                                {badgeText}
                              </span>
                            </div>

                            <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              Source: {matchingClip?.source_title || 'Original Video'}
                            </div>

                            {isFailed && (
                              <div style={{ fontSize: 10, color: '#f87171', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span>⚠</span>
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }} title={igPost.error_message || 'Media upload failed'}>
                                  {igPost.error_message || 'Media upload failed before publishing'}
                                </span>
                              </div>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                              <span style={{ padding: '1px 5px', borderRadius: 3, background: 'rgba(236, 72, 153, 0.15)', color: '#ec4899', fontWeight: 600 }}>
                                📸 Reels
                              </span>
                              <span>@{activeIgAccount.username}</span>
                              <span>
                                {igPost.created_at ? new Date(igPost.created_at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : 'Just now'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
                          {isPublished && igPost.permalink ? (
                            <a
                              href={igPost.permalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid={`link-view-reel-${igPost.id}`}
                              style={{
                                color: '#ec4899',
                                textDecoration: 'none',
                                fontSize: 11,
                                fontWeight: 600,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4
                              }}
                            >
                              🔗 View Reel
                            </a>
                          ) : isFailed ? (
                            <span style={{ color: '#ef4444', fontSize: 11, fontWeight: 500 }}>
                              Failed (Not published)
                            </span>
                          ) : (
                            <span style={{ color: '#94a3b8', fontSize: 11 }}>
                              {isProcessing ? '⏳ Polling Meta...' : 'Pending in Queue'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </div>

        </div>

      </div>
    </div>
  );
}

export default function PublishPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>Loading Multi-Platform Publish Studio...</div>}>
      <PublishPageContent />
    </Suspense>
  );
}
