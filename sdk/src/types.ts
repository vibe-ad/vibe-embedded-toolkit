export interface VibeServerClientConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  scopes: string[];
}

// ['*'] alone is every advertiser of the account, now and later: the same in the API and in the
// advertiser_ids of a token.
export type AdvertiserAccess = string[];

export interface AccessToken {
  accessToken: string;
  // The scopes granted, from the token response.
  scopes: string[];
  expiresAt: Date;
}

export interface ExternalToken extends AccessToken {
  extId: string;
  accountId: number;
  advertisers: AdvertiserAccess;
}

export interface AccountAccess {
  accountId: number;
  advertisers: AdvertiserAccess;
}

export interface ExternalIdentity {
  extId: string;
  accounts: AccountAccess[];
}

export interface Account {
  accountId: number;
  name: string;
}
