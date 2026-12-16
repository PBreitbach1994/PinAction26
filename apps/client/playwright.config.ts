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
  timeout: 90_000,
  fullyParallel: false,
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
  webServer: external
    ? undefined
    : {
        command: 'npx vite preview --port 4173 --strictPort',
        port: 4173,
        reuseExistingServer: !process.env.CI,
      },
});
