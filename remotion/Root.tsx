import React from 'react';
import { Composition } from 'remotion';
import { Reel } from './Reel';
import { FPS, HEIGHT, ReelProps, WIDTH } from '../shared/types';
import { buildTimeline } from '../shared/timeline';
import sampleBrief from '../briefs/example.json';

// Studio preview: a sample brief over a placeholder still. The engine passes real props at render time.
const preview: ReelProps = buildTimeline(
  'preview',
  sampleBrief as never,
  { structure: 'hook-stake-payoff', hook: 0, pace: 'medium', textStyle: 'bold-center', open: 'motion-punch', length: 15, captions: 'word-pop' },
  [{ id: 'placeholder', src: 'placeholder.jpg', kind: 'image', width: 1080, height: 1920 }],
);

export const Root: React.FC = () => (
  <Composition
    id="Reel"
    component={Reel as React.FC<Record<string, unknown>>}
    fps={FPS}
    width={WIDTH}
    height={HEIGHT}
    durationInFrames={preview.durationInFrames}
    defaultProps={preview as unknown as Record<string, unknown>}
    calculateMetadata={({ props }) => ({ durationInFrames: (props as unknown as ReelProps).durationInFrames })}
  />
);
