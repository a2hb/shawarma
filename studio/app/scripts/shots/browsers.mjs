// The browsers, from the library under the test runner: the runner itself refuses to be loaded twice, and the checkout
// being shot brings its own copy (its e2e settings import it).
import { createRequire } from 'node:module';
const runner = createRequire(createRequire(import.meta.url).resolve('@playwright/test'));
export const { chromium, webkit, devices } = createRequire(runner.resolve('playwright'))('playwright-core');
