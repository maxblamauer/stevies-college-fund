import { defineConfig } from 'vitest/config'

// Security rule tests, run inside the Firestore emulator by `npm run test:rules`
export default defineConfig({
  test: {
    include: ['rules-tests/**/*.test.ts', 'functions/src/**/*.emulator.test.ts'],
    // One emulator database is shared, so run the files one at a time
    fileParallelism: false,
    testTimeout: 15000,
  },
})
