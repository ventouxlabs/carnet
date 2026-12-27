/** Tells mounted screens that the AI switch was written. */
type Listener = (on: boolean) => void;

const listeners = new Set<Listener>();
let lastKnown = true;

export function publishAiEnabled(on: boolean): void {
  lastKnown = on;
  listeners.forEach((listener) => listener(on));
}

export function lastKnownAiEnabled(): boolean {
  return lastKnown;
}

export function subscribeAiEnabled(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
