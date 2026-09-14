'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { 
  listClips, 
  publishNow, 
  schedulePublish, 
  getPublishQueue, 
  getAuthStatus, 
  getChannelInfo, 
  submitOAuthCode,
  thumbnailUrl 
} from '@/lib/api';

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
  const oauthSuccess = searchParams.get('oauth');

  const [clips, setClips] = useState<any[]>([]);
  const [selectedClip, setSelectedClip] = useState<any>(null);
  const [queue, setQueue] = useState<any[]>([]);
  const [authInfo, setAuthInfo] = useState<{ authenticated: boolean; oauth_url?: string } | null>(null);
  const [channelInfo, setChannelInfo] = useState<{ id: string; title: string; thumbnail: string; subscribers: number } | null>(null);

  // Subscreen navigation inside mobile mockup: 'main' | 'description' | 'visibility' | 'audience' | 'attributes'
  const [activeSubScreen, setActiveSubScreen] = useState<'main' | 'description' | 'visibility' | 'audience' | 'attributes'>('main');

  const [form, setForm] = useState({
    title: '',
    description: '',
    privacy: 'public',
    scheduleDate: '',
    madeForKids: false,
    ageRestricted: false,
    tags: '',
    category: '22',
    license: 'youtube'
  });

  const [publishing, setPublishing] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [thumbSrc, setThumbSrc] = useState<string>('');
  
  // OAuth manual code entry
  const [oauthPasteUrl, setOAuthPasteUrl] = useState('');
  const [submitAuthLoading, setSubmitAuthLoading] = useState(false);

  useEffect(() => {
    // Handle OAuth callback redirect
    if (oauthSuccess === 'success') {
      setMsg('Γ£à YouTube account connected successfully! You can now publish videos.');
      // Refresh auth status
      getAuthStatus().then(setAuthInfo).catch(() => {});
      // Clean up URL parameter
      router.replace('/publish');
      return;
    }

    getAuthStatus().then(setAuthInfo).catch(() => {});
    listClips().then(data => {
      // Sort clips by date created / rating descending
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
            privacy: found.privacy || 'public'
          }));
        }
      }
    }).catch(() => {});
    getPublishQueue().then(setQueue).catch(() => {});
  }, [clipParam]);

  useEffect(() => {
    if (authInfo?.authenticated) {
      getChannelInfo().then(setChannelInfo).catch(err => {
        console.error('Error fetching channel details:', err);
      });
    }
  }, [authInfo]);

  const handleSelectClip = (clipId: string) => {
    const found = clips.find(c => c.id === clipId);
    if (found) {
      setSelectedClip(found);
      setThumbSrc(thumbnailUrl(found.id));
      setForm({
        title: found.title || '',
        description: found.description || '',
        privacy: found.privacy || 'public',
        scheduleDate: '',
        madeForKids: found.made_for_kids || false,
        ageRestricted: found.age_restricted || false,
        tags: found.tags || '',
        category: found.category || '22',
        license: found.license || 'youtube'
      });
      setActiveSubScreen('main');
      setMsg('');
      setError('');
      router.push(`/publish?clip=${clipId}`);
    }
  };

  const handleActionSubmit = async () => {
    if (!selectedClip) return;
    setPublishing(true);
    setError('');
    setMsg('');
    try {
      if (form.scheduleDate) {
        await schedulePublish({
          clip_id: selectedClip.id,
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
        setMsg(`≡ƒôà Scheduled for ${new Date(form.scheduleDate).toLocaleString()}`);
      } else {
        const res = await publishNow({
          clip_id: selectedClip.id,
          title: form.title,
          description: form.description,
          privacy: form.privacy,
          made_for_kids: form.madeForKids,
          age_restricted: form.ageRestricted,
          tags: form.tags,
          category: form.category,
          license: form.license
        });
        setMsg(`≡ƒÜÇ Upload Successful! Video ID: ${res.video_id}`);
      }
      getPublishQueue().then(setQueue).catch(() => {});
    } catch (e: any) {
      setError(e.message || 'Publish operations failed');
    }
    setPublishing(false);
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
    
    console.log('[OAuth] Submitting URL/code:', trimmedUrl);
    console.log('[OAuth] Contains code=:', trimmedUrl.includes('code='));
    
    try {
      await submitOAuthCode(trimmedUrl);
      setMsg('Γ£à YouTube account connected successfully!');
      setOAuthPasteUrl('');
      // Refresh auth status
      await getAuthStatus().then(setAuthInfo).catch(() => {});
    } catch (e: any) {
      console.error('[OAuth Error]', e);
      setError(e.message || 'Failed to authenticate with YouTube. Make sure you pasted the complete URL with the code parameter.');
    }
    setSubmitAuthLoading(false);
  };

  // Helper to get privacy details matching icon
  const getPrivacyDetails = () => {
    if (form.scheduleDate) {
      return { label: 'Scheduled', icon: <GlobeIcon /> };
    }
    switch (form.privacy) {
      case 'public': return { label: 'Public', icon: <GlobeIcon /> };
      case 'unlisted': return { label: 'Unlisted', icon: <EyeOffIcon /> };
      case 'private': return { label: 'Private', icon: <LockIcon /> };
      default: return { label: 'Public', icon: <GlobeIcon /> };
    }
  };

  const currentPrivacy = getPrivacyDetails();

  return (
    <div className="animate-fade-up">
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, fontFamily: "'Space Grotesk', sans-serif" }} className="gradient-text">
          ≡ƒÜÇ Publish to YouTube Shorts
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 4 }}>
          Adjust audience configurations, descriptors, classification categories, and tags via our interactive simulator.
        </p>
      </div>

      {/* Auth Notification Block */}
      {authInfo && !authInfo.authenticated && (
        <div className="glass" style={{ padding: '16px 20px', marginBottom: 28, borderColor: 'rgba(245,158,11,0.3)', background: 'rgba(245,158,11,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: 6 }}>
                ΓÜá∩╕Å YouTube Account Not Connected
              </h3>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
                OAuth credentials required to submit or schedule direct uploads.
              </p>
            </div>
            {authInfo.oauth_url && (
              <a href={authInfo.oauth_url} target="_blank" rel="noopener noreferrer" className="btn-primary" style={{ background: 'var(--warning)', boxShadow: 'none', color: '#0d141d' }}>
                ≡ƒöù Connect Google Account
              </a>
            )}
          </div>
        </div>
      )}

      {/* Manual OAuth Code Entry for Desktop Apps */}
      {authInfo && !authInfo.authenticated && (
        <div className="glass" style={{ padding: 20, marginBottom: 28, borderColor: 'rgba(59,130,246,0.3)', background: 'rgba(59,130,246,0.05)' }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent)' }}>
            ≡ƒÆ╗ Or Paste Authorization Code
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
            {submitAuthLoading ? 'ΓÅ│ Authenticating...' : 'Γ£ô Submit Authorization Code'}
          </button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr 340px', gap: 28, alignItems: 'start' }}>
        
        {/* LEFT COLUMN: Selector and stats */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="glass" style={{ padding: 20 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
              ≡ƒÄ¼ Choose Clip
            </h3>
            
            <div style={{ marginBottom: 16 }}>
              <select 
                className="input-field" 
                value={selectedClip?.id || ''} 
                onChange={e => handleSelectClip(e.target.value)}
                style={{ fontSize: 13, padding: '10px 12px' }}
              >
                <option value="" disabled>-- Select generated clip --</option>
                {clips.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({(c.score || 0).toFixed(1)} Γÿà)
                  </option>
                ))}
              </select>
            </div>

            {selectedClip && (
              <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 10, padding: 12, border: '1px solid var(--border)', fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Duration:</span>
                  <span style={{ fontWeight: 600 }}>{selectedClip.duration.toFixed(1)}s</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Scoring:</span>
                  <span style={{ fontWeight: 600, color: 'var(--accent)' }}>{(selectedClip.score || 0).toFixed(1)} Γÿà</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Timestamp:</span>
                  <span>{selectedClip.start_time.toFixed(1)}s - {selectedClip.end_time.toFixed(1)}s</span>
                </div>
              </div>
            )}
          </div>

          {/* Feedback panels */}
          {(msg || error) && (
            <div className="glass" style={{ padding: 16 }}>
              {msg && (
                <div style={{ padding: 12, background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', color: 'var(--success)', borderRadius: 8, fontSize: 13 }}>
                  {msg}
                </div>
              )}
              {error && (
                <div style={{ padding: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)', color: 'var(--danger)', borderRadius: 8, fontSize: 13 }}>
                  ΓÜá∩╕Å {error}
                </div>
              )}
            </div>
          )}
        </div>

        {/* MIDDLE COLUMN: YouTube Mobile Mockup */}
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          {selectedClip ? (
            <div className="yt-phone-frame">
              {/* Top Notch speaker bar */}
              <div className="yt-phone-notch"></div>

              {/* PHONE SCREEN CONTAINER */}
              <div className="yt-phone-screen">
                
                {/* 1. MAIN MENU SCREEN */}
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
                      
                      <button 
                        onClick={handleActionSubmit}
                        disabled={publishing || !form.title.trim() || !!(authInfo && !authInfo.authenticated)}
                        style={{
                          background: publishing || !form.title.trim() ? '#333' : '#3ea6ff',
                          color: publishing || !form.title.trim() ? '#777' : '#000',
                          border: 'none',
                          borderRadius: 18,
                          padding: '6px 14px',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: publishing || !form.title.trim() ? 'not-allowed' : 'pointer',
                          transition: 'all 0.2s'
                        }}
                      >
                        {publishing ? '...' : (form.scheduleDate ? 'Schedule' : 'UPLOAD')}
                      </button>
                    </div>

                    {/* Content Area */}
                    <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
                      
                      {/* Title & Thumbnail Section */}
                      <div style={{ display: 'flex', gap: 12, alignItems: 'start' }}>
                        {/* Title text area */}
                        <div style={{ flex: 1, position: 'relative' }}>
                          <textarea
                            value={form.title}
                            onChange={e => setForm(f => ({ ...f, title: e.target.value.slice(0, 100) }))}
                            placeholder="Title your Short (e.g. #Shorts)"
                            maxLength={100}
                            style={{
                              width: '100%',
                              height: 90,
                              background: 'transparent',
                              border: 'none',
                              borderBottom: '1px solid #333',
                              color: '#fff',
                              fontSize: 14,
                              fontFamily: 'inherit',
                              resize: 'none',
                              outline: 'none',
                              padding: 0,
                              lineHeight: '1.4'
                            }}
                          />
                          <div style={{ position: 'absolute', right: 0, bottom: -18, fontSize: 10, color: '#888' }}>
                            {form.title.length}/100
                          </div>
                        </div>

                        {/* Video Thumbnail Box */}
                        <div 
                          style={{
                            width: 75,
                            height: 110,
                            borderRadius: 8,
                            overflow: 'hidden',
                            background: '#1f1f1f',
                            position: 'relative',
                            border: '1px solid #333',
                            flexShrink: 0
                          }}
                        >
                          {thumbSrc ? (
                            <img 
                              src={thumbSrc} 
                              alt="Thumbnail preview" 
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              onError={() => setThumbSrc('')}
                            />
                          ) : (
                            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: '#666', fontSize: 10 }}>
                              9:16
                            </div>
                          )}
                          <div style={{
                            position: 'absolute',
                            bottom: 4,
                            left: '50%',
                            transform: 'translateX(-50%)',
                            background: 'rgba(235, 12, 12, 0.85)',
                            color: '#fff',
                            fontSize: 7,
                            fontWeight: 800,
                            padding: '2px 4px',
                            borderRadius: 2,
                            letterSpacing: '0.05em'
                          }}>
                            SHORTS
                          </div>
                        </div>
                      </div>

                      {/* Divider */}
                      <div style={{ height: 1, background: '#222', margin: '8px 0' }} />

                      {/* Channel profile row */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div 
                          style={{ 
                            width: 32, 
                            height: 32, 
                            borderRadius: '50%', 
                            background: '#2c3e50', 
                            overflow: 'hidden',
                            border: '1px solid #444',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          {channelInfo?.thumbnail ? (
                            <img src={channelInfo.thumbnail} alt="Channel Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <span style={{ fontSize: 12, fontWeight: 700 }}>CF</span>
                          )}
                        </div>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>
                            {channelInfo?.title || 'Creator Channel'}
                          </div>
                          <div style={{ fontSize: 11, color: '#aaa', marginTop: 2 }}>
                            {channelInfo ? `${(channelInfo.subscribers).toLocaleString()} subscribers` : 'Connecting channel...'}
                          </div>
                        </div>
                      </div>

                      {/* Divider */}
                      <div style={{ height: 1, background: '#222', margin: '4px 0' }} />

                      {/* Options Rows */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        
                        {/* Description option */}
                        <div 
                          onClick={() => setActiveSubScreen('description')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '12px 8px',
                            borderRadius: 8,
                            cursor: 'pointer',
                            transition: 'background 0.2s',
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#1c1c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            <div style={{ color: '#aaa' }}><DescriptionIcon /></div>
                            <span style={{ fontSize: 14 }}>Add description</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#aaa' }}>
                            <span style={{ fontSize: 12, color: '#777', maxWidth: 120, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {form.description || 'None'}
                            </span>
                            <ChevronRight />
                          </div>
                        </div>

                        {/* Visibility Option */}
                        <div 
                          onClick={() => setActiveSubScreen('visibility')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '12px 8px',
                            borderRadius: 8,
                            cursor: 'pointer',
                            transition: 'background 0.2s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#1c1c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            <div style={{ color: '#aaa' }}>{currentPrivacy.icon}</div>
                            <span style={{ fontSize: 14 }}>Visibility</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#aaa' }}>
                            <span style={{ fontSize: 12, color: form.scheduleDate ? 'var(--warning)' : '#777' }}>
                              {currentPrivacy.label}
                            </span>
                            <ChevronRight />
                          </div>
                        </div>

                        {/* Audience Option */}
                        <div 
                          onClick={() => setActiveSubScreen('audience')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '12px 8px',
                            borderRadius: 8,
                            cursor: 'pointer',
                            transition: 'background 0.2s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#1c1c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            <div style={{ color: '#aaa' }}><AudienceIcon /></div>
                            <span style={{ fontSize: 14 }}>Select audience</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#aaa' }}>
                            <span style={{ fontSize: 12, color: '#777' }}>
                              {form.madeForKids ? 'Made for kids' : 'No, not for kids'}
                            </span>
                            <ChevronRight />
                          </div>
                        </div>

                        {/* Advanced attributes / categories option */}
                        <div 
                          onClick={() => setActiveSubScreen('attributes')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '12px 8px',
                            borderRadius: 8,
                            cursor: 'pointer',
                            transition: 'background 0.2s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#1c1c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            <div style={{ color: '#aaa' }}><AttributesIcon /></div>
                            <span style={{ fontSize: 14 }}>Advanced Attributes</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#aaa' }}>
                            <span style={{ fontSize: 12, color: '#777' }}>
                              {getCategoryName(form.category)}
                            </span>
                            <ChevronRight />
                          </div>
                        </div>

                      </div>

                      {/* Footer YouTube notice text */}
                      <div style={{ marginTop: 'auto', fontSize: 10, color: '#555', textAlign: 'center', lineHeight: '1.4', padding: '0 8px' }}>
                        By tapping Upload Short, you accept terms and authorize ClipForge pipeline metadata updates.
                      </div>
                    </div>

                    {/* Bottom Action button */}
                    <div style={{ padding: 12, borderTop: '1px solid #222' }}>
                      <button
                        onClick={handleActionSubmit}
                        disabled={publishing || !form.title.trim() || !!(authInfo && !authInfo.authenticated)}
                        style={{
                          width: '100%',
                          background: publishing || !form.title.trim() ? '#2c2c2c' : 'linear-gradient(135deg, var(--accent), var(--accent-2))',
                          color: publishing || !form.title.trim() ? '#666' : '#0d141d',
                          border: 'none',
                          borderRadius: 20,
                          padding: '12px 0',
                          fontSize: 14,
                          fontWeight: 700,
                          cursor: publishing || !form.title.trim() ? 'not-allowed' : 'pointer',
                          transition: 'all 0.2s'
                        }}
                      >
                        {publishing ? 'Publishing Pipeline Active...' : (form.scheduleDate ? 'Schedule Upload' : 'Upload Short')}
                      </button>
                    </div>

                  </div>
                )}

                {/* 2. DESCRIPTION SUBSCREEN */}
                {activeSubScreen === 'description' && (
                  <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                    {/* Header */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                      <button 
                        style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                        onClick={() => setActiveSubScreen('main')}
                      >
                        <BackIcon />
                      </button>
                      <span style={{ fontSize: 16, fontWeight: 700 }}>Add description</span>
                    </div>

                    {/* Text area body */}
                    <div style={{ flex: 1, padding: 16, position: 'relative' }}>
                      <textarea
                        value={form.description}
                        onChange={e => setForm(f => ({ ...f, description: e.target.value.slice(0, 5000) }))}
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
                    {/* Header */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                      <button 
                        style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                        onClick={() => setActiveSubScreen('main')}
                      >
                        <BackIcon />
                      </button>
                      <span style={{ fontSize: 16, fontWeight: 700 }}>Visibility</span>
                    </div>

                    {/* Radio Selectors */}
                    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 20 }}>
                      
                      {/* Public */}
                      <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                        <input 
                          type="radio" 
                          name="privacy" 
                          value="public"
                          checked={form.privacy === 'public'}
                          onChange={() => setForm(f => ({ ...f, privacy: 'public' }))}
                          style={{ marginTop: 4 }}
                        />
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600 }}>Public</div>
                          <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Everyone can watch your video</div>
                        </div>
                      </label>

                      {/* Unlisted */}
                      <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                        <input 
                          type="radio" 
                          name="privacy" 
                          value="unlisted"
                          checked={form.privacy === 'unlisted'}
                          onChange={() => setForm(f => ({ ...f, privacy: 'unlisted' }))}
                          style={{ marginTop: 4 }}
                        />
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600 }}>Unlisted</div>
                          <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Anyone with the link can watch your video</div>
                        </div>
                      </label>

                      {/* Private */}
                      <label style={{ display: 'flex', alignItems: 'start', gap: 14, cursor: 'pointer' }}>
                        <input 
                          type="radio" 
                          name="privacy" 
                          value="private"
                          checked={form.privacy === 'private'}
                          onChange={() => setForm(f => ({ ...f, privacy: 'private' }))}
                          style={{ marginTop: 4 }}
                        />
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600 }}>Private</div>
                          <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>Only you and people you choose can watch</div>
                        </div>
                      </label>

                      {/* Divider */}
                      <div style={{ height: 1, background: '#222', margin: '8px 0' }} />

                      {/* Scheduling section */}
                      <div>
                        <h4 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Schedule Publication</h4>
                        <p style={{ fontSize: 11, color: '#888', marginBottom: 12 }}>
                          Select date/time to delay publish. Video will be private before scheduled time.
                        </p>
                        
                        <input 
                          type="datetime-local" 
                          value={form.scheduleDate}
                          onChange={e => setForm(f => ({ ...f, scheduleDate: e.target.value }))}
                          style={{
                            width: '100%',
                            background: '#1c1c1c',
                            border: '1px solid #333',
                            borderRadius: 8,
                            padding: '10px 12px',
                            color: '#fff',
                            fontSize: 13,
                            outline: 'none'
                          }}
                        />

                        {/* Quick Presets */}
                        <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const d = new Date(Date.now() + 3600000);
                              d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                              setForm(f => ({ ...f, scheduleDate: d.toISOString().slice(0, 16) }));
                            }}
                            style={{ padding: '4px 8px', borderRadius: 6, background: '#262626', border: '1px solid #404040', color: '#ccc', fontSize: 11, cursor: 'pointer' }}
                          >
                            +1 Hour
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const d = new Date();
                              d.setDate(d.getDate() + 1);
                              d.setHours(9, 0, 0, 0);
                              d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                              setForm(f => ({ ...f, scheduleDate: d.toISOString().slice(0, 16) }));
                            }}
                            style={{ padding: '4px 8px', borderRadius: 6, background: '#262626', border: '1px solid #404040', color: '#ccc', fontSize: 11, cursor: 'pointer' }}
                          >
                            Tomorrow 9 AM
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const d = new Date();
                              d.setDate(d.getDate() + 1);
                              d.setHours(18, 0, 0, 0);
                              d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                              setForm(f => ({ ...f, scheduleDate: d.toISOString().slice(0, 16) }));
                            }}
                            style={{ padding: '4px 8px', borderRadius: 6, background: '#262626', border: '1px solid #404040', color: '#ccc', fontSize: 11, cursor: 'pointer' }}
                          >
                            Tomorrow 6 PM
                          </button>
                        </div>

                        {form.scheduleDate && (
                          <button
                            onClick={() => setForm(f => ({ ...f, scheduleDate: '' }))}
                            style={{
                              marginTop: 10,
                              background: 'none',
                              border: 'none',
                              color: 'var(--danger)',
                              fontSize: 12,
                              cursor: 'pointer',
                              padding: 0
                            }}
                          >
                            ✕ Clear Scheduled Time
                          </button>
                        )}

                      </div>

                    </div>
                  </div>
                )}

                {/* 4. AUDIENCE SUBSCREEN (COPPA) */}
                {activeSubScreen === 'audience' && (
                  <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                    {/* Header */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                      <button 
                        style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                        onClick={() => setActiveSubScreen('main')}
                      >
                        <BackIcon />
                      </button>
                      <span style={{ fontSize: 16, fontWeight: 700 }}>Select audience</span>
                    </div>

                    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 20 }}>
                      <div>
                        <h4 style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Is this video made for kids? (Required)</h4>
                        <p style={{ fontSize: 11, color: '#aaa', lineHeight: '1.4', marginBottom: 16 }}>
                          Regardless of your location, you're legally required to comply with the Children's Online Privacy Protection Act (COPPA) and/or other laws. You're required to tell us if your videos are made for kids.
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input 
                              type="radio" 
                              name="madeForKids" 
                              checked={form.madeForKids === true}
                              onChange={() => setForm(f => ({ ...f, madeForKids: true }))}
                            />
                            <span style={{ fontSize: 13 }}>Yes, it's made for kids.</span>
                          </label>

                          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input 
                              type="radio" 
                              name="madeForKids" 
                              checked={form.madeForKids === false}
                              onChange={() => setForm(f => ({ ...f, madeForKids: false }))}
                            />
                            <span style={{ fontSize: 13 }}>No, it's not made for kids.</span>
                          </label>
                        </div>
                      </div>

                      {/* Divider */}
                      <div style={{ height: 1, background: '#222', margin: '8px 0' }} />

                      <div>
                        <h4 style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Age restriction (Advanced)</h4>
                        <p style={{ fontSize: 11, color: '#aaa', lineHeight: '1.4', marginBottom: 16 }}>
                          Age-restricted videos aren't shown in certain areas of YouTube, and may have limited or no ads.
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input 
                              type="radio" 
                              name="ageRestricted" 
                              checked={form.ageRestricted === true}
                              onChange={() => setForm(f => ({ ...f, ageRestricted: true }))}
                            />
                            <span style={{ fontSize: 13 }}>Yes, restrict my video to viewers over 18</span>
                          </label>

                          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input 
                              type="radio" 
                              name="ageRestricted" 
                              checked={form.ageRestricted === false}
                              onChange={() => setForm(f => ({ ...f, ageRestricted: false }))}
                            />
                            <span style={{ fontSize: 13 }}>No, don't restrict my video to viewers over 18</span>
                          </label>
                        </div>
                      </div>

                    </div>
                  </div>
                )}

                {/* 5. ATTRIBUTES SUBSCREEN */}
                {activeSubScreen === 'attributes' && (
                  <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                    {/* Header */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 16px', borderBottom: '1px solid #222' }}>
                      <button 
                        style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
                        onClick={() => setActiveSubScreen('main')}
                      >
                        <BackIcon />
                      </button>
                      <span style={{ fontSize: 16, fontWeight: 700 }}>Advanced Attributes</span>
                    </div>

                    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 18 }}>
                      
                      {/* Category */}
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#aaa', marginBottom: 6 }}>
                          YouTube Category
                        </label>
                        <select
                          value={form.category}
                          onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                          style={{
                            width: '100%',
                            background: '#1c1c1c',
                            border: '1px solid #333',
                            borderRadius: 8,
                            padding: '10px',
                            color: '#fff',
                            fontSize: 13,
                            outline: 'none'
                          }}
                        >
                          <option value="22">People & Blogs</option>
                          <option value="24">Entertainment</option>
                          <option value="23">Comedy</option>
                          <option value="20">Gaming</option>
                          <option value="27">Education</option>
                          <option value="28">Science & Tech</option>
                          <option value="1">Film & Animation</option>
                          <option value="10">Music</option>
                          <option value="17">Sports</option>
                        </select>
                      </div>

                      {/* License */}
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#aaa', marginBottom: 6 }}>
                          Content License
                        </label>
                        <select
                          value={form.license}
                          onChange={e => setForm(f => ({ ...f, license: e.target.value }))}
                          style={{
                            width: '100%',
                            background: '#1c1c1c',
                            border: '1px solid #333',
                            borderRadius: 8,
                            padding: '10px',
                            color: '#fff',
                            fontSize: 13,
                            outline: 'none'
                          }}
                        >
                          <option value="youtube">Standard YouTube License</option>
                          <option value="creativeCommon">Creative Commons - Attribution</option>
                        </select>
                      </div>

                      {/* Tags */}
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#aaa', marginBottom: 4 }}>
                          Search Tags
                        </label>
                        <p style={{ fontSize: 10, color: '#888', marginBottom: 8 }}>
                          Comma-separated tags (e.g. funny, viral, shorts)
                        </p>
                        <textarea
                          value={form.tags}
                          onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
                          placeholder="gaming, shorts, funny"
                          style={{
                            width: '100%',
                            height: 70,
                            background: '#1c1c1c',
                            border: '1px solid #333',
                            borderRadius: 8,
                            padding: '10px',
                            color: '#fff',
                            fontSize: 13,
                            fontFamily: 'inherit',
                            resize: 'none',
                            outline: 'none'
                          }}
                        />

                        {/* Keyword badge list */}
                        {form.tags.trim() && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                            {form.tags.split(',')
                              .map(t => t.trim())
                              .filter(t => t.length > 0)
                              .map((tag, idx) => (
                                <span 
                                  key={idx} 
                                  style={{ 
                                    background: 'rgba(192, 193, 255, 0.1)', 
                                    border: '1px solid rgba(192, 193, 255, 0.2)',
                                    color: 'var(--accent)',
                                    borderRadius: 6,
                                    padding: '2px 8px',
                                    fontSize: 10,
                                    fontWeight: 600
                                  }}
                                >
                                  #{tag}
                                </span>
                              ))
                            }
                          </div>
                        )}
                      </div>

                    </div>
                  </div>
                )}

              </div>
            </div>
          ) : (
            <div className="glass" style={{ padding: '60px 40px', width: 360, height: 740, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}>≡ƒô▒</div>
              <h4 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>Simulator Offline</h4>
              <p style={{ fontSize: 12, lineHeight: 1.4 }}>
                Select a video clip from the left dropdown list to initialize high-fidelity YouTube Mobile screen emulation.
              </p>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Queue status and lists */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          
          <div className="glass" style={{ padding: 20 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              ≡ƒôï Publishing Queue
            </h3>
            
            {queue.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px 0', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>≡ƒôª</div>
                <div style={{ fontSize: 12 }}>Queue empty. Broadcasts will display here.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {queue.map(q => (
                  <div key={q.id} style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)', fontSize: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-primary)' }}>
                      {q.title}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className={`badge ${q.publish_status === 'published' ? 'badge-success' : 'badge-warning'}`} style={{ fontSize: 10 }}>
                        {q.publish_status}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>
                        {q.publish_status === 'published'
                          ? (q.published_at ? new Date(q.published_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '')
                          : (q.scheduled_at ? new Date(q.scheduled_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '')
                        }
                      </span>
                    </div>
                    {q.youtube_short_id && (
                      <a 
                        href={`https://youtube.com/shorts/${q.youtube_short_id}`} 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        style={{ display: 'block', marginTop: 8, color: 'var(--accent)', textDecoration: 'none', fontSize: 10, fontWeight: 600 }}
                      >
                        ≡ƒöù View Short on YouTube
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}

export default function PublishPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>Loading YouTube integration options...</div>}>
      <PublishPageContent />
    </Suspense>
  );
}
