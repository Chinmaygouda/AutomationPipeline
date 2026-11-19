import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_CAPTION_PRESETS,
  resolveCaptionStyleId,
  formatCaptionStyleName,
} from '../lib/captionPresets.ts';

test('Caption Preset Resolution & Metadata Unit Tests', async (t) => {
  await t.test('Contract 1: All 6 required caption presets exist with proper metadata', () => {
    assert.equal(CANONICAL_CAPTION_PRESETS.length, 6, 'Must define exactly 6 caption presets');

    const expectedIds = ['hormozi', 'mrbeast', 'devin', 'neon', 'bold_stroke', 'clean_minimal'];
    const actualIds = CANONICAL_CAPTION_PRESETS.map((p) => p.id);
    assert.deepEqual(actualIds, expectedIds, 'Preset IDs must match canonical values in exact order');

    for (const preset of CANONICAL_CAPTION_PRESETS) {
      assert.ok(preset.id, 'Preset must have an id');
      assert.ok(preset.name, `Preset ${preset.id} must have a name`);
      assert.ok(preset.tag, `Preset ${preset.id} must have a tag`);
      assert.ok(preset.description, `Preset ${preset.id} must have a description`);
      assert.ok(preset.accentColor, `Preset ${preset.id} must have an accent color`);
      assert.ok(preset.sampleText, `Preset ${preset.id} must have sample text`);
      assert.ok(preset.sampleText.prefix, `Preset ${preset.id} must have sample prefix`);
      assert.ok(preset.sampleText.pop, `Preset ${preset.id} must have sample pop keyword`);
      assert.ok(preset.sampleText.emoji, `Preset ${preset.id} must have sample emoji`);
    }
  });

  await t.test('Contract 2: resolveCaptionStyleId resolves canonical and legacy alias values correctly', () => {
    // Defaults & empty fallbacks
    assert.equal(resolveCaptionStyleId(undefined), 'hormozi');
    assert.equal(resolveCaptionStyleId(null), 'hormozi');
    assert.equal(resolveCaptionStyleId(''), 'hormozi');
    assert.equal(resolveCaptionStyleId('unknown_random_style'), 'hormozi');

    // Hormozi variants
    assert.equal(resolveCaptionStyleId('hormozi'), 'hormozi');
    assert.equal(resolveCaptionStyleId('HORMOZI'), 'hormozi');
    assert.equal(resolveCaptionStyleId('hormozi_bold'), 'hormozi');
    assert.equal(resolveCaptionStyleId('bold'), 'hormozi');

    // MrBeast variants (legacy 'beast' compatibility)
    assert.equal(resolveCaptionStyleId('mrbeast'), 'mrbeast');
    assert.equal(resolveCaptionStyleId('beast'), 'mrbeast');
    assert.equal(resolveCaptionStyleId('beast_impact'), 'mrbeast');
    assert.equal(resolveCaptionStyleId('dynamic'), 'mrbeast');

    // Devin variants
    assert.equal(resolveCaptionStyleId('devin'), 'devin');
    assert.equal(resolveCaptionStyleId('devin_minimalist'), 'devin');
    assert.equal(resolveCaptionStyleId('modern'), 'devin');

    // Cyber Neon variants
    assert.equal(resolveCaptionStyleId('neon'), 'neon');
    assert.equal(resolveCaptionStyleId('cyber_neon'), 'neon');
    assert.equal(resolveCaptionStyleId('cyber'), 'neon');
    assert.equal(resolveCaptionStyleId('neonpulse'), 'neon');

    // Heavy Stroke variants
    assert.equal(resolveCaptionStyleId('bold_stroke'), 'bold_stroke');
    assert.equal(resolveCaptionStyleId('heavy_stroke'), 'bold_stroke');
    assert.equal(resolveCaptionStyleId('stroke'), 'bold_stroke');

    // Clean Subtitles variants (legacy 'minimal' compatibility)
    assert.equal(resolveCaptionStyleId('clean_minimal'), 'clean_minimal');
    assert.equal(resolveCaptionStyleId('minimal'), 'clean_minimal');
    assert.equal(resolveCaptionStyleId('clean_subtitles'), 'clean_minimal');
    assert.equal(resolveCaptionStyleId('subtitles'), 'clean_minimal');
  });

  await t.test('Contract 3: formatCaptionStyleName produces human-friendly display labels', () => {
    assert.equal(formatCaptionStyleName('hormozi'), 'Hormozi Bold');
    assert.equal(formatCaptionStyleName('mrbeast'), 'MrBeast Dynamic');
    assert.equal(formatCaptionStyleName('beast'), 'MrBeast Dynamic');
    assert.equal(formatCaptionStyleName('devin'), 'Devin Modern');
    assert.equal(formatCaptionStyleName('neon'), 'Cyber Neon');
    assert.equal(formatCaptionStyleName('cyber_neon'), 'Cyber Neon');
    assert.equal(formatCaptionStyleName('bold_stroke'), 'Heavy Stroke');
    assert.equal(formatCaptionStyleName('clean_minimal'), 'Clean Subtitles');
    assert.equal(formatCaptionStyleName('minimal'), 'Clean Subtitles');
    assert.equal(formatCaptionStyleName(null), 'Hormozi Bold');
  });

  await t.test('Contract 4: Keyboard navigation cycle calculations', () => {
    const ids = CANONICAL_CAPTION_PRESETS.map((p) => p.id);
    const getNext = (curId) => {
      const idx = ids.indexOf(curId);
      return ids[(idx + 1) % ids.length];
    };
    const getPrev = (curId) => {
      const idx = ids.indexOf(curId);
      return ids[(idx - 1 + ids.length) % ids.length];
    };

    assert.equal(getNext('hormozi'), 'mrbeast');
    assert.equal(getNext('clean_minimal'), 'hormozi');
    assert.equal(getPrev('hormozi'), 'clean_minimal');
    assert.equal(getPrev('mrbeast'), 'hormozi');
    assert.equal(getPrev('devin'), 'mrbeast');
  });
});
