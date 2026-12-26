import { defineConfig } from 'vitest/config';

export default defineConfig({
  // testing/teardown.ts: every temp folder a test file made (testing/tmp.ts) is removed when the file ends
  test: { globalSetup: ['./src/check/globalSetup.ts'], setupFiles: ['./src/testing/teardown.ts'], pool: 'forks', include: ['src/**/*.test.ts', 'eval/**/*.test.ts'], testTimeout: 20000,
    // the database hooks (a schema made and dropped per file) have taken longer than the default 10 s on a loaded machine
    // and once in CI: tooling room only, no test's own time changes
    hookTimeout: 60000,
    // expect.poll waits on background work (an alert, a log row): its default 1 s is a guess at the machine, and a CI
    // runner is 6-7x slower than a Mac. A poll that passes still ends as soon as its condition holds
    expect: { poll: { timeout: 10_000 } },
    // access-log lines stay out of test output (LOG_LEVEL=debug to see them)
    env: { LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn' } },
});
