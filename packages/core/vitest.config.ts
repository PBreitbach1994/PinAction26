import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Physics tests run whole shots (hundreds of milliseconds each, several
  // seconds per test on a slow CI machine), so the 5 s default is too tight.
  test: { testTimeout: 30_000 },
});
