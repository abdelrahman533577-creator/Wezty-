// Test-only Firebase Auth stub. The fake user is seeded by the test helper
// through window.__WEZTY_FAKE_SEED__ before the page loads.
const seed = () => window.__WEZTY_FAKE_SEED__ || {};
const fakeUser = () => {
  const user = seed().user;
  return user ? { uid: user.uid, email: user.email || 'fake@wezty.test' } : null;
};

export const browserLocalPersistence = { type: 'LOCAL' };

export function getAuth(app) {
  if (!window.__WEZTY_FAKE_AUTH__) {
    window.__WEZTY_FAKE_AUTH__ = { app, currentUser: fakeUser(), listeners: new Set() };
  }
  return window.__WEZTY_FAKE_AUTH__;
}

export async function setPersistence() {}

export function onAuthStateChanged(auth, callback) {
  auth.listeners.add(callback);
  queueMicrotask(() => {
    if (auth.listeners.has(callback)) callback(auth.currentUser);
  });
  return () => auth.listeners.delete(callback);
}

export async function signInWithEmailAndPassword(auth) {
  auth.currentUser = fakeUser();
  auth.listeners.forEach((callback) => callback(auth.currentUser));
  return { user: auth.currentUser };
}

export async function signOut(auth) {
  auth.currentUser = null;
  auth.listeners.forEach((callback) => callback(null));
}
