// The visitor track's name as the account's first project (triedSong): the server makes the project id from the name
// and refuses a name with no letter or digit, so such a request gets the plain first name instead.
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { triedSong } from './triedSong';

afterEach(() => { vi.unstubAllGlobals(); });
const nameFor = async (request: string) => {
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ request, code: 'note("c")' }) }));
  return (await triedSong('abc123def456')).name;
};

test('a request with letters names the track after it', async () => {
  expect(await nameFor('a sad song about my cat')).toBe('A sad song about my cat');
  expect(await nameFor('  ايقاع   خليجي  ')).toBe('ايقاع خليجي');
});

test('a request with no letter or digit in its first 40 characters gets the first-track name', async () => {
  for (const request of ['🎹🎹🎹', '!!!', '؟؟؟', '   ...   ', `${'!'.repeat(40)}abc`]) {
    expect(await nameFor(request)).toBe(t('site.tried.firstName'));
  }
});
