'use client';

import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import GamingSelectionModal, { GamingProcessingConfig } from '@/components/gaming/GamingSelectionModal';
import { submitYouTubeUrl, uploadVideoFile, extractYouTubeVideoId } from '@/lib/api';

export default function GamingStudioPage() {
  const router = useRouter();
  const [ingestMode, setIngestMode] = useState<'url' | 'upload'>('url');
  const [url, setUrl] = useState('');
  const [activeUrl, setActiveUrl] = useState('https://www.youtube.com/watch?v=0GjbIOS9Q90');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleLaunchUrl = () => {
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
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError('');
    const file = e.target.files?.[0];
    if (file) {
      if (!file.name.match(/\.(mp4|mov|avi|mkv|webm)$/i)) {
        setError('Unsupported format. Please select an MP4, MOV, AVI, MKV, or WebM video file');
        return;
      }
      setSelectedFile(file);
      setUrl('');
      setActiveUrl('');
    }
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    setError('');
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (!file.name.match(/\.(mp4|mov|avi|mkv|webm)$/i)) {
        setError('Unsupported format. Please select an MP4, MOV, AVI, MKV, or WebM video file');
        return;
      }
      setSelectedFile(file);
      setUrl('');
      setActiveUrl('');
    }
  };

  const handleConfirm = async (config: GamingProcessingConfig) => {
    setIsSubmitting(true);
    setError('');
    try {
      let res: any;
      if (config.sourceType === 'file' && config.file) {
        res = await uploadVideoFile(config.file, {
          clipsCount: config.clipsCount || 3,
          targetDuration: config.targetDuration || 49,
          clipMode: config.clipMode || 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: config.gamingLayout,
        });
      } else if (config.url) {
        res = await submitYouTubeUrl(config.url, {
          clipsCount: config.clipsCount || 3,
          targetDuration: config.targetDuration || 49,
          clipMode: config.clipMode || 'ai_highlights',
          reframeMode: 'gaming',
          gamingLayout: config.gamingLayout,
        });
      } else {
        throw new Error('No valid source provided');
      }

      if (res && res.job_id) {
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

  return (
    <div className="min-h-screen py-5 px-4 sm:px-6 max-w-7xl mx-auto flex flex-col gap-5">
      {/* ── Top Header & Minimal Ingestion Bar ── */}
      <div className="animate-fade-up">
        <div className="glass p-5 sm:p-6 rounded-2xl border border-slate-800/80 shadow-2xl bg-slate-900/40 backdrop-blur-md flex flex-col gap-4">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500/20 via-purple-500/20 to-pink-500/20 border border-indigo-500/30 flex items-center justify-center text-xl shadow-inner">
                🎮
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-100 flex items-center gap-2.5">
                  Dual-Region Gaming Studio
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 font-semibold tracking-wide">
                    9:16 Shorts
                  </span>
                </h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  Frame high-energy gameplay and facecam overlays into vertical shorts.
                </p>
              </div>
            </div>

            {/* Clean gameplay focus badge */}
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/70 border border-slate-800 text-slate-300 text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Clean Gameplay Focus · Verified Codec Parity</span>
            </div>
          </div>

          {/* Ingestion Mode Bar */}
          <div className="flex items-center gap-3 flex-wrap pt-3 border-t border-slate-800/60">
            {/* Minimalist Segmented Tabs */}
            <div className="inline-flex p-1 rounded-xl bg-slate-950/80 border border-slate-800 shadow-inner gap-1">
              <button
                id="gaming-tab-url-btn"
                type="button"
                onClick={() => { setIngestMode('url'); setError(''); }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  ingestMode === 'url'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                YouTube URL
              </button>
              <button
                id="gaming-tab-upload-btn"
                type="button"
                onClick={() => { setIngestMode('upload'); setError(''); }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  ingestMode === 'upload'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                Upload Local Video
              </button>
            </div>

            {ingestMode === 'url' ? (
              <div className="flex-1 min-w-[280px] flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    id="gaming-youtube-url-input"
                    className="w-full h-10 py-2 pl-3.5 pr-10 text-xs bg-slate-950/90 border border-slate-800 rounded-xl text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/40 transition-all shadow-inner"
                    placeholder="Paste YouTube video link (e.g., https://www.youtube.com/watch?v=...)"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleLaunchUrl(); }}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono pointer-events-none">
                    ↵
                  </span>
                </div>
                <button
                  id="open-gaming-studio-url-btn"
                  type="button"
                  onClick={handleLaunchUrl}
                  className="h-10 px-4 text-xs font-semibold rounded-xl whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-900/30 transition-all active:scale-[0.98]"
                >
                  Load Video
                </button>
              </div>
            ) : (
              <div
                id="gaming-file-dropzone"
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleFileDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`flex-1 min-w-[280px] h-10 px-4 text-xs rounded-xl border border-dashed cursor-pointer flex items-center justify-between transition-all ${
                  dragOver
                    ? 'border-indigo-500 bg-indigo-500/10'
                    : 'border-slate-800 bg-slate-950/80 hover:bg-slate-900 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 text-slate-300">
                  <span className="text-slate-400">📁</span>
                  <span className="font-medium">
                    {selectedFile ? `Selected: ${selectedFile.name}` : 'Click or drop video file here'}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 font-medium">MP4 / MOV (Max 2GB)</span>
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
          </div>

          {error && (
            <div id="gaming-error-banner" className="py-2 px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs font-medium flex items-center gap-2">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Direct On-Page Studio Workspace ── */}
      <GamingSelectionModal
        isOpen={true}
        isInline={true}
        initialUrl={activeUrl}
        initialFile={selectedFile}
        onConfirm={handleConfirm}
        isSubmitting={isSubmitting}
        errorMessage={error}
      />
    </div>
  );
}
