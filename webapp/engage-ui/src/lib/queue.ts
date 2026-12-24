/** Lets only a few run at the same time, e.g. for the 200 pictures of a newsletter. */
export function queue(most: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= most) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      // The place goes to the next one.
      if (next) next();
      else running--;
    }
  };
}
