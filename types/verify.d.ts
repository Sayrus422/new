export declare const LICENSE_PREFIX: 'KS1';
export declare const REVOCATION_PREFIX: 'KSR1';

export declare const Reasons: Readonly<{
  MALFORMED: 'MALFORMED';
  UNKNOWN_KEY: 'UNKNOWN_KEY';
  BAD_SIGNATURE: 'BAD_SIGNATURE';
  WRONG_PRODUCT: 'WRONG_PRODUCT';
  NOT_YET_VALID: 'NOT_YET_VALID';
  CLOCK_ROLLBACK: 'CLOCK_ROLLBACK';
  EXPIRED: 'EXPIRED';
  MACHINE_MISMATCH: 'MACHINE_MISMATCH';
  REVOKED: 'REVOKED';
  MISSING_FEATURE: 'MISSING_FEATURE';
}>;
export type Reason = (typeof Reasons)[keyof typeof Reasons];

/** "45s" | "15m" | "12h" | "30d" | "2w" | "6mo" | "1y" | seconds */
export type Duration = number | `${number}` | `${number}${'s' | 'm' | 'h' | 'd' | 'w' | 'mo' | 'y'}`;

export declare class License {
  readonly id: string;
  readonly product: string;
  readonly licensee: string | null;
  readonly email: string | null;
  readonly issuedAt: Date | null;
  readonly notBefore: Date | null;
  readonly expiresAt: Date | null;
  readonly features: string[];
  readonly seats: number;
  readonly machines: string[];
  readonly trial: boolean;
  readonly data: Record<string, unknown>;
  readonly keyId: string;
  readonly perpetual: boolean;
  has(feature: string): boolean;
  daysLeft(now?: Date | number): number;
}

export interface VerifyOptions {
  publicKey?: string;
  publicKeys?: string[];
  product?: string;
  machineId?: string | string[];
  now?: Date | number;
  lastSeen?: Date | number;
  clockTolerance?: Duration;
  gracePeriod?: Duration;
  revocationList?: string;
  revokedIds?: string[];
  requireFeatures?: string[];
}

export type VerifyResult =
  | { valid: true; reason: null; license: License; inGrace: boolean }
  | { valid: false; reason: Reason; license: License | null; inGrace: false; missing?: string[] };

export interface RevocationList {
  ids: string[];
  issuedAt: Date | null;
  keyId: string;
}

export declare function verifyLicense(key: string, options: VerifyOptions): Promise<VerifyResult>;
export declare function verifyLicenseSync(key: string, options: VerifyOptions): VerifyResult;
export declare function inspectLicense(key: string): License | null;
export declare function readRevocationList(list: string, options: Pick<VerifyOptions, 'publicKey' | 'publicKeys'>): Promise<RevocationList>;
export declare function readRevocationListSync(list: string, options: Pick<VerifyOptions, 'publicKey' | 'publicKeys'>): RevocationList;
export declare function parseDuration(input: Duration): number;
export declare function keyIdOf(publicKey: string): string;
export declare function normalizeKey(input: string): string;
export declare function armor(key: string, label?: string): string;
export declare function toBase64Url(bytes: Uint8Array): string;
export declare function fromBase64Url(str: string): Uint8Array;
