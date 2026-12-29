/**
 * Key-value storage over `addOnUISdk.instance.clientStorage` (async, per user per add-on).
 * If the SDK storage is unavailable or throws, values live in memory for the session.
 */
export function createStore(clientStorage) {
  const memory = new Map();
  return {
    async get(key) {
      try {
        const stored = await clientStorage?.getItem(key);
        if (stored != null) return String(stored);
      } catch {
        // storage unavailable: fall through to memory
      }
      return memory.get(key) ?? null;
    },
    async set(key, value) {
      memory.set(key, value);
      try {
        await clientStorage?.setItem(key, value);
      } catch {
        // the memory copy still serves this session
      }
    },
    async remove(key) {
      memory.delete(key);
      try {
        await clientStorage?.removeItem(key);
      } catch {
        // nothing persisted to remove
      }
    },
  };
}
