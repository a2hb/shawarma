// Temp folders for tests: ONE helper, and every folder it makes is removed in the test file's own teardown
// (testing/teardown.ts, a setup file of every server test file: afterAll). Before this the tests made folders under
// the user's temp dir and never removed them: 119,000 of them filled the owner's disk.
//
// A second guard (check/globalSetup.ts): the whole unit run gets its own temp dir (TMPDIR for the workers), removed
// when the run ends, so a folder made some other way (production code under test calling os.tmpdir(), a file whose
// hooks timed out, a worker that crashed) never outlives the run either.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const made = new Set<string>();

/** A new empty folder under the temp dir (`prefix` + random), removed when this test file ends. */
export async function tempDir(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  made.add(dir);
  return dir;
}

/** tempDir, for code that cannot wait. */
export function tempDirSync(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.add(dir);
  return dir;
}

/** A path under the temp dir for one file (`name` as given), removed when this test file ends. */
export function tempPath(name: string): string {
  const file = path.join(os.tmpdir(), name);
  made.add(file);
  return file;
}

/** Removes every folder and file made above (the setup file's afterAll calls it). */
export async function removeTempDirs(): Promise<void> {
  const all = [...made];
  made.clear();
  await Promise.all(all.map((p) => fsp.rm(p, { recursive: true, force: true }).catch(() => {})));
}

/** How many are waiting to be removed (for the helper's own test). */
export const tempCount = (): number => made.size;
