/** What a failed request tells about the model. */
interface ModelFailure {
  status?: number;
  /** How long a used-up limit lasts, as far as Google says. */
  restMs?: number;
}

export interface RaceOptions {
  /** Whose limits count: the same model may be free for another key. */
  scope: string;
  /** A model silent for this long gets company from the next one. */
  hedgeMs: number;
  giveUpMs: number;
  /** The error for when no model answered in time. */
  timedOut: () => Error;
}

const SLOW_FOR_MS = 120_000;
const LIMIT_FOR_MS = 60_000;
const MISSING_FOR_MS = 6 * 60 * 60 * 1000;
const RETRY_WAIT_MS = 2_000;

/** Slow, overloaded and used-up models rest here, so that the next request does not wait for them again. */
const restingUntil = new Map<string, number>();
/** After an admin chose a model or key, it gets a fresh chance. */
export const wakeAllModels = () => restingUntil.clear();

/** An overload, or no answer at all. */
const isTemporary = (status?: number) => status === undefined || status >= 500;

const restFor = ({ status, restMs }: ModelFailure) => {
  if (status === 429) return restMs ?? LIMIT_FOR_MS;
  if (status === 404) return MISSING_FOR_MS;
  return isTemporary(status) ? (restMs ?? SLOW_FOR_MS) : 0;
};

/**
 * Asks the models in order until one answers. A model that fails, or has used
 * up its limit, is followed by the next at once. One that is only slow keeps
 * running beside the next, and whichever answers first is taken.
 */
export const firstAnswer = <T>(
  models: string[],
  ask: (model: string, signal: AbortSignal) => Promise<T>,
  { scope, hedgeMs, giveUpMs, timedOut }: RaceOptions,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const keyOf = (model: string) => `${scope}:${model}`;
    const restOf = (model: string) => Math.max(0, (restingUntil.get(keyOf(model)) ?? 0) - Date.now());
    const rest = (model: string, ms: number) => {
      if (ms > restOf(model)) restingUntil.set(keyOf(model), Date.now() + ms);
    };

    // Resting ones stay as a last resort, the one that is free soonest first.
    const queue = [...new Set(models)]
      .map((model) => ({ model, rest: restOf(model) }))
      .sort((a, b) => a.rest - b.rest)
      .map(({ model }) => model);
    const running = new Map<string, AbortController>();
    const overloaded: string[] = [];
    let failure: ModelFailure | undefined;
    let refused = 0;
    let retried = false;
    let done = false;
    let timer: NodeJS.Timeout | undefined;

    const end = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      settle();
      for (const controller of running.values()) controller.abort();
    };

    const failed = (model: string, error: ModelFailure) => {
      running.delete(model);
      if (done) return;
      rest(model, restFor(error));
      // The wanted model's own answer says best what is wrong.
      if (model === models[0] || !failure) failure = error;
      if (isTemporary(error.status)) overloaded.push(model);
      // The key, or the request itself, is refused: the others would say the same.
      const keyRefused = model === models[0] && (error.status === 401 || error.status === 403);
      if (keyRefused || (error.status === 400 && ++refused > 1)) return end(() => reject(error));
      startNext();
    };

    const startNext = () => {
      if (done) return;
      clearTimeout(timer);
      const model = queue.shift();
      if (!model) {
        if (running.size) return;
        if (retried || !overloaded.length) return end(() => reject(failure));
        retried = true;
        queue.push(...overloaded.splice(0));
        timer = setTimeout(startNext, RETRY_WAIT_MS);
        return;
      }
      const controller = new AbortController();
      running.set(model, controller);
      const startedAt = Date.now();
      timer = setTimeout(() => {
        rest(model, SLOW_FOR_MS);
        startNext();
      }, hedgeMs);
      ask(model, controller.signal).then(
        (answer) => {
          running.delete(model);
          if (Date.now() - startedAt < hedgeMs) restingUntil.delete(keyOf(model));
          end(() => resolve(answer));
        },
        (error) => failed(model, error),
      );
    };

    const deadline = setTimeout(() => end(() => reject(failure ?? timedOut())), giveUpMs);
    startNext();
  });
