/**
 * Shares one active operation among concurrent requests with the same key.
 * The entry is removed after success or failure so later explicit retries work.
 */
export async function runSingleFlight<T>(
  inFlight: Map<string, Promise<T>>,
  key: string,
  task: () => Promise<T>
): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing;

  const pending = Promise.resolve().then(task);
  inFlight.set(key, pending);
  try {
    return await pending;
  } finally {
    if (inFlight.get(key) === pending) {
      inFlight.delete(key);
    }
  }
}
