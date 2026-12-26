// The tests here run songs one after another with no pause for the event loop. Vitest gives a worker 60 s to answer
// and a file that never pauses for that long fails the whole run with every test green. So: one turn of the event
// loop after each test.
import { afterEach } from 'vitest';

afterEach(() => new Promise<void>((done) => { setImmediate(done); }));
