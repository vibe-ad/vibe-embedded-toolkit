const EXT_ID_PATTERN = /^[A-Za-z0-9._~-]{1,128}$/;
const INT4_MAX = 2_147_483_647;

export function assertExtId(extId: string): void {
  if (typeof extId !== 'string' || !EXT_ID_PATTERN.test(extId) || extId === '.' || extId === '..') {
    throw new TypeError(
      `extId must be 1 to 128 characters from A-Z a-z 0-9 . _ ~ -, and not "." or "..", got ${JSON.stringify(extId)}`,
    );
  }
}

export function assertAccountId(accountId: number): void {
  if (!Number.isInteger(accountId) || accountId < 1 || accountId > INT4_MAX) {
    throw new TypeError(`accountId must be a positive integer, got ${accountId}`);
  }
}
