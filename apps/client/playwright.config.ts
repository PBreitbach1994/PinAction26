import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run the real built game in Chromium (software WebGL),
 * so they need no GPU. `npm run e2e` builds first and serves the build.
 *
 * Set PW_BASE_URL to test a running deployment instead, e.g.
 *   PW_BASE_URL=https://bowling.example.com npx playwright test
 */
const external = process.env.PW_BASE_URL;
export default defineConfig({
  testDir: 'e2e',
  // CI machines render WebGL in software on a couple of cores: run one test
  // at a time and allow for slow frames.
  timeout: process.env.CI ? 240_000 : 90_000,
  expect: { timeout: process.env.CI ? 20_000 : 5_000 },
  fullyParallel: false,
  workers: process.env.CI ? 1 : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: external ?? 'http://localhost:4173',
    trace: 'off',
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 760 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // The game server (with a fresh database and dev sign-in) and the built game.
  webServer: external
    ? undefined
    : [
        {
          command: 'node e2e/start-server.mjs',
          url: 'http://localhost:3000/api/health',
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
        {
          command: 'npx vite preview --port 4173 --strictPort',
          port: 4173,
          reuseExistingServer: !process.env.CI,
        },
      ],
});
