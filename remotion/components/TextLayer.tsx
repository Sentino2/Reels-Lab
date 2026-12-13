import React from 'react';
import { AbsoluteFill, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { loadFont } from '@remotion/fonts';
import { SAFE, Segment, TextStyle, WIDTH } from '../../shared/types';

// Bundled locally (OFL) so renders never depend on the network.
const fontFamily = 'Inter';
for (const weight of ['600', '800', '900']) {
  loadFont({ family: fontFamily, url: staticFile(`fonts/inter-latin-${weight}-normal.woff2`), weight });
}

const boxWidth = WIDTH - SAFE.left - SAFE.right;

/** On-screen text, always inside the Instagram safe zone (y 230..1440, right 230px clear). */
export const TextLayer: React.FC<{ seg: Segment; style: TextStyle }> = ({ seg, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const inP = spring({ frame, fps, config: { damping: 200 }, durationInFrames: 8 });
  const isHook = seg.role === 'hook' || seg.role === 'open';
  const words = seg.text.split(/\s+/).filter(Boolean);

  const base: React.CSSProperties = {
    fontFamily,
    color: 'white',
    position: 'absolute',
    left: SAFE.left,
    width: boxWidth,
    textAlign: style === 'subtitle' ? 'center' : 'left',
    letterSpacing: -1,
    lineHeight: 1.05,
  };

  const badge = seg.index ? (
    <div style={{ fontFamily, fontWeight: 900, fontSize: 64, color: '#111', background: '#fff', borderRadius: 18, padding: '6px 26px', display: 'inline-block', marginBottom: 24 }}>
      {seg.index}
    </div>
  ) : seg.role === 'before' || seg.role === 'after' ? (
    <div style={{ fontFamily, fontWeight: 800, fontSize: 46, letterSpacing: 4, color: seg.role === 'after' ? '#0aac23' : '#efefef', marginBottom: 20 }}>
      {seg.role.toUpperCase()}
    </div>
  ) : null;

  if (style === 'kinetic') {
    // word-by-word, timed across the first 60% of the segment
    const span = Math.max(1, seg.duration * 0.6);
    return (
      <AbsoluteFill>
        <div style={{ ...base, top: isHook ? SAFE.top + 140 : 640, fontWeight: 900, fontSize: isHook ? 104 : 86 }}>
          {badge}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 22px' }}>
            {words.map((w, i) => {
              const at = (i / words.length) * span;
              const p = spring({ frame: frame - at, fps, config: { damping: 14, mass: 0.5 } });
              return (
                <span key={i} style={{ opacity: p, transform: `translateY(${(1 - p) * 40}px) scale(${0.9 + p * 0.1})`, textShadow: '0 4px 24px rgba(0,0,0,.5)' }}>
                  {w}
                </span>
              );
            })}
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  if (style === 'subtitle') {
    return (
      <AbsoluteFill>
        <div style={{ ...base, top: isHook ? SAFE.top + 80 : 1150, fontWeight: 800, fontSize: isHook ? 92 : 60, opacity: inP }}>
          {badge}
          <span style={{ background: 'rgba(0,0,0,.72)', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone', padding: '6px 18px', borderRadius: 12 }}>{seg.text}</span>
        </div>
      </AbsoluteFill>
    );
  }

  // bold-center
  const y = interpolate(inP, [0, 1], [30, 0]);
  return (
    <AbsoluteFill>
      <div style={{ ...base, top: 0, height: SAFE.bottom, display: 'flex', flexDirection: 'column', justifyContent: 'center', paddingTop: SAFE.top, fontWeight: 900, fontSize: isHook ? 112 : 88, opacity: inP, transform: `translateY(${y}px)`, textShadow: '0 6px 30px rgba(0,0,0,.55)' }}>
        <div>{badge}</div>
        <div>{seg.text}</div>
      </div>
    </AbsoluteFill>
  );
};
