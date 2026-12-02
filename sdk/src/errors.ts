export class VibeApiError extends Error {
  override readonly name = 'VibeApiError';

  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

// createAccount created the account but could not give the identity access to it.
// Retry setAccountAccess(extId, accountId, …) rather than createAccount.
export class AccountAccessNotSetError extends Error {
  override readonly name = 'AccountAccessNotSetError';

  constructor(
    readonly accountId: number,
    readonly extId: string,
    options?: ErrorOptions,
  ) {
    super(`Account ${accountId} was created, but external identity ${extId} has no access to it`, options);
  }
}

// The identity has no access to the account, or the app no longer manages it.
export class ExternalTokenDeniedError extends Error {
  override readonly name = 'ExternalTokenDeniedError';

  constructor(
    readonly extId: string,
    readonly accountId: number,
    options?: ErrorOptions,
  ) {
    super(`No token for external identity ${extId} on account ${accountId}`, options);
  }
}
