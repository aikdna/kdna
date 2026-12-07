import type { AssetIdentity, CanonicalIR, VersionTuple } from './types.js';
import type { ConsumerUnlockObservation, ConsumerUnlockSelection } from './protected-browser.js';
import type { ProtectedSignaturePolicy } from './protection-node.js';

export type HostCryptoKdfProfile = 'scrypt-sha256' | 'argon2id';

export interface HostCryptoDeriveSlotKeyArgs {
  readonly password: string;
  readonly passwordBytes: Uint8Array;
  readonly salt: Uint8Array;
  readonly kdf_profile: HostCryptoKdfProfile;
  readonly kdf_params: Record<string, unknown>;
  readonly slot: string;
  readonly slotIndex: number;
}

export interface HostCryptoAeadSealArgs {
  readonly key: Uint8Array;
  readonly iv: Uint8Array;
  readonly plaintext: Uint8Array;
  readonly aad: Uint8Array;
}

export interface HostCryptoAeadOpenArgs {
  readonly key: Uint8Array;
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly tag: Uint8Array;
  readonly combined: Uint8Array;
  readonly aad: Uint8Array;
}

export interface HostCryptoWrapKeyArgs {
  readonly kek: Uint8Array;
  readonly cek: Uint8Array;
  readonly slot: string;
  readonly slotIndex: number;
}

export interface HostCryptoUnwrapKeyArgs {
  readonly kek: Uint8Array;
  readonly wrappedKey: Uint8Array;
  readonly slot: string;
  readonly slotIndex: number;
}

export interface HostCryptoProvider {
  readonly randomBytes?: (length: number) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
  readonly deriveSlotKey: (args: HostCryptoDeriveSlotKeyArgs) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
  readonly aeadSeal?: (
    args: HostCryptoAeadSealArgs,
  ) =>
    | Uint8Array
    | ArrayBuffer
    | { readonly ciphertext: Uint8Array | ArrayBuffer; readonly tag: Uint8Array | ArrayBuffer }
    | Promise<
        | Uint8Array
        | ArrayBuffer
        | { readonly ciphertext: Uint8Array | ArrayBuffer; readonly tag: Uint8Array | ArrayBuffer }
      >;
  readonly aeadOpen?: (args: HostCryptoAeadOpenArgs) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
  readonly wrapKey?: (args: HostCryptoWrapKeyArgs) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
  readonly unwrapKey?: (args: HostCryptoUnwrapKeyArgs) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
}

export interface HostCryptoSlotInput {
  readonly slot: string;
  readonly kdf_profile?: HostCryptoKdfProfile;
  readonly salt?: Uint8Array | string;
  readonly password?: string | Uint8Array;
}

export interface HostCryptoProtectOptions {
  readonly asset_uid?: string;
  readonly entitlement?: {
    readonly profile: 'password';
    readonly offline?: boolean;
    readonly revocable?: boolean;
  };
  readonly slots?: ReadonlyArray<HostCryptoSlotInput>;
  readonly passwords?: ReadonlyArray<string | Uint8Array | { readonly slot?: string; readonly password: string | Uint8Array }>;
  readonly password?: string | Uint8Array;
  readonly kdf_profile?: HostCryptoKdfProfile;
  readonly checksums?: boolean;
}

export interface HostCryptoUnlockOptions {
  readonly password: string | Uint8Array;
  readonly slotIndex?: number;
  readonly slot?: string;
  readonly signaturePolicy?: ProtectedSignaturePolicy;
  readonly checked_at_ms?: number;
}

export interface HostCryptoRevisionEdits {
  readonly manifest?: Record<string, unknown>;
  readonly payload?: Record<string, unknown>;
}

export interface HostCryptoDigests {
  readonly A: string;
  readonly C: string;
  readonly E: string;
}

export interface HostCryptoProtectResult {
  readonly status: 'produced';
  readonly bytes: Uint8Array;
  readonly manifest: Record<string, unknown>;
  readonly asset: AssetIdentity;
  readonly tuple: VersionTuple;
  readonly ir_digest: string;
  readonly digests: HostCryptoDigests;
  readonly E_profile: string;
  readonly slots: ReadonlyArray<ConsumerUnlockSelection>;
}

export interface HostCryptoOpenResult {
  readonly status: 'opened';
  readonly manifest: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly asset: AssetIdentity;
  readonly tuple: VersionTuple;
  readonly ir: CanonicalIR;
  readonly ir_digest: string;
  readonly digests: HostCryptoDigests;
  readonly E_profile: string;
  readonly integrity: {
    readonly checksums: 'absent' | 'verified_document_1';
    readonly signature: 'absent' | 'verified_self_key' | 'verified_pinned_key';
    readonly signature_content_digest: string | null;
    readonly public_key: string | null;
  };
  readonly slot_selection: ConsumerUnlockSelection;
  readonly observation: ConsumerUnlockObservation;
  readonly plaintext_payload: {
    readonly entry: 'payload.kdnab';
    readonly bytes: Uint8Array;
    readonly sha256: string;
  };
  readonly original_members: ReadonlyArray<{
    readonly name: string;
    readonly type: string;
    readonly mode: number;
    readonly bytes: Uint8Array;
  }>;
}

export interface HostCryptoRevisionResult {
  readonly status: 'revision_produced';
  readonly bytes: Uint8Array;
  readonly source_A: string;
  readonly manifest: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly asset: AssetIdentity;
  readonly tuple: VersionTuple;
  readonly ir: CanonicalIR;
  readonly ir_digest: string;
  readonly digests: HostCryptoDigests;
  readonly E_profile: string;
  readonly payload_source: 'explicit_edit' | 'original_decrypted_cbor';
  readonly slots: ReadonlyArray<ConsumerUnlockSelection>;
}

export declare function protectSectionBytesWithHostCrypto(
  input: Uint8Array | { readonly bytes: Uint8Array },
  options: HostCryptoProtectOptions,
  hostCrypto: HostCryptoProvider,
): Promise<HostCryptoProtectResult>;

export declare function openProtectedSectionBytesWithHostCrypto(
  input: Uint8Array | { readonly bytes: Uint8Array },
  unlockOptions: HostCryptoUnlockOptions,
  hostCrypto: HostCryptoProvider,
): Promise<HostCryptoOpenResult>;

export declare function produceProtectedSectionRevisionBytesWithHostCrypto(
  input: Uint8Array | { readonly bytes: Uint8Array },
  unlockOptions: HostCryptoUnlockOptions,
  edits: HostCryptoRevisionEdits | null | undefined,
  protectionOptions: HostCryptoProtectOptions,
  hostCrypto: HostCryptoProvider,
): Promise<HostCryptoRevisionResult>;
