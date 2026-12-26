// A database of its own for each test of a describe block, made and dropped in hooks (hookTimeout, 60 s), not in the
// test's own 20 s: making a migrated database and dropping it took longer than that on a loaded machine
// (billing/allowance.test.ts timed out in the release-6 gate), and failed a test that had not failed.
import { afterEach, beforeEach } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';

export function useFreshDb(): () => TestDb {
  let t: TestDb | undefined;
  let making: Promise<TestDb> | undefined;
  beforeEach(async () => { making = createTestDb(); t = await making; });
  afterEach(async () => { const db = t ?? await making?.catch(() => undefined); t = undefined; making = undefined; await db?.drop(); });
  return () => t!;
}
