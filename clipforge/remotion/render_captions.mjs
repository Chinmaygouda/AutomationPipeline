import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  const args = process.argv.slice(2);
  let inputFile = null;
  let outputFile = null;
  let presetStyle = 'submagic';
  let videoSrc = null;

  for (const arg of args) {
    if (arg.startsWith('--input=')) inputFile = arg.split('=')[1];
    if (arg.startsWith('--output=')) outputFile = arg.split('=')[1];
    if (arg.startsWith('--preset=')) presetStyle = arg.split('=')[1];
    if (arg.startsWith('--video=')) videoSrc = arg.split('=')[1];
  }

  if (!inputFile || !outputFile) {
    console.error('Usage: node render_captions.mjs --input=transcript.json --output=output.mp4 [--preset=submagic] [--video=bg.mp4]');
    process.exit(1);
  }

  const transcriptData = JSON.parse(fs.readFileSync(inputFile, 'utf-8'));
  const blocks = transcriptData.blocks || transcriptData;

  // Calculate duration in seconds
  let maxEnd = 5.0;
  for (const b of blocks) {
    if (b.end && b.end > maxEnd) maxEnd = b.end;
    if (b.words) {
      for (const w of b.words) {
        if (w.end && w.end > maxEnd) maxEnd = w.end;
      }
    }
  }

  const fps = 30;
  const durationInFrames = Math.max(30, Math.ceil(maxEnd * fps));

  console.log(`[Remotion Worker] Bundling React composition...`);
  const bundleLocation = await bundle({
    entryPoint: path.resolve(__dirname, 'src/index.ts'),
    webpackOverride: (config) => config,
  });

  const inputProps = {
    blocks,
    presetStyle,
    videoSrc,
  };

  console.log(`[Remotion Worker] Selecting composition for preset '${presetStyle}' (${durationInFrames} frames)...`);
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'Captions',
    inputProps,
  });

  // Override durationInFrames based on dynamic transcript length
  composition.durationInFrames = durationInFrames;

  const isWebm = outputFile.endsWith('.webm');
  const isMov = outputFile.endsWith('.mov');
  const codec = isWebm ? 'vp9' : isMov ? 'prores' : 'h264';
  const imageFormat = (isWebm || isMov) ? 'png' : 'jpeg';

  console.log(`[Remotion Worker] Rendering video with codec=${codec} to ${outputFile}...`);
  await renderMedia({
    composition,
    serveUrl: bundleLocation,
    codec,
    imageFormat,
    outputLocation: path.resolve(outputFile),
    inputProps,
    onProgress: ({ progress }) => {
      process.stdout.write(`\r[Remotion Worker] Rendering: ${Math.round(progress * 100)}%`);
    },
  });

  console.log(`\n[Remotion Worker] Render complete: ${outputFile}`);
}

main().catch((err) => {
  console.error('[Remotion Worker] Error:', err);
  process.exit(1);
});
