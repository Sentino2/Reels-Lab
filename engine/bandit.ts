// Gene-level Thompson sampling. Each gene value keeps a Gaussian posterior over
// the composite score of the variants that carried it. The next batch keeps the
// champion, mutates it one gene at a time (so siblings stay comparable), and
// samples a couple of fresh genomes for exploration.

import { Brief, Captions, DB, GENES, Genome, Variant } from '../shared/types';

const PRIOR_N = 2; // pseudo-observations at score 0 (= your median)
const SIGMA = 0.6;

export type GeneStat = { gene: keyof Genome; value: string | number; n: number; mean: number; sd: number };

export function geneStats(db: DB): GeneStat[] {
  const out: GeneStat[] = [];
  for (const gene of Object.keys(GENES) as (keyof Genome)[]) {
    for (const value of GENES[gene]) {
      const scores = db.variants
        .filter((v) => v.genome[gene] === value && db.analyses[v.id])
        .map((v) => db.analyses[v.id].score);
      const n = scores.length;
      const mean = scores.reduce((s, x) => s + x, 0) / (n + PRIOR_N);
      out.push({ gene, value, n, mean, sd: SIGMA / Math.sqrt(n + PRIOR_N) });
    }
  }
  return out;
}

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const key = (g: Genome) => JSON.stringify([g.structure, g.hook, g.pace, g.textStyle, g.open, g.length, g.captions]);

function sample(stats: GeneStat[], brief: Brief, forced?: Captions): Genome {
  const g: Partial<Genome> = {};
  for (const gene of Object.keys(GENES) as (keyof Genome)[]) {
    if (gene === 'captions' && forced) {
      g.captions = forced;
      continue;
    }
    let best: GeneStat | undefined, bestDraw = -Infinity;
    for (const s of stats.filter((x) => x.gene === gene)) {
      if (gene === 'hook' && (s.value as number) >= brief.hooks.length) continue;
      const draw = s.mean + s.sd * gauss();
      if (draw > bestDraw) (bestDraw = draw), (best = s);
    }
    (g as Record<string, unknown>)[gene] = best!.value;
  }
  return g as Genome;
}

export type Plan = { genome: Genome; parents: string[]; rationale: string };

/** the caption answer: 'word-pop' or 'standard' pins the gene, 'test' lets the optimizer A/B it */
export function forcedCaptions(db: DB): Captions | undefined {
  const c = db.settings?.captions;
  return c === 'test' ? undefined : (c ?? 'standard');
}

export function planBatch(db: DB, brief: Brief, n: number): Plan[] {
  const stats = geneStats(db);
  const forced = forcedCaptions(db);
  const scored = db.variants.filter((v) => db.analyses[v.id]).sort((a, b) => db.analyses[b.id].score - db.analyses[a.id].score);
  const seen = new Set(db.variants.filter((v) => v.briefId === brief.id).map((v) => key(v.genome)));
  const plans: Plan[] = [];
  const push = (p: Plan) => {
    const k = key(p.genome);
    if (seen.has(k) || plans.length >= n) return false;
    seen.add(k);
    plans.push(p);
    return true;
  };

  if (!scored.length) {
    // Generation 0: one variant per structure, everything else held at a sane default,
    // so the first round measures structure cleanly.
    const structures = GENES.structure as readonly Genome['structure'][];
    structures.forEach((structure, i) =>
      push({
        genome: { structure, hook: i % brief.hooks.length, pace: 'medium', textStyle: 'bold-center', open: 'motion-punch', length: 15, captions: forced ?? (i % 2 ? 'word-pop' : 'standard') },
        parents: [],
        rationale: `Gen 0 baseline: ${structure}, other genes held constant so structure is the variable.`,
      }),
    );
    return plans;
  }

  const champ = scored[0];
  const cg: Genome = { ...champ.genome, hook: Math.min(champ.genome.hook, brief.hooks.length - 1), captions: forced ?? champ.genome.captions ?? 'standard' };
  push({ genome: cg, parents: [champ.id], rationale: `Champion re-run on this idea (score ${db.analyses[champ.id].score.toFixed(2)}).` });

  // single-gene mutations of the champion, picking the gene value the posterior likes most
  const genes = (Object.keys(GENES) as (keyof Genome)[]).sort(() => Math.random() - 0.5);
  for (const gene of genes) {
    if (plans.length >= n - 1) break;
    if (gene === 'captions' && forced) continue;
    const alts = stats
      .filter((s) => s.gene === gene && s.value !== cg[gene] && !(gene === 'hook' && (s.value as number) >= brief.hooks.length))
      .map((s) => ({ s, draw: s.mean + s.sd * gauss() }))
      .sort((a, b) => b.draw - a.draw);
    const pick = alts[0];
    if (!pick) continue;
    push({
      genome: { ...cg, [gene]: pick.s.value } as Genome,
      parents: [champ.id],
      rationale: `Champion with ${gene} → ${pick.s.value} (n=${pick.s.n}, mean ${pick.s.mean.toFixed(2)}). One gene changed, so the result is attributable.`,
    });
  }
  for (let tries = 0; plans.length < n && tries < 50; tries++) {
    push({ genome: sample(stats, brief, forced), parents: [], rationale: 'Exploration: sampled from the gene posteriors.' });
  }
  return plans;
}

export const describe = (v: Pick<Variant, 'genome'>) =>
  `${v.genome.structure} · hook ${v.genome.hook + 1} · ${v.genome.pace} · ${v.genome.captions === 'word-pop' ? 'word-pop captions' : v.genome.textStyle} · ${v.genome.open} · ${v.genome.length}s`;
