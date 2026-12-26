// Every browser a test starts itself comes from here.
// - Chromium is muted and opens no sound device.
// - WebKit (Safari's engine) is one browser for the whole run, shared by every spec file, and only when asked for
//   with E2E_WEBKIT=1: each start of it leaks memory in macOS's audio service until the Mac restarts (14 for twelve
//   pages in one browser). Without it those tests are skipped and counted. `pnpm e2e:all` and `pnpm e2e:hosted:all`
//   run everything; before a release both must pass.
import { test, webkit, type Browser, type BrowserType, type FullConfig, type LaunchOptions } from '@playwright/test';

export const WEBKIT = process.env.E2E_WEBKIT === '1';
export const NO_WEBKIT = "Safari's engine runs with E2E_WEBKIT=1 (pnpm e2e:all, pnpm e2e:hosted:all)";
/** Set by the global setup below; the workers inherit it. */
const ENDPOINT = 'E2E_WEBKIT_ENDPOINT';
const QUIET = ['--mute-audio', '--disable-audio-output'];

/** Closing what it returns closes the caller's pages only, for WebKit. Skips the test (or its describe) without WebKit. */
export async function launch(type: BrowserType, options: LaunchOptions = {}): Promise<Browser> {
  if (type.name() !== 'webkit') return type.launch({ ...options, args: [...new Set([...(type.name() === 'chromium' ? QUIET : []), ...(options.args ?? [])])] });
  test.skip(!WEBKIT, NO_WEBKIT);
  return webkit.connect(process.env[ENDPOINT]!);
}

/** Playwright's global setup: the run's one WebKit. */
export default async function startWebKit(_config: FullConfig) {
  if (!WEBKIT) return;
  const server = await webkit.launchServer({ headless: true });
  process.env[ENDPOINT] = server.wsEndpoint();
  return () => server.close();
}

