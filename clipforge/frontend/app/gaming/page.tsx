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
    <div className="min-h-screen py-4 px-3 sm:px-6 max-w-7xl mx-auto flex flex-col gap-4">
      {/* ── Top Header & Minimal Ingestion Bar ── */}
      <div className="animate-fade-up">
        <div className="glass p-4 sm:p-5 rounded-2xl border border-slate-800 shadow-xl flex flex-col gap-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <span className="text-3xl" role="img" aria-label="gaming controller">🎮</span>
              <div>
                <h1 className="text-xl font-extrabold text-slate-100 flex items-center gap-2">
                  Dual-Region Gaming Studio
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">
                    9:16 Shorts
                  </span>
                </h1>
                <p className="text-xs text-slate-400">
                  Transform wide gameplay footage into viral 9:16 vertical shorts with independent gameplay framing and facecam picture-in-picture overlay.
                </p>
              </div>
            </div>

            {/* Clean gameplay focus badge */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-semibold">
              <span>✓</span>
              <span>Clean Gameplay Focus · Verified Codec Parity</span>
            </div>
          </div>

          {/* Ingestion Mode Bar */}
          <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-slate-800/80">
            <div className="flex items-center gap-1.5 bg-slate-950/60 p-1 rounded-lg border border-slate-800">
              <button
                id="gaming-tab-url-btn"
                type="button"
                onClick={() => { setIngestMode('url'); setError(''); }}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                  ingestMode === 'url' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                YouTube URL
              </button>
              <button
                id="gaming-tab-upload-btn"
                type="button"
                onClick={() => { setIngestMode('upload'); setError(''); }}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                  ingestMode === 'upload' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Upload Local Video
              </button>
            </div>

            {ingestMode === 'url' ? (
              <div className="flex-1 min-w-[280px] flex items-center gap-2">
                <input
                  id="gaming-youtube-url-input"
                  className="input-field flex-1 py-1.5 px-3 text-xs bg-slate-950/80 border border-slate-700/80 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  placeholder="Paste YouTube video link (e.g., https://www.youtube.com/watch?v=...)"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleLaunchUrl(); }}
                />
                <button
                  id="open-gaming-studio-url-btn"
                  type="button"
                  onClick={handleLaunchUrl}
                  className="btn-primary py-1.5 px-4 text-xs font-bold rounded-lg whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white shadow"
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
                className={`flex-1 min-w-[280px] py-1.5 px-3 text-xs rounded-lg border border-dashed cursor-pointer flex items-center justify-between transition-colors ${
                  dragOver ? 'border-indigo-500 bg-indigo-500/10' : 'border-slate-700 bg-slate-950/60 hover:bg-slate-900'
                }`}
              >
                <span className="text-slate-300 font-medium">
                  {selectedFile ? `Selected: ${selectedFile.name}` : 'Click or drop MP4/MOV video here'}
                </span>
                <span className="text-[11px] text-slate-500">Max 2GB</span>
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
            <div id="gaming-error-banner" className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs font-medium">
              ⚠️ {error}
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
