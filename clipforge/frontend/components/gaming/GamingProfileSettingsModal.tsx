'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import CaptionPreviewSelector, { formatCaptionStyleName } from '@/components/CaptionPreviewSelector';
import { getYoutubeChannels } from '@/lib/api';

export interface GamingProfileSettings {
  targetClipsCount: number | null;
  targetDuration: number | 'auto';
  generationStrategy: 'ai_highlights' | 'hook_intro' | 'equal_split';
  stylePreset: string;
  facecamShape: 'squircle' | 'circle' | 'chamfer' | 'rectangle';
  destinationIds: string[];
  customHashtags: string;
  seoKeywords: string;
}

export interface GamingDestinationChannel {
  id: string;
  channel_name: string;
  thumbnail_url?: string;
  is_default_destination?: boolean;
}

export interface GamingProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  channelName: string;
  settings: GamingProfileSettings;
  onSave: (newSettings: GamingProfileSettings) => Promise<void> | void;
  availableChannels?: GamingDestinationChannel[];
  onOpenFramingModal?: () => void;
  isOnboarding?: boolean;
}

export const DEFAULT_GAMING_PROFILE_SETTINGS: GamingProfileSettings = {
  targetClipsCount: 3,
  targetDuration: 49,
  generationStrategy: 'ai_highlights',
  stylePreset: 'hormozi',
  facecamShape: 'squircle',
  destinationIds: [],
  customHashtags: '#gaming #shorts #gameplay',
  seoKeywords: 'gaming, gameplay, shorts, highlights',
};

export function getClipStyleDisplay(styleId?: string): string {
  return formatCaptionStyleName(styleId || 'hormozi');
}

/**
 * Resolves high-resolution candidate thumbnail URL for YouTube videos.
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

function handleThumbnailImgError(e: React.SyntheticEvent<HTMLImageElement, Event>) {
  const target = e.currentTarget;
  const src = target.src;
  if (src.includes('maxresdefault.jpg')) {
    target.src = src.replace('maxresdefault.jpg', 'sddefault.jpg');
  } else if (src.includes('sddefault.jpg')) {
    target.src = src.replace('sddefault.jpg', 'hqdefault.jpg');
  }
}

export default function GamingProfileSettingsModal({
  isOpen,
  onClose,
  channelName,
  settings,
  onSave,
  availableChannels: propAvailableChannels,
  onOpenFramingModal,
  isOnboarding,
}: GamingProfileSettingsModalProps) {
  const [currentSettings, setCurrentSettings] = useState<GamingProfileSettings>(settings || DEFAULT_GAMING_PROFILE_SETTINGS);
  const [availableChannels, setAvailableChannels] = useState<GamingDestinationChannel[]>(propAvailableChannels || []);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Sync settings whenever modal opens or props change
  useEffect(() => {
    if (isOpen) {
      setCurrentSettings(settings || DEFAULT_GAMING_PROFILE_SETTINGS);
      setSaveSuccess(false);
      setSaveError('');
    }
  }, [isOpen, settings]);

  // Load destination channels if not provided
  useEffect(() => {
    if (!propAvailableChannels || propAvailableChannels.length === 0) {
      getYoutubeChannels()
        .then((channels) => {
          if (Array.isArray(channels)) {
            setAvailableChannels(
              channels.map((ch: any) => ({
                id: ch.id,
                channel_name: ch.channel_name || ch.title || 'Channel',
                thumbnail_url: ch.thumbnail_url,
                is_default_destination: ch.is_default_destination,
              }))
            );
          }
        })
        .catch(() => {});
    } else {
      setAvailableChannels(propAvailableChannels);
    }
  }, [propAvailableChannels]);

  if (!isOpen) return null;

  const handleSave = async () => {
    setIsSaving(true);
    setSaveError('');
    try {
      await onSave(currentSettings);
      setSaveSuccess(true);
      if (!isOnboarding) {
        setTimeout(() => {
          onClose();
        }, 600);
      }
    } catch (err: any) {
      setSaveError(err.message || 'Failed to save profile settings');
    } finally {
      setIsSaving(false);
    }
  };

  const shapes = [
    { key: 'squircle', label: '🔲 Squircle', desc: 'Smooth Curve' },
    { key: 'circle', label: '⚪ Circle', desc: 'Round Disc' },
    { key: 'chamfer', label: '⚡ Cyber Chamfer', desc: '45° Esports' },
    { key: 'rectangle', label: '⏹️ Classic Box', desc: 'Straight Edge' },
  ] as const;

  return (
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
                  background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
                  color: '#fff',
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 8px',
                  borderRadius: 6,
                }}
              >
                GAMING PROFILE CONFIGURATION
              </span>
              <h2 style={{ fontSize: 18, fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                ⚙️ Profile Settings — {channelName}
              </h2>
            </div>
            <p style={{ fontSize: 12, color: '#94a3b8', margin: 0 }}>
              Fine-tune automated clipping, AI highlight strategy, destination channels, overlay framing, and kinetic styling for this profile.
            </p>
          </div>

          <button
            type="button"
            id="close-profile-settings-btn"
            onClick={onClose}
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
          {/* 1. Connected YouTube Destination Channel(s) */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
              1. Connected YouTube Destination Channel(s)
            </label>
            <p style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 10px 0' }}>
              Select which authorized YouTube channel(s) newly generated 9:16 Shorts are queued to.
            </p>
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
                  const isSelected = currentSettings.destinationIds.includes(ch.id);
                  return (
                    <div
                      key={ch.id}
                      onClick={() => {
                        setCurrentSettings((prev) => ({
                          ...prev,
                          destinationIds: isSelected
                            ? prev.destinationIds.filter((id) => id !== ch.id)
                            : [...prev.destinationIds, ch.id],
                        }));
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 12px',
                        borderRadius: 10,
                        background: isSelected ? 'rgba(79, 70, 229, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                        border: isSelected ? '1px solid #4f46e5' : '1px solid rgba(255, 255, 255, 0.08)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {}}
                        style={{ cursor: 'pointer', width: 14, height: 14, accentColor: '#4f46e5' }}
                      />
                      {ch.thumbnail_url ? (
                        <img
                          src={getHighResThumbnailUrl(ch.thumbnail_url)}
                          alt=""
                          onError={handleThumbnailImgError}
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

          {/* 2. Secondary Area (Facecam) Shape & Framing */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <label style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>
                2. Secondary Area (Facecam) Shape & Framing
              </label>
              {onOpenFramingModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFramingModal();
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
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {shapes.map(({ key, label, desc }) => {
                const isSelected = currentSettings.facecamShape === key;
                return (
                  <button
                    key={key}
                    type="button"
                    id={`settings-shape-${key}`}
                    onClick={() => setCurrentSettings((prev) => ({ ...prev, facecamShape: key }))}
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

          {/* 3. Target Clips & Duration */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
              3. Target Clips & Duration
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <span style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Target Clips Count:</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setCurrentSettings((prev) => ({ ...prev, targetClipsCount: null, targetDuration: 'auto' }))}
                    style={{
                      background: currentSettings.targetClipsCount === null ? 'rgba(167, 139, 250, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                      border: currentSettings.targetClipsCount === null ? '1px solid #a78bfa' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 6,
                      padding: '6px 8px',
                      color: currentSettings.targetClipsCount === null ? '#c4b5fd' : '#cbd5e1',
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
                      onClick={() => setCurrentSettings((prev) => ({ ...prev, targetClipsCount: count }))}
                      style={{
                        background: currentSettings.targetClipsCount === count ? 'rgba(167, 139, 250, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                        border: currentSettings.targetClipsCount === count ? '1px solid #a78bfa' : '1px solid rgba(255, 255, 255, 0.08)',
                        borderRadius: 6,
                        padding: '6px 8px',
                        color: currentSettings.targetClipsCount === count ? '#c4b5fd' : '#cbd5e1',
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
                <span style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Target Duration (seconds):</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button
                    type="button"
                    id="duration-btn-auto"
                    onClick={() => setCurrentSettings((prev) => ({ ...prev, targetDuration: 'auto' }))}
                    style={{
                      background: currentSettings.targetDuration === 'auto' ? 'rgba(56, 189, 248, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                      border: currentSettings.targetDuration === 'auto' ? '1px solid #38bdf8' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 6,
                      padding: '6px 8px',
                      color: currentSettings.targetDuration === 'auto' ? '#7dd3fc' : '#cbd5e1',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    🤖 Auto (15-60s)
                  </button>
                  {[30, 45, 60].map((dur) => {
                    const isLocked = currentSettings.targetClipsCount === null;
                    return (
                      <button
                        key={dur}
                        type="button"
                        disabled={isLocked}
                        onClick={() => !isLocked && setCurrentSettings((prev) => ({ ...prev, targetDuration: dur }))}
                        style={{
                          background: currentSettings.targetDuration === dur ? 'rgba(56, 189, 248, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                          border: currentSettings.targetDuration === dur ? '1px solid #38bdf8' : '1px solid rgba(255, 255, 255, 0.08)',
                          borderRadius: 6,
                          padding: '6px 10px',
                          color: currentSettings.targetDuration === dur ? '#7dd3fc' : isLocked ? '#475569' : '#cbd5e1',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: isLocked ? 'not-allowed' : 'pointer',
                          opacity: isLocked ? 0.35 : 1,
                        }}
                      >
                        {dur}s
                      </button>
                    );
                  })}
                  {currentSettings.targetDuration !== 'auto' && (
                    <input
                      type="number"
                      min={15}
                      max={180}
                      disabled={currentSettings.targetClipsCount === null}
                      value={currentSettings.targetDuration}
                      onChange={(e) =>
                        setCurrentSettings((prev) => ({
                          ...prev,
                          targetDuration: Math.max(15, Math.min(180, parseInt(e.target.value, 10) || 49)),
                        }))
                      }
                      style={{
                        width: 65,
                        background: 'rgba(0, 0, 0, 0.35)',
                        border: '1px solid rgba(255, 255, 255, 0.15)',
                        borderRadius: 6,
                        padding: '5px 8px',
                        color: '#fff',
                        fontSize: 12,
                        textAlign: 'center',
                        opacity: currentSettings.targetClipsCount === null ? 0.35 : 1,
                      }}
                    />
                  )}
                </div>
                <div style={{ fontSize: 11, color: currentSettings.targetClipsCount === null ? '#10b981' : currentSettings.targetDuration === 'auto' ? '#38bdf8' : '#64748b', marginTop: 4, fontStyle: 'italic' }}>
                  {currentSettings.targetClipsCount === null
                    ? '🤖 Auto duration locked: AI dynamically captures natural story arcs (15–60s).'
                    : currentSettings.targetDuration === 'auto'
                    ? `🤖 Auto duration: AI dynamically decides natural length (15–60s) for your ${currentSettings.targetClipsCount} clips.`
                    : 'Target clip length for generated YouTube Shorts.'}
                </div>
              </div>
            </div>
          </div>

          {/* 4. Clip Generation Strategy */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
              4. Clip Generation Strategy
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <div
                onClick={() => setCurrentSettings((prev) => ({ ...prev, generationStrategy: 'ai_highlights' }))}
                style={{
                  background: currentSettings.generationStrategy === 'ai_highlights' ? 'rgba(79, 70, 229, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                  border: currentSettings.generationStrategy === 'ai_highlights' ? '1px solid #4f46e5' : '1px solid rgba(255, 255, 255, 0.08)',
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
                  Prioritizes high-energy gameplay moments, kills, and reactions with viral potential.
                </p>
              </div>

              <div
                onClick={() => setCurrentSettings((prev) => ({ ...prev, generationStrategy: 'hook_intro' }))}
                style={{
                  background: currentSettings.generationStrategy === 'hook_intro' ? 'rgba(79, 70, 229, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                  border: currentSettings.generationStrategy === 'hook_intro' ? '1px solid #4f46e5' : '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 10,
                  padding: 12,
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span>🪝</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#f8fafc' }}>Hook Intro</span>
                </div>
                <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                  Extracts intense climax action as a 3s hook before leading into full gameplay.
                </p>
              </div>

              <div
                onClick={() => setCurrentSettings((prev) => ({ ...prev, generationStrategy: 'equal_split' }))}
                style={{
                  background: currentSettings.generationStrategy === 'equal_split' ? 'rgba(79, 70, 229, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                  border: currentSettings.generationStrategy === 'equal_split' ? '1px solid #4f46e5' : '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 10,
                  padding: 12,
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span>⏱️</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#f8fafc' }}>Equal Split</span>
                </div>
                <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                  Evenly distributes clip extractions across the entire video timeline.
                </p>
              </div>
            </div>
          </div>

          {/* 5. Caption Styling Presets & Custom Viral Hashtags */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
              5. Caption Styling Presets & SEO
            </label>
            <CaptionPreviewSelector
              value={currentSettings.stylePreset}
              onChange={(st) => setCurrentSettings((prev) => ({ ...prev, stylePreset: st }))}
              label="Caption Preset"
              description="Choose typography, colors, and animation for automatic subtitles."
            />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1', marginBottom: 4, fontWeight: 600 }}>
                  Custom Viral Hashtags:
                </label>
                <input
                  type="text"
                  value={currentSettings.customHashtags}
                  onChange={(e) => setCurrentSettings((prev) => ({ ...prev, customHashtags: e.target.value }))}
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

              <div>
                <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1', marginBottom: 4, fontWeight: 600 }}>
                  SEO Keywords:
                </label>
                <input
                  type="text"
                  value={currentSettings.seoKeywords}
                  onChange={(e) => setCurrentSettings((prev) => ({ ...prev, seoKeywords: e.target.value }))}
                  placeholder="gameplay, clutch, highlights, montage"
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
            {saveSuccess && (
              <span style={{ color: '#34d399', fontSize: 13, fontWeight: 600 }}>
                ✅ Profile settings saved successfully!
              </span>
            )}
            {saveError && (
              <span style={{ color: '#f87171', fontSize: 13, fontWeight: 600 }}>
                ❌ {saveError}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 12 }}>
            <button
              type="button"
              onClick={onClose}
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
              id="save-profile-settings-btn"
              onClick={handleSave}
              disabled={isSaving}
              style={{
                background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
                border: 'none',
                borderRadius: 8,
                padding: '10px 22px',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
                cursor: isSaving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                boxShadow: '0 4px 14px rgba(79, 70, 229, 0.4)',
              }}
            >
              {isSaving ? 'Saving...' : isOnboarding ? '💾 Save & Continue to Video Framing →' : '💾 Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
