/**
 * Reads something again whenever it is asked to, but never twice at once. The promise is done after a reading that began
 * later than the question, so whatever was changed before is in it. `gap` is the least time between two readings.
 */
export function again(read: () => Promise<void>, gap = 0): () => Promise<void> {
  let running: Promise<void> | undefined;
  let next: Promise<void> | undefined;
  let last = 0;
  const begin = () => {
    next = undefined;
    last = Date.now();
    const mine = read().finally(() => (running = undefined));
    running = mine;
    return mine;
  };
  const later = async () => {
    await running?.catch(() => {});
    const wait = last + gap - Date.now();
    if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
    return begin();
  };
  return () => next ?? (running || last + gap > Date.now() ? (next = later()) : begin());
}
/** Several changes of the same thing, one after the other. */
export function line() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => {});
    return mine;
  };
}
