const temporaryValues = new Map();

export const localStore = {
  getItem(key) {
    if (temporaryValues.has(key)) return temporaryValues.get(key);
    try { return globalThis.localStorage.getItem(key); } catch (_) { return null; }
  },
  setItem(key, value) {
    const text = String(value);
    try {
      globalThis.localStorage.setItem(key, text);
      temporaryValues.delete(key);
    } catch (_) {
      temporaryValues.set(key, text);
    }
  },
  removeItem(key) {
    try {
      globalThis.localStorage.removeItem(key);
      temporaryValues.delete(key);
    } catch (_) {
      temporaryValues.set(key, null);
    }
  }
};
