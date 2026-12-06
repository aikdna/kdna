'use strict';

const { MODEL_VIEW_CONTRACT } = require('./model-view.js');
const {
  extractReadingSections,
  extractTrustSummary,
  extractAssetOrientationFields,
  getCatalogOrientation,
  normalizeDeferredDisplayName,
  uint,
} = require('./util.js');

const COMPACT_READ_CONTRACT = 'kdna.read.compact/1.2.0';
const BUDGET_STRATEGIES = Object.freeze(['reject', 'degrade']);
const KIND_TO_ROLE = Object.freeze({
  asset: 'asset_declaration',
  contract: 'result_contract',
  component: 'method_component',
  unit: 'method_unit',
  plan: 'method_plan',
  plan_node: 'method_instance',
  policy: 'conditional_policy',
  branch_entry: 'branch',
});
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyText = value => typeof value === 'string' && value.length > 0;
const isAssetRestriction = row => row.owner?.kind === 'asset' && row.activation?.kind !== 'exception';
const utf8 = new TextEncoder();
const byteLen = value => utf8.encode(JSON.stringify(value)).length;

function deepCopy(value) {
  if (Array.isArray(value)) return value.map(deepCopy);
  if (isObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = deepCopy(item);
    }
    return out;
  }
  return value;
}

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

function mapJudgmentNode(node, includeHandles) {
  const body = { ...node.value };
  delete body.result_contract;
  delete body.method_interpretation;
  delete body.id;
  delete body.focus;
  if (body.result?.value?.kind === 'text' && body.result.value.value === body.core_expression?.statement) {
    delete body.result;
  }
  const id = node.value.id ?? node.target?.id;
  return {
    id,
    focus: node.value.focus ?? null,
    ...(typeof node.state === 'string' ? { state: node.state } : {}),
    ...(includeHandles && typeof node.handle_id === 'string' ? { handle_id: node.handle_id } : {}),
    body: prune(body) ?? {},
  };
}

function collectEmbeddedRestrictionKeys(judgments, assetExceptions) {
  const embedded = new Set();
  for (const j of judgments) {
    for (const b of j.body?.boundaries?.value ?? []) {
      if (isNonEmptyText(b?.id)) embedded.add('boundary:' + b.id);
    }
    for (const m of j.body?.misuse?.value ?? []) {
      if (isNonEmptyText(m?.id)) embedded.add('misuse:' + m.id);
    }
    for (const e of j.body?.exceptions?.value ?? []) {
      if (isNonEmptyText(e?.id)) embedded.add('exception:' + e.id);
      if (e?.effect?.kind === 'replace_limit' && isNonEmptyText(e.effect.replacement?.id)) {
        embedded.add('boundary:' + e.effect.replacement.id);
      }
    }
  }
  for (const e of assetExceptions ?? []) {
    if (isNonEmptyText(e?.id)) embedded.add('exception:' + e.id);
    if (e?.effect?.kind === 'replace_limit' && isNonEmptyText(e.effect.replacement?.id)) {
      embedded.add('boundary:' + e.effect.replacement.id);
    }
  }
  return embedded;
}

function collectReferencedConditionIds(judgments, assetExceptions) {
  const ids = new Set();
  const addRef = ref => {
    const id = typeof ref === 'string' ? ref : ref?.id;
    if (isNonEmptyText(id)) ids.add(id);
  };
  for (const j of judgments) {
    for (const e of j.body?.exceptions?.value ?? []) addRef(e?.when);
    for (const q of j.body?.core_expression?.qualification_refs ?? []) {
      if (q?.kind === 'condition') addRef(q.id);
    }
    for (const c of j.body?.formation_rule?.condition_refs ?? []) addRef(c);
    for (const entry of j.body?.formation_rule?.policy?.entries ?? []) addRef(entry?.when);
  }
  for (const e of assetExceptions ?? []) addRef(e?.when);
  return ids;
}

function measureWithDiagnostic(obj, diagBase) {
  obj.truncation_diagnostic = { ...diagBase, actual_bytes: 0 };
  let bytes = byteLen(obj);
  for (let i = 0; i < 4; i++) {
    obj.truncation_diagnostic.actual_bytes = bytes;
    const next = byteLen(obj);
    if (next === bytes) break;
    bytes = next;
  }
  return bytes;
}

function applyBudget(compact, maxBytes, budgetStrategy, targetKind) {
  if (maxBytes === undefined) return compact;
  const initialBytes = byteLen(compact);
  if (initialBytes <= maxBytes) return compact;
  if (budgetStrategy === 'reject') {
    throw Object.assign(new RangeError('Compact read exceeds maxBytes'), {
      code: 'READ_BUDGET_INSUFFICIENT',
      requiredBytes: initialBytes,
    });
  }

  // RFC-0005 safety-first degradation: drop lowest-priority background material
  // first and never drop Tier-0 safety constraints (selected core, boundaries,
  // conditional exceptions + conditions, misuse, value_order/role, conflict/qualify brakes).
  const degraded = deepCopy(compact);
  const tiersApplied = [];
  const omitted = [];
  const makeDiag = () => ({
    code: 'READ_COMPACT_DEGRADED',
    policy: 'rfc-0005-safety-first',
    budget_bytes: maxBytes,
    untruncated_bytes: initialBytes,
    tiers_applied: [...tiersApplied],
    omitted: deepCopy(omitted),
    safety_floor_preserved: true,
  });
  const checkFits = () => measureWithDiagnostic(degraded, makeDiag()) <= maxBytes;

  // Tier 5: auxiliary orientation, handles, sections, source citations
  {
    const removed = [];
    for (const key of ['deferred_summary', 'sections', 'sources', 'source_uses']) {
      if (degraded[key] !== undefined) {
        delete degraded[key];
        removed.push(key);
      }
    }
    if (degraded.asset?.summary !== undefined) { delete degraded.asset.summary; removed.push('asset.summary'); }
    if (degraded.asset?.created_at !== undefined) { delete degraded.asset.created_at; removed.push('asset.created_at'); }
    if (degraded.asset?.updated_at !== undefined) { delete degraded.asset.updated_at; removed.push('asset.updated_at'); }
    if (degraded.asset?.history?.statement !== undefined) {
      delete degraded.asset.history.statement;
      removed.push('asset.history.statement');
    }
    if (removed.length) {
      tiersApplied.push('tier5_auxiliary');
      omitted.push({ tier: 5, fields: removed });
      if (checkFits()) return degraded;
    }
  }

  // Tier 4: examples (unless explicitly expanded as target) & background materials
  {
    const removed = [];
    if (degraded.examples !== undefined && targetKind !== 'example') {
      delete degraded.examples;
      removed.push('examples');
    }
    if (Array.isArray(degraded.materials) && targetKind !== 'material') {
      const qualMatIds = new Set(
        (degraded.judgments ?? []).flatMap(j =>
          (j.body?.core_expression?.qualification_refs ?? [])
            .filter(q => q?.kind === 'material' && isNonEmptyText(q.id))
            .map(q => q.id)
        )
      );
      const kept = degraded.materials.filter(m => qualMatIds.has(m?.id));
      if (kept.length < degraded.materials.length) {
        if (kept.length) degraded.materials = kept;
        else delete degraded.materials;
        removed.push('materials');
      }
    }
    if (removed.length) {
      tiersApplied.push('tier4_examples_and_background_materials');
      omitted.push({ tier: 4, fields: removed });
      if (checkFits()) return degraded;
    }
  }

  // Tier 3: selected judgment prose reasons & verbose method components (retain method term)
  {
    const removed = [];
    if (degraded.reasons !== undefined && targetKind !== 'reason') {
      delete degraded.reasons;
      removed.push('reasons');
    }
    let trimmedMethods = 0;
    for (const j of degraded.judgments ?? []) {
      if (isObject(j.body?.method) && (j.body.method.components || j.body.method.bindings || j.body.method.units || j.body.method.plan)) {
        j.body.method = j.body.method.method !== undefined ? { method: j.body.method.method } : undefined;
        if (j.body.method === undefined) delete j.body.method;
        trimmedMethods++;
      }
    }
    if (trimmedMethods) removed.push('judgments[].body.method.components');
    if (removed.length) {
      tiersApplied.push('tier3_reasons_and_method_components');
      omitted.push({ tier: 3, fields: removed });
      if (checkFits()) return degraded;
    }
  }

  // Tier 2: support-only related_judgments and non-brake relationships (retain ALL conflict & qualify brakes!)
  {
    const removed = [];
    const brakeIds = new Set();
    for (const rel of degraded.relationships ?? []) {
      const term = rel?.kind?.term;
      if (term === 'conflict' || term === 'qualify') {
        for (const participant of rel.participants ?? []) {
          if (isNonEmptyText(participant?.judgment_ref)) brakeIds.add(participant.judgment_ref);
        }
      }
    }
    if (Array.isArray(degraded.related_judgments)) {
      const before = degraded.related_judgments.length;
      const kept = degraded.related_judgments.filter(rj => brakeIds.has(rj.id));
      if (kept.length < before) {
        if (kept.length) degraded.related_judgments = kept;
        else delete degraded.related_judgments;
        removed.push(`related_judgments:non_brake(${before - kept.length})`);
      }
    }
    if (Array.isArray(degraded.relationships)) {
      const before = degraded.relationships.length;
      const kept = degraded.relationships.filter(rel => ['conflict', 'qualify'].includes(rel?.kind?.term));
      if (kept.length < before) {
        if (kept.length) degraded.relationships = kept;
        else delete degraded.relationships;
        removed.push(`relationships:non_brake(${before - kept.length})`);
      }
    }
    if (removed.length) {
      tiersApplied.push('tier2_support_and_complement_peers');
      omitted.push({ tier: 2, fields: removed });
      if (checkFits()) return degraded;
    }
  }

  // Tier 1: worldview prose, highest_question, purpose, and peer scope/handles
  // (NEVER drop value_order, role, boundaries, exceptions, conditions, misuse, or conflict/qualify core!)
  {
    const removed = [];
    if (Array.isArray(degraded.declarations?.shared_declarations)) {
      const before = degraded.declarations.shared_declarations.length;
      const kept = degraded.declarations.shared_declarations.filter(sd => sd?.kind !== 'worldview');
      if (kept.length < before) {
        if (kept.length) degraded.declarations.shared_declarations = kept;
        else delete degraded.declarations.shared_declarations;
        removed.push('declarations.shared_declarations:worldview');
      }
    }
    if (degraded.declarations?.highest_question !== undefined) {
      delete degraded.declarations.highest_question;
      removed.push('declarations.highest_question');
    }
    if (degraded.asset?.purpose !== undefined) {
      delete degraded.asset.purpose;
      removed.push('asset.purpose');
    }
    for (const rj of degraded.related_judgments ?? []) {
      if (rj.body?.scope !== undefined) { delete rj.body.scope; removed.push(`related:${rj.id}.scope`); }
      if (rj.handle_id !== undefined) { delete rj.handle_id; removed.push(`related:${rj.id}.handle_id`); }
    }
    if (removed.length) {
      tiersApplied.push('tier1_worldview_and_peer_scope');
      omitted.push({ tier: 1, fields: removed });
      if (checkFits()) return degraded;
    }
  }

  // Tier-0 safety floor still exceeds maxBytes -> fail closed rather than drop safety brakes.
  let floorBytes = measureWithDiagnostic(degraded, makeDiag());
  // Converge floorBytes to a fixed point where budget_bytes === floorBytes so a
  // caller retrying with { maxBytes: err.floorBytes, budgetStrategy: 'degrade' }
  // always succeeds even when floorBytes has more digits than the rejected maxBytes.
  const floorProbe = deepCopy(degraded);
  for (let i = 0; i < 4; i++) {
    const next = measureWithDiagnostic(floorProbe, { ...makeDiag(), budget_bytes: floorBytes });
    if (next === floorBytes) break;
    floorBytes = next;
  }
  throw Object.assign(new RangeError('Compact read safety floor exceeds maxBytes'), {
    code: 'READ_BUDGET_INSUFFICIENT',
    requiredBytes: initialBytes,
    floorBytes,
    truncation_diagnostic: degraded.truncation_diagnostic,
  });
}

function buildTargetCompact(view, byRole, target, { includeHandles, trust, declaration, overview }) {
  const rows = role => [...(byRole.get(role)?.values() ?? [])];
  const values = (role, include = () => true) => rows(role).filter(include).map(row => row.value);
  const { fingerprint } = view;
  const role = KIND_TO_ROLE[target.kind] ?? target.kind;
  const match = byRole.get(role)?.get(target.id)
    ?? rows(role).find(row => row.target?.kind === target.kind && row.target?.id === target.id)
    ?? null;

  const compact = {
    compact: COMPACT_READ_CONTRACT,
    view_contract: view.view_contract,
    view: view.view,
    status: view.status,
    request_id: fingerprint.request_id,
    snapshot_id: fingerprint.snapshot_id,
    asset: prune({
      ...fingerprint.asset,
      asset_uid: declaration?.asset_uid,
      title: overview?.display_name ?? overview?.title ?? declaration?.title,
    }),
    ...(trust ? { trust } : {}),
    ...(fingerprint.attested ? { attested: fingerprint.attested } : {}),
    expanded_target: { kind: target.kind, id: target.id },
  };

  if (!match) {
    compact.missing = [{ target: { kind: target.kind, id: target.id }, reason: 'not_in_view' }];
    return compact;
  }

  const allSourceUses = values('source_use');
  const allSources = values('source');
  const allMaterials = values('material');

  if (target.kind === 'example') {
    const ex = match.value;
    const resultIds = new Set((ex.results ?? []).map(r => r?.id).filter(isNonEmptyText));
    const matIds = new Set((ex.material_refs ?? []).map(m => (typeof m === 'string' ? m : m?.id)).filter(isNonEmptyText));
    const materials = allMaterials.filter(m => matIds.has(m.id));
    const sourceUses = allSourceUses.filter(su =>
      (su.target_kind === 'example' && su.target_ref === ex.id) ||
      (su.target_kind === 'example_result' && resultIds.has(su.target_ref)) ||
      (su.target_kind === 'material' && matIds.has(su.target_ref))
    );
    const sourceIds = new Set([
      ...(ex.source_refs ?? []).map(s => (typeof s === 'string' ? s : s?.id)).filter(isNonEmptyText),
      ...sourceUses.map(su => su.source_ref).filter(isNonEmptyText),
      ...materials.flatMap(m => m.source_refs ?? []).filter(isNonEmptyText),
    ]);
    const sources = allSources.filter(s => sourceIds.has(s.id));
    Object.assign(compact, prune({ examples: [ex], materials, sources, source_uses: sourceUses }));
    return compact;
  }

  if (target.kind === 'revision') {
    Object.assign(compact, prune({ revisions: [match.value] }));
    return compact;
  }

  if (target.kind === 'material') {
    const mat = match.value;
    const sourceUses = allSourceUses.filter(su => su.target_kind === 'material' && su.target_ref === mat.id);
    const sourceIds = new Set([
      ...(mat.source_refs ?? []).filter(isNonEmptyText),
      ...sourceUses.map(su => su.source_ref).filter(isNonEmptyText),
    ]);
    const sources = allSources.filter(s => sourceIds.has(s.id));
    Object.assign(compact, prune({ materials: [mat], sources, source_uses: sourceUses }));
    return compact;
  }

  if (target.kind === 'shared_declaration') {
    const sd = match.value;
    const sourceUses = allSourceUses.filter(su => su.target_kind === 'shared_declaration' && su.target_ref === sd.id);
    const sourceIds = new Set(sourceUses.map(su => su.source_ref).filter(isNonEmptyText));
    const sources = allSources.filter(s => sourceIds.has(s.id));
    Object.assign(compact, prune({ declarations: { shared_declarations: [sd] }, sources, source_uses: sourceUses }));
    return compact;
  }

  if (target.kind === 'judgment') {
    const mapped = mapJudgmentNode(match, includeHandles);
    const jid = mapped.id;
    const reasons = values('reason').filter(r => r.judgment_ref === jid);
    const reasonIds = new Set(reasons.map(r => r.id));
    const compIds = new Set((mapped.body?.method?.components ?? []).map(c => c?.id).filter(isNonEmptyText));
    const matIds = new Set([
      ...(mapped.body?.material_refs ?? []).filter(isNonEmptyText),
      ...(mapped.body?.content_uses ?? []).filter(u => u?.target?.kind === 'material').map(u => u.target.id),
      ...(mapped.body?.core_expression?.qualification_refs ?? []).filter(q => q?.kind === 'material').map(q => q.id),
      ...(mapped.body?.method?.components ?? []).flatMap(c => [
        ...(c?.material_refs ?? []).map(m => (typeof m === 'string' ? m : m?.id)),
        ...(c?.content_ref?.kind === 'material' ? [c.content_ref.id] : []),
      ]).filter(isNonEmptyText),
    ]);
    const materials = allMaterials.filter(m => matIds.has(m.id));
    const condIds = collectReferencedConditionIds([mapped], []);
    const conditions = values('condition').filter(c => condIds.has(c.id));
    const embedded = collectEmbeddedRestrictionKeys([mapped], []);
    const localRestrictions = ['boundary', 'exception', 'misuse'].flatMap(rRole =>
      rows(rRole)
        .filter(row => (row.owner_judgment_id === jid || row.owner?.id === jid) && !embedded.has(`${rRole}:${row.value?.id}`))
        .map(({ owner, value, activation }) => ({ role: rRole, owner, value, activation }))
    );
    const sourceUses = allSourceUses.filter(su =>
      (su.target_kind === 'judgment' && su.target_ref === jid) ||
      (su.target_kind === 'reason' && reasonIds.has(su.target_ref)) ||
      ((su.target_kind === 'component' || su.target_kind === 'method_component') && compIds.has(su.target_ref)) ||
      (su.target_kind === 'material' && matIds.has(su.target_ref))
    );
    const sourceIds = new Set([
      ...sourceUses.map(su => su.source_ref).filter(isNonEmptyText),
      ...materials.flatMap(m => m.source_refs ?? []).filter(isNonEmptyText),
    ]);
    const sources = allSources.filter(s => sourceIds.has(s.id));
    compact.judgments = [mapped];
    Object.assign(compact, prune({
      ...(conditions.length ? { declarations: { conditions } } : {}),
      reasons,
      materials,
      sources,
      source_uses: sourceUses,
    }));
    if (localRestrictions.length) compact.local_restrictions = localRestrictions;
    return compact;
  }

  compact.expanded_item = prune({
    role: match.role,
    owner: match.owner,
    value: match.value,
    activation: match.activation,
  });
  return compact;
}

function compactReadResult(view, options = {}) {
  const {
    maxBytes,
    budgetStrategy = 'reject',
    includeHandles = true,
    target,
    envelope,
    orientation,
  } = options ?? {};

  if (maxBytes !== undefined && !uint(maxBytes)) throw new TypeError('maxBytes must be a non-negative safe integer');
  if (!BUDGET_STRATEGIES.includes(budgetStrategy)) throw new TypeError("budgetStrategy must be 'reject' or 'degrade'");
  if (typeof includeHandles !== 'boolean') throw new TypeError('includeHandles must be a boolean');
  if (target !== undefined && (!isObject(target) || !isNonEmptyText(target.kind) || !isNonEmptyText(target.id))) {
    throw new TypeError('target must be an object with non-empty string kind and id');
  }
  if (view?.view_contract !== MODEL_VIEW_CONTRACT || view.view !== 'body' ||
      !['ready', 'catalog_only'].includes(view.status) || !isObject(view.content)) return view;

  const { content, fingerprint } = view;
  const byRole = new Map();
  for (const row of [...(content.declarations ?? []), ...(content.closure ?? [])]) {
    if (!isObject(row?.value)) continue;
    let entries = byRole.get(row.role);
    if (!entries) byRole.set(row.role, entries = new Map());
    const id = row.value.id ?? row.target?.id ?? row.id;
    if (!entries.has(id)) entries.set(id, row);
  }
  const rows = role => [...(byRole.get(role)?.values() ?? [])];
  const values = (role, include = () => true) => rows(role).filter(include).map(row => row.value);
  const declaration = rows('asset_declaration')[0]?.value ?? (isObject(orientation) ? (orientation.role === 'asset_declaration' ? orientation.value : orientation) : undefined);
  const overview = content.catalog_overview;
  const trust = fingerprint.trust ?? extractTrustSummary(envelope?.envelope ?? envelope) ?? undefined;

  if (target !== undefined) {
    const focused = buildTargetCompact(view, byRole, target, { includeHandles, trust, declaration, overview });
    return applyBudget(focused, maxBytes, budgetStrategy, target.kind);
  }

  const selection = content.selected;
  const selectedIds = selection?.judgment_ids ?? (selection?.judgment_id ? [selection.judgment_id] : []);
  const selectedSet = new Set(selectedIds);
  const isExactSelection = selectedIds.length > 0;

  const judgmentsById = new Map(rows('judgment').map(node => {
    const mapped = mapJudgmentNode(node, includeHandles);
    return [mapped.id, mapped];
  }));
  const judgments = isExactSelection ? selectedIds.map(id => judgmentsById.get(id)).filter(Boolean) : [...judgmentsById.values()];
  const relatedJudgments = isExactSelection ? [...judgmentsById.values()].filter(row => !selectedSet.has(row.id)) : [];

  const declarations = { ...declaration?.declarations };
  if (declarations.boundaries?.state === 'provided' && declarations.boundaries.value === undefined) delete declarations.boundaries;
  const assetBoundaries = values('boundary', isAssetRestriction);
  const assetMisuse = values('misuse', isAssetRestriction);
  const assetExceptions = values('exception', isAssetRestriction);
  if (assetBoundaries.length) declarations.boundaries = { state: 'provided', value: assetBoundaries };
  if (assetMisuse.length) declarations.misuse = { state: 'provided', value: assetMisuse };
  declarations.conditions = values('condition');
  declarations.exceptions = assetExceptions;
  declarations.shared_declarations = values('shared_declaration');

  // Deduplicate local_restrictions against restrictions already embedded inside
  // judgments[].body, related_judgments[].body, and declarations.exceptions
  // (including nested replace_limit replacements). Standalone or unembedded
  // non-asset restriction nodes remain preserved with their owner & activation.
  const embedded = collectEmbeddedRestrictionKeys([...judgments, ...relatedJudgments], assetExceptions);
  const localRestrictions = ['boundary', 'exception', 'misuse'].flatMap(role =>
    rows(role)
      .filter(row => !isAssetRestriction(row) && !embedded.has(`${role}:${row.value?.id}`))
      .map(({ owner, value, activation }) => ({ role, owner, value, activation }))
  );

  let reasons = values('reason');
  let materials = values('material');
  let relationships = Array.isArray(content.relationships) ? content.relationships : [];
  let sourceUses = values('source_use');
  let sources = values('source');
  const examples = values('example');
  const revisions = values('revision');

  if (isExactSelection) {
    const selectedReasonRefIds = new Set(
      judgments.flatMap(j => [
        ...(j.body?.reason_refs ?? []),
        ...(j.body?.method?.components ?? [])
          .filter(c => c?.content_ref?.kind === 'reason')
          .map(c => c.content_ref.id),
      ]).filter(isNonEmptyText)
    );
    reasons = reasons.filter(r => selectedSet.has(r.judgment_ref) || selectedReasonRefIds.has(r.id));

    const keptJudgmentIds = new Set([...selectedSet, ...relatedJudgments.map(r => r.id)]);
    relationships = relationships.filter(rel => {
      const participants = (rel?.participants ?? []).map(p => p?.judgment_ref).filter(isNonEmptyText);
      if (participants.some(id => selectedSet.has(id))) return true;
      const term = rel?.kind?.term;
      return (term === 'conflict' || term === 'qualify') && participants.length > 0 && participants.every(id => keptJudgmentIds.has(id));
    });

    const neededMatIds = new Set(
      judgments.flatMap(j => [
        ...(j.body?.material_refs ?? []),
        ...(j.body?.content_uses ?? []).filter(u => u?.target?.kind === 'material').map(u => u.target.id),
        ...(j.body?.core_expression?.qualification_refs ?? []).filter(q => q?.kind === 'material').map(q => q.id),
        ...(j.body?.method?.components ?? []).flatMap(c => [
          ...(c?.material_refs ?? []).map(m => (typeof m === 'string' ? m : m?.id)),
          ...(c?.content_ref?.kind === 'material' ? [c.content_ref.id] : []),
        ]),
      ]).filter(isNonEmptyText)
    );
    for (const ex of examples) {
      for (const m of ex.material_refs ?? []) {
        const id = typeof m === 'string' ? m : m?.id;
        if (isNonEmptyText(id)) neededMatIds.add(id);
      }
    }
    materials = materials.filter(m =>
      neededMatIds.has(m.id) ||
      (m.applies_to?.kind === 'asset' && ['foundation', 'premise'].includes(m.kind))
    );

    const keptReasonIds = new Set(reasons.map(r => r.id));
    const keptMatIds = new Set(materials.map(m => m.id));
    const keptCompIds = new Set(judgments.flatMap(j => (j.body?.method?.components ?? []).map(c => c?.id)).filter(isNonEmptyText));
    const keptSdIds = new Set((declarations.shared_declarations ?? []).map(s => s?.id).filter(isNonEmptyText));
    const keptExIds = new Set(examples.map(e => e?.id).filter(isNonEmptyText));
    const keptExResultIds = new Set(examples.flatMap(e => (e.results ?? []).map(r => r?.id)).filter(isNonEmptyText));
    sourceUses = sourceUses.filter(su => {
      const k = su?.target_kind, r = su?.target_ref;
      if (k === 'judgment') return selectedSet.has(r);
      if (k === 'reason') return keptReasonIds.has(r);
      if (k === 'material') return keptMatIds.has(r);
      if (k === 'component' || k === 'method_component') return keptCompIds.has(r);
      if (k === 'shared_declaration') return keptSdIds.has(r);
      if (k === 'example') return keptExIds.has(r);
      if (k === 'example_result') return keptExResultIds.has(r);
      return true;
    });

    const neededSourceIds = new Set([
      ...sourceUses.map(su => su?.source_ref).filter(isNonEmptyText),
      ...materials.flatMap(m => m.source_refs ?? []).filter(isNonEmptyText),
      ...examples.flatMap(e => (e.source_refs ?? []).map(s => (typeof s === 'string' ? s : s?.id))).filter(isNonEmptyText),
    ]);
    sources = sources.filter(s => neededSourceIds.has(s.id));
  }

  const allSections = (overview?.sections ?? extractReadingSections(declaration?.extensions) ?? []).map((row, index) => ({
    id: row.id ?? `section:${index + 1}`,
    number: row.number ?? String(index + 1),
    title: row.title,
    range: row.range ?? null,
    judgment_ids: row.judgment_ids,
  }));
  const sections = isExactSelection
    ? allSections
        .filter(sec => Array.isArray(sec.judgment_ids) && sec.judgment_ids.some(id => selectedSet.has(id)))
        .map(({ id, number, title, range }) => ({ id, number, title, range }))
    : allSections;

  const sideOrientation = {
    ...(getCatalogOrientation(view) ?? getCatalogOrientation(view?.content) ?? getCatalogOrientation(envelope?.content) ?? {}),
    ...(isObject(orientation) ? orientation : {}),
  };
  const oriented = extractAssetOrientationFields({
    assetDecl: declaration,
    shared_declarations: rows('shared_declaration'),
    revisions: revisions.length ? revisions : (Array.isArray(sideOrientation.revisions) ? sideOrientation.revisions : undefined),
  });
  const revCount = overview?.deferred_counts?.revisions
    ?? content.deferred_summary?.counts_by_kind?.revision
    ?? oriented.history?.revision_count
    ?? sideOrientation.history?.revision_count;
  const historyBase = oriented.history
    ?? (isObject(overview?.history) ? { ...overview.history } : undefined)
    ?? (isObject(sideOrientation.history) ? { ...sideOrientation.history } : undefined);
  const history = historyBase
    ? { ...historyBase, ...(typeof revCount === 'number' && revCount > 0 ? { revision_count: revCount } : {}) }
    : (typeof revCount === 'number' && revCount > 0 ? { revision_count: revCount } : undefined);

  const asset = prune({
    ...fingerprint.asset,
    asset_uid: oriented.asset_uid ?? overview?.asset_uid ?? sideOrientation.asset_uid,
    title: overview?.display_name ?? overview?.title ?? declaration?.title ?? sideOrientation.title,
    summary: oriented.summary ?? overview?.summary ?? sideOrientation.summary,
    purpose: oriented.purpose ?? overview?.purpose ?? sideOrientation.purpose,
    scope: oriented.scope ?? overview?.scope ?? sideOrientation.scope,
    languages: oriented.languages ?? overview?.languages ?? sideOrientation.languages,
    creator: oriented.creator ?? overview?.creator ?? sideOrientation.creator,
    license: oriented.license ?? overview?.license ?? sideOrientation.license,
    created_at: oriented.created_at ?? overview?.created_at ?? sideOrientation.created_at,
    updated_at: oriented.updated_at ?? overview?.updated_at ?? sideOrientation.updated_at,
    history,
  });

  const compact = {
    compact: COMPACT_READ_CONTRACT,
    view_contract: view.view_contract,
    view: view.view,
    status: view.status,
    request_id: fingerprint.request_id,
    snapshot_id: fingerprint.snapshot_id,
    asset,
    ...(trust ? { trust } : {}),
    ...(fingerprint.attested ? { attested: fingerprint.attested } : {}),
  };

  if (judgments.length) {
    compact.judgments = judgments;
  } else if (Array.isArray(content.catalog)) {
    if (overview?.highest_question) compact.highest_question = overview.highest_question;
    const valueOrder = overview?.value_order ?? oriented.value_order ?? sideOrientation.value_order;
    if (Array.isArray(valueOrder) && valueOrder.length) compact.value_order = valueOrder;
    compact.catalog = content.catalog.map(({ judgment_id, focus, lifecycle }) => ({
      judgment_id, focus: focus ?? null, ...(lifecycle ? { lifecycle } : {}),
    }));
  }
  if (sections.length) compact.sections = sections;
  if (relatedJudgments.length) compact.related_judgments = relatedJudgments;

  const semanticFields = {
    declarations,
    relationships,
    reasons,
    materials,
    examples,
    revisions,
    sources,
  };
  Object.assign(compact, prune(semanticFields));
  if (localRestrictions.length) compact.local_restrictions = localRestrictions;
  if (sourceUses.length) compact.source_uses = sourceUses;
  const dependencies = values('dependency');
  if (dependencies.length) compact.dependencies = dependencies;
  if (content.deferred_summary) {
    compact.deferred_summary = {
      ...content.deferred_summary,
      items: (content.deferred_summary.items ?? []).map(item => {
        const clean = {
          ...item,
          display_name: normalizeDeferredDisplayName(item.kind, item.id, item.display_name),
        };
        if (!includeHandles) delete clean.handle_id;
        return clean;
      }),
    };
  }
  if (overview?.deferred_counts) compact.deferred_counts = overview.deferred_counts;
  if (content.missing?.length) compact.missing = content.missing;

  return applyBudget(compact, maxBytes, budgetStrategy, null);
}

module.exports = { compactReadResult, COMPACT_READ_CONTRACT };
