import type { AdvertiserAccess } from './types.js';

export function readAdvertisers(accessToken: string): AdvertiserAccess {
  const claims = decodePayload(accessToken);
  const ext = isRecord(claims['ext']) ? claims['ext'] : {};
  const advertiserIds = ext['advertiser_ids'] ?? claims['advertiser_ids'];
  if (!Array.isArray(advertiserIds) || !advertiserIds.every((id) => typeof id === 'string')) {
    throw new Error('The access token has no advertiser_ids claim');
  }
  return advertiserIds;
}

function decodePayload(accessToken: string): Record<string, unknown> {
  const payload = accessToken.split('.')[1];
  if (!payload) {
    throw new Error('The access token is not a JWT');
  }
  const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
  const claims: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
  if (!isRecord(claims)) {
    throw new Error('The access token payload is not an object');
  }
  return claims;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
