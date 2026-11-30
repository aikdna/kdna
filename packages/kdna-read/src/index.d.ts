// Generated from specs/public-semantic-source.json; do not edit.
import type { ReadAdmissionResult, AdmittedReadRequest, CanonicalReadSnapshot, ReadProjection, TrustedReadControlProvider } from '@aikdna/kdna-core';
export type * from '@aikdna/kdna-core';
export declare function admitReadRequest(candidate: unknown, controlProvider: TrustedReadControlProvider): ReadAdmissionResult;
export declare function project(request: AdmittedReadRequest, snapshot: CanonicalReadSnapshot): ReadProjection;
export type ModelViewName = 'body' | 'full';
export declare const MODEL_VIEW_CONTRACT: 'kdna.read.model-view/0.2.0';
export interface ModelViewOptions { readonly view?: ModelViewName; readonly mode?: string; readonly accept?: 'kdna.read.model-view/0.2.0'; }
export interface ModelViewCatalogSection { readonly id?: string; readonly number?: string; readonly title: string; readonly range?: string; readonly judgment_ids: ReadonlyArray<string>; }
export interface ModelViewCatalogOverview { readonly title: string; readonly display_name: string; readonly version: string; readonly highest_question?: string; readonly sections?: ReadonlyArray<ModelViewCatalogSection>; readonly deferred_counts: { readonly total: number; readonly examples: number; readonly revisions: number; }; }
export interface ModelViewDeferredItem { readonly id: string; readonly kind: string; readonly display_name: string; readonly owner_judgment_id?: string; readonly handle_id?: string; }
export interface ModelViewDeferredSummary { readonly total: number; readonly counts_by_kind: Readonly<Record<string, number>>; readonly items: ReadonlyArray<ModelViewDeferredItem>; readonly truncated?: boolean; }
export type ModelViewContent = Partial<Pick<ReadContent, 'declarations' | 'catalog' | 'selected' | 'closure' | 'references' | 'relationships' | 'missing' | 'provenance' | 'asset_capability'>> & { readonly catalog_overview?: ModelViewCatalogOverview; readonly deferred_summary?: ModelViewDeferredSummary; };
export interface ModelViewReducedMemberValue { readonly id: string; readonly focus: string; readonly core_expression: unknown; readonly scope?: unknown; readonly boundaries?: unknown; readonly exceptions?: unknown; readonly misuse?: unknown; readonly markers: { readonly answer_kind: string; readonly form: string; readonly method_term: string | null; readonly boundaries: string; readonly exceptions: string; readonly undecided: boolean; }; }
export interface ModelViewReducedEntry { readonly state: 'reduced'; readonly body_delivery: 'deferred'; readonly handle_id: string; readonly target: Ref; readonly value: ModelViewReducedMemberValue; }
export interface ModelViewRelationshipReference { readonly value_ref: string; }
export interface ModelViewFingerprint { readonly asset: AssetIdentity; readonly snapshot_id: Identifier; readonly request_id: Identifier; readonly attested?: { readonly A?: string; readonly C?: string; readonly E?: string }; readonly omitted: { readonly envelope: ReadonlyArray<string>; readonly content: ReadonlyArray<string> }; readonly recovery: { readonly view: 'full'; readonly mode?: string }; }
export interface ModelViewBody { readonly view_contract: 'kdna.read.model-view/0.2.0'; readonly view: 'body'; readonly status: 'ready' | 'catalog_only'; readonly fingerprint: ModelViewFingerprint; readonly content: ModelViewContent; }
export declare function projectModelView<T>(result: T, options?: ModelViewOptions): T | ModelViewBody;
export declare function collectExpansionHandles(target: unknown, into?: Map<string, unknown>): Map<string, unknown>;
export interface ExpansionHandleResolution { readonly status: 'ready' | 'unavailable'; readonly code?: 'READ_HANDLE_UNKNOWN' | 'READ_HANDLE_ASSET_MISMATCH' | 'READ_HANDLE_STALE' | 'READ_HANDLE_EXPIRED'; readonly message?: string; readonly guidance?: { readonly action: string }; readonly handle?: unknown; }
export declare function resolveExpansionHandle(handles: Map<string, unknown>, handle_id: string, options?: { readonly current_ms?: number; readonly snapshot_id?: string; readonly asset_id?: string; readonly asset_version?: string }): ExpansionHandleResolution;

