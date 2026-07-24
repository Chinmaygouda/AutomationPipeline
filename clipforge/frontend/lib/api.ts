const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Stats ────────────────────────────────────────────────────────────
export const getStats = () => request<{
  total_videos: number; total_clips: number;
  published_clips: number; active_channels: number;
}>('/api/stats');

// ── Videos ───────────────────────────────────────────────────────────
export const submitYouTubeUrl = (url: string, numClips?: number, captionStyle?: string, reframeMode?: string, burnCaptions?: boolean, hookTitle?: boolean) => {
  const form = new FormData();
  form.append('url', url);
  if (numClips !== undefined) {
    form.append('num_clips', numClips.toString());
  }
  if (captionStyle !== undefined) {
    form.append('caption_style', captionStyle);
  }
  if (reframeMode !== undefined) {
    form.append('reframe_mode', reframeMode);
  }
  if (burnCaptions !== undefined) {
    form.append('burn_captions', burnCaptions ? 'true' : 'false');
  }
  if (hookTitle !== undefined) {
    form.append('hook_title', hookTitle ? 'true' : 'false');
  }
  return fetch(`${API_BASE}/api/videos/url`, { method: 'POST', body: form }).then(r => r.json());
};

export const uploadVideoFile = (file: File, numClips?: number, captionStyle?: string, reframeMode?: string, burnCaptions?: boolean, hookTitle?: boolean) => {
  const form = new FormData();
  form.append('file', file);
  if (numClips !== undefined) {
    form.append('num_clips', numClips.toString());
  }
  if (captionStyle !== undefined) {
    form.append('caption_style', captionStyle);
  }
  if (reframeMode !== undefined) {
    form.append('reframe_mode', reframeMode);
  }
  if (burnCaptions !== undefined) {
    form.append('burn_captions', burnCaptions ? 'true' : 'false');
  }
  if (hookTitle !== undefined) {
    form.append('hook_title', hookTitle ? 'true' : 'false');
  }
  return fetch(`${API_BASE}/api/videos/upload`, { method: 'POST', body: form }).then(r => r.json());
};



export const listVideos = () => request<any[]>('/api/videos/');

// ── Clips ─────────────────────────────────────────────────────────────
export const listClips = (videoId?: string) =>
  request<any[]>(`/api/clips/${videoId ? `?video_id=${videoId}` : ''}`);

export const getClip = (id: string) => request<any>(`/api/clips/${id}`);

export const updateClip = (id: string, data: { title?: string; description?: string }) =>
  request<any>(`/api/clips/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

export const deleteClip = (id: string) =>
  request<any>(`/api/clips/${id}`, { method: 'DELETE' });

export const restyleClip = (id: string, captionStyle: string) =>
  request<any>(`/api/clips/${id}/restyle`, {
    method: 'POST',
    body: JSON.stringify({ caption_style: captionStyle }),
  });

export const downloadClipUrl = (id: string) => `${API_BASE}/api/clips/${id}/download`;
export const thumbnailUrl = (id: string) => `${API_BASE}/api/clips/${id}/thumbnail`;
export const getClipMetadata = (id: string) => request<any>(`/api/clips/${id}/metadata`);

// ── Jobs ──────────────────────────────────────────────────────────────
export const getJob = (id: string) => request<any>(`/api/jobs/${id}`);
export const listJobs = () => request<any[]>('/api/jobs/');
export const cancelJob = (id: string) => request<any>(`/api/jobs/${id}`, { method: 'DELETE' });

// ── Channels ──────────────────────────────────────────────────────────
export const listChannels = () => request<any[]>('/api/channels/');

export const addChannel = (data: { channel_url: string; auto_clip: boolean; auto_publish: boolean }) =>
  request<any>('/api/channels/', { method: 'POST', body: JSON.stringify(data) });

export const updateChannel = (id: string, data: any) =>
  request<any>(`/api/channels/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

export const deleteChannel = (id: string) =>
  request<any>(`/api/channels/${id}`, { method: 'DELETE' });

export const checkChannelNow = (id: string) =>
  request<any>(`/api/channels/${id}/check-now`, { method: 'POST' });

// ── Publish ───────────────────────────────────────────────────────────
export const getAuthStatus = () => request<{ authenticated: boolean; oauth_url?: string }>('/api/publish/auth-status');

export const submitOAuthCode = (codeOrUrl: string) => {
  // Normalize URL by ensuring it has ? before query parameters
  let normalizedInput = codeOrUrl.trim();
  
  // Fix URLs missing ? character (e.g., http://localhost:8080/state=... → http://localhost:8080/?state=...)
  if (normalizedInput.includes('http') && !normalizedInput.includes('?') && normalizedInput.includes('=')) {
    // Find the first = and insert ? before it
    const slashIndex = normalizedInput.lastIndexOf('/');
    const eqIndex = normalizedInput.indexOf('=');
    if (slashIndex < eqIndex) {
      normalizedInput = normalizedInput.substring(0, slashIndex + 1) + '?' + normalizedInput.substring(slashIndex + 1);
    }
  }
  
  // Support both full redirect URL and plain authorization code
  const payload = normalizedInput.includes('code=') 
    ? { redirect_url: normalizedInput }
    : { code: normalizedInput };
  return request<{ authenticated: boolean }>('/api/publish/oauth-callback', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
};

export const getChannelInfo = () => request<any>('/api/publish/channel-info');

export const publishNow = (data: {
  clip_id: string;
  title?: string;
  description?: string;
  privacy?: string;
  made_for_kids?: boolean;
  age_restricted?: boolean;
  tags?: string;
  category?: string;
  license?: string;
}) =>
  request<any>('/api/publish/publish-now', { method: 'POST', body: JSON.stringify(data) });

export const schedulePublish = (data: {
  clip_id: string;
  scheduled_at: string;
  title?: string;
  description?: string;
  privacy?: string;
  made_for_kids?: boolean;
  age_restricted?: boolean;
  tags?: string;
  category?: string;
  license?: string;
}) =>
  request<any>('/api/publish/schedule', { method: 'POST', body: JSON.stringify(data) });

export const getPublishQueue = () => request<any[]>('/api/publish/queue');

// ── Analytics ──────────────────────────────────────────────────────────
export const getPipelineSummary = () => request<any>('/api/analytics/summary');
export const getSEOAnalysis = (videoId: string) => request<any>(`/api/analytics/seo/${videoId}`);

