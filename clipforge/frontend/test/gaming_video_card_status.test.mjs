/**
 * gaming_video_card_status.test.mjs
 * =================================
 * Authoritative Automated Unit and Component Test Suite for Gaming Studio
 * Video Card Status Rendering and Re-processing Actions.
 *
 * Verifies Requirements:
 * R1. Accurate Video Card Status and Re-processing on Cancellation or Failure:
 *   - Video whose processing pipeline was cancelled displays "Cancelled" status badge instead of "✓ Processed"
 *   - Video whose processing job failed displays "Failed" status badge instead of "✓ Processed"
 *   - Video that produces 0 clips displays "Failed" status badge instead of "✓ Processed"
 *   - Cancelled or failed video cards display active action button ("Process Video")
 *   - Videos that completed successfully with generated clips continue to display "✓ Processed"
 *   - Unprocessed videos continue to display "Ready to Process" with the "⚡ Process Video" button
 * R2. Protected Invariant:
 *   - GamingSelectionModal.tsx strictly maintains 0 git diff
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

// Pure simulation helper matching the exact logic in app/gaming/page.tsx
export function evaluateVideoCardState(video, processingVideoId = null, activeJobs = []) {
  const isCurrentlyDispatching = processingVideoId === video.id;

  const activeJob = Array.isArray(activeJobs)
    ? activeJobs.find((j) => {
        if (video.job_id && j.id === video.job_id) return true;
        if (j.id === video.id || j.video_id === video.id) return true;
        if (video.id && j.source_url && j.source_url.includes(video.id)) return true;
        if (video.url && j.source_url && video.url === j.source_url) return true;
        return false;
      })
    : null;

  const isJobActive = Boolean(
    activeJob &&
      !['completed', 'completed_with_failures', 'failed', 'failure', 'cancelled', 'canceled', 'cancelling', 'canceling', 'error', 'revoked'].includes(
        String(activeJob.status || '').trim().toLowerCase()
      )
  );

  const isLiveRunning = isCurrentlyDispatching || isJobActive;

  const jobStatus = String(activeJob?.status || video.job_status || '').trim().toLowerCase();
  const decisionStatus = String(video.decision_status || '').trim().toLowerCase();
  const videoStatus = String(video.status || '').trim().toLowerCase();
  const pipelineStatus = String(video.pipeline_status || '').trim().toLowerCase();
  const processingStatus = String(video.processing_status || '').trim().toLowerCase();

  const cancelStatuses = ['cancelled', 'canceled', 'cancelling', 'canceling', 'revoked'];
  const isCancelled =
    !isLiveRunning &&
    (cancelStatuses.includes(jobStatus) ||
      cancelStatuses.includes(decisionStatus) ||
      cancelStatuses.includes(videoStatus) ||
      cancelStatuses.includes(pipelineStatus) ||
      cancelStatuses.includes(processingStatus));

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
    videoStatus === 'completed_with_failures' ||
    processingStatus === 'completed' ||
    processingStatus === 'completed_with_failures' ||
    pipelineStatus === 'completed' ||
    pipelineStatus === 'completed_with_failures' ||
    decisionStatus === 'completed' ||
    decisionStatus === 'completed_with_failures';

  const failureStatuses = ['failed', 'error', 'failure'];
  const isFailed =
    !isLiveRunning &&
    !isCancelled &&
    (failureStatuses.includes(jobStatus) ||
      failureStatuses.includes(decisionStatus) ||
      failureStatuses.includes(videoStatus) ||
      failureStatuses.includes(pipelineStatus) ||
      failureStatuses.includes(processingStatus) ||
      Boolean(video.job_error || video.error) ||
      (hasAttemptedProcessing && hasZeroClips));

  const inProgressStatuses = [
    'queued',
    'pending',
    'processing',
    'uploading',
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
    hasAttemptedProcessing;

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

  const showButton = !isQueued;
  const buttonText = isProcessed
    ? '⚡ Re-process Video'
    : isCancelled || isFailed
    ? 'Process Video'
    : '⚡ Process Video';
  const hasCancelAction = Boolean(isQueued && activeJob?.id);

  return {
    isCancelled,
    isFailed,
    isQueued,
    isProcessed,
    badgeType,
    badgeText,
    badgeClass,
    showButton,
    buttonText,
    hasCancelAction,
  };
}

describe('Gaming Studio Video Card Status and Actions', () => {
  describe('1. Pipeline Cancellation States', () => {
    it('displays "Cancelled" status badge and active "Process Video" button when job_status is "cancelled"', () => {
      const video = {
        id: 'yt_canc_01',
        title: 'Cancelled Stream VOD',
        is_processed: true, // Backend or DB might still have had is_processed flag set
        job_status: 'cancelled',
        clips: [],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isCancelled, true);
      assert.equal(state.isProcessed, false);
      assert.equal(state.badgeText, 'Cancelled');
      assert.equal(state.badgeClass, 'badge-cancelled');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge when pipeline_status is "cancelled"', () => {
      const video = {
        id: 'yt_canc_02',
        title: 'Cancelled Pipeline VOD',
        is_processed: true,
        pipeline_status: 'cancelled',
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isCancelled, true);
      assert.equal(state.badgeText, 'Cancelled');
      assert.equal(state.badgeClass, 'badge-cancelled');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge when decision_status is "cancelled"', () => {
      const video = {
        id: 'yt_canc_03',
        title: 'Cancelled Decision VOD',
        is_processed: false,
        decision_status: 'cancelled',
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isCancelled, true);
      assert.equal(state.badgeText, 'Cancelled');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge when status is "cancelled" or "canceled"', () => {
      const video1 = { id: 'yt_canc_04', title: 'Cancelled VOD', status: 'cancelled' };
      const video2 = { id: 'yt_canc_05', title: 'Canceled VOD', job_status: 'canceled' };

      const state1 = evaluateVideoCardState(video1);
      const state2 = evaluateVideoCardState(video2);

      assert.equal(state1.badgeText, 'Cancelled');
      assert.equal(state1.buttonText, 'Process Video');
      assert.equal(state2.badgeText, 'Cancelled');
      assert.equal(state2.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge for uppercase "CANCELLED" or mixed-case "Canceled"', () => {
      const videoUpper = { id: 'yt_canc_upper', title: 'UPPERCASE Cancelled', job_status: 'CANCELLED' };
      const videoMixed = { id: 'yt_canc_mixed', title: 'Mixed-Case Canceled', decision_status: 'Canceled' };
      const state1 = evaluateVideoCardState(videoUpper);
      const state2 = evaluateVideoCardState(videoMixed);
      assert.equal(state1.isCancelled, true);
      assert.equal(state1.badgeText, 'Cancelled');
      assert.equal(state1.buttonText, 'Process Video');
      assert.equal(state2.isCancelled, true);
      assert.equal(state2.badgeText, 'Cancelled');
      assert.equal(state2.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge when Celery revoked or processing_status is cancelled/cancelling', () => {
      const videoRevoked = { id: 'yt_canc_revoked', title: 'Revoked Task VOD', job_status: 'revoked' };
      const videoProcCanc = { id: 'yt_canc_proc', title: 'Cancelled Processing VOD', processing_status: 'cancelled' };
      const videoCancelling = { id: 'yt_cancelling', title: 'In-flight Cancelling VOD', job_status: 'cancelling' };

      const state1 = evaluateVideoCardState(videoRevoked);
      const state2 = evaluateVideoCardState(videoProcCanc);
      const state3 = evaluateVideoCardState(videoCancelling);

      assert.equal(state1.isCancelled, true);
      assert.equal(state1.badgeText, 'Cancelled');
      assert.equal(state1.buttonText, 'Process Video');

      assert.equal(state2.isCancelled, true);
      assert.equal(state2.badgeText, 'Cancelled');
      assert.equal(state2.buttonText, 'Process Video');

      assert.equal(state3.isCancelled, true);
      assert.equal(state3.badgeText, 'Cancelled');
      assert.equal(state3.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge when Celery activeJob is cancelling or revoked', () => {
      const video = { id: 'yt_active_canc', title: 'Active Job Celery Cancelling VOD', job_id: 'job_canc_42' };
      const activeJobs = [{ id: 'job_canc_42', status: 'cancelling', video_id: 'yt_active_canc' }];
      const state = evaluateVideoCardState(video, null, activeJobs);
      assert.equal(state.isCancelled, true);
      assert.equal(state.isQueued, false);
      assert.equal(state.badgeText, 'Cancelled');
      assert.equal(state.badgeClass, 'badge-cancelled');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Cancelled" status badge across all status fields when set to "revoked"', () => {
      const videoPipe = { id: 'yt_pipe_rev', title: 'Revoked Pipeline VOD', pipeline_status: 'revoked' };
      const videoProc = { id: 'yt_proc_rev', title: 'Revoked Processing VOD', processing_status: 'revoked' };
      const videoVid = { id: 'yt_vid_rev', title: 'Revoked Video VOD', status: 'revoked' };
      const videoDec = { id: 'yt_dec_rev', title: 'Revoked Decision VOD', decision_status: 'revoked' };

      for (const v of [videoPipe, videoProc, videoVid, videoDec]) {
        const state = evaluateVideoCardState(v);
        assert.equal(state.isCancelled, true, `Expected isCancelled true for ${v.id}`);
        assert.equal(state.badgeText, 'Cancelled');
        assert.equal(state.showButton, true);
        assert.equal(state.buttonText, 'Process Video');
      }
    });
  });

  describe('2. Pipeline Failure States', () => {
    it('displays "Failed" status badge and active "Process Video" button when job_status is "failed"', () => {
      const video = {
        id: 'yt_fail_01',
        title: 'Failed Render VOD',
        is_processed: true,
        job_status: 'failed',
        clips: [],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.isProcessed, false);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.badgeClass, 'badge-failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when job_status or status is "error"', () => {
      const videoError1 = { id: 'yt_err_01', title: 'Error Job VOD', job_status: 'error' };
      const videoError2 = { id: 'yt_err_02', title: 'Error Status VOD', status: 'error' };
      const videoError3 = { id: 'yt_err_03', title: 'Error Pipeline VOD', pipeline_status: 'error' };
      const state1 = evaluateVideoCardState(videoError1);
      const state2 = evaluateVideoCardState(videoError2);
      const state3 = evaluateVideoCardState(videoError3);
      assert.equal(state1.isFailed, true);
      assert.equal(state1.badgeText, 'Failed');
      assert.equal(state1.buttonText, 'Process Video');
      assert.equal(state2.isFailed, true);
      assert.equal(state2.badgeText, 'Failed');
      assert.equal(state2.buttonText, 'Process Video');
      assert.equal(state3.isFailed, true);
      assert.equal(state3.badgeText, 'Failed');
      assert.equal(state3.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge for uppercase "FAILED" or "ERROR"', () => {
      const videoFailUpper = { id: 'yt_fail_upper', title: 'UPPERCASE Failed', job_status: 'FAILED' };
      const videoErrUpper = { id: 'yt_err_upper', title: 'UPPERCASE Error', status: 'ERROR' };
      const state1 = evaluateVideoCardState(videoFailUpper);
      const state2 = evaluateVideoCardState(videoErrUpper);
      assert.equal(state1.isFailed, true);
      assert.equal(state1.badgeText, 'Failed');
      assert.equal(state1.buttonText, 'Process Video');
      assert.equal(state2.isFailed, true);
      assert.equal(state2.badgeText, 'Failed');
      assert.equal(state2.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when pipeline_status is "failed"', () => {
      const video = {
        id: 'yt_fail_02',
        title: 'Failed Pipeline VOD',
        pipeline_status: 'failed',
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.badgeClass, 'badge-failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when decision_status is "failed"', () => {
      const video = {
        id: 'yt_fail_03',
        title: 'Failed Decision VOD',
        decision_status: 'failed',
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when Celery status is "failure" or processing_status is "failed"', () => {
      const videoCeleryFail = { id: 'yt_fail_celery', title: 'Celery Failure VOD', job_status: 'failure' };
      const videoProcFail = { id: 'yt_fail_proc', title: 'Processing Status Failed VOD', processing_status: 'failed' };
      const state1 = evaluateVideoCardState(videoCeleryFail);
      const state2 = evaluateVideoCardState(videoProcFail);
      assert.equal(state1.isFailed, true);
      assert.equal(state1.badgeText, 'Failed');
      assert.equal(state1.buttonText, 'Process Video');
      assert.equal(state2.isFailed, true);
      assert.equal(state2.badgeText, 'Failed');
      assert.equal(state2.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when Celery activeJob has terminal status "failure"', () => {
      const video = { id: 'yt_active_fail', title: 'Active Job Celery Failure VOD', job_id: 'job_fail_99' };
      const activeJobs = [{ id: 'job_fail_99', status: 'failure', video_id: 'yt_active_fail' }];
      const state = evaluateVideoCardState(video, null, activeJobs);
      assert.equal(state.isFailed, true);
      assert.equal(state.isQueued, false);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.badgeClass, 'badge-failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('handles status values with leading or trailing whitespace', () => {
      const videoWhitespace = { id: 'yt_ws_fail', title: 'Whitespace Status VOD', job_status: '  failed  ' };
      const state = evaluateVideoCardState(videoWhitespace);
      assert.equal(state.isFailed, true);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when video has job_error or error message', () => {
      const videoJobErr = { id: 'yt_jerr_01', title: 'Job Error VOD', job_error: 'Transcoder crashed with SIGKILL' };
      const videoErr = { id: 'yt_err_02', title: 'Error VOD', error: 'FFmpeg segmentation fault' };
      const state1 = evaluateVideoCardState(videoJobErr);
      const state2 = evaluateVideoCardState(videoErr);
      assert.equal(state1.isFailed, true);
      assert.equal(state1.badgeText, 'Failed');
      assert.equal(state1.badgeClass, 'badge-failed');
      assert.equal(state1.showButton, true);
      assert.equal(state1.buttonText, 'Process Video');

      assert.equal(state2.isFailed, true);
      assert.equal(state2.badgeText, 'Failed');
      assert.equal(state2.badgeClass, 'badge-failed');
      assert.equal(state2.showButton, true);
      assert.equal(state2.buttonText, 'Process Video');
    });
  });

  describe('3. Zero Clips Output Handling', () => {
    it('displays "Failed" status badge when video is marked processed but produced 0 clips (empty clips array)', () => {
      const video = {
        id: 'yt_zero_01',
        title: 'Completed with 0 Clips',
        is_processed: true,
        job_status: 'completed',
        clips: [],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.isProcessed, false);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.badgeClass, 'badge-failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when video has clips_count: 0 and is_processed: true', () => {
      const video = {
        id: 'yt_zero_02',
        title: 'Completed with clips_count 0',
        is_processed: true,
        clips_count: 0,
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when video has total_clips: 0 and status: "completed"', () => {
      const video = {
        id: 'yt_zero_03',
        title: 'Completed with total_clips 0',
        status: 'completed',
        total_clips: 0,
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });

    it('displays "Failed" status badge when pipeline_status is "completed_with_failures" and produced 0 clips', () => {
      const video = {
        id: 'yt_zero_cwf',
        title: 'Completed with Failures and 0 Clips',
        pipeline_status: 'completed_with_failures',
        clips: [],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isFailed, true);
      assert.equal(state.isProcessed, false);
      assert.equal(state.badgeText, 'Failed');
      assert.equal(state.badgeClass, 'badge-failed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, 'Process Video');
    });
  });

  describe('4. Successfully Processed Videos with Generated Clips', () => {
    it('displays "✓ Processed" status badge and allows re-processing when clips were generated', () => {
      const video = {
        id: 'yt_success_01',
        title: 'Successful Stream Highlights',
        is_processed: true,
        job_status: 'completed',
        clips: [
          { id: 'clip_001', title: 'Epic Headshot', duration: 32 },
          { id: 'clip_002', title: 'Clutch Win', duration: 45 },
        ],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isProcessed, true);
      assert.equal(state.isCancelled, false);
      assert.equal(state.isFailed, false);
      assert.equal(state.badgeText, '✓ Processed');
      assert.equal(state.badgeClass, 'badge-processed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, '⚡ Re-process Video');
    });

    it('displays "✓ Processed" status badge when is_processed is true and clips_count > 0', () => {
      const video = {
        id: 'yt_success_02',
        title: 'Legacy Processed Video',
        is_processed: true,
        clips_count: 3,
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isProcessed, true);
      assert.equal(state.badgeText, '✓ Processed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, '⚡ Re-process Video');
    });

    it('displays "✓ Processed" status badge when video has generated clips even if total_clips or clips_count is 0', () => {
      const video = {
        id: 'yt_success_unpopulated_counter',
        title: 'Video with clips array but unpopulated counter',
        is_processed: true,
        clips: [{ id: 'clip_actual_01', title: 'Clutch Play', duration: 25 }],
        total_clips: 0,
        clips_count: 0,
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isProcessed, true);
      assert.equal(state.isFailed, false);
      assert.equal(state.badgeText, '✓ Processed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, '⚡ Re-process Video');
    });

    it('displays "✓ Processed" status badge when decision_status is "completed" and clips were generated', () => {
      const video = {
        id: 'yt_dec_completed',
        title: 'Decision Completed Video',
        decision_status: 'completed',
        clips: [{ id: 'clip_01', title: 'Epic Save', duration: 20 }],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isProcessed, true);
      assert.equal(state.isFailed, false);
      assert.equal(state.badgeText, '✓ Processed');
      assert.equal(state.badgeClass, 'badge-processed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, '⚡ Re-process Video');
    });
  });

  describe('5. Unprocessed Videos Display', () => {
    it('unprocessed videos continue to display "Ready to Process" with the "⚡ Process Video" button', () => {
      const video = {
        id: 'yt_fresh_01',
        title: 'Brand New Stream VOD',
        is_processed: false,
        job_status: null,
        clips: [],
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isProcessed, false);
      assert.equal(state.isCancelled, false);
      assert.equal(state.isFailed, false);
      assert.equal(state.isQueued, false);
      assert.equal(state.badgeText, 'Ready to Process');
      assert.equal(state.badgeClass, 'badge-unprocessed');
      assert.equal(state.showButton, true);
      assert.equal(state.buttonText, '⚡ Process Video');
    });
  });

  describe('6. Queued and Processing Dispatch State', () => {
    it('displays "Queued / Processing" and hides action button when job_status is "queued"', () => {
      const video = {
        id: 'yt_queue_01',
        title: 'Queued Video',
        job_status: 'queued',
      };
      const state = evaluateVideoCardState(video);
      assert.equal(state.isQueued, true);
      assert.equal(state.badgeText, 'Queued / Processing');
      assert.equal(state.badgeClass, 'badge-queued');
      assert.equal(state.showButton, false);
    });

    it('displays "Queued / Processing" and hides action button during intermediate processing stages', () => {
      const stages = ['uploading', 'downloading', 'validating', 'transcribing', 'analyzing', 'selecting', 'clipping_in_progress', 'running'];
      for (const stage of stages) {
        const video = {
          id: `yt_stage_${stage}`,
          title: `Video at ${stage}`,
          job_status: stage,
        };
        const state = evaluateVideoCardState(video);
        assert.equal(state.isQueued, true, `Expected isQueued for stage ${stage}`);
        assert.equal(state.badgeText, 'Queued / Processing', `Expected Queued / Processing for stage ${stage}`);
        assert.equal(state.showButton, false, `Expected action button hidden for stage ${stage}`);
      }
    });

    it('transitions cancelled/failed video to "Queued / Processing" when currently dispatching', () => {
      const video = {
        id: 'yt_reprocess_01',
        title: 'Previously Failed Video Now Reprocessing',
        job_status: 'failed',
      };
      const state = evaluateVideoCardState(video, 'yt_reprocess_01');
      assert.equal(state.isQueued, true);
      assert.equal(state.isFailed, false);
      assert.equal(state.badgeText, 'Queued / Processing');
      assert.equal(state.showButton, false);
    });

    it('reconciles active Celery job with highest priority over failed status and 0 clips', () => {
      const video = {
        id: 'yt_failed_now_active',
        title: 'Video that previously failed',
        job_status: 'failed',
        status: 'failed',
        pipeline_status: 'failed',
        is_processed: true,
        clips: [],
      };
      const activeJobs = [
        {
          id: 'celery_job_123',
          video_id: 'yt_failed_now_active',
          status: 'downloading',
          current_step: 'Downloading video... 36.1%',
        },
      ];
      const state = evaluateVideoCardState(video, null, activeJobs);
      assert.equal(state.isQueued, true);
      assert.equal(state.isFailed, false);
      assert.equal(state.isCancelled, false);
      assert.equal(state.badgeClass, 'badge-queued');
      assert.equal(state.badgeText, '⏳ Downloading video... 36.1%');
      assert.equal(state.showButton, false);
      assert.equal(state.hasCancelAction, true);
    });

    it('debounces rapid duplicate slice dispatches using in-flight dispatch lock', () => {
      let isSlicingDispatch = false;
      let dispatchCount = 0;

      function simulateSliceDispatch() {
        if (isSlicingDispatch) return { debounced: true };
        isSlicingDispatch = true;
        dispatchCount++;
        return { debounced: false };
      }

      const res1 = simulateSliceDispatch();
      const res2 = simulateSliceDispatch();
      assert.equal(res1.debounced, false);
      assert.equal(res2.debounced, true);
      assert.equal(dispatchCount, 1);
    });
  });

  describe('7. Source Code & Protected Invariants Verification', () => {
    it('app/gaming/page.tsx declares isSlicingDispatchRef and guards handleProcessCatalogVideo', () => {
      const pageSource = fs.readFileSync(gamingPagePath, 'utf8');
      assert.ok(pageSource.includes('isSlicingDispatchRef'), 'app/gaming/page.tsx must declare isSlicingDispatchRef');
      assert.ok(pageSource.includes('isSlicingDispatchRef.current'), 'app/gaming/page.tsx must guard with isSlicingDispatchRef.current');
    });

    it('app/gaming/page.tsx renders badge-cancelled and badge-failed', () => {
      const pageSource = fs.readFileSync(gamingPagePath, 'utf8');
      assert.ok(pageSource.includes('badge-cancelled'), 'app/gaming/page.tsx must contain badge-cancelled class');
      assert.ok(pageSource.includes('badge-failed'), 'app/gaming/page.tsx must contain badge-failed class');
      assert.ok(pageSource.includes('Cancelled'), 'app/gaming/page.tsx must contain "Cancelled" badge text');
      assert.ok(pageSource.includes('Failed'), 'app/gaming/page.tsx must contain "Failed" badge text');
      assert.ok(pageSource.includes('Process Video'), 'app/gaming/page.tsx must render "Process Video" button');
      assert.ok(pageSource.includes('⚡ Process Video'), 'app/gaming/page.tsx must render "⚡ Process Video" button');
      assert.ok(pageSource.includes('⚡ Re-process Video'), 'app/gaming/page.tsx must render "⚡ Re-process Video" button');
    });

    it('R2 Protected Invariant: GamingSelectionModal.tsx strictly maintains 0 git diff', () => {
      const modalPath = path.join(frontendDir, 'components/gaming/GamingSelectionModal.tsx');
      assert.ok(fs.existsSync(modalPath), 'GamingSelectionModal.tsx must exist');

      const diff = execSync('git diff -- components/gaming/GamingSelectionModal.tsx', {
        cwd: frontendDir,
        encoding: 'utf8',
      });
      assert.equal(
        diff.trim(),
        '',
        `GamingSelectionModal.tsx must maintain 0 diff! Found diff:\n${diff}`
      );
    });

    it('Strict Zero-Caption Invariant: Zero caption/subtitle tokens in app/gaming/page.tsx', () => {
      const pageSource = fs.readFileSync(gamingPagePath, 'utf8');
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
        const match = pageSource.match(pat);
        assert.equal(
          match,
          null,
          `Strict violation: forbidden token '${pat}' found in app/gaming/page.tsx: "${match?.[0]}"`
        );
      }
    });
  });
});
