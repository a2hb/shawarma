// A setup file of every server test file (vitest.config.ts setupFiles): the temp folders the file made through
// testing/tmp.ts are removed when the file ends, whatever its tests did.
import { afterAll } from 'vitest';
import { removeTempDirs } from './tmp';

afterAll(removeTempDirs);
