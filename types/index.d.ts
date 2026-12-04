export * from './verify.js';
import type { Duration } from './verify.js';

export interface KeyPair {
  /** base64url, 32 bytes — embed in your app */
  publicKey: string;
  /** base64url seed, 32 bytes — keep secret */
  privateKey: string;
  keyId: string;
}

export interface IssueOptions {
  privateKey: string;
  product: string;
  licensee?: string;
  email?: string;
  expiresIn?: Duration;
  expiresAt?: Date | number;
  notBefore?: Date | number;
  issuedAt?: Date | number;
  features?: string[];
  seats?: number;
  machines?: string[];
  trial?: boolean;
  data?: Record<string, unknown>;
  id?: string;
}

export declare function generateKeyPair(): KeyPair;
export declare function derivePublicKey(privateKey: string): string;
export declare function generateLicenseId(): string;
export declare function issueLicense(options: IssueOptions): string;
export declare function createRevocationList(options: { privateKey: string; ids: string[]; issuedAt?: Date | number }): string;
export declare function machineFingerprint(product?: string): string;
