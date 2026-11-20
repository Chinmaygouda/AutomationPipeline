import React from 'react';
import { WordTiming } from './types';

interface SubmagicPillProps {
  words: WordTiming[];
  activeWordIndex: number;
}

export const SubmagicPill: React.FC<SubmagicPillProps> = ({ words, activeWordIndex }) => {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        border: '2px solid rgba(56, 189, 248, 0.4)',
        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.6), inset 0 0 20px rgba(56, 189, 248, 0.15)',
        borderRadius: '24px',
        padding: '16px 28px',
      }}
    >
      {words.map((w, idx) => {
        const isActive = idx === activeWordIndex;
        return (
          <span
            key={idx}
            style={{
              fontFamily: "'Inter', 'Montserrat', sans-serif",
              fontSize: isActive ? '52px' : '46px',
              fontWeight: 800,
              textTransform: 'uppercase',
              color: isActive ? '#38BDF8' : '#F8FAFC',
              textShadow: isActive ? '0 0 20px rgba(56, 189, 248, 0.8), 0 2px 4px #000' : '0 2px 4px #000',
              transform: isActive ? 'scale(1.12)' : 'scale(1)',
              transition: 'transform 80ms ease-out',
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
