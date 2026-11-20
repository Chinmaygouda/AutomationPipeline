import React from 'react';
import { useCurrentFrame, useVideoConfig, Video, staticFile } from 'remotion';
import { CaptionsCompositionProps } from './types';
import { SubmagicPill } from './SubmagicPill';
import { KaraokeHighlighter } from './KaraokeHighlighter';
import { TwoLineNewsroomBox } from './TwoLineNewsroomBox';
import { NeonGlitch } from './NeonGlitch';

export const CaptionsComposition: React.FC<CaptionsCompositionProps> = ({
  blocks = [],
  presetStyle = 'submagic',
  videoSrc,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentTime = frame / fps;

  const resolvedVideoSrc = videoSrc
    ? videoSrc.startsWith('http')
      ? videoSrc
      : staticFile(videoSrc)
    : null;

  // Find active block
  const activeBlock = blocks.find(
    (b) => currentTime >= b.start && currentTime <= b.end
  );

  let activeWordIndex = -1;
  const words = activeBlock?.words || [];
  if (activeBlock && words.length > 0) {
    activeWordIndex = words.findIndex(
      (w) => currentTime >= w.start && currentTime <= w.end
    );
    if (activeWordIndex === -1 && words.length > 0) {
      if (currentTime > words[words.length - 1].end) {
        activeWordIndex = words.length - 1;
      } else {
        activeWordIndex = 0;
      }
    }
  }

  return (
    <div
      style={{
        position: 'relative',
        width: 1080,
        height: 1920,
        background: videoSrc ? '#000000' : 'transparent',
        overflow: 'hidden',
      }}
    >
      {/* Background Video if provided */}
      {resolvedVideoSrc && (
        <Video
          src={resolvedVideoSrc}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
      )}

      {/* Kinetic Captions Overlay */}
      {activeBlock && words.length > 0 && (
        <div
          style={{
            position: 'absolute',
            bottom: 280,
            left: 0,
            right: 0,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 10,
          }}
        >
          {presetStyle === 'submagic' && (
            <SubmagicPill words={words} activeWordIndex={activeWordIndex} />
          )}
          {presetStyle === 'karaoke' && (
            <KaraokeHighlighter words={words} activeWordIndex={activeWordIndex} />
          )}
          {presetStyle === 'newsroom' && (
            <TwoLineNewsroomBox words={words} activeWordIndex={activeWordIndex} />
          )}
          {presetStyle === 'glitch' && (
            <NeonGlitch words={words} activeWordIndex={activeWordIndex} />
          )}
        </div>
      )}
    </div>
  );
};
