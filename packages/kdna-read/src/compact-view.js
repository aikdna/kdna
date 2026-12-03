'use strict';

const { MODEL_VIEW_CONTRACT } = require('./model-view.js');
const { extractReadingSections, uint } = require('./util.js');

const COMPACT_READ_CONTRACT = 'kdna.read.compact/1.1.0';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isAssetRestriction = row => row.owner?.kind === 'asset' && row.activation?.kind !== 'exception';
const utf8 = new TextEncoder();

function prune(value) {
  if (Array.isArray(value)) {
    const items = value.map(prune).filter(item => item !== undefined);
    return items.length ? items : undefined;
  }
  if (isObject(value)) {
    if (value.state === 'none' && value.value == null) return undefined;
    const entries = Object.entries(value).map(([key, item]) => [key, prune(item)]).filter(([, item]) => item !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value === null ? undefined : value;
}

function compactReadResult(view, { maxBytes } = {}) {
  if (maxBytes !== undefined && !uint(maxBytes)) throw new TypeError('maxBytes must be a non-negative safe integer');
  if (view?.view_contract !== MODEL_VIEW_CONTRACT || view.view !== 'body' ||
      !['ready', 'catalog_only'].includes(view.status) || !isObject(view.content)) return view;

  const { content, fingerprint } = view;
  const byRole = new Map();
  for (const row of [...(content.declarations ?? []), ...(content.closure ?? [])]) {
    if (!isObject(row.value)) continue;
    let entries = byRole.get(row.role);
    if (!entries) byRole.set(row.role, entries = new Map());
    const id = row.value.id ?? row.target?.id ?? row.id;
    if (!entries.has(id)) entries.set(id, row);
  }
  const rows = role => [...(byRole.get(role)?.values() ?? [])];
  const values = (role, include = () => true) => rows(role).filter(include).map(row => row.value);
  const declaration = rows('asset_declaration')[0]?.value;
  const overview = content.catalog_overview;
  const selection = content.selected;
  const selectedIds = selection?.judgment_ids ?? (selection?.judgment_id ? [selection.judgment_id] : []);
  const selectedSet = new Set(selectedIds);
  const judgmentsById = new Map(rows('judgment').map(node => {
    const body = { ...node.value };
    delete body.result_contract;
    delete body.method_interpretation;
    const id = node.value.id ?? node.target.id;
    return [id, {
      id,
      focus: node.value.focus ?? null,
      ...(typeof node.state === 'string' ? { state: node.state } : {}),
      ...(typeof node.handle_id === 'string' ? { handle_id: node.handle_id } : {}),
      body: prune(body) ?? {},
    }];
  }));
  const judgments = selectedIds.length ? selectedIds.map(id => judgmentsById.get(id)).filter(Boolean) : [...judgmentsById.values()];
  const relatedJudgments = selectedIds.length ? [...judgmentsById.values()].filter(row => !selectedSet.has(row.id)) : [];

  const declarations = { ...declaration?.declarations };
  if (declarations.boundaries?.state === 'provided' && declarations.boundaries.value === undefined) delete declarations.boundaries;
  const assetBoundaries = values('boundary', isAssetRestriction);
  const assetMisuse = values('misuse', isAssetRestriction);
  if (assetBoundaries.length) declarations.boundaries = { state: 'provided', value: assetBoundaries };
  if (assetMisuse.length) declarations.misuse = { state: 'provided', value: assetMisuse };
  declarations.conditions = values('condition');
  declarations.exceptions = values('exception', isAssetRestriction);
  declarations.shared_declarations = values('shared_declaration');

  const sections = (overview?.sections ?? extractReadingSections(declaration?.extensions) ?? []).map((row, index) => ({
    id: row.id ?? `section:${index + 1}`,
    number: row.number ?? String(index + 1),
    title: row.title,
    range: row.range ?? null,
    judgment_ids: row.judgment_ids,
  }));
  // Exception-owned replacement limits are conditional even when the exception
  // itself belongs to the asset. Keep their activation with their value.
  const localRestrictions = ['boundary', 'exception', 'misuse'].flatMap(role => rows(role).filter(row => !isAssetRestriction(row))
    .map(({ owner, value, activation }) => ({ role, owner, value, activation })));

  const compact = {
    compact: COMPACT_READ_CONTRACT,
    view_contract: view.view_contract,
    view: view.view,
    status: view.status,
    request_id: fingerprint.request_id,
    snapshot_id: fingerprint.snapshot_id,
    asset: prune({ ...fingerprint.asset, title: overview?.display_name ?? overview?.title ?? declaration?.title,
      scope: declaration?.scope?.statement, languages: declaration?.languages }),
    ...(fingerprint.attested ? { attested: fingerprint.attested } : {}),
  };
  if (judgments.length) {
    compact.judgments = judgments;
  } else if (Array.isArray(content.catalog)) {
    if (overview?.highest_question) compact.highest_question = overview.highest_question;
    compact.catalog = content.catalog.map(({ judgment_id, focus, lifecycle }) => ({
      judgment_id, focus: focus ?? null, ...(lifecycle ? { lifecycle } : {}),
    }));
  }
  if (sections.length) compact.sections = sections;
  if (relatedJudgments.length) compact.related_judgments = relatedJudgments;

  const semanticFields = {
    declarations,
    relationships: content.relationships,
    reasons: values('reason'),
    materials: values('material'),
    examples: values('example'),
    sources: values('source'),
  };
  Object.assign(compact, prune(semanticFields));
  if (localRestrictions.length) compact.local_restrictions = localRestrictions;
  const sourceUses = values('source_use');
  if (sourceUses.length) compact.source_uses = sourceUses;
  const dependencies = values('dependency');
  if (dependencies.length) compact.dependencies = dependencies;
  if (content.deferred_summary) compact.deferred_summary = content.deferred_summary;
  if (overview?.deferred_counts) compact.deferred_counts = overview.deferred_counts;
  if (content.missing?.length) compact.missing = content.missing;

  if (maxBytes !== undefined) {
    const requiredBytes = utf8.encode(JSON.stringify(compact)).length;
    if (requiredBytes > maxBytes) {
      throw Object.assign(new RangeError('Compact read exceeds maxBytes'), { code: 'READ_BUDGET_INSUFFICIENT', requiredBytes });
    }
  }
  return compact;
}

module.exports = { compactReadResult, COMPACT_READ_CONTRACT };
