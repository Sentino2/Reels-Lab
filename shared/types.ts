// Shared data model for the engine and the Remotion compositions.

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

/** Instagram UI safe zone on a 1080x1920 frame (from the ig-reel skill). */
export const SAFE = { top: 230, bottom: 1440, right: 230, left: 60 };

export type MediaItem = {
  id: string;
  /** path relative to remotion/public, e.g. media/abc.jpg */
  src: string;
  kind: 'image' | 'video';
  width: number;
  height: number;
  /** seconds, videos only */
  duration?: number;
  /** 0..1, how much motion the Scout measured (videos only) */
  motion?: number;
  takenAt?: string;
  tags?: string[];
  /** transparent cut-out of the person (webm with alpha), made by `cutout` */
  matte?: string;
  /** top of the head as a share of frame height, from the cut-out */
  headTop?: number;
};

export type VoiceWord = { w: string; start: number; end: number; line: string };
export type VoiceLine = { key: string; text: string; start: number; end: number; takes?: number; match?: number };
/** A processed voiceover take: mastered, cut, every word timed (seconds on the cut). */
export type VoiceTrack = { file: string; duration: number; lines: VoiceLine[]; words: VoiceWord[]; take: string; createdAt: string };

export type Hook = {
  formula: string; // name from ig-reel hooks.json
  spoken: string;
  onScreen: string;
  score?: number; // hookscore.py output
};

export type Beat = { text: string; onScreen?: string };

/** A brief is one idea, written by /ig-reel in the user's voice. */
export type Brief = {
  id: string;
  idea: string;
  hooks: Hook[]; // 2-3 options
  stake?: string;
  beats: Beat[]; // the body, one idea per beat
  payoff: string;
  /** short on-screen cards for the spoken stake / payoff / cta (standard captions). Optional: long lines are shortened automatically. */
  onScreen?: { stake?: string; payoff?: string; cta?: string };
  cta: string;
  caption: string;
  list?: string[]; // items for the list structure
  before?: string; // before/after structure
  after?: string;
  mediaTags?: string[]; // prefer media with these tags
  /** recorded in the Voice Studio; when present, every variant is timed to it */
  voice?: VoiceTrack;
  createdAt: string;
};

export const STRUCTURES = [
  'hook-stake-payoff',
  'fast-cut',
  'list-3',
  'before-after',
  'loop-story',
] as const;
export type Structure = (typeof STRUCTURES)[number];

export const PACES = ['slow', 'medium', 'fast'] as const;
export type Pace = (typeof PACES)[number];

export const TEXT_STYLES = ['bold-center', 'subtitle', 'kinetic'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

export const OPENS = ['motion-punch', 'text-card', 'mid-action'] as const;
export type Open = (typeof OPENS)[number];

export const LENGTHS = [8, 15, 25] as const;
export type Length = (typeof LENGTHS)[number];

/** standard = the textStyle cards; word-pop = word-synced captions + a big hero word (behind the head when a cut-out exists) */
export const CAPTIONS = ['standard', 'word-pop'] as const;
export type Captions = (typeof CAPTIONS)[number];

/** Everything about a variant that the optimizer is allowed to change. */
export type Genome = {
  structure: Structure;
  hook: number; // index into brief.hooks
  pace: Pace;
  textStyle: TextStyle;
  open: Open;
  length: Length;
  captions: Captions;
};

export const GENES: { [K in keyof Genome]: readonly (Genome[K] | number)[] } = {
  structure: STRUCTURES,
  hook: [0, 1, 2],
  pace: PACES,
  textStyle: TEXT_STYLES,
  open: OPENS,
  length: LENGTHS,
  captions: CAPTIONS,
};

export type SegmentRole = 'open' | 'hook' | 'stake' | 'body' | 'list' | 'before' | 'after' | 'payoff' | 'cta';

/** One timed block of the reel. The Analyst maps drop-off onto these. */
export type Segment = {
  role: SegmentRole;
  label: string;
  text: string; // on-screen text
  from: number; // frame
  duration: number; // frames
  /** media shown under this segment; several = cut between them */
  media: string[]; // MediaItem ids
  cutEvery: number; // frames between cuts inside the segment
  index?: number; // list number etc.
  /** slice of the voiceover file played under this segment (seconds) */
  voice?: { from: number; to: number };
  /** words in this segment, frames relative to the segment start (real timings with a voice, estimated without) */
  words?: { w: string; at: number; end: number }[];
  /** the one word that carries the line, shown big */
  hero?: string;
};

export type ReelProps = {
  variantId: string;
  genome: Genome;
  segments: Segment[];
  media: MediaItem[];
  durationInFrames: number;
  /** final frame mirrors the first for a clean loop */
  loopToStart: boolean;
  /** voiceover file under remotion/public */
  voiceFile?: string;
};

export type VariantStatus = 'planned' | 'rendering' | 'rendered' | 'publishing' | 'live' | 'failed';

export type Variant = {
  id: string;
  briefId: string;
  generation: number;
  genome: Genome;
  parentIds: string[];
  props: ReelProps;
  file?: string;
  status: VariantStatus;
  igContainerId?: string;
  igMediaId?: string;
  permalink?: string;
  postedAt?: string;
  /** posted by hand from the Instagram app (manual mode) */
  manual?: boolean;
  error?: string;
  createdAt: string;
  /** why the strategist made this one */
  rationale: string;
};

export type MetricSnapshot = {
  at: string;
  views?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saved?: number;
  total_interactions?: number;
  /** milliseconds */
  ig_reels_avg_watch_time?: number;
  /** milliseconds */
  ig_reels_video_view_total_time?: number;
  /** share of viewers who swiped away in the first 3 s (0..1). Shown in the app, not in the API. */
  skip_rate?: number;
  /** 'api' = pulled by sync; 'manual' = typed in from the app's insights screen */
  source?: 'api' | 'manual';
};

export type Finding = {
  kind: 'weak' | 'win';
  segment?: string; // segment label
  atSec?: number;
  title: string;
  detail: string;
  /** ×median or delta, for sorting */
  strength: number;
};

export type Analysis = {
  variantId: string;
  at: string;
  score: number; // composite reward, ~0 = account median
  completion: number; // avg watch / duration
  survival: { t: number; s: number }[]; // estimated share still watching
  exitSec: number; // where the average viewer is gone
  findings: Finding[];
  rates: Record<string, number>; // per-reach rates
};

export type AccountMedia = {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  timestamp?: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
  insights?: MetricSnapshot;
};

export type DB = {
  mode: 'live' | 'demo';
  media: MediaItem[];
  briefs: Brief[];
  variants: Variant[];
  metrics: Record<string, MetricSnapshot[]>;
  analyses: Record<string, Analysis>;
  account: { username?: string; followers?: number; media: AccountMedia[]; syncedAt?: string };
  generation: number;
  settings?: Settings;
};

export type Settings = {
  /** answer to "do you want word-synced captions?": unset = not asked yet */
  captions?: 'word-pop' | 'standard' | 'test';
};
