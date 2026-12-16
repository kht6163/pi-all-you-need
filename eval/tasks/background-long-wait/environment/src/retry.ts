export async function retry<T>(fn: () => Promise<T>, times = 3): Promise<T> {
  // TODO: backoff
  let last: unknown;
  for (let i = 0; i < times; i++) { try { return await fn(); } catch (e) { last = e; } }
  throw last; // TODO: wrap the error
}
