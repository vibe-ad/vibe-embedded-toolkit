import type { AccessToken } from './types.js';

const EXPIRY_MARGIN_MS = 60_000;

type Entry<T> = { token: T } | { pending: Promise<T> };

// Keeps each token until 60 s before it expires, with one request in flight
// per key. A request whose key is deleted while in flight is not cached.
// Expired tokens are removed whenever a new one is stored, so the cache only
// holds the tokens still in use.
export class TokenCache<T extends AccessToken> {
  readonly #entries = new Map<string, Entry<T>>();

  get size(): number {
    return this.#entries.size;
  }

  get(key: string, request: () => Promise<T>): Promise<T> {
    const entry = this.#entries.get(key);
    if (entry && 'pending' in entry) {
      return entry.pending;
    }
    if (entry && isFresh(entry.token)) {
      return Promise.resolve(entry.token);
    }

    const pending = request().then(
      (token) => {
        if (this.#entries.get(key) === inFlight) {
          this.#deleteExpired();
          this.#entries.set(key, { token });
        }
        return token;
      },
      (error: unknown) => {
        if (this.#entries.get(key) === inFlight) {
          this.#entries.delete(key);
        }
        throw error;
      },
    );
    const inFlight: Entry<T> = { pending };
    this.#entries.set(key, inFlight);
    return pending;
  }

  // Only drops this token: a newer one stored or requested meanwhile is kept.
  delete(key: string, token: T): void {
    const entry = this.#entries.get(key);
    if (entry && 'token' in entry && entry.token === token) {
      this.#entries.delete(key);
    }
  }

  deleteWhere(predicate: (key: string) => boolean): void {
    for (const key of [...this.#entries.keys()]) {
      if (predicate(key)) {
        this.#entries.delete(key);
      }
    }
  }

  #deleteExpired(): void {
    for (const [key, entry] of this.#entries) {
      if ('token' in entry && !isFresh(entry.token)) {
        this.#entries.delete(key);
      }
    }
  }
}

function isFresh(token: AccessToken): boolean {
  return token.expiresAt.getTime() - EXPIRY_MARGIN_MS > Date.now();
}
