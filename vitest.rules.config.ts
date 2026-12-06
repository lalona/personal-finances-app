import { defineConfig } from 'vitest/config';

// Firestore security rules tests (M17). They need the Firestore emulator, so they run apart from
// `npm test`: `npm run test:rules` starts the emulator around them.
export default defineConfig({
  test: {
    include: ['firebase/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
