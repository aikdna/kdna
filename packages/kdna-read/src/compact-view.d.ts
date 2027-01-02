import type { ModelViewBody, ModelViewCatalogSection, ModelViewDeferredSummary } from './index.js';

export declare const COMPACT_READ_CONTRACT: 'kdna.read.compact/1.2.0';
export declare const OVERVIEW_READ_CONTRACT: 'kdna.read.overview/1.0.0';
export declare const MULTI_CATALOG_CONTRACT: 'kdna.read.multi-catalog/1';
export declare const MULTI_SELECTION_CONTRACT: 'kdna.read.multi-selection/1';
export declare const WIRE_DEDUP_CONTRACT: 'kdna.read.wire/2';
export declare const MULTI_ASSET_SAFETY_GATE: string;
export declare const CATALOG_WHEN_MAX_UNITS: 12;
export declare const CATALOG_WHEN_CJK_WEIGHT: 0.5;
export interface CatalogRoutingGuidance {
  readonly abstain_safety_gate: string;
  readonly zero_selection_states: ReadonlyArray<'out_of_domain' | 'asset_metadata_only'>;
}
export declare const CATALOG_ROUTING_GUIDANCE: CatalogRoutingGuidance;
export declare function catalogWhenTotalWeight(text: string): number;
export interface CatalogRoutingHint {
  readonly when?: string;
  readonly section?: string;
  readonly has_conflict?: true;
  readonly has_qualify?: true;
  readonly has_boundary?: true;
  readonly has_exception?: true;
  readonly has_calibration?: true;
}
export interface CatalogRoutingSummary {
  readonly cue_source: 'scope';
  readonly when_cjk_char_weight?: number;
  readonly all_have_boundary?: true;
  readonly counts: {
    readonly judgments: number;
    readonly conflict: number;
    readonly qualify: number;
    readonly boundary: number;
    readonly exception: number;
    readonly calibration?: number;
  };
  readonly routing_guidance?: CatalogRoutingGuidance;
  readonly asset_boundaries?: ReadonlyArray<string>;
}
export interface CompactCatalogEntry extends CatalogRoutingHint {
  readonly judgment_id: string;
  readonly focus: string | null;
  readonly lifecycle?: unknown;
}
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
  readonly expand_target?: string;
  readonly body: Readonly<Record<string, unknown>>;
}
export interface DeferredSupportPeer {
  readonly id: string;
  readonly focus: string | null;
  readonly relation: 'support';
  readonly deferred: true;
  readonly handle_id?: string;
  readonly expand_target?: string;
}
export interface CompactSectionHeader {
  readonly id: string;
  readonly number: string;
  readonly title: string;
  readonly range: string | null;
  readonly judgment_ids?: ReadonlyArray<string>;
}
export interface FoldedTransitiveJudgment {
  readonly id: string;
  readonly focus: string | null;
  readonly hop: number;
  readonly handle_id?: string;
  readonly expand_target?: string;
  readonly conflict_warning?: string;
}
export interface CompactReadOptions {
  readonly maxBytes?: number;
  readonly budgetStrategy?: CompactBudgetStrategy;
  readonly includeHandles?: boolean;
  readonly includeCatalogHints?: boolean;
  readonly includeCatalogSection?: boolean;
  readonly includeExamples?: boolean;
  readonly maxInlineBrakeHops?: number;
  readonly target?: CompactTargetSelector;
  readonly envelope?: unknown;
  readonly orientation?: Readonly<Record<string, unknown>>;
  readonly cacheStable?: boolean;
  readonly wireDedup?: boolean;
  readonly catalogDigest?: string;
}
export interface CompactReadView {
  readonly precedence_notice: typeof REALITY_FIRST_PREAMBLE;
  readonly compact?: typeof COMPACT_READ_CONTRACT;
  readonly wire?: typeof WIRE_DEDUP_CONTRACT;
  readonly catalog_digest?: string;
  readonly view_contract?: ModelViewBody['view_contract'];
  readonly view?: 'body';
  readonly status: ModelViewBody['status'];
  readonly asset?: CompactAssetOrientation;
  readonly asset_id?: string;
  readonly asset_version?: string;
  readonly artifact_digest?: string;
  readonly trust_badge?: string;
  readonly trust?: CompactTrustSummary;
  readonly attested?: ModelViewBody['fingerprint']['attested'];
  readonly expanded_target?: CompactTargetSelector;
  readonly expanded_item?: Readonly<Record<string, unknown>>;
  readonly catalog?: ReadonlyArray<CompactCatalogEntry>;
  readonly catalog_routing_summary?: CatalogRoutingSummary;
  readonly highest_question?: string;
  readonly value_order?: ReadonlyArray<string>;
  readonly sections?: ReadonlyArray<CompactSectionHeader | (Omit<ModelViewCatalogSection, 'range'> & { readonly range: string | null })>;
  readonly judgments?: ReadonlyArray<CompactJudgment>;
  readonly related_judgments?: ReadonlyArray<CompactJudgment | DeferredSupportPeer>;
  readonly folded_transitive_judgments?: ReadonlyArray<FoldedTransitiveJudgment>;
  readonly loaded_judgment_ids?: ReadonlyArray<string>;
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
  readonly deferred_summary?: ModelViewDeferredSummary & {
    readonly revisions_omitted?: number;
    readonly peer_examples_omitted?: number;
  };
  readonly deferred_counts?: { readonly total: number; readonly examples: number; readonly revisions: number; };
  readonly missing?: ReadonlyArray<unknown>;
  readonly truncated: boolean;
  readonly omitted_fields: ReadonlyArray<string>;
  readonly full_read_hint?: string;
  readonly truncation_diagnostic?: CompactTruncationDiagnostic;
  readonly request_id?: string;
  readonly snapshot_id?: string;
}
export interface OverviewBoundaryHeader {
  readonly id?: string;
  readonly effect?: string;
  readonly statement?: string;
}
export interface OverviewMisuseHeader {
  readonly id?: string;
  readonly statement?: string;
}
export interface OverviewConflictHeader {
  readonly id?: string;
  readonly participants: ReadonlyArray<string>;
  readonly statement?: string;
  readonly effect?: string;
}
export interface OverviewRevisionHeader {
  readonly id?: string;
  readonly version?: string;
  readonly judgment_version?: string;
  readonly at?: string;
  readonly summary?: string;
  readonly handle_id?: string;
  readonly expand_target?: string;
}
export interface OverviewSharedDeclarationHeader {
  readonly id?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly applies_to?: Readonly<Record<string, unknown>>;
  readonly summary?: string;
  readonly item_count?: number;
  readonly handle_id?: string;
  readonly expand_target?: string;
}
export interface OverviewSourceHeader {
  readonly id?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly identity?: string;
  readonly version?: string;
  readonly author?: string;
  readonly uri?: string;
  readonly published_at?: string;
  readonly handle_id?: string;
  readonly expand_target?: string;
}
export interface OverviewExampleHeader {
  readonly id: string;
  readonly display_name?: string;
  readonly example_kind?: string;
  readonly owner_judgment_id?: string;
  readonly adopted_judgment_ids?: ReadonlyArray<string>;
  readonly handle_id?: string;
  readonly expand_target?: string;
}
export interface AssetOverviewOptions {
  readonly maxBytes?: number;
  readonly budgetStrategy?: CompactBudgetStrategy;
  readonly includeHandles?: boolean;
  readonly envelope?: unknown;
  readonly orientation?: Readonly<Record<string, unknown>>;
  readonly cacheStable?: boolean;
}
export interface AssetOverviewView {
  readonly precedence_notice: typeof REALITY_FIRST_PREAMBLE;
  readonly overview: typeof OVERVIEW_READ_CONTRACT;
  readonly status: 'ready' | 'catalog_only';
  readonly asset: CompactAssetOrientation;
  readonly trust?: CompactTrustSummary;
  readonly attested?: ModelViewBody['fingerprint']['attested'];
  readonly highest_question?: string;
  readonly sections?: ReadonlyArray<Omit<ModelViewCatalogSection, 'range'> & { readonly range: string | null }>;
  readonly catalog: ReadonlyArray<{ readonly judgment_id: string; readonly focus?: string | null; readonly lifecycle?: unknown; }>;
  readonly worldview?: ReadonlyArray<string>;
  readonly value_order?: ReadonlyArray<string>;
  readonly boundaries?: ReadonlyArray<OverviewBoundaryHeader>;
  readonly misuse?: ReadonlyArray<OverviewMisuseHeader>;
  readonly conflicts?: ReadonlyArray<OverviewConflictHeader>;
  readonly revisions?: ReadonlyArray<OverviewRevisionHeader>;
  readonly shared_declarations?: ReadonlyArray<OverviewSharedDeclarationHeader>;
  readonly sources?: ReadonlyArray<OverviewSourceHeader>;
  readonly examples?: ReadonlyArray<OverviewExampleHeader>;
  readonly counts: {
    readonly judgments: number;
    readonly sections: number;
    readonly revisions: number;
    readonly shared_declarations: number;
    readonly sources: number;
    readonly examples: number;
    readonly conflicts: number;
  };
  readonly deferred_counts?: { readonly total: number; readonly examples: number; readonly revisions: number; };
  readonly truncated: boolean;
  readonly omitted_fields: ReadonlyArray<string>;
  readonly full_read_hint?: string;
  readonly truncation_diagnostic?: CompactTruncationDiagnostic;
  readonly request_id?: string;
  readonly snapshot_id?: string;
}
export type MultiCatalogOrder = 'preserve' | 'deterministic';
export interface MultiAssetCatalogInput {
  readonly view?: ModelViewBody;
  readonly compact?: Readonly<Record<string, unknown>>;
  readonly envelope?: unknown;
  readonly orientation?: Readonly<Record<string, unknown>>;
  readonly file?: string;
  readonly index?: number;
  readonly file_name?: string;
  readonly local_binding_digest?: string;
  readonly artifact_digest?: string;
  readonly request_id?: string;
  readonly snapshot_id?: string;
  readonly [key: string]: unknown;
}
export interface MultiAssetCatalogOptions {
  readonly requestId?: string;
  readonly order?: MultiCatalogOrder;
  readonly includePrecedenceNotice?: boolean;
  readonly compact?: boolean;
  readonly includeHandles?: boolean;
  readonly includeCatalogHints?: boolean;
  readonly includeCatalogSection?: boolean;
  readonly maxBytes?: number;
  readonly budgetStrategy?: CompactBudgetStrategy;
  readonly cacheStable?: boolean;
}
export interface MultiAssetRoutingSummary {
  readonly total_assets: number;
  readonly ready_assets: number;
  readonly counts: {
    readonly judgments: number;
    readonly conflict: number;
    readonly qualify: number;
    readonly boundary: number;
    readonly exception: number;
    readonly calibration?: number;
  };
  readonly routing_guidance: CatalogRoutingGuidance & {
    readonly multi_asset_safety_gate: string;
  };
  readonly asset_boundaries?: ReadonlyArray<{
    readonly asset_id?: string;
    readonly artifact_digest?: string;
    readonly boundaries: ReadonlyArray<string>;
  }>;
}
export interface MultiAssetCatalogView {
  readonly precedence_notice?: typeof REALITY_FIRST_PREAMBLE;
  readonly multi_asset: typeof MULTI_CATALOG_CONTRACT;
  readonly compact?: typeof COMPACT_READ_CONTRACT;
  readonly status: 'ready' | 'partial';
  readonly asset_count: number;
  readonly assets: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly routing_summary: MultiAssetRoutingSummary;
  readonly truncated: boolean;
  readonly omitted_fields: ReadonlyArray<string>;
  readonly full_read_hint?: string;
  readonly truncation_diagnostic?: CompactTruncationDiagnostic;
  readonly action_authorized: false;
  readonly catalog_digest?: string;
  readonly request_id?: string;
  readonly snapshot_ids?: ReadonlyArray<string | null>;
}
export interface MultiAssetSelectionInput {
  readonly view?: ModelViewBody;
  readonly compact?: Readonly<Record<string, unknown>>;
  readonly envelope?: unknown;
  readonly orientation?: Readonly<Record<string, unknown>>;
  readonly file?: string;
  readonly file_name?: string;
  readonly artifact_digest?: string;
  readonly request_id?: string;
  readonly snapshot_id?: string;
  readonly includeExamples?: boolean;
  readonly maxInlineBrakeHops?: number;
  readonly [key: string]: unknown;
}
export interface MultiAssetSelectionOptions {
  readonly requestId?: string;
  readonly order?: MultiCatalogOrder;
  readonly includePrecedenceNotice?: boolean;
  readonly wireDedup?: boolean;
  readonly cacheStable?: boolean;
  readonly catalogDigest?: string;
  readonly includeHandles?: boolean;
  readonly includeExamples?: boolean;
  readonly maxInlineBrakeHops?: number;
  readonly maxBytes?: number;
  readonly budgetStrategy?: CompactBudgetStrategy;
}
export interface MultiAssetSelectionView {
  readonly precedence_notice?: typeof REALITY_FIRST_PREAMBLE;
  readonly multi_asset: typeof MULTI_SELECTION_CONTRACT;
  readonly wire?: typeof WIRE_DEDUP_CONTRACT;
  readonly compact?: typeof COMPACT_READ_CONTRACT;
  readonly catalog_digest?: string;
  readonly status: 'ready' | 'partial';
  readonly asset_count: number;
  readonly assets: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly truncated: boolean;
  readonly omitted_fields: ReadonlyArray<string>;
  readonly full_read_hint?: string;
  readonly truncation_diagnostic?: CompactTruncationDiagnostic;
  readonly request_id?: string;
  readonly snapshot_ids?: ReadonlyArray<string | null>;
}
export declare const REALITY_FIRST_PREAMBLE: 'Reality > File: verified live facts (primary sources, current state, and direct observations) take precedence over stale factual premises in this file; note any stale premise explicitly while keeping human priorities, boundaries, and conflict brakes intact.';
export declare function compactReadResult<T>(view: T, options?: CompactReadOptions): T extends ModelViewBody ? CompactReadView : T;
export declare function composeMultiAssetCatalog(entries: ReadonlyArray<ModelViewBody | MultiAssetCatalogInput>, options?: MultiAssetCatalogOptions): MultiAssetCatalogView;
export declare function composeMultiAssetSelection(entries: ReadonlyArray<ModelViewBody | MultiAssetSelectionInput>, options?: MultiAssetSelectionOptions): MultiAssetSelectionView;
export declare function compactTrustBadge(trust?: CompactTrustSummary | Readonly<Record<string, unknown>> | null, rawEnv?: unknown): string;
export declare function sha256JcsDigest(value: unknown): string;
export declare function sanitizeMultiAssetFileLabels(rawPaths: ReadonlyArray<string | null | undefined>): ReadonlyArray<string | null | undefined>;
export declare function stripVolatileKeysFromAssetEntry<T extends Readonly<Record<string, unknown>>>(
  entry: T,
  options?: { readonly stripHandles?: boolean },
): {
  readonly cleaned: Readonly<Record<string, unknown>>;
  readonly requestId: string | null;
  readonly snapshotId: string | null;
};
export declare function projectAssetOverview<T>(input: T, options?: AssetOverviewOptions): T extends ModelViewBody ? AssetOverviewView : AssetOverviewView | T;
export declare function extractCatalogRoutingHints(input?: {
  readonly ir?: Readonly<Record<string, unknown>>;
  readonly assetDecl?: Readonly<Record<string, unknown>>;
  readonly relationships?: ReadonlyArray<unknown>;
  readonly sections?: ReadonlyArray<unknown>;
  readonly catalog?: ReadonlyArray<unknown>;
  readonly maxWhenUnits?: number;
}): Readonly<Record<string, CatalogRoutingHint>>;
export declare function getCatalogRoutingHints(target: unknown): Readonly<Record<string, CatalogRoutingHint>> | null;
