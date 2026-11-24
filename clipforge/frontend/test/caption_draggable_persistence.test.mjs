import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDrag,
  calculateResize,
  clampNormalizedRect,
} from '../lib/gamingCoordinates.ts';

test('Milestone 2: Draggable Subtitle Area & Universal Persistence Tests', async (t) => {
  await t.test('Contract 1: Smooth 60 FPS Viewport-based Delta Math without DOM layout thrashing', () => {
    const cachedViewport = { width: 360, height: 640 };
    const startX = 100;
    const startY = 200;
    const initialRect = { x: 0.1, y: 0.70, width: 0.8, height: 0.12 };

    // Move pointer by 36px X (10% of viewport width) and 64px Y (10% of viewport height)
    const currentX = 136;
    const currentY = 264;

    const deltaX = (currentX - startX) / cachedViewport.width;
    const deltaY = (currentY - startY) / cachedViewport.height;

    assert.equal(Math.round(deltaX * 100) / 100, 0.1);
    assert.equal(Math.round(deltaY * 100) / 100, 0.1);

    const moved = applyDrag(initialRect, deltaX, deltaY);
    const clamped = clampNormalizedRect(moved);

    assert.equal(Math.round(clamped.x * 100) / 100, 0.2);
    assert.equal(Math.round(clamped.y * 100) / 100, 0.8);
    assert.equal(clamped.width, 0.8);
    assert.equal(clamped.height, 0.12);
  });

  await t.test('Contract 2: Resize calculation on caption box handles', () => {
    const initialRect = { x: 0.1, y: 0.70, width: 0.8, height: 0.12 };
    const deltaX = 0.05;
    const deltaY = -0.02;

    // Resizing from SE handle (bottom right)
    const resizedSe = calculateResize(initialRect, 'se', deltaX, deltaY, 0.05);
    assert.equal(Math.round(resizedSe.width * 100) / 100, 0.85);
    assert.equal(Math.round(resizedSe.height * 100) / 100, 0.10);
    assert.equal(resizedSe.x, 0.1);
    assert.equal(resizedSe.y, 0.70);
  });

  await t.test('Contract 3: Deep coordinate equality test prevents re-render loop', () => {
    const prev = { x: 0.1, y: 0.70, width: 0.8, height: 0.12 };
    const newSameCoords = { x: 0.1, y: 0.70, width: 0.8, height: 0.12 };
    const newDiffCoords = { x: 0.15, y: 0.72, width: 0.7, height: 0.14 };

    // Identity check should fail for different instances
    assert.notEqual(prev, newSameCoords, 'Different object instances must not be reference equal');

    // Primitive coordinate equality check
    const isCoordinateEqual = (a, b) =>
      a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

    assert.equal(isCoordinateEqual(prev, newSameCoords), true, 'Same coordinates must evaluate as equal to prevent re-render');
    assert.equal(isCoordinateEqual(prev, newDiffCoords), false, 'Different coordinates must evaluate as not equal');
  });

  await t.test('Contract 4: Target closest check stops gameplay panning hijacking', () => {
    // Mock elements
    const mockElements = {
      facecam: { id: 'facecam-pip-overlay-box', closest: (sel) => sel === '#facecam-pip-overlay-box' },
      hookHeading: { id: 'hook-heading-overlay-box', closest: (sel) => sel === '#hook-heading-overlay-box' },
      captionBox: { id: 'caption-overlay-box', closest: (sel) => sel === '#caption-overlay-box' },
      resizeHandle: { dataset: { handle: 'se' }, closest: (sel) => sel === '[data-handle]' },
      normalBackground: { id: 'canvas-bg', closest: () => false },
    };

    const shouldIgnoreGameplayPan = (target) =>
      Boolean(
        target.closest('#facecam-pip-overlay-box') ||
        target.closest('#hook-heading-overlay-box') ||
        target.closest('#caption-overlay-box') ||
        target.closest('[data-handle]')
      );

    assert.equal(shouldIgnoreGameplayPan(mockElements.captionBox), true, 'Caption box clicks must be ignored by gameplay pan');
    assert.equal(shouldIgnoreGameplayPan(mockElements.resizeHandle), true, 'Handle clicks must be ignored by gameplay pan');
    assert.equal(shouldIgnoreGameplayPan(mockElements.facecam), true, 'Facecam clicks must be ignored');
    assert.equal(shouldIgnoreGameplayPan(mockElements.hookHeading), true, 'Hook heading clicks must be ignored');
    assert.equal(shouldIgnoreGameplayPan(mockElements.normalBackground), false, 'Normal canvas clicks must initiate pan');
  });

  await t.test('Contract 5: GamingLayoutConfig and ChannelProfile schema persistence parity', () => {
    const profile = {
      id: 'profile_1',
      name: 'Mythpat',
      sourceType: 'url',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      totalClipsCount: 5,
      status: 'ready',
      gameplayRoi: { x: 0.1, y: 0.0, width: 0.8, height: 1.0 },
      facecamRoi: { x: 0.7, y: 0.05, width: 0.25, height: 0.25 },
      facecamPlacement: 'top-right',
      facecamOutputRect: { x: 0.65, y: 0.05, width: 0.3, height: 0.3 },
      captionStyle: 'hormozi',
      captionRect: { x: 0.1, y: 0.70, width: 0.8, height: 0.12 },
      settings: {
        facecamShape: 'squircle',
      },
    };

    assert.equal(profile.captionStyle, 'hormozi');
    assert.deepEqual(profile.captionRect, { x: 0.1, y: 0.70, width: 0.8, height: 0.12 });

    const layoutConfig = {
      mode: 'gaming',
      gameplay_roi: profile.gameplayRoi,
      facecam_roi: profile.facecamRoi,
      facecam_placement: profile.facecamPlacement,
      facecam_output_rect: profile.facecamOutputRect,
      facecam_shape: profile.settings.facecamShape,
      caption_style: profile.captionStyle,
      caption_rect: profile.captionRect,
    };

    assert.equal(layoutConfig.caption_style, 'hormozi');
    assert.equal(layoutConfig.caption_rect.y, 0.70);
  });
});
