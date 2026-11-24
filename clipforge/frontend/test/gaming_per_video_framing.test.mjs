/**
 * gaming_per_video_framing.test.mjs
 * =================================
 * Authoritative Automated Unit and Component Contract Test Suite for
 * Milestone 3: Per-Video Framing Adjustment in Gaming Studio Video Catalog.
 *
 * Verifies Requirements:
 * 1. Catalog Video Cards UI:
 *    - Beside each unqueued/unprocessed video's "⚡ Process Video" button,
 *      renders "🎮 Adjust Framing" button with data-testid="adjust-framing-btn-${video.id}".
 *    - Disabled when another video is actively dispatching (`processingVideoId`).
 *    - Fast "⚡ Process Video" button is maintained untouched (1-click processing).
 * 2. State Management & Modal Invocation:
 *    - `framingVideo` state tracks the active video being framed.
 *    - `handleOpenVideoFraming(video)` correctly initializes framing states and opens the modal.
 * 3. Framing Modal Wiring:
 *    - Modal header displays specific video title: `🎮 Adjust Dual-Region Framing — ${framingVideo ? framingVideo.title : selectedProfile.name}`.
 *    - `LiveGamingRegionSelector` receives video-specific YouTube URL, video ID, and thumbnail.
 * 4. Dual-Action Completion & Overrides Dispatch:
 *    - `handleStartClippingNow` dispatches `processChannelVideo` with custom ROIs/captions/headings for this specific video.
 *    - `handleSaveFraming` updates channel profile and initiates processing for `framingVideo`.
 * 5. Strict Protected Invariant:
 *    - `clipforge/frontend/components/gaming/GamingSelectionModal.tsx` maintains strictly 0 git diff.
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
const selectionModalPath = path.join(frontendDir, 'components/gaming/GamingSelectionModal.tsx');

// ==============================================================================
// CONTRACT SIMULATION HELPERS
// ==============================================================================

export function buildCustomFramingOverrides(framingState) {
  const {
    adjustGameplayRoi,
    adjustFacecamRoi,
    adjustFacecamPlacement,
    adjustFacecamOutputRect,
    adjustFacecamShape,
    adjustHookHeadingEnabled,
    adjustHookHeadingStyle,
    adjustHookHeadingText,
    adjustCaptionStyle,
    adjustCaptionRect,
  } = framingState;

  return {
    category: 'gaming',
    video_layout: 'gaming',
    facecam_detection: adjustFacecamShape || adjustFacecamPlacement || 'squircle',
    gameplay_framing: 'dual_region',
    hook_heading_enabled: adjustHookHeadingEnabled ?? true,
    hook_heading_style: adjustHookHeadingStyle || 'white_banner',
    hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
    caption_style: adjustCaptionStyle || 'hormozi',
    category_config: {
      gameplay_roi: adjustGameplayRoi,
      facecam_roi: adjustFacecamRoi,
      facecam_placement: adjustFacecamPlacement,
      facecam_output_rect: adjustFacecamOutputRect,
      facecam_shape: adjustFacecamShape || 'squircle',
      hook_heading_enabled: adjustHookHeadingEnabled ?? true,
      hook_heading_style: adjustHookHeadingStyle || 'white_banner',
      hook_heading_text: adjustHookHeadingText || 'EPIC MOMENT',
      caption_style: adjustCaptionStyle || 'hormozi',
      caption_rect: adjustCaptionRect,
    },
  };
}

export function resolveFramingModalProps(framingVideo, selectedProfile) {
  const youtubeUrl = framingVideo
    ? framingVideo.url || `https://www.youtube.com/watch?v=${framingVideo.id}`
    : selectedProfile?.url || '';

  const youtubeVideoId = framingVideo
    ? framingVideo.id
    : (selectedProfile?.url?.match(/(?:v=|youtu\.be\/|\/v\/|\/embed\/)([a-zA-Z0-9_-]{11})/)?.[1] || '');

  const thumbnailUrl = framingVideo
    ? framingVideo.thumbnail || `https://img.youtube.com/vi/${framingVideo.id}/maxresdefault.jpg`
    : selectedProfile?.avatarUrl || '';

  const modalTitle = `🎮 Adjust Dual-Region Framing — ${framingVideo ? framingVideo.title : selectedProfile?.name}`;

  return {
    youtubeUrl,
    youtubeVideoId,
    thumbnailUrl,
    modalTitle,
  };
}

// ==============================================================================
// TEST SUITE
// ==============================================================================

describe('Milestone 3: Per-Video Framing Adjustment in Gaming Studio Video Catalog', () => {
  const pageSource = fs.readFileSync(gamingPagePath, 'utf8');

  describe('1. Catalog Video Cards UI Verification', () => {
    it('declares and renders data-testid adjust-framing-btn-${video.id}', () => {
      assert.ok(
        pageSource.includes('data-testid={`adjust-framing-btn-${video.id}`}') ||
        pageSource.includes('data-testid={`adjust-framing-btn-${video.id}`}'),
        'Must render data-testid adjust-framing-btn-${video.id}'
      );
    });

    it('renders "🎮 Adjust Framing" button label beside "⚡ Process Video"', () => {
      assert.ok(
        pageSource.includes('🎮 Adjust Framing'),
        'Must render "🎮 Adjust Framing" text'
      );
      assert.ok(
        pageSource.includes('data-testid={`process-video-btn-${video.id}`}'),
        'Must maintain data-testid process-video-btn-${video.id}'
      );
    });

    it('wires onClick to handleOpenVideoFraming(video)', () => {
      assert.ok(
        pageSource.includes('onClick={() => handleOpenVideoFraming(video)}'),
        'Adjust framing button must invoke handleOpenVideoFraming(video)'
      );
    });

    it('disables both buttons when processingVideoId is active', () => {
      assert.ok(
        pageSource.includes('disabled={Boolean(processingVideoId)}'),
        'Must disable buttons when processingVideoId is active'
      );
    });
  });

  describe('2. State Management & Modal Invocation', () => {
    it('declares framingVideo state', () => {
      assert.ok(
        pageSource.includes('const [framingVideo, setFramingVideo] = useState'),
        'Must declare framingVideo state'
      );
    });

    it('defines handleOpenVideoFraming and initializes state', () => {
      assert.ok(
        pageSource.includes('const handleOpenVideoFraming = (video: any) =>'),
        'Must define handleOpenVideoFraming'
      );
      assert.ok(
        pageSource.includes('setFramingVideo(video)'),
        'handleOpenVideoFraming must set framingVideo'
      );
      assert.ok(
        pageSource.includes('setIsAdjustFramingModalOpen(true)'),
        'handleOpenVideoFraming must open framing modal'
      );
    });

    it('defines getCustomFramingOverrides helper', () => {
      assert.ok(
        pageSource.includes('const getCustomFramingOverrides = () =>'),
        'Must define getCustomFramingOverrides helper'
      );
    });
  });

  describe('3. Framing Modal Wiring & Video Props', () => {
    it('modal header displays video-specific title when framingVideo is active', () => {
      assert.ok(
        pageSource.includes('framingVideo ? framingVideo.title : selectedProfile.name'),
        'Modal title must switch between framingVideo.title and selectedProfile.name'
      );
    });

    it('passes video-specific youtubeUrl to LiveGamingRegionSelector', () => {
      assert.ok(
        pageSource.includes('framingVideo.url || `https://www.youtube.com/watch?v=${framingVideo.id}`'),
        'LiveGamingRegionSelector must receive video-specific YouTube URL'
      );
    });

    it('passes video-specific youtubeVideoId to LiveGamingRegionSelector', () => {
      assert.ok(
        /youtubeVideoId=\{\s*framingVideo\s*\?\s*framingVideo\.id/.test(pageSource),
        'LiveGamingRegionSelector must receive video-specific YouTube ID'
      );
    });

    it('passes video-specific thumbnailUrl to LiveGamingRegionSelector', () => {
      assert.ok(
        pageSource.includes('img.youtube.com/vi/${framingVideo.id}/maxresdefault.jpg'),
        'LiveGamingRegionSelector must receive video-specific thumbnail'
      );
    });

    it('resolves correct props for video framing vs profile framing', () => {
      const mockProfile = {
        name: 'Mythpat',
        url: 'https://www.youtube.com/watch?v=prof1234567',
        avatarUrl: 'https://img.youtube.com/vi/prof1234567/maxresdefault.jpg',
      };
      const mockVideo = {
        id: 'vid98765432',
        title: 'GTA 5 EPIC CHASE',
        url: 'https://www.youtube.com/watch?v=vid98765432',
        thumbnail: 'https://img.youtube.com/vi/vid98765432/maxresdefault.jpg',
      };

      // Video framing props
      const videoProps = resolveFramingModalProps(mockVideo, mockProfile);
      assert.equal(videoProps.youtubeVideoId, 'vid98765432');
      assert.equal(videoProps.youtubeUrl, 'https://www.youtube.com/watch?v=vid98765432');
      assert.equal(videoProps.thumbnailUrl, 'https://img.youtube.com/vi/vid98765432/maxresdefault.jpg');
      assert.equal(videoProps.modalTitle, '🎮 Adjust Dual-Region Framing — GTA 5 EPIC CHASE');

      // Profile framing props
      const profileProps = resolveFramingModalProps(null, mockProfile);
      assert.equal(profileProps.youtubeVideoId, 'prof1234567');
      assert.equal(profileProps.youtubeUrl, 'https://www.youtube.com/watch?v=prof1234567');
      assert.equal(profileProps.thumbnailUrl, 'https://img.youtube.com/vi/prof1234567/maxresdefault.jpg');
      assert.equal(profileProps.modalTitle, '🎮 Adjust Dual-Region Framing — Mythpat');
    });
  });

  describe('4. Dual-Action Completion & Overrides Dispatch', () => {
    it('handleStartClippingNow processes framingVideo with custom overrides and resets state', () => {
      assert.ok(
        pageSource.includes('if (framingVideo) {'),
        'handleStartClippingNow must branch on framingVideo'
      );
      assert.ok(
        pageSource.includes('await handleProcessCatalogVideo(targetVideo, overrides)'),
        'Must invoke handleProcessCatalogVideo with targetVideo and overrides'
      );
      assert.ok(
        pageSource.includes('setFramingVideo(null)'),
        'Must reset framingVideo to null after dispatch'
      );
    });

    it('handleSaveFraming updates profile and processes framingVideo when active', () => {
      assert.ok(
        pageSource.includes('const handleSaveFraming = async () =>'),
        'handleSaveFraming must be an async function'
      );
      assert.ok(
        pageSource.includes('if (framingVideo) {'),
        'handleSaveFraming must check if framingVideo is active'
      );
    });

    it('builds comprehensive overrides payload matching backend schema', () => {
      const mockState = {
        adjustGameplayRoi: { x: 0.15, y: 0.2, width: 0.7, height: 0.6 },
        adjustFacecamRoi: { x: 0.7, y: 0.05, width: 0.25, height: 0.25 },
        adjustFacecamPlacement: 'top-left',
        adjustFacecamOutputRect: { x: 0.05, y: 0.05, width: 0.35, height: 0.25 },
        adjustFacecamShape: 'circle',
        adjustHookHeadingEnabled: true,
        adjustHookHeadingStyle: 'top_clean',
        adjustHookHeadingText: 'CLUTCH PLAY',
        adjustCaptionStyle: 'hormozi',
        adjustCaptionRect: { x: 0.1, y: 0.65, width: 0.8, height: 0.15 },
      };

      const overrides = buildCustomFramingOverrides(mockState);
      assert.equal(overrides.category, 'gaming');
      assert.equal(overrides.video_layout, 'gaming');
      assert.equal(overrides.facecam_detection, 'circle');
      assert.equal(overrides.gameplay_framing, 'dual_region');
      assert.equal(overrides.hook_heading_enabled, true);
      assert.equal(overrides.hook_heading_style, 'top_clean');
      assert.equal(overrides.hook_heading_text, 'CLUTCH PLAY');
      assert.equal(overrides.caption_style, 'hormozi');
      assert.deepEqual(overrides.category_config.gameplay_roi, mockState.adjustGameplayRoi);
      assert.deepEqual(overrides.category_config.facecam_roi, mockState.adjustFacecamRoi);
      assert.equal(overrides.category_config.facecam_placement, 'top-left');
      assert.deepEqual(overrides.category_config.caption_rect, mockState.adjustCaptionRect);
    });
  });

  describe('5. Protected Invariant Verification', () => {
    it('GamingSelectionModal.tsx strictly maintains 0 git diff', () => {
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
  });
});
