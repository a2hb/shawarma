// Browser tests start their browsers in one place (e2e/browsers.ts): Chromium opens no sound device, and WebKit is one
// browser for the run, only when asked for. Each start of WebKit leaks memory in macOS's audio service.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const files = ['e2e', 'e2e-hosted'].flatMap((d) => readdirSync(path.join(root, d)).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`));

test('no test file starts a browser by itself', () => {
  // sharing.spec.ts needs the real Chrome (channel: 'chrome'), with the quiet flags written out
  const own = files.filter((f) => f !== 'e2e/browsers.ts' && /\.launch(Server|PersistentContext)?\(/.test(readFileSync(path.join(root, f), 'utf8')));
  expect(own).toEqual(['e2e-hosted/sharing.spec.ts']);
  expect(readFileSync(path.join(root, own[0]!), 'utf8')).toContain('--disable-audio-output');
});

test('every browser test config shares the one WebKit and keeps Chromium off the sound device', () => {
  const configs = readdirSync(root).filter((f) => /^playwright.*\.config\.ts$/.test(f));
  expect(configs.length).toBeGreaterThanOrEqual(3);
  for (const f of configs) {
    const text = readFileSync(path.join(root, f), 'utf8');
    expect(text, f).toContain("globalSetup: './e2e/browsers.ts'");
    if (text.includes('launchOptions')) expect(text, f).toContain('--disable-audio-output');
  }
});

test('the render service shares one browser in the tests, and never in production', () => {
  expect(readFileSync(path.join(root, 'playwright.hosted.config.ts'), 'utf8')).toContain('RENDER_SHARED_BROWSER=1');
  const deploy = path.resolve(root, '../../deploy');
  for (const f of ['docker-compose.yml', 'render.Dockerfile']) expect(readFileSync(path.join(deploy, f), 'utf8'), f).not.toContain('RENDER_SHARED_BROWSER');
});
