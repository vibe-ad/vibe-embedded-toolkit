import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TokenCache } from './token-cache.js';

const now = new Date('2026-11-25T10:00:00Z');

function tokenExpiringIn(minutes: number) {
  return { accessToken: `token-${minutes}`, scopes: [], expiresAt: new Date(now.getTime() + minutes * 60_000) };
}

describe('TokenCache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('removes expired tokens when a new one is stored', async () => {
    const cache = new TokenCache();
    await cache.get('a', async () => tokenExpiringIn(30));
    await cache.get('b', async () => tokenExpiringIn(10));
    expect(cache.size).toBe(2);

    vi.setSystemTime(new Date('2026-11-25T10:20:00Z'));
    await cache.get('c', async () => tokenExpiringIn(60));

    expect(cache.size).toBe(2);
    await expect(cache.get('a', async () => tokenExpiringIn(0))).resolves.toMatchObject({ accessToken: 'token-30' });
  });

  it('keeps a request in flight when removing expired tokens', async () => {
    const cache = new TokenCache();
    let resolve!: (token: ReturnType<typeof tokenExpiringIn>) => void;
    const inFlight = cache.get('a', () => new Promise((res) => (resolve = res)));

    await cache.get('b', async () => tokenExpiringIn(30));
    resolve(tokenExpiringIn(30));
    await inFlight;

    expect(cache.size).toBe(2);
  });
});
