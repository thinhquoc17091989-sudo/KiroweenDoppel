/**
 * The one ELK every layout here shares (core/elk.ts, core/flow-elk.ts).
 *
 * In the page it runs in a Web Worker the page hands over (elkInWorker): ELK laid out every diagram on
 * the page's own thread when the review opened, about 7.5 seconds of it on Doppelgeist's own design,
 * and the review did not answer a click meanwhile. A worker that cannot start, or does not answer a
 * first small layout within a few seconds, gives way to ELK on the page's thread, as before. Without a
 * worker (the tests, Node) ELK runs where it is asked.
 */
import type { ELK } from 'elkjs/lib/elk-api';

export type ElkEngine = ELK;

/** A Web Worker as far as this file needs one: the Node build (tsconfig.node.json) has no DOM types. */
interface PageWorker { terminate(): void }

let workerFactory: (() => PageWorker) | null = null;
let made: Promise<ElkEngine> | null = null;

/** The page's way to start ELK's worker; before the first layout, or it is not used. */
export function elkInWorker(factory: () => PageWorker): void {
  workerFactory = factory;
}

const onThisThread = async (): Promise<ElkEngine> => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  return new ELK() as unknown as ElkEngine;
};

/** How long a worker has to answer a first, empty layout before ELK runs on the page's thread instead. */
const WORKER_ANSWERS_IN = 5000;

export function elkEngine(): Promise<ElkEngine> {
  return made ??= (async () => {
    const factory = workerFactory;
    if (!factory) return onThisThread();
    let worker: PageWorker | null = null;
    try {
      const { default: ElkApi } = await import('elkjs/lib/elk-api.js');
      const api = new ElkApi({ workerFactory: () => (worker = factory()) as never }) as unknown as ElkEngine;
      const answered = await Promise.race([
        api.layout({ id: 'probe', children: [] }).then(() => true, () => false),
        new Promise<boolean>((done) => setTimeout(() => done(false), WORKER_ANSWERS_IN)),
      ]);
      if (answered) return api;
    } catch { /* the page's thread, below */ }
    try { (worker as PageWorker | null)?.terminate(); } catch { /* gone */ }
    return onThisThread();
  })();
}
