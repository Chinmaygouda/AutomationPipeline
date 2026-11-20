import React from 'react';
import { Composition } from 'remotion';
import { CaptionsComposition } from './CaptionsComposition';
import { CaptionsCompositionProps } from './types';

const defaultProps: CaptionsCompositionProps = {
  blocks: [
    {
      start: 0,
      end: 2,
      text: 'THIS IS A SECRET',
      words: [
        { word: 'THIS', start: 0, end: 0.5 },
        { word: 'IS', start: 0.5, end: 1.0 },
        { word: 'A', start: 1.0, end: 1.3 },
        { word: 'SECRET', start: 1.3, end: 2.0 },
      ],
    },
  ],
  presetStyle: 'submagic',
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Captions"
        component={CaptionsComposition}
        durationInFrames={150} // 5s @ 30fps default
        fps={30}
        width={1080}
        height={1920}
        defaultProps={defaultProps}
      />
    </>
  );
};
