/** A map that tells when something in it changed, for `useSyncExternalStore`. */
export class ToldMap<K, V> extends Map<K, V> {
  #told = new Set<() => void>();
  /** Another number after each change. */
  version = 0;

  override set(key: K, value: V): this {
    super.set(key, value);
    this.#tell();
    return this;
  }
  override delete(key: K): boolean {
    const was = super.delete(key);
    if (was) this.#tell();
    return was;
  }
  listen = (tell: () => void) => {
    this.#told.add(tell);
    return () => void this.#told.delete(tell);
  };
  #tell() {
    this.version++;
    for (const t of this.#told) t();
  }
}
