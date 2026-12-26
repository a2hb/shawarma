// The web player's spec alone, with none of the app's servers: `npx playwright test -c playwright.game.config.ts`.
import { defineConfig } from '@playwright/test';

export default defineConfig({ testDir: 'e2e', testMatch: 'gamePlayer.spec.ts', timeout: 120_000, workers: 1, globalSetup: './e2e/browsers.ts' });
