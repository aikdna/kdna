import type { AssetIdentity, CanonicalIR, VersionTuple } from './types.js';

export interface BrowserSectionMemberInput {
  readonly name: string;
  readonly type?: 'file';
  readonly mode?: number;
  readonly bytes: Uint8Array;
}

export interface BrowserSectionCreationInput {
  readonly manifest: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly members?: ReadonlyArray<BrowserSectionMemberInput>;
}

export interface BrowserSectionCreationOptions {
  readonly checksums?: boolean;
  readonly compression?: 'none' | 'rfc0024-tier0' | 'rfc0024-tier1';
  readonly frameCompression?: 'none' | 'deflate-raw';
  readonly deflateLevel?: number;
  readonly deflateNonSection?: boolean;
  readonly minFrameCompressBytes?: number;
}

export interface BrowserSectionDigests {
  readonly A: string;
  readonly C: string;
  readonly E: string;
}

export interface BrowserSectionCreationResult {
  readonly status: 'produced';
  readonly bytes: Uint8Array;
  readonly manifest: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly asset: AssetIdentity;
  readonly tuple: VersionTuple;
  readonly ir: CanonicalIR;
  readonly ir_digest: string;
  readonly digests: BrowserSectionDigests;
  readonly E_profile: string;
}

export interface BrowserSectionChecksumsResult {
  readonly status: 'produced';
  readonly bytes: Uint8Array;
  readonly checksums_bytes: Uint8Array;
  readonly checksums: Record<string, unknown>;
  readonly digests: BrowserSectionDigests;
  readonly E_profile: string;
}

export declare function createSectionAssetBytes(
  input: BrowserSectionCreationInput,
  options?: BrowserSectionCreationOptions,
): BrowserSectionCreationResult;

export declare function createSectionChecksumsBytes(
  input: Uint8Array | { readonly bytes: Uint8Array },
  options?: Pick<BrowserSectionCreationOptions, 'compression' | 'deflateLevel' | 'deflateNonSection'>,
): BrowserSectionChecksumsResult;
