type Handler<T> = (payload: T) => void;

export class Emitter<E extends { [K in keyof E]: unknown }> {
  private map = new Map<keyof E, Set<Handler<never>>>();
  on<K extends keyof E>(ev: K, h: Handler<E[K]>): () => void {
    let set = this.map.get(ev);
    if (!set) this.map.set(ev, (set = new Set()));
    set.add(h as Handler<never>);
    return () => set!.delete(h as Handler<never>);
  }
  emit<K extends keyof E>(ev: K, payload: E[K]): void {
    this.map.get(ev)?.forEach((h) => (h as Handler<E[K]>)(payload));
  }
}
