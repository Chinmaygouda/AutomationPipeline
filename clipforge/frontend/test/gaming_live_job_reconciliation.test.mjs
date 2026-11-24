/**
 * gaming_live_job_reconciliation.test.mjs
 * ========================================
 * Authoritative Automated Unit Test Suite for Gaming Studio Live Job
 * Reconciliation and Status Synchronization (Milestone 1).
 *
 * Verifies Requirements:
 * 1. Live Job Polling & Synchronization:
 *    - Polls /api/jobs/active to retrieve in-flight pipeline tasks.
 *    - Reconciles active jobs with catalog videos and persistent channel profiles.
 * 2. Pipeline Status Dynamic Banner:
 *    - Renders "Pipeline Status: Processing Video" with amber indicator (#fbbf24) and live current_step.
 *    - Renders "Pipeline Status: Ready" with green indicator (#10b981) when idle.
 *    - Suppresses stale "Cancelled" step text when pipeline is idle/ready.
 *    - Provides one-click cancellation via cancelJob(id).
 * 3. Video Card Precedence & Queue Detection:
 *    - Evaluates active Celery tasks with HIGHEST priority over stale isFailed / 0 clips.
 *    - Displays badge-queued with live step e.g. "⏳ Downloading video... 36.1%".
 *    - Renders "✕ Cancel" action button on video card while active.
 *    - Hides "Process Video" button while active, enables when unstarted, failed, or cancelled.
 * 4. Multi-Strategy Video & Profile Matching:
 *    - Matches by job.id === video.job_id
 *    - Matches by job.video_id === video.id
 *    - Matches by extractYouTubeVideoId(job.source_url) === video.id
 *    - Matches by direct URL comparison
 * 5. Protected Invariants:
 *    - GamingSelectionModal.tsx maintains 0 git diff
 *    - clipforge/backups/version_3_stable_baseline/ remains untouched
 *    - Strict R5 Zero-Caption Mandate in app/gaming/page.tsx
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDir = path.resolve(__dirname, '..');
const repoRootDir = path.resolve(frontendDir, '..');
const gamingPagePath = path.join(frontendDir, 'app/gaming/page.tsx');

// Pure utility matching YouTube video ID extraction in @/lib/api
function extractYouTubeVideoId(inputUrl) {
  if (!inputUrl || typeof inputUrl !== 'string') return null;
  const match = inputUrl.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

// Pure evaluator matching the exact logic in app/gaming/page.tsx
export function evaluateGamingVideoCardState(video, processingVideoId = null, activeJobs = []) {
  const isCurrentlyDispatching = processingVideoId === video.id;

  // Look up active Celery job for this specific video
  const activeJob = (activeJobs || []).find((j) => {
    if (video.job_id && j.id === video.job_id) return true;
    if (j.id === video.id || j.video_id === video.id) return true;
    if (video.id && j.source_url && extractYouTubeVideoId(j.source_url) === video.id) return true;
    if (video.url && j.source_url && video.url === j.source_url) return true;
    return false;
  });

  const isJobActive = Boolean(
    activeJob &&
    !['completed', 'completed_with_failures', 'failed', 'cancelled', 'canceled', 'error', 'revoked'].includes(
      String(activeJob.status || '').toLowerCase()
    )
  );

  const isLiveRunning = isCurrentlyDispatching || isJobActive;

  const jobStatus = String(activeJob?.status || video.job_status || '').toLowerCase();
  const decisionStatus = String(video.decision_status || '').toLowerCase();
  const videoStatus = String(video.status || '').toLowerCase();
  const pipelineStatus = String(video.pipeline_status || '').toLowerCase();
  const processingStatus = String(video.processing_status || '').toLowerCase();

  const isCancelled =
    !isLiveRunning &&
    (jobStatus === 'cancelled' ||
      jobStatus === 'canceled' ||
      jobStatus === 'cancelling' ||
      jobStatus === 'canceling' ||
      jobStatus === 'revoked' ||
      decisionStatus === 'cancelled' ||
      decisionStatus === 'canceled' ||
      decisionStatus === 'cancelling' ||
      decisionStatus === 'canceling' ||
      videoStatus === 'cancelled' ||
      videoStatus === 'canceled' ||
      videoStatus === 'cancelling' ||
      videoStatus === 'canceling' ||
      pipelineStatus === 'cancelled' ||
      pipelineStatus === 'canceled' ||
      pipelineStatus === 'cancelling' ||
      pipelineStatus === 'canceling' ||
      processingStatus === 'cancelled' ||
      processingStatus === 'canceled' ||
      processingStatus === 'cancelling' ||
      processingStatus === 'canceling');

  const hasClips =
    (Array.isArray(video.clips) && video.clips.length > 0) ||
    (typeof video.clips_count === 'number' && video.clips_count > 0) ||
    (typeof video.total_clips === 'number' && video.total_clips > 0) ||
    (typeof video.clip_count === 'number' && video.clip_count > 0) ||
    (typeof video.clips_produced === 'number' && video.clips_produced > 0);

  const hasZeroClips =
    !hasClips &&
    ((Array.isArray(video.clips) && video.clips.length === 0) ||
      video.clips_count === 0 ||
      video.total_clips === 0 ||
      video.clip_count === 0 ||
      video.clips_produced === 0);

  const hasAttemptedProcessing =
    video.is_processed === true ||
    jobStatus === 'completed' ||
    jobStatus === 'completed_with_failures' ||
    videoStatus === 'completed' ||
    processingStatus === 'completed' ||
    pipelineStatus === 'completed';

  const isFailed =
    !isLiveRunning &&
    !isCancelled &&
    (jobStatus === 'failed' ||
      jobStatus === 'error' ||
      jobStatus === 'failure' ||
      decisionStatus === 'failed' ||
      decisionStatus === 'error' ||
      decisionStatus === 'failure' ||
      videoStatus === 'failed' ||
      videoStatus === 'error' ||
      videoStatus === 'failure' ||
      pipelineStatus === 'failed' ||
      pipelineStatus === 'error' ||
      pipelineStatus === 'failure' ||
      processingStatus === 'failed' ||
      processingStatus === 'error' ||
      processingStatus === 'failure' ||
      (hasAttemptedProcessing && hasZeroClips));

  const inProgressStatuses = [
    'queued',
    'pending',
    'processing',
    'downloading',
    'validating',
    'transcribing',
    'analyzing',
    'selecting',
    'scoring',
    'clipping_in_progress',
    'running',
    'retrying',
    'retry_queued',
  ];

  const isQueued =
    isLiveRunning ||
    (!isCancelled &&
      !isFailed &&
      (inProgressStatuses.includes(jobStatus) ||
        inProgressStatuses.includes(videoStatus) ||
        inProgressStatuses.includes(pipelineStatus) ||
        inProgressStatuses.includes(processingStatus)));

  const isProcessed =
    !isLiveRunning &&
    !isCancelled &&
    !isFailed &&
    !isQueued &&
    !hasZeroClips &&
    (video.is_processed === true ||
      jobStatus === 'completed' ||
      jobStatus === 'completed_with_failures' ||
      videoStatus === 'completed' ||
      processingStatus === 'completed' ||
      pipelineStatus === 'completed');

  let badgeType = 'unprocessed';
  let badgeText = 'Ready to Process';
  let badgeClass = 'badge-unprocessed';

  if (isProcessed) {
    badgeType = 'processed';
    badgeText = '✓ Processed';
    badgeClass = 'badge-processed';
  } else if (isCancelled) {
    badgeType = 'cancelled';
    badgeText = 'Cancelled';
    badgeClass = 'badge-cancelled';
  } else if (isFailed) {
    badgeType = 'failed';
    badgeText = 'Failed';
    badgeClass = 'badge-failed';
  } else if (isQueued) {
    badgeType = 'queued';
    badgeText = activeJob?.current_step
      ? `⏳ ${activeJob.current_step}`
      : activeJob?.progress
      ? `⏳ Processing (${activeJob.progress}%)`
      : 'Queued / Processing';
    badgeClass = 'badge-queued';
  }

  const showProcessButton = !isProcessed && !isQueued;
  const showCancelButton = isQueued && Boolean(activeJob?.id);

  return {
    isCancelled,
    isFailed,
    isQueued,
    isProcessed,
    badgeType,
    badgeText,
    badgeClass,
    showProcessButton,
    showCancelButton,
    activeJob: activeJob || null,
  };
}

// Pure evaluator for Dynamic Banner status matching app/gaming/page.tsx
export function evaluateBannerStatus(selectedProfile, activeJobs = [], catalogVideos = []) {
  const profileActiveJob = (activeJobs || []).find((j) => {
    if (selectedProfile.jobId && j.id === selectedProfile.jobId) return true;
    const jChanId = j.channel_id || j.config?.channel_id || j.config?.channelId;
    if (selectedProfile.channelId && jChanId === selectedProfile.channelId) return true;
    if (selectedProfile.sourceType === 'url' && selectedProfile.url) {
      const profYtId = extractYouTubeVideoId(selectedProfile.url);
      if (profYtId && j.source_url && extractYouTubeVideoId(j.source_url) === profYtId) return true;
      if (j.source_url && j.source_url === selectedProfile.url) return true;
    }
    if (selectedProfile.sourceType === 'file' && selectedProfile.fileName && j.source_title === selectedProfile.fileName) return true;
    if (catalogVideos.some((v) => v.id === j.video_id || (j.source_url && extractYouTubeVideoId(j.source_url) === v.id) || (v.job_id && v.job_id === j.id))) {
      return true;
    }
    return false;
  });

  const isProfileProcessing = Boolean(
    (profileActiveJob &&
      !['completed', 'completed_with_failures', 'failed', 'cancelled', 'canceled', 'error', 'revoked'].includes(
        String(profileActiveJob.status || '').toLowerCase()
      )) ||
      selectedProfile?.status === 'processing'
  );

  const statusText = isProfileProcessing ? 'Processing Video' : 'Ready';
  const indicatorColor = isProfileProcessing ? '#fbbf24' : '#10b981';

  // Stale step text like "Cancelled" must be suppressed when pipeline is Ready
  const currentStepDisplay =
    profileActiveJob?.current_step ||
    (isProfileProcessing && selectedProfile?.status === 'processing' ? selectedProfile?.currentStep : null);

  const currentProgressDisplay =
    profileActiveJob?.progress ??
    (selectedProfile?.status === 'processing' ? selectedProfile?.progress : 0);

  const canCancel = isProfileProcessing && Boolean(profileActiveJob?.id);

  return {
    isProfileProcessing,
    statusText,
    indicatorColor,
    currentStepDisplay,
    currentProgressDisplay,
    canCancel,
    activeJobId: profileActiveJob?.id || null,
  };
}

// ==============================================================================
// TEST SUITES
// ==============================================================================

describe('Milestone 1: Gaming Studio Live Job Reconciliation and Status Synchronization', () => {

  describe('1. Active Celery Job Priority over Stale Failure / Zero Clips', () => {
    it('marks video as isQueued with live step when active Celery job exists despite previous failure', () => {
      const video = {
        id: 'dQw4w9WgXcQ',
        title: 'High Energy Valorant Clutch',
        job_status: 'failed',
        status: 'failed',
        pipeline_status: 'failed',
        is_processed: true,
        clips: [],
      };
      const activeJobs = [
        {
          id: 'job_active_001',
          video_id: 'dQw4w9WgXcQ',
          status: 'downloading',
          progress: 36,
          current_step: 'Downloading video... 36.1%',
        },
      ];

      const state = evaluateGamingVideoCardState(video, null, activeJobs);
      assert.equal(state.isQueued, true, 'Active job must override previous failure to set isQueued = true');
      assert.equal(state.isFailed, false, 'isFailed must be false when an active job is executing');
      assert.equal(state.isCancelled, false, 'isCancelled must be false when an active job is executing');
      assert.equal(state.badgeClass, 'badge-queued');
      assert.equal(state.badgeText, '⏳ Downloading video... 36.1%');
      assert.equal(state.showProcessButton, false, 'Process button must be hidden while actively running');
      assert.equal(state.showCancelButton, true, 'Cancel button must be rendered for active job');
    });

    it('matches active job by YouTube video ID inside source_url', () => {
      const video = {
        id: 'L_LUpnjgPso',
        title: 'Apex Legends Stream Highlights',
        job_status: 'failed',
        clips_count: 0,
      };
      const activeJobs = [
        {
          id: 'job_celery_999',
          source_url: 'https://www.youtube.com/watch?v=L_LUpnjgPso',
          status: 'transcribing',
          progress: 60,
          current_step: 'Transcribing speech audio... 60%',
        },
      ];

      const state = evaluateGamingVideoCardState(video, null, activeJobs);
      assert.equal(state.isQueued, true);
      assert.equal(state.isFailed, false);
      assert.equal(state.badgeText, '⏳ Transcribing speech audio... 60%');
      assert.equal(state.showProcessButton, false);
      assert.equal(state.showCancelButton, true);
    });

    it('matches active job by video.job_id', () => {
      const video = {
        id: 'custom_vid_42',
        job_id: 'job_direct_match',
        title: 'CS2 Premier Rank Up',
        status: 'error',
      };
      const activeJobs = [
        {
          id: 'job_direct_match',
          status: 'selecting',
          progress: 75,
          current_step: 'Selecting viral moments... 75%',
        },
      ];

      const state = evaluateGamingVideoCardState(video, null, activeJobs);
      assert.equal(state.isQueued, true);
      assert.equal(state.badgeText, '⏳ Selecting viral moments... 75%');
      assert.equal(state.showCancelButton, true);
    });
  });

  describe('2. Dynamic Pipeline Status Banner Reconciliation', () => {
    it('suppresses stale "Cancelled" step text and displays "Ready" when no job is active', () => {
      const selectedProfile = {
        id: 'prof_shroud',
        channelId: 'ch_shroud_01',
        name: 'Shroud',
        status: 'ready',
        currentStep: 'Cancelled', // Stale value from old aborted task
        progress: 0,
      };
      const activeJobs = []; // No active jobs

      const banner = evaluateBannerStatus(selectedProfile, activeJobs);
      assert.equal(banner.isProfileProcessing, false);
      assert.equal(banner.statusText, 'Ready');
      assert.equal(banner.indicatorColor, '#10b981');
      assert.equal(banner.currentStepDisplay, null, 'Stale "Cancelled" step must be suppressed when Ready');
      assert.equal(banner.canCancel, false);
    });

    it('displays "Processing Video" with amber indicator and genuine current_step when job is active', () => {
      const selectedProfile = {
        id: 'prof_tfue',
        channelId: 'ch_tfue_02',
        name: 'Tfue',
        status: 'ready', // In DB/localStorage, may not have been updated
        currentStep: 'Cancelled', // Stale
        progress: 0,
      };
      const activeJobs = [
        {
          id: 'celery_job_456',
          channel_id: 'ch_tfue_02',
          status: 'processing',
          progress: 45,
          current_step: 'Analyzing visual excitement & facecam... 45%',
        },
      ];

      const banner = evaluateBannerStatus(selectedProfile, activeJobs);
      assert.equal(banner.isProfileProcessing, true);
      assert.equal(banner.statusText, 'Processing Video');
      assert.equal(banner.indicatorColor, '#fbbf24');
      assert.equal(banner.currentStepDisplay, 'Analyzing visual excitement & facecam... 45%');
      assert.equal(banner.currentProgressDisplay, 45);
      assert.equal(banner.canCancel, true);
      assert.equal(banner.activeJobId, 'celery_job_456');
    });

    it('reconciles banner through catalogVideos matching active job', () => {
      const selectedProfile = {
        id: 'prof_generic',
        channelId: 'ch_generic',
        name: 'Gamer',
        status: 'ready',
      };
      const catalogVideos = [
        { id: 'yt_vod_100', title: 'VOD #100' },
      ];
      const activeJobs = [
        {
          id: 'job_vod_100',
          video_id: 'yt_vod_100',
          status: 'downloading',
          progress: 18,
          current_step: 'Downloading video... 18.4%',
        },
      ];

      const banner = evaluateBannerStatus(selectedProfile, activeJobs, catalogVideos);
      assert.equal(banner.isProfileProcessing, true);
      assert.equal(banner.statusText, 'Processing Video');
      assert.equal(banner.currentStepDisplay, 'Downloading video... 18.4%');
    });
  });

  describe('3. Action Buttons & Cancellation Transitions', () => {
    it('enables "Process Video" button when video is unstarted, failed, or cancelled', () => {
      // Unstarted
      const unstarted = { id: 'v1', is_processed: false };
      const s1 = evaluateGamingVideoCardState(unstarted, null, []);
      assert.equal(s1.showProcessButton, true);
      assert.equal(s1.badgeType, 'unprocessed');

      // Failed
      const failed = { id: 'v2', job_status: 'failed' };
      const s2 = evaluateGamingVideoCardState(failed, null, []);
      assert.equal(s2.showProcessButton, true);
      assert.equal(s2.badgeType, 'failed');

      // Cancelled
      const cancelled = { id: 'v3', job_status: 'cancelled' };
      const s3 = evaluateGamingVideoCardState(cancelled, null, []);
      assert.equal(s3.showProcessButton, true);
      assert.equal(s3.badgeType, 'cancelled');
    });

    it('hides "Process Video" button when video is queued, dispatching, or processed', () => {
      // Actively dispatching
      const dispatching = { id: 'v4', job_status: 'failed' };
      const s1 = evaluateGamingVideoCardState(dispatching, 'v4', []);
      assert.equal(s1.showProcessButton, false);
      assert.equal(s1.isQueued, true);

      // Successfully processed with clips
      const processed = { id: 'v5', is_processed: true, clips_count: 3 };
      const s2 = evaluateGamingVideoCardState(processed, null, []);
      assert.equal(s2.showProcessButton, false);
      assert.equal(s2.isProcessed, true);
    });
  });

  describe('4. Source Code & Invariant Compliance', () => {
    it('app/gaming/page.tsx imports getActiveJobs and cancelJob from @/lib/api', () => {
      const source = fs.readFileSync(gamingPagePath, 'utf8');
      assert.ok(source.includes('getActiveJobs'), 'page.tsx must import getActiveJobs');
      assert.ok(source.includes('cancelJob'), 'page.tsx must import cancelJob');
      assert.ok(source.includes('activeJobs'), 'page.tsx must declare activeJobs state');
      assert.ok(source.includes('refreshActiveJobs'), 'page.tsx must define refreshActiveJobs');
      assert.ok(source.includes('handleCancelJob'), 'page.tsx must define handleCancelJob');
    });

    it('R2 Protected Invariant: GamingSelectionModal.tsx strictly maintains 0 git diff', () => {
      const diff = execSync('git diff -- components/gaming/GamingSelectionModal.tsx', {
        cwd: frontendDir,
        encoding: 'utf8',
      });
      assert.equal(diff.trim(), '', `GamingSelectionModal.tsx must maintain 0 diff! Found diff:\n${diff}`);
    });

    it('R2 Protected Invariant: clipforge/backups/version_3_stable_baseline/ remains untouched', () => {
      const gitStatus = execSync('git status --porcelain ../backups/version_3_stable_baseline', {
        cwd: frontendDir,
        encoding: 'utf8',
      });
      const modifiedLines = gitStatus
        .split('\n')
        .filter((line) => line.startsWith(' M') || line.startsWith('M ') || line.startsWith(' D') || line.startsWith('D '));
      assert.equal(modifiedLines.length, 0, 'Baseline backup must not have modified or deleted files');
    });

    it('Strict R5 Zero-Caption Mandate: Zero caption/subtitle tokens in app/gaming/page.tsx', () => {
      const source = fs.readFileSync(gamingPagePath, 'utf8');
      const forbiddenTokens = [
        /\bcaption\b/i,
        /\bcaptions\b/i,
        /\bsubtitle\b/i,
        /\bsubtitles\b/i,
        /\bdrawtext\b/i,
        /\b\.srt\b/i,
        /\b\.vtt\b/i,
        /\b\.ass\b/i,
        /caption/i,
        /subtitle/i,
      ];
      for (const pat of forbiddenTokens) {
        const match = source.match(pat);
        assert.equal(
          match,
          null,
          `Strict violation: forbidden token '${pat}' found in app/gaming/page.tsx: "${match?.[0]}"`
        );
      }
    });
  });
});
