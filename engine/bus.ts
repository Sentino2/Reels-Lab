import { EventEmitter } from 'node:events';

export const AGENTS = [
  { id: 'scout', name: 'Scout', job: 'Reads your gallery: probes every clip and photo, measures motion, tags it.' },
  { id: 'strategist', name: 'Strategist', job: 'Decides which structures to test next from what has won so far.' },
  { id: 'writer', name: 'Writer', job: 'Scores hooks and times beats with the ig-reel tools, in your voice.' },
  { id: 'editor', name: 'Editor', job: 'Turns each genome into a timed storyboard: cuts, text, safe zone.' },
  { id: 'renderer', name: 'Renderer', job: 'Renders every variant with Remotion at 1080x1920.' },
  { id: 'publisher', name: 'Publisher', job: 'Posts approved variants as Trial Reels (non-followers only).' },
  { id: 'analyst', name: 'Analyst', job: 'Pulls insights, estimates where viewers leave, finds weak and winning spots.' },
  { id: 'optimizer', name: 'Optimizer', job: 'Updates the gene scores and breeds the next generation.' },
] as const;
export type AgentId = (typeof AGENTS)[number]['id'];

export type AgentState = 'idle' | 'working' | 'done' | 'waiting' | 'error';

export type BusEvent =
  | { type: 'agent'; agent: AgentId; state: AgentState; task?: string; progress?: number; at: number }
  | { type: 'log'; agent: AgentId; level: 'info' | 'warn' | 'error'; msg: string; at: number }
  | { type: 'handoff'; from: AgentId; to: AgentId; what: string; at: number }
  | { type: 'db'; at: number };

class Bus extends EventEmitter {
  history: BusEvent[] = [];
  states = new Map<AgentId, Extract<BusEvent, { type: 'agent' }>>();
  emitEvent(e: BusEvent) {
    if (e.type === 'agent') this.states.set(e.agent, e);
    this.history.push(e);
    if (this.history.length > 500) this.history.shift();
    this.emit('event', e);
  }
}
export const bus = new Bus();

/** Small helper each agent uses to report what it's doing. */
export function agent(id: AgentId) {
  const now = () => Date.now();
  const quiet = process.env.REEL_QUIET === '1';
  return {
    start(task: string) {
      bus.emitEvent({ type: 'agent', agent: id, state: 'working', task, progress: 0, at: now() });
    },
    progress(p: number, task?: string) {
      bus.emitEvent({ type: 'agent', agent: id, state: 'working', task, progress: p, at: now() });
    },
    log(msg: string, level: 'info' | 'warn' | 'error' = 'info') {
      if (!quiet) console.log(`${level === 'info' ? ' ' : level === 'warn' ? '!' : 'x'} [${id}] ${msg}`);
      bus.emitEvent({ type: 'log', agent: id, level, msg, at: now() });
    },
    handoff(to: AgentId, what: string) {
      bus.emitEvent({ type: 'handoff', from: id, to, what, at: now() });
    },
    done(task?: string) {
      bus.emitEvent({ type: 'agent', agent: id, state: 'done', task, progress: 1, at: now() });
    },
    waiting(task: string) {
      bus.emitEvent({ type: 'agent', agent: id, state: 'waiting', task, at: now() });
    },
    fail(err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      bus.emitEvent({ type: 'agent', agent: id, state: 'error', task: msg, at: now() });
      bus.emitEvent({ type: 'log', agent: id, level: 'error', msg, at: now() });
    },
  };
}

export const dbChanged = () => bus.emitEvent({ type: 'db', at: Date.now() });
