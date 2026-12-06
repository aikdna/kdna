import type { ModelViewBody, ModelViewCatalogSection, ModelViewDeferredSummary } from './index.js';

export declare const COMPACT_READ_CONTRACT: 'kdna.read.compact/1.2.0';
export type CompactBudgetStrategy = 'reject' | 'degrade';
export interface CompactTargetSelector {
  readonly kind: string;
  readonly id: string;
}
export interface CompactTrustSummary {
  readonly action_authorization?: string;
  readonly confirmation?: string;
  readonly signature_status?: string;
  readonly checksum_status?: string;
  readonly semantic_status?: string;
}
export interface CompactHistorySummary {
  readonly coverage?: string;
  readonly statement?: string;
  readonly revision_count?: number;
  readonly latest_revision?: {
    readonly id?: string;
    readonly version?: string;
    readonly at?: string;
    readonly summary?: string;
  };
}
export interface CompactAssetOrientation {
  readonly asset_id: string;
  readonly asset_version: string;
  readonly judgment_version: string;
  readonly asset_uid?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly purpose?: string;
  readonly scope?: string;
  readonly languages?: readonly string[];
  readonly creator?: { readonly id?: string; readonly name?: string; readonly kind?: string };
  readonly license?: { readonly identifier?: string; readonly uri?: string };
  readonly created_at?: string;
  readonly updated_at?: string;
  readonly history?: CompactHistorySummary;
}
export interface CompactTruncationDiagnostic {
  readonly code: 'READ_COMPACT_DEGRADED';
  readonly policy: 'rfc-0005-safety-first';
  readonly budget_bytes: number;
  readonly untruncated_bytes: number;
  readonly actual_bytes: number;
  readonly tiers_applied: ReadonlyArray<string>;
  readonly omitted: ReadonlyArray<{ readonly tier: number; readonly fields: ReadonlyArray<string> }>;
  readonly safety_floor_preserved: true;
}
export interface CompactJudgment {
  readonly id: string;
  readonly focus: string | null;
  readonly state?: string;
  readonly handle_id?: string;
  readonly body: Readonly<Record<string, unknown>>;
}
export interface CompactSectionHeader {
  readonly id: string;
  readonly number: string;
  readonly title: string;
  readonly range: string | null;
  readonly judgment_ids?: ReadonlyArray<string>;
}
export interface CompactReadOptions {
  readonly maxBytes?: number;
  readonly budgetStrategy?: CompactBudgetStrategy;
  readonly includeHandles?: boolean;
  readonly target?: CompactTargetSelector;
  readonly envelope?: unknown;
  readonly orientation?: Readonly<Record<string, unknown>>;
}
export interface CompactReadView {
  readonly compact: typeof COMPACT_READ_CONTRACT;
  readonly view_contract: ModelViewBody['view_contract'];
  readonly view: 'body';
  readonly status: ModelViewBody['status'];
  readonly request_id: string;
  readonly snapshot_id: string;
  readonly asset: CompactAssetOrientation;
  readonly trust?: CompactTrustSummary;
  readonly attested?: ModelViewBody['fingerprint']['attested'];
  readonly expanded_target?: CompactTargetSelector;
  readonly expanded_item?: Readonly<Record<string, unknown>>;
  readonly catalog?: ReadonlyArray<{ readonly judgment_id: string; readonly focus: string | null; readonly lifecycle?: unknown; }>;
  readonly highest_question?: string;
  readonly value_order?: ReadonlyArray<string>;
  readonly sections?: ReadonlyArray<CompactSectionHeader | (Omit<ModelViewCatalogSection, 'range'> & { readonly range: string | null })>;
  readonly judgments?: ReadonlyArray<CompactJudgment>;
  readonly related_judgments?: ReadonlyArray<CompactJudgment>;
  readonly declarations?: Readonly<Record<string, unknown>>;
  readonly relationships?: ReadonlyArray<unknown>;
  readonly reasons?: ReadonlyArray<unknown>;
  readonly materials?: ReadonlyArray<unknown>;
  readonly examples?: ReadonlyArray<unknown>;
  readonly revisions?: ReadonlyArray<unknown>;
  readonly sources?: ReadonlyArray<unknown>;
  readonly source_uses?: ReadonlyArray<unknown>;
  readonly dependencies?: ReadonlyArray<unknown>;
  readonly local_restrictions?: ReadonlyArray<unknown>;
  readonly deferred_summary?: ModelViewDeferredSummary;
  readonly deferred_counts?: { readonly total: number; readonly examples: number; readonly revisions: number; };
  readonly missing?: ReadonlyArray<unknown>;
  readonly truncation_diagnostic?: CompactTruncationDiagnostic;
}
export declare function compactReadResult<T>(view: T, options?: CompactReadOptions): T extends ModelViewBody ? CompactReadView : T;
