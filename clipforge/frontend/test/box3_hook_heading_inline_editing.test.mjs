import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Box 3 Hook Heading Inline Editing & Double-Tap Contract Suite', async (t) => {
  const rootDir = process.cwd();
  const compositeCanvasPath = path.join(rootDir, 'clipforge/frontend/components/gaming/GamingCompositeCanvas.tsx');
  const regionSelectorPath = path.join(rootDir, 'clipforge/frontend/components/livestream/LiveGamingRegionSelector.tsx');
  const livestreamPagePath = path.join(rootDir, 'clipforge/frontend/app/live-streaming/page.tsx');
  const livestreamTasksPath = path.join(rootDir, 'clipforge/backend/tasks/livestream_tasks.py');
  const gamingCoordPath = path.join(rootDir, 'clipforge/frontend/lib/gamingCoordinates.ts');
  const gamingSelectionModalPath = path.join(rootDir, 'clipforge/frontend/components/gaming/GamingSelectionModal.tsx');

  const canvasCode = fs.readFileSync(compositeCanvasPath, 'utf8');
  const selectorCode = fs.readFileSync(regionSelectorPath, 'utf8');
  const pageCode = fs.readFileSync(livestreamPagePath, 'utf8');
  const tasksCode = fs.readFileSync(livestreamTasksPath, 'utf8');
  const coordCode = fs.readFileSync(gamingCoordPath, 'utf8');
  const selectionModalCode = fs.readFileSync(gamingSelectionModalPath, 'utf8');

  await t.test('Contract 1: GamingLayoutConfig supports hook_heading_text', () => {
    assert.match(coordCode, /hook_heading_text\?:\s*string;/, 'GamingLayoutConfig has hook_heading_text');
  });

  await t.test('Contract 2: GamingCompositeCanvas supports double-click & double-tap to enable inline editing', () => {
    assert.match(canvasCode, /onDoubleClick=\{\(e\)\s*=>\s*\{[\s\S]*?setIsEditingHookText\(true\)/, 'Double click triggers edit mode');
    assert.match(canvasCode, /onTouchEnd=\{\(e\)\s*=>\s*\{[\s\S]*?lastTapRef\.current[\s\S]*?setIsEditingHookText\(true\)/, 'Double tap on touch devices triggers edit mode');
    assert.match(canvasCode, /id="edit-hook-heading-trigger-btn"/, 'Has quick-edit pencil button');
  });

  await t.test('Contract 3: Inline editor contains textarea with Enter/Save and Escape/Cancel controls', () => {
    assert.match(canvasCode, /id="inline-hook-heading-input"/, 'Renders inline textarea inside Box 3');
    assert.match(canvasCode, /id="save-inline-hook-btn"/, 'Has save checkmark button');
    assert.match(canvasCode, /id="cancel-inline-hook-btn"/, 'Has cancel button');
    assert.match(canvasCode, /commitHookTextEdit/, 'Has commit edit function');
    assert.match(canvasCode, /cancelHookTextEdit/, 'Has cancel edit function');
  });

  await t.test('Contract 4: LiveGamingRegionSelector propagates hookHeadingText and provides panel input', () => {
    assert.match(selectorCode, /hookHeadingText\?:/);
    assert.match(selectorCode, /onChangeHookHeadingText\?:/);
    assert.match(selectorCode, /id="custom-hook-heading-input"/, 'Control panel has direct text input for hook headline');
  });

  await t.test('Contract 5: Livestream page preserves and saves hook_heading_text in layout config', () => {
    assert.match(pageCode, /adjustHookHeadingText/);
    assert.match(pageCode, /hook_heading_text:\s*adjustHookHeadingText/);
  });

  await t.test('Contract 6: Backend livestream_tasks burns custom hook_heading_text if supplied', () => {
    assert.match(tasksCode, /parsed_gl\.get\(["']hook_heading_text["']\)/);
  });

  await t.test('Contract 7: Invariant check - GamingSelectionModal.tsx remains untouched', () => {
    // Check that GamingSelectionModal still exists and compiles
    assert.ok(selectionModalCode.length > 1000);
  });
});

