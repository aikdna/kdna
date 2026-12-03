import type { ModelViewBody, ModelViewCatalogSection, ModelViewDeferredSummary } from './index.js';

export declare const COMPACT_READ_CONTRACT: 'kdna.read.compact/1.1.0';
export interface CompactJudgment {
  readonly id: string;
  readonly focus: string | null;
  readonly state?: string;
  readonly handle_id?: string;
  readonly body: Readonly<Record<string, unknown>>;
}
export interface CompactReadView {
  readonly compact: typeof COMPACT_READ_CONTRACT;
  readonly view_contract: ModelViewBody['view_contract'];
  readonly view: 'body';
  readonly status: ModelViewBody['status'];
  readonly request_id: string;
  readonly snapshot_id: string;
  readonly asset: ModelViewBody['fingerprint']['asset'] & { readonly title?: string; readonly scope?: string; readonly languages?: readonly string[]; };
  readonly attested?: ModelViewBody['fingerprint']['attested'];
  readonly catalog?: ReadonlyArray<{ readonly judgment_id: string; readonly focus: string | null; readonly lifecycle?: unknown; }>;
  readonly highest_question?: string;
  readonly sections?: ReadonlyArray<Omit<ModelViewCatalogSection, 'range'> & { readonly range: string | null }>;
  readonly judgments?: ReadonlyArray<CompactJudgment>;
  readonly related_judgments?: ReadonlyArray<CompactJudgment>;
  readonly declarations?: Readonly<Record<string, unknown>>;
  readonly relationships?: ReadonlyArray<unknown>;
  readonly reasons?: ReadonlyArray<unknown>;
  readonly materials?: ReadonlyArray<unknown>;
  readonly examples?: ReadonlyArray<unknown>;
  readonly sources?: ReadonlyArray<unknown>;
  readonly source_uses?: ReadonlyArray<unknown>;
  readonly dependencies?: ReadonlyArray<unknown>;
  readonly local_restrictions?: ReadonlyArray<unknown>;
  readonly deferred_summary?: ModelViewDeferredSummary;
  readonly deferred_counts?: { readonly total: number; readonly examples: number; readonly revisions: number; };
  readonly missing?: ReadonlyArray<unknown>;
}
export declare function compactReadResult<T>(view: T, options?: { readonly maxBytes?: number }): T extends ModelViewBody ? CompactReadView : T;
