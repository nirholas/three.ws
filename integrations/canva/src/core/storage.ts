/**
 * Key-value storage for the API key. Canva runs the app in a sandboxed iframe
 * where localStorage can be unavailable, so every call falls back to memory
 * for the lifetime of the panel instead of failing.
 */
export type KeyValueStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

export function createStore(
  backing: Storage | null = resolveLocalStorage(),
): KeyValueStore {
  const memory = new Map<string, string>();
  return {
    get(key) {
      try {
        const stored = backing?.getItem(key);
        if (stored != null) return stored;
      } catch {
        // storage blocked: fall through to memory
      }
      return memory.get(key) ?? null;
    },
    set(key, value) {
      memory.set(key, value);
      try {
        backing?.setItem(key, value);
      } catch {
        // storage blocked: the memory copy still serves this session
      }
    },
    remove(key) {
      memory.delete(key);
      try {
        backing?.removeItem(key);
      } catch {
        // nothing persisted to remove
      }
    },
  };
}

function resolveLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const API_KEY_STORAGE_KEY = "threews.apiKey";
