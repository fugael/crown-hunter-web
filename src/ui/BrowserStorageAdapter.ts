import type { StorageAdapter } from '../core/save/SaveManager';

/**
 * Thin browser localStorage adapter kept strictly outside src/core/.
 * Matches the pure StorageAdapter contract so Steam Cloud or memory adapters can swap in 1:1.
 */
export function createBrowserStorageAdapter(): StorageAdapter {
  const getStorage = (): Storage | null => {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return null;
      }
      return window.localStorage;
    } catch {
      return null;
    }
  };

  return {
    read(key: string): string | null {
      const storage = getStorage();
      if (!storage) return null;
      try {
        return storage.getItem(key);
      } catch {
        return null;
      }
    },
    write(key: string, value: string): void {
      const storage = getStorage();
      if (!storage) {
        throw new Error('Browser localStorage unavailable.');
      }
      // Let QuotaExceededError / SecurityError propagate so SaveManager.save() accurately returns false
      storage.setItem(key, value);
    },
    remove(key: string): void {
      const storage = getStorage();
      if (!storage) return;
      try {
        storage.removeItem(key);
      } catch {
        // Safe no-op
      }
    },
  };
}
