import React from 'react';
import { WordTiming } from './types';

interface NeonGlitchProps {
  words: WordTiming[];
  activeWordIndex: number;
}

export const NeonGlitch: React.FC<NeonGlitchProps> = ({ words, activeWordIndex }) => {
  return (
    <div
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '14px',
        padding: '16px',
      }}
    >
      {words.map((w, idx) => {
        const isActive = idx === activeWordIndex;
        return (
          <span
            key={idx}
            style={{
              fontFamily: "'Anton', 'Impact', sans-serif",
              fontSize: isActive ? '62px' : '54px',
              fontWeight: 900,
              textTransform: 'uppercase',
              color: isActive ? '#00FF66' : '#FFFFFF',
              textShadow: isActive
                ? '-3px 0 #00FFFF, 3px 0 #FF007F, 0 0 25px rgba(0, 255, 102, 0.7)'
                : '-2px 0 #00FFFF, 2px 0 #FF007F',
              transform: isActive ? 'scale(1.15) translateY(-4px)' : 'scale(1)',
              transition: 'transform 60ms ease-out',
              display: 'inline-block',
            }}
          >
            {w.word}
          </span>
        );
      })}
    </div>
  );
};
