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
    <div className="min-h-screen py-8 px-4 sm:px-8 max-w-7xl mx-auto flex flex-col gap-8">
      {/* ── Top Header & Minimal Ingestion Bar ── */}
      <div className="animate-fade-up">
        <div className="glass p-6 sm:p-7 rounded-2xl border border-slate-800/80 shadow-2xl bg-slate-900/50 backdrop-blur-xl flex flex-col gap-6">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500/25 via-purple-500/20 to-pink-500/20 border border-indigo-500/30 flex items-center justify-center text-2xl shadow-lg shadow-indigo-950/50">
                🎮
              </div>
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-white flex items-center gap-3">
                  Dual-Region Gaming Studio
                  <span className="text-xs px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold tracking-wide shadow-sm">
                    9:16 Shorts
                  </span>
                </h1>
                <p className="text-sm text-slate-400 mt-1">
                  Frame high-energy gameplay and facecam overlays into vertical shorts.
                </p>
              </div>
            </div>

            {/* Clean gameplay focus badge */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-950/80 border border-slate-800 text-slate-300 text-xs font-semibold shadow-inner">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Clean Gameplay Focus · Verified Codec Parity</span>
            </div>
          </div>

          {/* Ingestion Mode Bar */}
          <div className="flex flex-col gap-4 pt-5 border-t border-slate-800/80">
            {/* Top Selector Strip */}
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Source Type:
                </span>
                <div className="inline-flex p-1 rounded-xl bg-slate-950/90 border border-slate-800 shadow-inner gap-1.5">
                  <button
                    id="gaming-tab-url-btn"
                    type="button"
                    onClick={() => { setIngestMode('url'); setError(''); }}
                    className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 ${
                      ingestMode === 'url'
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                    }`}
                  >
                    <span>🔗</span>
                    <span>YouTube URL</span>
                  </button>
                  <button
                    id="gaming-tab-upload-btn"
                    type="button"
                    onClick={() => { setIngestMode('upload'); setError(''); }}
                    className={`h-10 px-5 text-xs font-extrabold rounded-lg transition-all flex items-center gap-2 ${
                      ingestMode === 'upload'
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                    }`}
                  >
                    <span>📁</span>
                    <span>Upload Local Video</span>
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-400 font-medium hidden sm:flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Dual-Region 9:16 Shorts Engine</span>
              </div>
            </div>

            {/* Ingestion Input Container (Dedicated, Spacious & Full-Width) */}
            <div className="w-full">
              {ingestMode === 'url' ? (
                <div className="flex items-center gap-3 w-full">
                  <div className="relative flex-1">
                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 flex items-center pointer-events-none">
                      <span className="text-base text-rose-500 font-bold">▶</span>
                    </div>
                    <input
                      id="gaming-youtube-url-input"
                      className="w-full h-14 pl-11 pr-14 text-sm bg-slate-950/95 border border-slate-700/80 rounded-2xl text-slate-100 placeholder:text-slate-500 font-medium focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 transition-all shadow-inner"
                      placeholder="Paste YouTube video link (e.g., https://www.youtube.com/watch?v=...)"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleLaunchUrl(); }}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-mono pointer-events-none">
                      ↵ Enter
                    </span>
                  </div>
                  <button
                    id="open-gaming-studio-url-btn"
                    type="button"
                    onClick={handleLaunchUrl}
                    className="h-14 px-8 text-sm font-extrabold rounded-2xl whitespace-nowrap bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white shadow-xl shadow-indigo-900/50 hover:shadow-indigo-800/60 transition-all active:scale-[0.98] flex items-center gap-2.5"
                  >
                    <span>⚡</span>
                    <span>Load Video</span>
                  </button>
                </div>
              ) : (
                <div
                  id="gaming-file-dropzone"
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`w-full min-h-[96px] py-4 px-6 text-sm rounded-2xl border-2 border-dashed cursor-pointer flex items-center justify-between transition-all ${
                    dragOver
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-slate-700 bg-slate-950/80 hover:bg-slate-900 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-4 text-slate-300">
                    <div className="w-12 h-12 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-xl text-indigo-400">
                      📁
                    </div>
                    <div>
                      <div className="font-bold text-sm text-slate-100">
                        {selectedFile ? `Selected: ${selectedFile.name}` : 'Click or drop video file here'}
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Supports high-fps MP4, MOV, MKV, AVI, and WebM (Max 2GB)
                      </p>
                    </div>
                  </div>
                  <span className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white transition-colors">
                    Browse File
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
            </div>
          </div>

          {error && (
            <div id="gaming-error-banner" className="py-2.5 px-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-2">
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
