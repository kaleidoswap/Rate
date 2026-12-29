// expo-secure-store has no browser implementation. The preview keeps values in
// localStorage, which is NOT secure: never put a real seed in the web preview.
const PREFIX = 'rate-preview-secure:';
const get = (key) => globalThis.localStorage.getItem(PREFIX + key);
const set = (key, value) => { globalThis.localStorage.setItem(PREFIX + key, value); };
const del = (key) => { globalThis.localStorage.removeItem(PREFIX + key); };
module.exports = {
  __esModule: true,
  AFTER_FIRST_UNLOCK: 0, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1, ALWAYS: 2, WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 3,
  ALWAYS_THIS_DEVICE_ONLY: 4, WHEN_UNLOCKED: 5, WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  isAvailableAsync: async () => true,
  canUseBiometricAuthentication: () => false,
  getItemAsync: async (key) => get(key),
  setItemAsync: async (key, value) => set(key, value),
  deleteItemAsync: async (key) => del(key),
  getItem: get, setItem: set,
};
