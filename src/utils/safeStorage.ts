/**
 * Defensive localStorage helpers that fail gracefully in Incognito/Private mode
 * or when stored JSON is corrupted or structurally invalid.
 */

export function safeReadStorageJson<T>(
  key: string,
  validate: (parsed: unknown) => parsed is T,
  fallback: T
): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (validate(parsed)) return parsed;
    localStorage.removeItem(key);
    return fallback;
  } catch {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore Private/Incognito SecurityError
    }
    return fallback;
  }
}

export function safeReadStorageArray<T>(
  key: string,
  itemGuard?: (item: unknown) => item is T
): T[] {
  return safeReadStorageJson<T[]>(
    key,
    (val): val is T[] => {
      if (!Array.isArray(val)) return false;
      if (!itemGuard) return true;
      return val.every(itemGuard);
    },
    []
  );
}

export function safeWriteStorageJson(key: string, value: unknown): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveStorageKey(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore Private/Incognito SecurityError
  }
}
