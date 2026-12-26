// The public name's form (the Share box's "Change nickname", the share line's "Change the name"): its one action. It
// saves the name and does nothing else: it never shares a track, shares one again, or updates a shared one. It is
// handed the name call only, so nothing else of the share API is in its reach; nameForm.test.ts holds it to that.
import { saveNickname } from './api';

export async function saveNameOnly(draft: string, api: { saveNickname: typeof saveNickname } = { saveNickname }): Promise<string> {
  return (await api.saveNickname(draft)).nickname;
}
