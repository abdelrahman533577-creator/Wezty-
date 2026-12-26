// Test-only Firebase App stub. Playwright serves this instead of the CDN
// module so the suite never reaches the real Firebase project.
export function initializeApp(config) {
  return { name: '[DEFAULT]', options: config, __weztyFake: true };
}
