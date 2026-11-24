'use client';

import React from 'react';
import { MonitoredChannel } from '@/lib/api';

export interface ChannelTelemetryCardProps {
  channel: MonitoredChannel;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onEditProfile: (channel: MonitoredChannel) => void;
  onScanRss: (id: string) => void;
  onToggleVideos: (id: string) => void;
  onHistoricalBatch: (id: string) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string, field: string, val: any) => void;
  onEditDestinations: (channel: MonitoredChannel) => void;
  isVideosExpanded: boolean;
  isScanning: boolean;
  videoCount?: number;
}

export default function ChannelTelemetryCard({
  channel,
  isSelected,
  onSelect,
  onEditProfile,
  onScanRss,
  onToggleVideos,
  onHistoricalBatch,
  onDelete,
  onToggle,
  onEditDestinations,
  isVideosExpanded,
  isScanning,
  videoCount,
}: ChannelTelemetryCardProps) {
  const profile = channel.processing_profile || {};
  const category = profile.category;

  // Determine Category Badge Info
  let categoryBadge = {
    label: '⚠️ Unconfigured',
    bg: 'rgba(245, 158, 11, 0.15)',
    border: 'rgba(245, 158, 11, 0.35)',
    color: '#fbbf24',
    icon: '⚙️',
  };

  if (category === 'gaming') {
    categoryBadge = {
      label: '🎮 Gaming',
      bg: 'rgba(99, 102, 241, 0.18)',
      border: 'rgba(99, 102, 241, 0.4)',
      color: '#a5b4fc',
      icon: '🎮',
    };
  } else if (category === 'podcast') {
    categoryBadge = {
      label: '🎙️ Podcast',
      bg: 'rgba(168, 85, 247, 0.18)',
      border: 'rgba(168, 85, 247, 0.4)',
      color: '#d8b4fe',
      icon: '🎙️',
    };
  } else if (category === 'others') {
    categoryBadge = {
      label: '🌐 Others',
      bg: 'rgba(6, 182, 212, 0.18)',
      border: 'rgba(6, 182, 212, 0.4)',
      color: '#67e8f9',
      icon: '🌐',
    };
  }

  // Channel Initials
  const initials = channel.channel_name
    ? channel.channel_name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0].toUpperCase())
        .join('')
    : 'CH';

  // Live Telemetry Status
  const statusConfig = isScanning
    ? { text: 'SCANNING RSS...', color: '#38bdf8', pulse: true }
    : channel.is_active
    ? { text: 'ACTIVE MONITORING', color: '#10b981', pulse: true }
    : { text: 'MONITORING PAUSED', color: '#94a3b8', pulse: false };

  // Profile summary readout text
  const getProfileSummary = () => {
    if (!category) {
      return 'No category configured · Click Configure Profile';
    }
    if (category === 'gaming') {
      const fc = profile.facecam_detection || 'dynamic_auto';
      const framing = profile.gameplay_framing || 'fill_blur';
      const hook = profile.hook_heading_enabled ? 'Hook ON' : 'Hook OFF';
      return `Facecam: ${fc} · Framing: ${framing} · ${hook}`;
    }
    if (category === 'podcast') {
      const comp = profile.podcast_composition || 'stacked';
      const multi = profile.multi_speaker_detection ? 'Multi-Speaker ON' : 'Single';
      return `Composition: ${comp} · ${multi}`;
    }
    if (category === 'others') {
      const pat = profile.clipping_pattern || 'center_crop';
      const mode = profile.clip_generation_mode || 'ai_highlights';
      return `Pattern: ${pat} · Mode: ${mode}`;
    }
    return 'Configured profile active';
  };

  const destCount = channel.destinations?.length || (channel.publish_destination_id ? 1 : 0);

  return (
    <div
      onClick={() => onSelect(channel.id)}
      style={{
        borderRadius: 14,
        background: isSelected
          ? 'linear-gradient(135deg, rgba(99, 102, 241, 0.15) 0%, rgba(30, 41, 59, 0.85) 100%)'
          : 'linear-gradient(135deg, rgba(15, 23, 42, 0.8) 0%, rgba(30, 41, 59, 0.65) 100%)',
        border: isSelected
          ? '2px solid #6366f1'
          : '1px solid rgba(255, 255, 255, 0.08)',
        boxShadow: isSelected
          ? '0 8px 24px rgba(99, 102, 241, 0.25)'
          : '0 4px 16px rgba(0, 0, 0, 0.25)',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        cursor: 'pointer',
        transition: 'all 0.2s ease',
        position: 'relative',
        backdropFilter: 'blur(8px)',
      }}
    >
      {/* ── CARD HEADER: Rectangular Identity Tile + Telemetry Status Pill ── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
          {/* Rectangular Channel Identity Badge (Strictly NOT circular 50%) */}
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 8, // Rectangular badge, 0% circular
              overflow: 'hidden',
              flexShrink: 0,
              background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
              fontWeight: 700,
              color: '#f8fafc',
            }}
          >
            {channel.thumbnail_url ? (
              <img
                src={channel.thumbnail_url}
                alt={channel.channel_name}
                style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8 }}
                onError={(e) => {
                  // Fallback to initials if thumbnail fails
                  (e.target as HTMLElement).style.display = 'none';
                }}
              />
            ) : (
              <span>{initials}</span>
            )}
          </div>

          {/* Channel Name, Handle, and Verified State */}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 700,
                  color: '#f8fafc',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={channel.channel_name}
              >
                {channel.channel_name}
              </span>
              {isSelected && (
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    padding: '1px 5px',
                    borderRadius: 4,
                    background: 'rgba(99, 102, 241, 0.25)',
                    color: '#818cf8',
                    border: '1px solid rgba(99, 102, 241, 0.4)',
                  }}
                >
                  ACTIVE
                </span>
              )}
            </div>

            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {channel.youtube_channel_id ? `ID: ${channel.youtube_channel_id}` : channel.channel_url}
            </div>
          </div>
        </div>

        {/* Category Badge */}
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '4px 8px',
            borderRadius: 6,
            background: categoryBadge.bg,
            border: `1px solid ${categoryBadge.border}`,
            color: categoryBadge.color,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          {categoryBadge.label}
        </span>
      </div>

      {/* ── LIVE TELEMETRY STATUS ROW ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(0, 0, 0, 0.25)',
          border: '1px solid rgba(255, 255, 255, 0.05)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <div
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: statusConfig.color,
              boxShadow: statusConfig.pulse ? `0 0 10px ${statusConfig.color}` : 'none',
              animation: statusConfig.pulse ? 'pulse 2s infinite' : 'none',
            }}
          />
          <span style={{ fontSize: 11, fontWeight: 700, color: statusConfig.color, letterSpacing: '0.4px' }}>
            {statusConfig.text}
          </span>
        </div>

        <span style={{ fontSize: 10.5, color: '#64748b' }}>
          Pulse: {channel.last_checked_at_ist || 'Never checked'}
        </span>
      </div>

      {/* ── 2x2 TELEMETRY METRIC GRID ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 8,
        }}
      >
        {/* Metric 1: Clips Generated */}
        <div
          style={{
            padding: '10px',
            borderRadius: 8,
            background: 'rgba(255, 255, 255, 0.03)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
          }}
        >
          <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            Clips Generated
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9', marginTop: 4 }}>
            📊 {channel.clips_generated ?? 0}
          </div>
        </div>

        {/* Metric 2: Destinations */}
        <div
          style={{
            padding: '10px',
            borderRadius: 8,
            background: 'rgba(255, 255, 255, 0.03)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
          }}
        >
          <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            Destinations
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, color: destCount > 0 ? '#38bdf8' : '#f59e0b', marginTop: 4 }}>
            🎯 {destCount}
          </div>
        </div>

        {/* Metric 3: Decision Window */}
        <div
          style={{
            padding: '10px',
            borderRadius: 8,
            background: 'rgba(255, 255, 255, 0.03)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
          }}
        >
          <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            Decision Lease
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#cbd5e1', marginTop: 4 }}>
            ⏱️ 20s
          </div>
        </div>
      </div>

      {/* ── PROFILE CONFIGURATION SUMMARY BADGE ── */}
      <div
        style={{
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(255, 255, 255, 0.02)',
          border: '1px solid rgba(255, 255, 255, 0.05)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 11, color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
          <strong style={{ color: '#94a3b8' }}>Profile:</strong> {getProfileSummary()}
        </div>

        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 10.5, padding: '2px 8px', borderRadius: 4, flexShrink: 0 }}
          onClick={(e) => {
            e.stopPropagation();
            onEditProfile(channel);
          }}
        >
          ⚙️ Settings
        </button>
      </div>

      {/* ── SWITCHBOARD: INLINE AUTOMATION TOGGLES ── */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(0, 0, 0, 0.2)',
          border: '1px solid rgba(255, 255, 255, 0.05)',
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={channel.auto_clip}
            onChange={(e) => onToggle(channel.id, 'auto_clip', e.target.checked)}
            style={{ width: 14, height: 14, accentColor: '#6366f1' }}
          />
          <span>Auto-clip</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={channel.auto_publish}
            onChange={(e) => onToggle(channel.id, 'auto_publish', e.target.checked)}
            style={{ width: 14, height: 14, accentColor: '#38bdf8' }}
          />
          <span>Auto-publish</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: channel.is_active ? '#10b981' : '#94a3b8', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={channel.is_active}
            onChange={(e) => onToggle(channel.id, 'is_active', e.target.checked)}
            style={{ width: 14, height: 14, accentColor: '#10b981' }}
          />
          <span>Active</span>
        </label>
      </div>

      {/* ── ACTION CONTROLS TOOLBAR ── */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
          paddingTop: 4,
          borderTop: '1px solid rgba(255, 255, 255, 0.05)',
        }}
      >
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 11, padding: '5px 8px', borderRadius: 6 }}
          onClick={() => onEditProfile(channel)}
          title="Configure default profile settings"
        >
          ⚙️ Profile
        </button>

        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 11, padding: '5px 8px', borderRadius: 6 }}
          onClick={() => onScanRss(channel.id)}
          disabled={isScanning}
          title="Scan channel RSS feed immediately"
        >
          {isScanning ? '⏳ Scanning' : '🔍 Scan RSS'}
        </button>

        <button
          type="button"
          className="btn-ghost"
          style={{
            fontSize: 11,
            padding: '5px 8px',
            borderRadius: 6,
            background: isVideosExpanded ? 'rgba(99, 102, 241, 0.2)' : undefined,
            color: isVideosExpanded ? '#a5b4fc' : undefined,
          }}
          onClick={() => onToggleVideos(channel.id)}
          title="Toggle discovered videos table"
        >
          {isVideosExpanded ? '📂 Hide Videos' : `🎬 Videos${videoCount ? ` (${videoCount})` : ''}`}
        </button>

        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 11, padding: '5px 8px', borderRadius: 6 }}
          onClick={() => onHistoricalBatch(channel.id)}
          title="Batch process historical uploads"
        >
          ⏳ Batch
        </button>

        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 11, padding: '5px 8px', borderRadius: 6 }}
          onClick={() => onEditDestinations(channel)}
          title="Manage publishing destinations"
        >
          🎯 Destinations ({destCount})
        </button>

        <button
          type="button"
          className="btn-danger"
          style={{ fontSize: 11, padding: '5px 8px', borderRadius: 6, marginLeft: 'auto' }}
          onClick={() => onDelete(channel.id)}
          title="Delete monitored channel"
        >
          🗑️
        </button>
      </div>
    </div>
  );
}