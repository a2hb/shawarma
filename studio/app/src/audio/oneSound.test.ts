import { describe, expect, it, vi } from 'vitest';
import { claimSound, onOtherSound } from './oneSound';

describe('one sound at a time', () => {
  it('stops the other players, not the one that claims', () => {
    const win = new EventTarget() as unknown as Window;   // the page (tests run without a DOM)
    const demo = vi.fn(), listen = vi.fn();
    const offDemo = onOtherSound('demo', demo, win), offListen = onOtherSound('listen', listen, win);
    claimSound('listen', win);
    expect(listen).not.toHaveBeenCalled();
    expect(demo).toHaveBeenCalledTimes(1);
    claimSound('demo', win);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(demo).toHaveBeenCalledTimes(1);
    offDemo(); offListen();
    claimSound('try', win);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(demo).toHaveBeenCalledTimes(1);
  });
});
