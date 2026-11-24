import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

test('Gaming Studio 9:16 Shorts Preview Anti-Glitch & Performance Suite', async (t) => {
  const canvasPath = path.join(process.cwd(), 'clipforge/frontend/components/gaming/GamingCompositeCanvas.tsx');
  const regionSelectorPath = path.join(process.cwd(), 'clipforge/frontend/components/livestream/LiveGamingRegionSelector.tsx');
  const gamingModalPath = path.join(process.cwd(), 'clipforge/frontend/components/gaming/GamingSelectionModal.tsx');

  const canvasContent = fs.readFileSync(canvasPath, 'utf-8');
  const regionSelectorContent = fs.readFileSync(regionSelectorPath, 'utf-8');

  await t.test('Contract 1: Drift sync uses smooth playbackRate adjustment instead of perpetual seeking', () => {
    // Ensures we do not have the old thrashing check: Math.abs(...) > 0.4 seeking
    assert.doesNotMatch(regionSelectorContent, /Math\.abs\(videoRef\.current\.currentTime\s*-\s*ytTime\)\s*>\s*0\.4/);
    // Verifies gentle playbackRate adjustment for minor drift and only seeking on large scrub jumps (> 2.5s)
    assert.match(regionSelectorContent, /absDiff\s*>\s*2\.5/);
    assert.match(regionSelectorContent, /videoRef\.current\.playbackRate\s*=\s*diff\s*>\s*0\s*\?\s*1\.05\s*:\s*0\.95/);
    assert.match(regionSelectorContent, /!videoRef\.current\.seeking/);
  });

  await t.test('Contract 2: 60fps animation loop is decoupled from renderFrame state changes via renderFrameRef', () => {
    assert.match(canvasContent, /const renderFrameRef = useRef\(renderFrame\);/);
    assert.match(canvasContent, /renderFrameRef\.current = renderFrame;/);
    assert.match(canvasContent, /renderFrameRef\.current\(\);/);
    // useEffect for loop must NOT include renderFrame in dependency array
    assert.match(canvasContent, /useEffect\(\(\) => \{[\s\S]*?\}, \[videoRef, videoElement, isPlaying\]\);/);
  });

  await t.test('Contract 3: High-performance offscreen ambient backdrop blur avoids 1080p CPU lockup', () => {
    assert.match(canvasContent, /ambientBlurCanvasRef = useRef<HTMLCanvasElement \| null>\(null\);/);
    // Verifies downscaled offscreen buffer with small blur radius (bW=135, bH=240)
    assert.match(canvasContent, /const bW = 135;\s*const bH = 240;/);
    assert.match(canvasContent, /bCtx\.filter = 'blur\(6px\) brightness\(0\.55\)';/);
  });

  await t.test('Contract 4: Source crop coordinates are clamped to prevent Canvas drawImage errors and flashes', () => {
    assert.match(canvasContent, /const safeSX = Math\.max\(0, Math\.min\(srcW - 1, subCrop\.x\)\);/);
    assert.match(canvasContent, /const safeSY = Math\.max\(0, Math\.min\(srcH - 1, subCrop\.y\)\);/);
    assert.match(canvasContent, /const safeFX = Math\.max\(0, Math\.min\(srcW - 1, fCrop\.x\)\);/);
    assert.match(canvasContent, /const safeFY = Math\.max\(0, Math\.min\(srcH - 1, fCrop\.y\)\);/);
  });

  await t.test('Contract 5: Offscreen frame capture is throttled to avoid 60fps redundant 1080p copies', () => {
    assert.match(canvasContent, /lastFrameCaptureTimeRef = useRef<number>\(0\);/);
    assert.match(canvasContent, /now - lastFrameCaptureTimeRef\.current > 250 \|\| !hasCapturedVideoFrameRef\.current/);
  });

  await t.test('Contract 6: Invariant check - GamingSelectionModal.tsx remains strictly untouched', () => {
    const diff = execSync(`git diff -- "${gamingModalPath}"`).toString();
    assert.equal(diff.trim(), '', 'GamingSelectionModal.tsx MUST retain 0 git diff');
  });
});

