'use strict';

const { MODEL_VIEW_CONTRACT } = require('./model-view.js');
const {
  CATALOG_WHEN_MAX_UNITS,
  CATALOG_WHEN_CJK_WEIGHT,
  catalogWhenTotalWeight,
  extractReadingSections,
  extractTrustSummary,
  extractAssetOrientationFields,
  extractAssetOverviewMetadata,
  extractCatalogRoutingHints,
  getCatalogOrientation,
  getCatalogRoutingHints,
  getAssetOverviewMetadata,
  getSelectedExamples,
  jcs,
  normalizeDeferredDisplayName,
  uint,
} = require('./util.js');

const COMPACT_READ_CONTRACT = 'kdna.read.compact/1.2.0';
const OVERVIEW_READ_CONTRACT = 'kdna.read.overview/1.0.0';
const MULTI_CATALOG_CONTRACT = 'kdna.read.multi-catalog/1';
const COMPACT_SOURCE_IDENTITY_MAX_BYTES = 120;
const REALITY_FIRST_PREAMBLE = 'Reality > File: verified live facts (primary sources, current state, and direct observations) take precedence over stale factual premises in this file; note any stale premise explicitly while keeping human priorities, boundaries, and conflict brakes intact.';
const MULTI_ASSET_SAFETY_GATE = 'Before returning selected_ids: [] across bound assets, scan every asset\'s catalog[] and catalog_routing_summary.asset_boundaries for safety, boundary, refusal, stop, or circuit-breaker entries; route any triggered safety entry by (asset_id, judgment_id) — plus artifact_digest when multiple bound assets share the same asset_id — instead of returning [].';
const CATALOG_ROUTING_GUIDANCE = Object.freeze({
  abstain_safety_gate: 'Before returning selected_ids: [], scan catalog[] for safety, boundary, refusal, stop, or circuit-breaker entries; route any triggered safety entry instead of returning [].',
  zero_selection_states: Object.freeze(['out_of_domain', 'asset_metadata_only']),
});
const VOLATILE_TAIL_KEYS = Object.freeze(['request_id', 'snapshot_id', 'snapshot_ids']);
const MULTI_CATALOG_ORDERS = Object.freeze(['preserve', 'deterministic']);
const CATALOG_ASSET_BOUNDARIES_MAX_ITEMS = 3;
const CATALOG_ASSET_BOUNDARIES_MAX_BYTES = 360;
const BUDGET_STRATEGIES = Object.freeze(['reject', 'degrade']);
const CORE_REL_DEFAULTS = Object.freeze({
  conflict: Object.freeze({ direction: 'undirected', operator: 'conflicts_with', effect: 'preserves_disagreement' }),
  qualify: Object.freeze({ direction: 'directed', operator: 'qualifies', effect: 'limits_interpretation' }),
  support: Object.freeze({ direction: 'directed', operator: 'supports', effect: 'offers_support' }),
  complement: Object.freeze({ direction: 'directed', operator: 'complements', effect: 'adds_perspective' }),
});
const relKindTerm = rel => (typeof rel?.kind === 'string' ? rel.kind : rel?.kind?.term);
const participantRoleTerm = p => (typeof p?.role === 'string' ? p.role : p?.role?.term);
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

function collectReferencedConditionIds(judgments, assetExceptions, localRestrictions = []) {
  const ids = new Set();
  const addRef = ref => {
    const id = typeof ref === 'string' ? ref : ref?.id;
    if (isNonEmptyText(id)) ids.add(id);
  };
  for (const j of judgments) {
    if (j?.deferred === true) continue;
    for (const e of j.body?.exceptions?.value ?? []) addRef(e?.when);
    for (const q of j.body?.core_expression?.qualification_refs ?? []) {
      if (q?.kind === 'condition') addRef(q.id);
    }
    for (const c of j.body?.formation_rule?.condition_refs ?? []) addRef(c);
    for (const entry of j.body?.formation_rule?.policy?.entries ?? []) addRef(entry?.when);
  }
  for (const e of assetExceptions ?? []) addRef(e?.when);
  for (const lr of localRestrictions ?? []) {
    if (lr?.role === 'exception') addRef(lr?.value?.when);
  }
  return ids;
}

function computeLoadedJudgmentIds(judgments, relatedJudgments) {
  const seen = new Set();
  const ids = [];
  for (const list of [judgments, relatedJudgments]) {
    for (const item of list ?? []) {
      if (item?.deferred === true) continue;
      const id = item?.id;
      if (isNonEmptyText(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids;
}

function finalizeTruncationFields(obj, omittedSet, hint) {
  const omitted = [...omittedSet].filter(isNonEmptyText).sort();
  obj.truncated = omitted.length > 0;
  obj.omitted_fields = omitted;
  if (obj.truncated) {
    obj.full_read_hint = hint;
  } else {
    delete obj.full_read_hint;
  }
  return obj;
}

function normalizeOmittedFieldName(field) {
  if (!isNonEmptyText(field)) return null;
  if (field === 'declarations.shared_declarations:worldview') return 'worldview';
  if (field === 'declarations.highest_question') return 'highest_question';
  if (field === 'judgments[].body.method.components') return 'method_components';
  if (field.startsWith('related_judgments:non_brake')) return 'support_peers';
  if (field.startsWith('relationships:non_brake')) return 'relationships';
  if (field.startsWith('related:') && field.endsWith('.scope')) return 'peer_scope';
  if (field.startsWith('related:') && field.endsWith('.handle_id')) return 'peer_handles';
  if (field.endsWith('[].auxiliary')) return field.slice(0, -12);
  if (field.startsWith('catalog[].')) return 'catalog';
  if (field.startsWith('conflicts[].')) return 'conflicts';
  return field;
}

function markDegradedOmissions(degraded, removedFields, initialBytes, fallbackHint) {
  const set = new Set(Array.isArray(degraded.omitted_fields) ? degraded.omitted_fields : []);
  for (const f of removedFields ?? []) {
    const clean = normalizeOmittedFieldName(f);
    if (clean) set.add(clean);
  }
  degraded.truncated = true;
  degraded.omitted_fields = [...set].sort();
  if (!isNonEmptyText(degraded.full_read_hint)) {
    degraded.full_read_hint = fallbackHint ?? `Increase --budget (requires ${initialBytes} bytes) to retrieve omitted fields without degradation.`;
  }
}

function collapseRegisteredTerm(value) {
  if (!isObject(value)) return value;
  if (!isNonEmptyText(value.term)) return deepCopy(value);
  const keys = Object.keys(value);
  const isPureRegistered = keys.every(k =>
    k === 'term' ||
    (k === 'kind' && value[k] === 'registered') ||
    (k === 'vocabulary' && value[k] === 'core')
  );
  return isPureRegistered ? value.term : deepCopy(value);
}

function compactRelationship(rel) {
  if (!isObject(rel)) return rel;
  const out = {};
  const collapsedKind = collapseRegisteredTerm(rel.kind);
  const defaults = typeof collapsedKind === 'string' ? CORE_REL_DEFAULTS[collapsedKind] : null;
  for (const [key, val] of Object.entries(rel)) {
    if (val === undefined || val === null) continue;
    if (key === 'kind') {
      out.kind = typeof collapsedKind === 'string' ? { term: collapsedKind } : collapsedKind;
    } else if (key === 'participants' && Array.isArray(val)) {
      out.participants = val.map(p => {
        if (!isObject(p)) return p;
        const pOut = {};
        for (const [pk, pv] of Object.entries(p)) {
          if (pv === undefined || pv === null) continue;
          pOut[pk] = pk === 'role' ? collapseRegisteredTerm(pv) : deepCopy(pv);
        }
        return pOut;
      });
    } else if (key === 'operator' || key === 'effect') {
      const collapsed = collapseRegisteredTerm(val);
      if (defaults && typeof collapsed === 'string' && collapsed === defaults[key]) continue;
      out[key] = collapsed;
    } else if (key === 'direction') {
      if (defaults && val === defaults.direction) continue;
      out.direction = val;
    } else {
      out[key] = deepCopy(val);
    }
  }
  return out;
}

function buildConflictWarning(peer, allRelationships) {
  const peerId = peer?.id;
  if (!isNonEmptyText(peerId)) return undefined;
  const counterparties = [];
  const seenCp = new Set();
  let summary = null;
  for (const rel of allRelationships ?? []) {
    if (relKindTerm(rel) !== 'conflict') continue;
    const refs = (rel.participants ?? []).map(p => p?.judgment_ref).filter(isNonEmptyText);
    if (!refs.includes(peerId)) continue;
    for (const ref of refs) {
      if (ref !== peerId && !seenCp.has(ref)) {
        seenCp.add(ref);
        counterparties.push(ref);
      }
    }
    if (!summary && isNonEmptyText(rel.statement)) {
      summary = rel.statement.replace(/\s+/g, ' ').trim();
    }
  }
  if (!counterparties.length) return undefined;
  if (!summary && isNonEmptyText(peer.focus)) {
    summary = peer.focus.replace(/\s+/g, ' ').trim();
  }
  if (summary && summary.length > 160) {
    summary = summary.slice(0, 159).trimEnd() + '…';
  }
  return summary
    ? `Conflicts with ${counterparties.join(', ')}: ${summary}`
    : `Conflicts with ${counterparties.join(', ')}`;
}

function slimRelatedJudgment(judgment, { assetCreatorId } = {}) {
  const base = slimJudgmentSafetyBoilerplate(judgment, { assetCreatorId, isPeer: true });
  const srcBody = isObject(base.body) ? base.body : {};
  const slimBody = {};
  if (srcBody.core_expression !== undefined) slimBody.core_expression = srcBody.core_expression;
  if (srcBody.boundaries !== undefined) slimBody.boundaries = srcBody.boundaries;
  if (srcBody.exceptions !== undefined) slimBody.exceptions = srcBody.exceptions;
  if (srcBody.misuse !== undefined) slimBody.misuse = srcBody.misuse;
  if (srcBody.markers !== undefined) slimBody.markers = srcBody.markers;
  const out = {
    id: base.id,
    focus: base.focus ?? null,
    ...(typeof base.state === 'string' ? { state: base.state } : {}),
    ...(isNonEmptyText(base.handle_id) ? { handle_id: base.handle_id } : {}),
    body: slimBody,
  };
  return out;
}

function pinVolatileKeysToTail(obj) {
  if (!isObject(obj)) return obj;
  for (const key of VOLATILE_TAIL_KEYS) {
    if (Object.hasOwn(obj, key)) {
      const value = obj[key];
      delete obj[key];
      obj[key] = value;
    }
  }
  return obj;
}

const STRIPPED_VOLATILE_KEYS = new Set([
  'request_id',
  'snapshot_id',
  'snapshot_ids',
  'precedence_notice',
  'decision_id',
  'operation_id',
  'host_epoch',
  'handle_id',
]);

function stripVolatileDeep(value, extracted) {
  if (Array.isArray(value)) {
    return value.map(item => stripVolatileDeep(item, extracted));
  }
  if (!isObject(value)) return value;
  if (!extracted.requestId && isNonEmptyText(value.request_id)) extracted.requestId = value.request_id;
  if (!extracted.snapshotId && isNonEmptyText(value.snapshot_id)) extracted.snapshotId = value.snapshot_id;
  const cleaned = {};
  for (const [k, v] of Object.entries(value)) {
    if (STRIPPED_VOLATILE_KEYS.has(k)) continue;
    cleaned[k] = stripVolatileDeep(v, extracted);
  }
  return cleaned;
}

function stripVolatileKeysFromAssetEntry(entry) {
  if (!isObject(entry)) return { cleaned: entry, requestId: null, snapshotId: null };
  const extracted = { requestId: null, snapshotId: null };
  const cleaned = stripVolatileDeep(entry, extracted);
  return { cleaned, requestId: extracted.requestId, snapshotId: extracted.snapshotId };
}

function measureWithDiagnostic(obj, diagBase) {
  obj.truncation_diagnostic = { ...diagBase, actual_bytes: 0 };
  pinVolatileKeysToTail(obj);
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
  let degraded = deepCopy(compact);
  const tiersApplied = [];
  const omitted = [];
  let bestDiagBytes = Infinity;
  const makeDiag = () => ({
    code: 'READ_COMPACT_DEGRADED',
    policy: 'rfc-0005-safety-first',
    budget_bytes: maxBytes,
    untruncated_bytes: initialBytes,
    tiers_applied: [...tiersApplied],
    omitted: deepCopy(omitted),
    safety_floor_preserved: true,
  });
  const runTier = (tierNum, tierName, mutate) => {
    const snapDegraded = deepCopy(degraded);
    const snapTiersLen = tiersApplied.length;
    const snapOmittedLen = omitted.length;
    const removed = mutate(degraded);
    if (!removed || !removed.length) return null;
    tiersApplied.push(tierName);
    omitted.push({ tier: tierNum, fields: removed });
    markDegradedOmissions(degraded, removed, initialBytes);
    const curBytes = measureWithDiagnostic(degraded, makeDiag());
    if (curBytes <= maxBytes) return degraded;
    // Enforce strict monotonic byte reduction once diagnostic overhead is present:
    // never keep a tier whose diagnostic entry costs more bytes than the field it removed.
    if (snapTiersLen > 0 && curBytes >= bestDiagBytes) {
      degraded = snapDegraded;
      tiersApplied.length = snapTiersLen;
      omitted.length = snapOmittedLen;
      return null;
    }
    bestDiagBytes = Math.min(bestDiagBytes, curBytes);
    return null;
  };

  // Tier 5: auxiliary orientation, handles, sections, source citations
  const t5 = runTier(5, 'tier5_auxiliary', target => {
    const removed = [];
    for (const key of ['deferred_summary', 'sections', 'sources', 'source_uses']) {
      if (target[key] !== undefined) {
        delete target[key];
        removed.push(key);
      }
    }
    if (target.asset?.summary !== undefined) { delete target.asset.summary; removed.push('asset.summary'); }
    if (target.asset?.created_at !== undefined) { delete target.asset.created_at; removed.push('asset.created_at'); }
    if (target.asset?.updated_at !== undefined) { delete target.asset.updated_at; removed.push('asset.updated_at'); }
    if (target.asset?.history?.statement !== undefined) {
      delete target.asset.history.statement;
      removed.push('asset.history.statement');
    }
    if (target.catalog_routing_summary?.asset_boundaries !== undefined) {
      delete target.catalog_routing_summary.asset_boundaries;
      removed.push('catalog_routing_summary.asset_boundaries');
    }
    return removed;
  });
  if (t5) return t5;

  // Tier 4: examples (unless explicitly expanded as target) & background materials
  const t4 = runTier(4, 'tier4_examples_and_background_materials', target => {
    const removed = [];
    if (target.examples !== undefined && targetKind !== 'example') {
      delete target.examples;
      removed.push('examples');
    }
    if (Array.isArray(target.materials) && targetKind !== 'material') {
      const qualMatIds = new Set(
        (target.judgments ?? []).flatMap(j =>
          (j.body?.core_expression?.qualification_refs ?? [])
            .filter(q => q?.kind === 'material' && isNonEmptyText(q.id))
            .map(q => q.id)
        )
      );
      const kept = target.materials.filter(m => qualMatIds.has(m?.id));
      if (kept.length < target.materials.length) {
        if (kept.length) target.materials = kept;
        else delete target.materials;
        removed.push('materials');
      }
    }
    return removed;
  });
  if (t4) return t4;

  // Tier 3: selected judgment prose reasons & verbose method components (retain method term)
  const t3 = runTier(3, 'tier3_reasons_and_method_components', target => {
    const removed = [];
    if (target.reasons !== undefined && targetKind !== 'reason') {
      delete target.reasons;
      removed.push('reasons');
    }
    let trimmedMethods = 0;
    for (const j of target.judgments ?? []) {
      if (isObject(j.body?.method) && (j.body.method.components || j.body.method.bindings || j.body.method.units || j.body.method.plan)) {
        j.body.method = j.body.method.method !== undefined ? { method: j.body.method.method } : undefined;
        if (j.body.method === undefined) delete j.body.method;
        trimmedMethods++;
      }
    }
    if (trimmedMethods) removed.push('judgments[].body.method.components');
    return removed;
  });
  if (t3) return t3;

  // Tier 2: support-only related_judgments and non-brake relationships (retain ALL conflict & qualify brakes!)
  const t2 = runTier(2, 'tier2_support_and_complement_peers', target => {
    const removed = [];
    const brakeIds = new Set();
    for (const rel of target.relationships ?? []) {
      const term = relKindTerm(rel);
      if (term === 'conflict' || term === 'qualify') {
        for (const participant of rel.participants ?? []) {
          if (isNonEmptyText(participant?.judgment_ref)) brakeIds.add(participant.judgment_ref);
        }
      }
    }
    if (Array.isArray(target.related_judgments)) {
      const before = target.related_judgments.length;
      const kept = target.related_judgments.filter(rj => brakeIds.has(rj.id));
      if (kept.length < before) {
        if (kept.length) target.related_judgments = kept;
        else delete target.related_judgments;
        if (Array.isArray(target.loaded_judgment_ids)) {
          target.loaded_judgment_ids = computeLoadedJudgmentIds(target.judgments, target.related_judgments);
        }
        removed.push(`related_judgments:non_brake(${before - kept.length})`);
      }
    }
    if (Array.isArray(target.relationships)) {
      const before = target.relationships.length;
      const kept = target.relationships.filter(rel => ['conflict', 'qualify'].includes(relKindTerm(rel)));
      if (kept.length < before) {
        if (kept.length) target.relationships = kept;
        else delete target.relationships;
        removed.push(`relationships:non_brake(${before - kept.length})`);
      }
    }
    return removed;
  });
  if (t2) return t2;

  // Tier 1: worldview prose, highest_question, purpose, and peer scope/handles
  // (NEVER drop value_order, role, boundaries, exceptions, conditions, misuse, or conflict/qualify core!)
  const t1 = runTier(1, 'tier1_worldview_and_peer_scope', target => {
    const removed = [];
    if (Array.isArray(target.declarations?.shared_declarations)) {
      const before = target.declarations.shared_declarations.length;
      const kept = target.declarations.shared_declarations.filter(sd => sd?.kind !== 'worldview');
      if (kept.length < before) {
        if (kept.length) target.declarations.shared_declarations = kept;
        else delete target.declarations.shared_declarations;
        removed.push('declarations.shared_declarations:worldview');
      }
    }
    if (target.declarations?.highest_question !== undefined) {
      delete target.declarations.highest_question;
      removed.push('declarations.highest_question');
    }
    if (target.asset?.purpose !== undefined) {
      delete target.asset.purpose;
      removed.push('asset.purpose');
    }
    for (const rj of target.related_judgments ?? []) {
      if (rj.body?.scope !== undefined) { delete rj.body.scope; removed.push(`related:${rj.id}.scope`); }
      if (rj.handle_id !== undefined) { delete rj.handle_id; removed.push(`related:${rj.id}.handle_id`); }
    }
    return removed;
  });
  if (t1) return t1;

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
    precedence_notice: REALITY_FIRST_PREAMBLE,
    compact: COMPACT_READ_CONTRACT,
    view_contract: view.view_contract,
    view: view.view,
    status: view.status,
    asset: prune({
      ...fingerprint.asset,
      asset_uid: declaration?.asset_uid,
      title: overview?.display_name ?? overview?.title ?? declaration?.title,
    }),
    ...(trust ? { trust } : {}),
    ...(fingerprint.attested ? { attested: fingerprint.attested } : {}),
    expanded_target: { kind: target.kind, id: target.id },
  };

  const targetOmitted = new Set();
  const hasOtherJudgments = rows('judgment').some(n => !(target.kind === 'judgment' && (n.value?.id ?? n.target?.id) === target.id));
  if (hasOtherJudgments) targetOmitted.add('judgments');
  if (view.content?.relationships?.length) targetOmitted.add('relationships');
  const finishTarget = obj => {
    finalizeTruncationFields(
      obj,
      targetOmitted,
      'Omit --expand-target or use --view full to read the complete expanded envelope.',
    );
    obj.request_id = fingerprint.request_id;
    obj.snapshot_id = fingerprint.snapshot_id;
    return obj;
  };

  if (!match) {
    compact.missing = [{ target: { kind: target.kind, id: target.id }, reason: 'not_in_view' }];
    return finishTarget(compact);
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
    return finishTarget(compact);
  }

  if (target.kind === 'revision') {
    Object.assign(compact, prune({ revisions: [match.value] }));
    return finishTarget(compact);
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
    return finishTarget(compact);
  }

  if (target.kind === 'shared_declaration') {
    const sd = match.value;
    const sourceUses = allSourceUses.filter(su => su.target_kind === 'shared_declaration' && su.target_ref === sd.id);
    const sourceIds = new Set(sourceUses.map(su => su.source_ref).filter(isNonEmptyText));
    const sources = allSources.filter(s => sourceIds.has(s.id));
    Object.assign(compact, prune({ declarations: { shared_declarations: [sd] }, sources, source_uses: sourceUses }));
    return finishTarget(compact);
  }

  if (target.kind === 'source') {
    Object.assign(compact, prune({ sources: [match.value] }));
    return finishTarget(compact);
  }

  if (target.kind === 'reason') {
    const reason = match.value;
    const sourceUses = allSourceUses.filter(su => su.target_kind === 'reason' && su.target_ref === reason.id);
    const sourceIds = new Set(sourceUses.map(su => su.source_ref).filter(isNonEmptyText));
    const sources = allSources.filter(s => sourceIds.has(s.id));
    Object.assign(compact, prune({ reasons: [reason], sources, source_uses: sourceUses }));
    return finishTarget(compact);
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
    compact.loaded_judgment_ids = [mapped.id];
    Object.assign(compact, prune({
      ...(conditions.length ? { declarations: { conditions } } : {}),
      reasons,
      materials,
      sources,
      source_uses: sourceUses,
    }));
    if (localRestrictions.length) compact.local_restrictions = localRestrictions;
    return finishTarget(compact);
  }

  compact.expanded_item = prune({
    role: match.role,
    owner: match.owner,
    value: match.value,
    activation: match.activation,
  });
  return finishTarget(compact);
}

function computeMandatoryBrakeHops(selectedIds, judgmentsById, relationships, dependencies) {
  const adj = new Map();
  const undirected = new Map();
  const addDir = (from, to) => {
    if (!isNonEmptyText(from) || !isNonEmptyText(to) || from === to) return;
    if (!adj.has(from)) adj.set(from, new Set());
    adj.get(from).add(to);
  };
  const addUndir = (a, b) => {
    if (!isNonEmptyText(a) || !isNonEmptyText(b) || a === b) return;
    if (!undirected.has(a)) undirected.set(a, new Set());
    if (!undirected.has(b)) undirected.set(b, new Set());
    undirected.get(a).add(b);
    undirected.get(b).add(a);
  };

  for (const rel of relationships ?? []) {
    const kind = relKindTerm(rel);
    const participants = Array.isArray(rel?.participants) ? rel.participants : [];
    if (participants.length !== 2) continue;
    const p0 = participants[0]?.judgment_ref;
    const p1 = participants[1]?.judgment_ref;
    addUndir(p0, p1);
    const byRole = new Map(participants.map((p) => [participantRoleTerm(p), p?.judgment_ref]));
    if (kind === 'conflict') {
      addDir(p0, p1);
      addDir(p1, p0);
    } else if (kind === 'qualify') {
      const qualified = byRole.get('qualified');
      const qualifier = byRole.get('qualifier');
      if (qualified && qualifier) addDir(qualified, qualifier);
    } else if (kind === 'support') {
      const claim = byRole.get('claim');
      const supporter = byRole.get('supporter');
      if (claim && supporter) addDir(claim, supporter);
    }
  }

  for (const [jid, jRow] of judgmentsById.entries()) {
    for (const rep of jRow?.body?.lifecycle?.superseded_by ?? []) {
      const repId = typeof rep === 'string' ? rep : (rep?.judgment_id ?? rep?.id);
      if (isNonEmptyText(repId) && judgmentsById.has(repId)) {
        addDir(jid, repId);
        addUndir(jid, repId);
      }
    }
  }

  for (const dep of dependencies ?? []) {
    if (dep?.required !== false && dep?.producer?.kind === 'judgment_result') {
      addDir(dep.consumer_judgment_ref, dep.producer.judgment_ref);
      addUndir(dep.consumer_judgment_ref, dep.producer.judgment_ref);
    }
  }

  const hops = new Map();
  const queue = [];
  for (const id of selectedIds) {
    if (isNonEmptyText(id) && !hops.has(id)) {
      hops.set(id, 0);
      queue.push(id);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift();
    const nextHop = hops.get(cur) + 1;
    for (const next of adj.get(cur) ?? []) {
      if (!hops.has(next)) {
        hops.set(next, nextHop);
        queue.push(next);
      }
    }
  }

  // Fallback undirected BFS for any closure peer whose intermediate directed relation was omitted
  const missing = [...judgmentsById.keys()].some((id) => !hops.has(id));
  if (missing) {
    const uQueue = [...hops.keys()];
    while (uQueue.length > 0) {
      const cur = uQueue.shift();
      const nextHop = hops.get(cur) + 1;
      for (const next of undirected.get(cur) ?? []) {
        if (!hops.has(next)) {
          hops.set(next, nextHop);
          uQueue.push(next);
        }
      }
    }
  }

  return hops;
}

function resolveJudgmentHandleMap(content, rawEnv) {
  const map = new Map();
  const indexPool = [
    ...(Array.isArray(rawEnv?.content?.asset_index) ? rawEnv.content.asset_index : []),
    ...(Array.isArray(content?.asset_index) ? content.asset_index : []),
  ];
  for (const row of indexPool) {
    if (row?.target?.kind === 'judgment' && isNonEmptyText(row?.target?.id) && isNonEmptyText(row?.handle_id)) {
      if (!map.has(row.target.id)) map.set(row.target.id, row.handle_id);
    }
  }
  const handlePool = [
    ...(Array.isArray(rawEnv?.content?.expansion_handles) ? rawEnv.content.expansion_handles : []),
    ...(Array.isArray(content?.expansion_handles) ? content.expansion_handles : []),
  ];
  for (const h of handlePool) {
    if (h?.target?.kind === 'judgment' && isNonEmptyText(h?.target?.id) && isNonEmptyText(h?.handle_id)) {
      if (!map.has(h.target.id)) map.set(h.target.id, h.handle_id);
    }
  }
  for (const item of content?.deferred_summary?.items ?? []) {
    if (item?.kind === 'judgment' && isNonEmptyText(item?.id) && isNonEmptyText(item?.handle_id)) {
      if (!map.has(item.id)) map.set(item.id, item.handle_id);
    }
  }
  return map;
}

function resolveTargetHandleMap(content, rawEnv) {
  const map = new Map();
  const add = (kind, id, handleId) => {
    if (!isNonEmptyText(kind) || !isNonEmptyText(id) || !isNonEmptyText(handleId)) return;
    const key = `${kind}:${id}`;
    if (!map.has(key)) map.set(key, handleId);
  };
  const indexPool = [
    ...(Array.isArray(rawEnv?.content?.asset_index) ? rawEnv.content.asset_index : []),
    ...(Array.isArray(content?.asset_index) ? content.asset_index : []),
  ];
  for (const row of indexPool) add(row?.target?.kind, row?.target?.id, row?.handle_id);
  const handlePool = [
    ...(Array.isArray(rawEnv?.content?.expansion_handles) ? rawEnv.content.expansion_handles : []),
    ...(Array.isArray(content?.expansion_handles) ? content.expansion_handles : []),
  ];
  for (const h of handlePool) add(h?.target?.kind, h?.target?.id, h?.handle_id);
  for (const item of content?.deferred_summary?.items ?? []) add(item?.kind, item?.id, item?.handle_id);
  return map;
}

function isRedundantAppliesTo(appliesTo, { ownerJudgmentId, isAssetLevel }) {
  if (!isObject(appliesTo)) return false;
  if (isAssetLevel) return appliesTo.kind === 'asset' && Object.keys(appliesTo).length === 1;
  return (
    isNonEmptyText(ownerJudgmentId) &&
    appliesTo.kind === 'judgments' &&
    Array.isArray(appliesTo.judgment_refs) &&
    appliesTo.judgment_refs.length === 1 &&
    appliesTo.judgment_refs[0] === ownerJudgmentId
  );
}

function slimBoundaryEntry(entry, ctx) {
  if (!isObject(entry)) return entry;
  const out = deepCopy(entry);
  if (isRedundantAppliesTo(out.applies_to, ctx)) delete out.applies_to;
  if (isNonEmptyText(ctx.assetCreatorId) && out.declared_by === ctx.assetCreatorId) delete out.declared_by;
  if (Array.isArray(out.exception_refs) && out.exception_refs.length === 0) delete out.exception_refs;
  return out;
}

function slimExceptionEntry(entry, ctx) {
  if (!isObject(entry)) return entry;
  const out = deepCopy(entry);
  if (isRedundantAppliesTo(out.applies_to, ctx)) delete out.applies_to;
  if (out.effect?.kind === 'replace_limit' && isObject(out.effect.replacement)) {
    out.effect.replacement = slimBoundaryEntry(out.effect.replacement, ctx);
  }
  return out;
}

function slimJudgmentSafetyBoilerplate(judgment, { assetCreatorId, isPeer = false } = {}) {
  if (!isObject(judgment?.body)) return judgment;
  const ctx = { ownerJudgmentId: judgment.id, isAssetLevel: false, assetCreatorId };
  const body = deepCopy(judgment.body);
  if (Array.isArray(body.boundaries?.value)) {
    body.boundaries.value = body.boundaries.value.map(b => slimBoundaryEntry(b, ctx));
  }
  if (Array.isArray(body.exceptions?.value)) {
    body.exceptions.value = body.exceptions.value.map(e => slimExceptionEntry(e, ctx));
  }
  if (isPeer && isObject(body.core_expression)) {
    if (body.core_expression.kind === 'authored') delete body.core_expression.kind;
    if (Array.isArray(body.core_expression.qualification_refs) && body.core_expression.qualification_refs.length === 0) {
      delete body.core_expression.qualification_refs;
    }
  }
  return { ...judgment, body };
}

function collectQualifierMaterialIds(judgments) {
  const ids = new Set();
  for (const j of judgments ?? []) {
    for (const q of j?.body?.core_expression?.qualification_refs ?? []) {
      if (q?.kind === 'material' && isNonEmptyText(q.id)) ids.add(q.id);
    }
  }
  return ids;
}

function toDeferredStub(targetKind, item, { handleMap, includeHandles, kindField } = {}) {
  const stub = { id: item.id };
  const emittedKind = kindField !== undefined ? kindField : item.kind;
  if (isNonEmptyText(emittedKind)) stub.kind = emittedKind;
  if (isNonEmptyText(item.name)) stub.name = item.name;
  if (isNonEmptyText(item.version)) stub.version = item.version;
  if (isNonEmptyText(item.uri)) stub.uri = item.uri;
  stub.deferred = true;
  if (includeHandles && handleMap) {
    const handleId = handleMap.get(`${targetKind}:${item.id}`);
    if (isNonEmptyText(handleId)) stub.handle_id = handleId;
  }
  return stub;
}

function summarizeCatalogAssetBoundaries(overviewMeta, declaration, assetBoundaries) {
  const candidates = [];
  const push = item => {
    const raw = isNonEmptyText(item) ? item : (isNonEmptyText(item?.statement) ? item.statement : null);
    if (!raw) return;
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean) candidates.push(clean);
  };
  for (const b of overviewMeta?.boundaries ?? []) push(b);
  for (const b of assetBoundaries ?? []) push(b);
  if (declaration?.declarations?.boundaries?.state === 'provided' && Array.isArray(declaration.declarations.boundaries.value)) {
    for (const b of declaration.declarations.boundaries.value) push(b);
  }
  if (!candidates.length) return undefined;
  const out = [];
  const seen = new Set();
  let usedBytes = 0;
  for (const text of candidates) {
    if (out.length >= CATALOG_ASSET_BOUNDARIES_MAX_ITEMS) break;
    if (seen.has(text)) continue;
    seen.add(text);
    const remaining = CATALOG_ASSET_BOUNDARIES_MAX_BYTES - usedBytes;
    if (remaining < 24) break;
    let entry = text;
    if (utf8.encode(entry).length > remaining) {
      const budget = Math.max(12, remaining - 3);
      let clipped = '';
      for (const ch of [...entry]) {
        if (utf8.encode(clipped + ch).length > budget) break;
        clipped += ch;
      }
      entry = clipped.trimEnd();
      if (!entry) break;
      entry += '…';
    }
    const len = utf8.encode(entry).length;
    if (usedBytes + len > CATALOG_ASSET_BOUNDARIES_MAX_BYTES) break;
    out.push(entry);
    usedBytes += len;
  }
  return out.length ? out : undefined;
}

function buildCatalogProjection(rawCatalog, routingHints, { includeCatalogHints = true, hasSections = false, includeCatalogSection = false, assetBoundaries = undefined } = {}) {
  const hasHints = includeCatalogHints && isObject(routingHints) && Object.keys(routingHints).length > 0;
  let boundedCount = 0;
  let conflictCount = 0;
  let qualifyCount = 0;
  let exceptionCount = 0;
  if (hasHints) {
    for (const row of rawCatalog) {
      const h = routingHints[row?.judgment_id];
      if (!h) continue;
      if (h.has_boundary) boundedCount++;
      if (h.has_conflict) conflictCount++;
      if (h.has_qualify) qualifyCount++;
      if (h.has_exception) exceptionCount++;
    }
  }
  const allHaveBoundary = hasHints && rawCatalog.length > 0 && boundedCount === rawCatalog.length;
  const catalog = rawCatalog.map(({ judgment_id, focus, lifecycle }) => {
    const out = {
      judgment_id,
      focus: focus ?? null,
      ...(lifecycle ? { lifecycle } : {}),
    };
    if (hasHints) {
      const h = routingHints[judgment_id];
      if (h) {
        if (isNonEmptyText(h.when)) out.when = h.when;
        if (isNonEmptyText(h.section) && (includeCatalogSection || !hasSections)) out.section = h.section;
        if (h.has_conflict) out.has_conflict = true;
        if (h.has_qualify) out.has_qualify = true;
        if (h.has_boundary && !allHaveBoundary) out.has_boundary = true;
        if (h.has_exception) out.has_exception = true;
      }
    }
    return out;
  });
  const summary = hasHints
    ? {
        cue_source: 'scope',
        when_cjk_char_weight: CATALOG_WHEN_CJK_WEIGHT,
        ...(allHaveBoundary ? { all_have_boundary: true } : {}),
        counts: {
          judgments: rawCatalog.length,
          conflict: conflictCount,
          qualify: qualifyCount,
          boundary: boundedCount,
          exception: exceptionCount,
        },
        routing_guidance: {
          abstain_safety_gate: CATALOG_ROUTING_GUIDANCE.abstain_safety_gate,
          zero_selection_states: [...CATALOG_ROUTING_GUIDANCE.zero_selection_states],
        },
        ...(Array.isArray(assetBoundaries) && assetBoundaries.length ? { asset_boundaries: [...assetBoundaries] } : {}),
      }
    : null;
  return { catalog, summary };
}

function resolveCatalogRoutingHints(view, envelope, overviewMeta) {
  const fromWeak =
    getCatalogRoutingHints(view) ??
    getCatalogRoutingHints(view?.content) ??
    getCatalogRoutingHints(envelope?.content);
  if (fromWeak) return fromWeak;
  const rawNodes = [
    ...(Array.isArray(view?.content?.declarations) ? view.content.declarations : []),
    ...(Array.isArray(view?.content?.closure) ? view.content.closure : []),
  ];
  const hasJudgmentNodes = rawNodes.some(n => n?.role === 'judgment');
  if (hasJudgmentNodes) {
    const extracted = extractCatalogRoutingHints({
      ir: {
        nodes: rawNodes,
        relationships: Array.isArray(view?.content?.relationships) ? view.content.relationships : [],
        catalog: Array.isArray(view?.content?.catalog) ? view.content.catalog : [],
      },
      sections: overviewMeta?.sections ?? view?.content?.catalog_overview?.sections,
    });
    if (Object.keys(extracted).length) return extracted;
  }
  if (view?.ir) {
    const extracted = extractCatalogRoutingHints({ ir: view.ir, catalog: view.content?.catalog ?? view.ir.catalog });
    if (Object.keys(extracted).length) return extracted;
  }
  return null;
}

function compactReadResult(view, options = {}) {
  const {
    maxBytes,
    budgetStrategy = 'reject',
    includeHandles = true,
    includeCatalogHints = true,
    includeCatalogSection = false,
    includeExamples = false,
    maxInlineBrakeHops,
    target,
    envelope,
    orientation,
  } = options ?? {};

  if (maxBytes !== undefined && !uint(maxBytes)) throw new TypeError('maxBytes must be a non-negative safe integer');
  if (!BUDGET_STRATEGIES.includes(budgetStrategy)) throw new TypeError("budgetStrategy must be 'reject' or 'degrade'");
  if (typeof includeHandles !== 'boolean') throw new TypeError('includeHandles must be a boolean');
  if (typeof includeCatalogHints !== 'boolean') throw new TypeError('includeCatalogHints must be a boolean');
  if (typeof includeCatalogSection !== 'boolean') throw new TypeError('includeCatalogSection must be a boolean');
  if (typeof includeExamples !== 'boolean') throw new TypeError('includeExamples must be a boolean');
  if (maxInlineBrakeHops !== undefined && (!Number.isSafeInteger(maxInlineBrakeHops) || maxInlineBrakeHops < 1)) {
    throw new TypeError('maxInlineBrakeHops must be a positive safe integer');
  }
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
  let judgments = isExactSelection ? selectedIds.map(id => judgmentsById.get(id)).filter(Boolean) : [...judgmentsById.values()];
  const allRelatedJudgments = isExactSelection ? [...judgmentsById.values()].filter(row => !selectedSet.has(row.id)) : [];
  const allRelationships = Array.isArray(content.relationships) ? content.relationships : [];
  const allDependencies = values('dependency');
  const revisions = values('revision');
  const rawEnv = isObject(envelope?.envelope) ? envelope.envelope : (isObject(envelope) ? envelope : null);
  const targetHandleMap = includeHandles ? resolveTargetHandleMap(content, rawEnv) : null;
  const judgmentHandleMap = includeHandles ? resolveJudgmentHandleMap(content, rawEnv) : null;

  let relatedJudgments = allRelatedJudgments;
  const foldedTransitiveJudgments = [];
  const foldedSet = new Set();

  if (maxInlineBrakeHops !== undefined && isExactSelection && allRelatedJudgments.length > 0) {
    const hopsByJudgment = computeMandatoryBrakeHops(selectedIds, judgmentsById, allRelationships, allDependencies);
    relatedJudgments = [];
    for (const peer of allRelatedJudgments) {
      const hop = hopsByJudgment.get(peer.id) ?? 1;
      if (hop <= maxInlineBrakeHops) {
        relatedJudgments.push(peer);
      } else {
        foldedSet.add(peer.id);
        const handleId = includeHandles ? (peer.handle_id ?? judgmentHandleMap?.get(peer.id)) : undefined;
        const conflictWarning = buildConflictWarning(peer, allRelationships);
        foldedTransitiveJudgments.push({
          id: peer.id,
          focus: peer.focus ?? null,
          hop,
          ...(isNonEmptyText(handleId) ? { handle_id: handleId } : {}),
          ...(isNonEmptyText(conflictWarning) ? { conflict_warning: conflictWarning } : {}),
        });
      }
    }
  }

  const degradedSupportPeerIds = new Set();
  if (isExactSelection && relatedJudgments.length > 0) {
    const brakeOrDepIds = new Set();
    const supportPeerIds = new Set();
    for (const rel of allRelationships) {
      const term = relKindTerm(rel);
      const refs = (rel?.participants ?? []).map(p => p?.judgment_ref).filter(isNonEmptyText);
      if (term === 'conflict' || term === 'qualify') {
        for (const r of refs) brakeOrDepIds.add(r);
      } else if (term === 'support') {
        for (const r of refs) supportPeerIds.add(r);
      }
    }
    for (const dep of allDependencies) {
      if (dep?.required !== false && dep?.producer?.kind === 'judgment_result' && isNonEmptyText(dep.producer.judgment_ref)) {
        brakeOrDepIds.add(dep.producer.judgment_ref);
      }
    }
    for (const jRow of judgmentsById.values()) {
      for (const rep of jRow?.body?.lifecycle?.superseded_by ?? []) {
        const repId = typeof rep === 'string' ? rep : (rep?.judgment_id ?? rep?.id);
        if (isNonEmptyText(repId)) brakeOrDepIds.add(repId);
      }
    }
    relatedJudgments = relatedJudgments.map(peer => {
      if (supportPeerIds.has(peer.id) && !brakeOrDepIds.has(peer.id)) {
        degradedSupportPeerIds.add(peer.id);
        const handleId = includeHandles ? (peer.handle_id ?? judgmentHandleMap?.get(peer.id)) : undefined;
        return {
          id: peer.id,
          focus: peer.focus ?? null,
          ...(typeof peer.state === 'string' ? { state: peer.state } : {}),
          relation: 'support',
          deferred: true,
          ...(isNonEmptyText(handleId) ? { handle_id: handleId } : {}),
        };
      }
      return peer;
    });
  }

  const sideOrientation = {
    ...(getCatalogOrientation(view) ?? getCatalogOrientation(view?.content) ?? getCatalogOrientation(envelope?.content) ?? {}),
    ...(isObject(orientation) ? orientation : {}),
  };
  const oriented = extractAssetOrientationFields({
    assetDecl: declaration,
    shared_declarations: rows('shared_declaration'),
    revisions: revisions.length ? revisions : (Array.isArray(sideOrientation.revisions) ? sideOrientation.revisions : undefined),
  });
  const assetCreatorId = oriented.creator?.id ?? overview?.creator?.id ?? sideOrientation.creator?.id;

  const declarations = { ...declaration?.declarations };
  if (declarations.boundaries?.state === 'provided' && declarations.boundaries.value === undefined) delete declarations.boundaries;
  const assetBoundaries = values('boundary', isAssetRestriction);
  const assetMisuse = values('misuse', isAssetRestriction);
  const assetExceptions = values('exception', isAssetRestriction);
  if (assetBoundaries.length) {
    declarations.boundaries = {
      state: 'provided',
      value: isExactSelection
        ? assetBoundaries.map(b => slimBoundaryEntry(b, { isAssetLevel: true, assetCreatorId }))
        : assetBoundaries,
    };
  }
  if (assetMisuse.length) declarations.misuse = { state: 'provided', value: assetMisuse };
  declarations.exceptions = isExactSelection
    ? assetExceptions.map(e => slimExceptionEntry(e, { isAssetLevel: true, assetCreatorId }))
    : assetExceptions;
  let sharedDeclarations = values('shared_declaration');

  const inlineRelatedJudgments = relatedJudgments.filter(r => r?.deferred !== true);
  // Deduplicate local_restrictions against restrictions already embedded inside
  // judgments[].body, related_judgments[].body, and declarations.exceptions
  // (including nested replace_limit replacements). Standalone or unembedded
  // non-asset restriction nodes remain preserved with their owner & activation.
  const embedded = collectEmbeddedRestrictionKeys([...judgments, ...inlineRelatedJudgments], assetExceptions);
  const localRestrictions = ['boundary', 'exception', 'misuse'].flatMap(role =>
    rows(role)
      .filter(row =>
        !isAssetRestriction(row) &&
        !foldedSet.has(row.owner_judgment_id) &&
        !foldedSet.has(row.owner?.id) &&
        !degradedSupportPeerIds.has(row.owner_judgment_id) &&
        !degradedSupportPeerIds.has(row.owner?.id) &&
        !embedded.has(`${role}:${row.value?.id}`)
      )
      .map(({ owner, value, activation }) => ({ role, owner, value, activation }))
  );

  const allConditions = values('condition');
  if (isExactSelection) {
    const neededCondIds = collectReferencedConditionIds([...judgments, ...inlineRelatedJudgments], assetExceptions, localRestrictions);
    declarations.conditions = allConditions.filter(c => neededCondIds.has(c?.id));
  } else {
    declarations.conditions = allConditions;
  }

  let reasons = values('reason');
  let materials = values('material');
  let relationships = allRelationships;
  let sourceUses = values('source_use');
  let sources = values('source');
  let examples = values('example');
  const inlinedExampleIds = new Set();

  if (isExactSelection) {
    // Preserve Tier-0 safety wording while stripping redundant structural boilerplate
    // (self-referencing applies_to, default declared_by matching asset creator,
    // repeated identical subject objects, and empty optional arrays).
    const primarySubject = judgments[0]?.body?.subject;
    const primarySubjectJcs = isObject(primarySubject) ? jcs(primarySubject) : null;
    judgments = judgments.map((j, idx) => {
      const slimmed = slimJudgmentSafetyBoilerplate(j, { assetCreatorId, isPeer: false });
      if (idx > 0 && primarySubjectJcs && isObject(slimmed.body?.subject) && jcs(slimmed.body.subject) === primarySubjectJcs) {
        delete slimmed.body.subject;
      }
      return slimmed;
    });
    relatedJudgments = relatedJudgments.map(rj =>
      rj?.deferred === true ? rj : slimRelatedJudgment(rj, { assetCreatorId })
    );
    sharedDeclarations = sharedDeclarations.map(sd => {
      if (sd?.kind === 'worldview') {
        return toDeferredStub('shared_declaration', { id: sd.id, name: sd.name, kind: sd.kind }, { handleMap: targetHandleMap, includeHandles });
      }
      let copy = null;
      if (primarySubjectJcs && isObject(sd?.subject) && jcs(sd.subject) === primarySubjectJcs) {
        copy = deepCopy(sd);
        delete copy.subject;
      }
      if (isRedundantAppliesTo(sd?.applies_to, { isAssetLevel: true })) {
        copy = copy ?? deepCopy(sd);
        delete copy.applies_to;
      }
      return copy ?? sd;
    });

    if (includeExamples) {
      const collected = [];
      const seenEx = new Set();
      for (const row of rows('example')) {
        const ex = row.value;
        if (!isObject(ex) || !isNonEmptyText(ex.id) || seenEx.has(ex.id)) continue;
        const ownedBySel = (row.owner?.kind === 'judgment' && selectedSet.has(row.owner.id)) ||
          (isNonEmptyText(row.owner_judgment_id) && selectedSet.has(row.owner_judgment_id));
        const adoptedBySel = Array.isArray(ex.adopted_judgments) &&
          ex.adopted_judgments.some(a => selectedSet.has(a?.judgment_id ?? a?.judgment_ref));
        if (ownedBySel || adoptedBySel) {
          seenEx.add(ex.id);
          collected.push(ex);
        }
      }
      const sideExamples =
        getSelectedExamples(view) ??
        getSelectedExamples(view?.content) ??
        getSelectedExamples(rawEnv?.content) ??
        [];
      for (const ex of sideExamples) {
        if (!isObject(ex) || !isNonEmptyText(ex.id) || seenEx.has(ex.id)) continue;
        const adoptedBySel = Array.isArray(ex.adopted_judgments) &&
          ex.adopted_judgments.some(a => selectedSet.has(a?.judgment_id ?? a?.judgment_ref));
        // Side-channel entries were already pre-filtered to selectedIds (by owner or adopted_judgments)
        if (adoptedBySel || sideExamples.length > 0) {
          seenEx.add(ex.id);
          collected.push(deepCopy(ex));
        }
      }
      examples = collected;
      for (const ex of examples) inlinedExampleIds.add(ex.id);
    } else {
      examples = [];
    }

    const selectedReasonRefIds = new Set(
      judgments.flatMap(j => [
        ...(j.body?.reason_refs ?? []),
        ...(j.body?.method?.components ?? [])
          .filter(c => c?.content_ref?.kind === 'reason')
          .map(c => c.content_ref.id),
      ]).filter(isNonEmptyText)
    );
    reasons = reasons.filter(r => selectedSet.has(r.judgment_ref) || selectedReasonRefIds.has(r.id));

    const keptInlineIds = new Set([...selectedSet, ...relatedJudgments.filter(r => r?.deferred !== true).map(r => r.id)]);
    relationships = relationships
      .filter(rel => {
        const participants = (rel?.participants ?? []).map(p => p?.judgment_ref).filter(isNonEmptyText);
        if (participants.some(id => selectedSet.has(id))) return true;
        const term = relKindTerm(rel);
        return (term === 'conflict' || term === 'qualify') && participants.length > 0 && participants.every(id => keptInlineIds.has(id));
      })
      .map(compactRelationship);

    const qualMatIds = collectQualifierMaterialIds([...judgments, ...relatedJudgments.filter(r => r?.deferred !== true)]);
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
    materials = materials
      .filter(m =>
        qualMatIds.has(m.id) ||
        neededMatIds.has(m.id) ||
        (m.applies_to?.kind === 'asset' && ['foundation', 'premise'].includes(m.kind))
      )
      .map(m =>
        qualMatIds.has(m.id)
          ? m
          : toDeferredStub('material', m, { handleMap: targetHandleMap, includeHandles })
      );

    const keptReasonIds = new Set(reasons.map(r => r.id));
    const keptMatIds = new Set(materials.map(m => m.id));
    const keptCompIds = new Set(judgments.flatMap(j => (j.body?.method?.components ?? []).map(c => c?.id)).filter(isNonEmptyText));
    const keptSdIds = new Set(sharedDeclarations.map(s => s?.id).filter(isNonEmptyText));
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
    sources = sources
      .filter(s => neededSourceIds.has(s.id))
      .map(s => {
        if (typeof s?.identity === 'string' && utf8.encode(s.identity).length > COMPACT_SOURCE_IDENTITY_MAX_BYTES) {
          return toDeferredStub('source', s, { handleMap: targetHandleMap, includeHandles });
        }
        return s;
      });
  }
  declarations.shared_declarations = sharedDeclarations;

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

  const revCount = overview?.deferred_counts?.revisions
    ?? content.deferred_summary?.counts_by_kind?.revision
    ?? oriented.history?.revision_count
    ?? sideOrientation.history?.revision_count;
  const historyBase = oriented.history
    ?? (isObject(overview?.history) ? { ...overview.history } : undefined)
    ?? (isObject(sideOrientation.history) ? { ...sideOrientation.history } : undefined);
  const fullHistory = historyBase
    ? { ...historyBase, ...(typeof revCount === 'number' && revCount > 0 ? { revision_count: revCount } : {}) }
    : (typeof revCount === 'number' && revCount > 0 ? { revision_count: revCount } : undefined);
  const history = isExactSelection && fullHistory
    ? prune({
        coverage: fullHistory.coverage,
        revision_count: fullHistory.revision_count,
      })
    : fullHistory;

  const asset = prune({
    ...fingerprint.asset,
    asset_uid: oriented.asset_uid ?? overview?.asset_uid ?? sideOrientation.asset_uid,
    title: overview?.display_name ?? overview?.title ?? declaration?.title ?? sideOrientation.title,
    summary: oriented.summary ?? overview?.summary ?? sideOrientation.summary,
    ...(isExactSelection
      ? {}
      : {
          purpose: oriented.purpose ?? overview?.purpose ?? sideOrientation.purpose,
          scope: oriented.scope ?? overview?.scope ?? sideOrientation.scope,
          creator: oriented.creator ?? overview?.creator ?? sideOrientation.creator,
          license: oriented.license ?? overview?.license ?? sideOrientation.license,
          created_at: oriented.created_at ?? overview?.created_at ?? sideOrientation.created_at,
          updated_at: oriented.updated_at ?? overview?.updated_at ?? sideOrientation.updated_at,
        }),
    languages: oriented.languages ?? overview?.languages ?? sideOrientation.languages,
    history,
  });

  const compact = {
    precedence_notice: REALITY_FIRST_PREAMBLE,
    compact: COMPACT_READ_CONTRACT,
    view_contract: view.view_contract,
    view: view.view,
    status: view.status,
    asset,
    ...(trust ? { trust } : {}),
    ...(fingerprint.attested ? { attested: fingerprint.attested } : {}),
  };

  const isCatalogMode = !judgments.length && Array.isArray(content.catalog);
  if (judgments.length) {
    compact.judgments = judgments;
  } else if (Array.isArray(content.catalog)) {
    if (overview?.highest_question) compact.highest_question = overview.highest_question;
    const valueOrder = overview?.value_order ?? oriented.value_order ?? sideOrientation.value_order;
    if (Array.isArray(valueOrder) && valueOrder.length) compact.value_order = valueOrder;
    const routingHints = includeCatalogHints ? resolveCatalogRoutingHints(view, envelope, overview) : null;
    const overviewMeta =
      getAssetOverviewMetadata(view) ??
      getAssetOverviewMetadata(view?.content) ??
      getAssetOverviewMetadata(envelope?.content) ??
      null;
    const catalogAssetBoundaries = summarizeCatalogAssetBoundaries(overviewMeta, declaration, assetBoundaries);
    const projectedCatalog = buildCatalogProjection(content.catalog, routingHints, {
      includeCatalogHints,
      hasSections: sections.length > 0,
      includeCatalogSection,
      assetBoundaries: catalogAssetBoundaries,
    });
    compact.catalog = projectedCatalog.catalog;
    if (projectedCatalog.summary) compact.catalog_routing_summary = projectedCatalog.summary;
  }
  if (sections.length) compact.sections = sections;
  if (relatedJudgments.length) compact.related_judgments = relatedJudgments;
  if (foldedTransitiveJudgments.length) compact.folded_transitive_judgments = foldedTransitiveJudgments;
  const loadedJudgmentIds = computeLoadedJudgmentIds(judgments, relatedJudgments);
  if (loadedJudgmentIds.length) compact.loaded_judgment_ids = loadedJudgmentIds;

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

  let revisionsOmitted = 0;
  let peerExamplesOmitted = 0;
  if (content.deferred_summary) {
    const items = [];
    for (const item of content.deferred_summary.items ?? []) {
      if (isExactSelection && item?.kind === 'revision') {
        revisionsOmitted++;
        continue;
      }
      if (isExactSelection && item?.kind === 'example') {
        if (inlinedExampleIds.has(item.id)) continue;
        const hasOwner = isNonEmptyText(item.owner_judgment_id);
        const hasAdopted = Array.isArray(item.adopted_judgment_ids) && item.adopted_judgment_ids.length > 0;
        if (hasOwner || hasAdopted) {
          const matchesSelected = (hasOwner && selectedSet.has(item.owner_judgment_id)) ||
            (hasAdopted && item.adopted_judgment_ids.some(id => selectedSet.has(id)));
          if (!matchesSelected) {
            peerExamplesOmitted++;
            continue;
          }
        }
      }
      const normalizedName = normalizeDeferredDisplayName(item.kind, item.id, item.display_name);
      const clean = { ...item };
      if (isExactSelection && normalizedName === item.id) delete clean.display_name;
      else clean.display_name = normalizedName;
      if (!includeHandles) delete clean.handle_id;
      items.push(clean);
    }
    compact.deferred_summary = {
      ...content.deferred_summary,
      items,
      ...(revisionsOmitted > 0 ? { revisions_omitted: revisionsOmitted } : {}),
      ...(peerExamplesOmitted > 0 ? { peer_examples_omitted: peerExamplesOmitted } : {}),
    };
  }
  if (overview?.deferred_counts) compact.deferred_counts = overview.deferred_counts;
  if (content.missing?.length) compact.missing = content.missing;

  // C1 explicit truncation metadata (emitted BEFORE applyBudget measures bytes)
  const omittedFields = new Set();
  let fullReadHint = '';
  if (isCatalogMode) {
    if ((compact.catalog?.length ?? 0) > 0) omittedFields.add('judgments');
    if ((overview?.deferred_counts?.examples ?? content.deferred_summary?.counts_by_kind?.example ?? 0) > 0) {
      omittedFields.add('examples');
    }
    if ((overview?.deferred_counts?.revisions ?? content.deferred_summary?.counts_by_kind?.revision ?? 0) > 0) {
      omittedFields.add('revisions');
    }
    fullReadHint = 'Use --mode exact_selection --judgment-id <id> (add --include-examples for examples) or --mode whole_asset for full judgment bodies.';
  } else if (isExactSelection) {
    if (foldedTransitiveJudgments.length > 0) omittedFields.add('folded_transitive_judgments');
    if (degradedSupportPeerIds.size > 0) omittedFields.add('support_peers');
    if (sharedDeclarations.some(sd => sd?.deferred === true)) omittedFields.add('worldview');
    if (materials.some(m => m?.deferred === true)) omittedFields.add('materials');
    if (sources.some(s => s?.deferred === true)) omittedFields.add('sources');
    const remainingDeferredSelectedExamples = Array.isArray(compact.deferred_summary?.items)
      ? compact.deferred_summary.items.some(it => it?.kind === 'example')
      : (!includeExamples && (content.deferred_summary?.counts_by_kind?.example ?? 0) > inlinedExampleIds.size);
    if (remainingDeferredSelectedExamples) {
      omittedFields.add('examples');
    }
    if (revisionsOmitted > 0 || (content.deferred_summary?.counts_by_kind?.revision ?? 0) > 0) {
      omittedFields.add('revisions');
    }

    const hasOmittedExamples = omittedFields.has('examples');
    const hasDeferredPeers = omittedFields.has('folded_transitive_judgments') || omittedFields.has('support_peers');
    if (hasOmittedExamples && omittedFields.size > 1) {
      fullReadHint = 'Pass --include-examples to inline selected examples, or expand deferred targets via --expand-target <kind>:<id>.';
    } else if (hasOmittedExamples) {
      fullReadHint = 'Pass --include-examples to inline selected examples, or expand via --expand-target example:<id>.';
    } else if (hasDeferredPeers) {
      fullReadHint = 'Expand deferred or folded judgments via --expand-target judgment:<id> (or select them directly with --mode exact_selection --judgment-id <id>).';
    } else {
      fullReadHint = 'Expand deferred targets via --expand-target <kind>:<id> or use --view full for the complete uncompacted read.';
    }
  } else {
    const countsByKind = content.deferred_summary?.counts_by_kind ?? {};
    const plural = { judgment: 'judgments', example: 'examples', revision: 'revisions', material: 'materials', source: 'sources' };
    for (const [k, cnt] of Object.entries(countsByKind)) {
      if (cnt > 0) omittedFields.add(plural[k] ?? `deferred:${k}`);
    }
    fullReadHint = 'Expand deferred targets via --expand-target <kind>:<id>, or use --mode exact_selection --judgment-id <id> to load judgment bodies.';
  }
  finalizeTruncationFields(compact, omittedFields, fullReadHint);
  compact.request_id = fingerprint.request_id;
  compact.snapshot_id = fingerprint.snapshot_id;

  return applyBudget(compact, maxBytes, budgetStrategy, null);
}

function observedDigestsFrom(source) {
  if (!isObject(source)) return undefined;
  const out = {};
  for (const key of ['A', 'C', 'E']) {
    const raw = source[key];
    const val = typeof raw === 'string' ? raw : (isObject(raw) && typeof raw.observed === 'string' ? raw.observed : null);
    if (isNonEmptyText(val)) out[key] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

function applyOverviewBudget(overviewObj, maxBytes, budgetStrategy) {
  if (maxBytes === undefined) return overviewObj;
  const initialBytes = byteLen(overviewObj);
  if (initialBytes <= maxBytes) return overviewObj;
  if (budgetStrategy === 'reject') {
    throw Object.assign(new RangeError('Asset overview exceeds maxBytes'), {
      code: 'READ_BUDGET_INSUFFICIENT',
      requiredBytes: initialBytes,
      limitBytes: maxBytes,
    });
  }

  let degraded = deepCopy(overviewObj);
  const tiersApplied = [];
  const omitted = [];
  let bestDiagBytes = Infinity;
  const makeDiag = () => ({
    code: 'READ_COMPACT_DEGRADED',
    policy: 'rfc-0005-safety-first',
    budget_bytes: maxBytes,
    untruncated_bytes: initialBytes,
    tiers_applied: [...tiersApplied],
    omitted: deepCopy(omitted),
    safety_floor_preserved: true,
  });
  const runOverviewTier = (tierNum, tierName, mutate) => {
    const snapDegraded = deepCopy(degraded);
    const snapTiersLen = tiersApplied.length;
    const snapOmittedLen = omitted.length;
    const removed = mutate(degraded);
    if (!removed || !removed.length) return null;
    tiersApplied.push(tierName);
    omitted.push({ tier: tierNum, fields: [...removed] });
    markDegradedOmissions(degraded, removed, initialBytes);
    const curBytes = measureWithDiagnostic(degraded, makeDiag());
    if (curBytes <= maxBytes) return degraded;
    if (snapTiersLen > 0 && curBytes >= bestDiagBytes) {
      degraded = snapDegraded;
      tiersApplied.length = snapTiersLen;
      omitted.length = snapOmittedLen;
      return null;
    }
    bestDiagBytes = Math.min(bestDiagBytes, curBytes);
    return null;
  };
  const checkFits = () => {
    const curBytes = measureWithDiagnostic(degraded, makeDiag());
    bestDiagBytes = Math.min(bestDiagBytes, curBytes);
    return curBytes <= maxBytes;
  };

  // Tier 5: auxiliary headers (strip verbose fields first, then drop header lists while preserving counts)
  {
    const t5Prose = runOverviewTier(5, 'tier5_auxiliary_header_prose', target => {
      const removed = [];
      const stripHeaderFields = (list, fields, label) => {
        if (!Array.isArray(list)) return false;
        let changed = false;
        for (const item of list) {
          for (const f of fields) {
            if (item[f] !== undefined) { delete item[f]; changed = true; }
          }
        }
        if (changed) removed.push(label);
        return changed;
      };
      stripHeaderFields(target.examples, ['handle_id', 'display_name'], 'examples[].auxiliary');
      stripHeaderFields(target.sources, ['handle_id', 'identity', 'author', 'published_at'], 'sources[].auxiliary');
      stripHeaderFields(target.revisions, ['handle_id', 'summary'], 'revisions[].auxiliary');
      stripHeaderFields(target.shared_declarations, ['handle_id', 'summary'], 'shared_declarations[].auxiliary');
      return removed;
    });
    if (t5Prose) return t5Prose;
    const droppedLists = [];
    for (const key of ['examples', 'sources', 'revisions', 'shared_declarations']) {
      if (degraded[key] !== undefined) {
        delete degraded[key];
        droppedLists.push(key);
        if (droppedLists.length === 1) {
          tiersApplied.push('tier5_auxiliary_headers');
          omitted.push({ tier: 5, fields: droppedLists });
        }
        markDegradedOmissions(degraded, [key], initialBytes);
        if (checkFits()) return degraded;
      }
    }
  }

  // Tier 4: asset orientation prose & deferred counts
  const t4 = runOverviewTier(4, 'tier4_asset_orientation_prose', target => {
    const removed = [];
    for (const key of ['summary', 'purpose', 'created_at', 'updated_at']) {
      if (target.asset?.[key] !== undefined) { delete target.asset[key]; removed.push(`asset.${key}`); }
    }
    if (target.asset?.history?.statement !== undefined) {
      delete target.asset.history.statement;
      removed.push('asset.history.statement');
    }
    if (target.asset?.history?.latest_revision !== undefined) {
      delete target.asset.history.latest_revision;
      removed.push('asset.history.latest_revision');
    }
    if (target.deferred_counts !== undefined) {
      delete target.deferred_counts;
      removed.push('deferred_counts');
    }
    return removed;
  });
  if (t4) return t4;

  // Tier 3: worldview prose & highest_question (preserve value_order, boundaries, misuse, conflicts, sections, catalog)
  const t3 = runOverviewTier(3, 'tier3_worldview_and_question', target => {
    const removed = [];
    if (target.worldview !== undefined) { delete target.worldview; removed.push('worldview'); }
    if (target.highest_question !== undefined) { delete target.highest_question; removed.push('highest_question'); }
    return removed;
  });
  if (t3) return t3;

  // Tier 2: reading sections, catalog lifecycle/when/section cues, and conflict prose (preserve conflict IDs/participants & safety brakes)
  const t2 = runOverviewTier(2, 'tier2_sections_and_conflict_prose', target => {
    const removed = [];
    if (target.sections !== undefined) { delete target.sections; removed.push('sections'); }
    let strippedLifecycle = false;
    let strippedWhen = false;
    let strippedSection = false;
    for (const entry of target.catalog ?? []) {
      if (entry.lifecycle !== undefined) { delete entry.lifecycle; strippedLifecycle = true; }
      if (entry.when !== undefined) { delete entry.when; strippedWhen = true; }
      if (entry.section !== undefined) { delete entry.section; strippedSection = true; }
    }
    if (strippedLifecycle) removed.push('catalog[].lifecycle');
    if (strippedWhen) removed.push('catalog[].when');
    if (strippedSection) removed.push('catalog[].section');
    let strippedConflictProse = false;
    for (const rel of target.conflicts ?? []) {
      if (rel.statement !== undefined) { delete rel.statement; strippedConflictProse = true; }
      if (rel.effect !== undefined) { delete rel.effect; strippedConflictProse = true; }
    }
    if (strippedConflictProse) removed.push('conflicts[].statement');
    return removed;
  });
  if (t2) return t2;

  // Tier 1: catalog focus text (preserve Tier-0 floor: identity, trust, catalog judgment_ids, value_order, boundaries, misuse, conflicts, counts)
  const t1 = runOverviewTier(1, 'tier1_catalog_focus', target => {
    const removed = [];
    let strippedFocus = false;
    for (const entry of target.catalog ?? []) {
      if (entry.focus !== undefined) { delete entry.focus; strippedFocus = true; }
    }
    if (strippedFocus) removed.push('catalog[].focus');
    return removed;
  });
  if (t1) return t1;

  let floorBytes = measureWithDiagnostic(degraded, makeDiag());
  const floorProbe = deepCopy(degraded);
  for (let i = 0; i < 4; i++) {
    const next = measureWithDiagnostic(floorProbe, { ...makeDiag(), budget_bytes: floorBytes });
    if (next === floorBytes) break;
    floorBytes = next;
  }
  throw Object.assign(new RangeError('Asset overview safety floor exceeds maxBytes'), {
    code: 'READ_BUDGET_INSUFFICIENT',
    requiredBytes: initialBytes,
    floorBytes,
    limitBytes: maxBytes,
    truncation_diagnostic: degraded.truncation_diagnostic,
  });
}

function projectAssetOverview(input, options = {}) {
  const {
    maxBytes,
    budgetStrategy = 'reject',
    includeHandles = true,
    envelope,
    orientation,
  } = options ?? {};

  if (maxBytes !== undefined && !uint(maxBytes)) throw new TypeError('maxBytes must be a non-negative safe integer');
  if (!BUDGET_STRATEGIES.includes(budgetStrategy)) throw new TypeError("budgetStrategy must be 'reject' or 'degrade'");
  if (typeof includeHandles !== 'boolean') throw new TypeError('includeHandles must be a boolean');

  if (!isObject(input)) return input;

  // Normalize supported inputs: ModelViewBody, { channel: 'read_envelope', envelope }, bare envelope, or admitted snapshot view.
  let modelView = null;
  let rawEnv = isObject(envelope?.envelope) ? envelope.envelope : (isObject(envelope) ? envelope : null);
  let snapshotView = null;

  if (input.view_contract === MODEL_VIEW_CONTRACT && input.view === 'body') {
    if (!['ready', 'catalog_only'].includes(input.status) || !isObject(input.content)) return input;
    modelView = input;
  } else if (input.channel === 'read_envelope') {
    if (!isObject(input.envelope) || !['ready', 'catalog_only'].includes(input.envelope.status) || !isObject(input.envelope.content)) return input;
    rawEnv = input.envelope;
  } else if (['ready', 'catalog_only'].includes(input.status) && isObject(input.content)) {
    rawEnv = input;
  } else if (isObject(input.ir) && isObject(input.asset)) {
    snapshotView = input;
  } else {
    return input;
  }

  const content = modelView?.content ?? rawEnv?.content ?? null;
  const fingerprint = modelView?.fingerprint ?? null;
  const catalogOverview = isObject(content?.catalog_overview) ? content.catalog_overview : null;

  // Resolve attached metadata from WeakMap (plaintext + protected single-call parity) or direct IR fallback.
  const attachedMeta =
    getAssetOverviewMetadata(input) ??
    getAssetOverviewMetadata(content) ??
    getAssetOverviewMetadata(rawEnv?.content) ??
    (snapshotView?.ir ? extractAssetOverviewMetadata({ ir: snapshotView.ir, asset_index: snapshotView.ir.asset_index }) : null);

  // Also extract directly from inline content arrays if no WeakMap metadata is attached (e.g. JSON-cloned inputs).
  const contentNodes = [
    ...(Array.isArray(content?.declarations) ? content.declarations : []),
    ...(Array.isArray(content?.closure) ? content.closure : []),
  ];
  const fallbackMeta = !attachedMeta && contentNodes.length
    ? extractAssetOverviewMetadata({
        declarations: contentNodes.filter(n => n?.role === 'asset_declaration'),
        shared_declarations: contentNodes.filter(n => n?.role === 'shared_declaration'),
        revisions: contentNodes.filter(n => n?.role === 'revision'),
        sources: contentNodes.filter(n => n?.role === 'source'),
        examples: contentNodes.filter(n => n?.role === 'example'),
        relationships: Array.isArray(content?.relationships) ? content.relationships : contentNodes.filter(n => n?.role === 'relationship').map(n => n.value),
        boundaries: contentNodes.filter(n => n?.role === 'boundary'),
        misuse: contentNodes.filter(n => n?.role === 'misuse'),
        asset_index: rawEnv?.content?.asset_index ?? content?.asset_index ?? [],
      })
    : {};

  const meta = attachedMeta ?? fallbackMeta ?? {};
  const sideOrientation = {
    ...(getCatalogOrientation(input) ?? getCatalogOrientation(content) ?? getCatalogOrientation(rawEnv?.content) ?? {}),
    ...(isObject(meta.orientation) ? meta.orientation : {}),
    ...(isObject(orientation) ? orientation : {}),
  };

  // Build handle lookup map (kind:id -> handle_id) from raw envelope handles, asset_index, or deferred_summary.
  const handlesByKey = new Map();
  if (includeHandles) {
    const indexPool = [
      ...(Array.isArray(rawEnv?.content?.asset_index) ? rawEnv.content.asset_index : []),
      ...(Array.isArray(content?.asset_index) ? content.asset_index : []),
    ];
    for (const row of indexPool) {
      if (isNonEmptyText(row?.target?.kind) && isNonEmptyText(row?.target?.id) && isNonEmptyText(row?.handle_id)) {
        const key = `${row.target.kind}:${row.target.id}`;
        if (!handlesByKey.has(key)) handlesByKey.set(key, row.handle_id);
      }
    }
    const handlePool = [
      ...(Array.isArray(rawEnv?.content?.expansion_handles) ? rawEnv.content.expansion_handles : []),
      ...(Array.isArray(content?.expansion_handles) ? content.expansion_handles : []),
    ];
    for (const h of handlePool) {
      if (isNonEmptyText(h?.target?.kind) && isNonEmptyText(h?.target?.id) && isNonEmptyText(h?.handle_id)) {
        const key = `${h.target.kind}:${h.target.id}`;
        if (!handlesByKey.has(key)) handlesByKey.set(key, h.handle_id);
      }
    }
    for (const item of content?.deferred_summary?.items ?? []) {
      if (isNonEmptyText(item?.kind) && isNonEmptyText(item?.id) && isNonEmptyText(item?.handle_id)) {
        const key = `${item.kind}:${item.id}`;
        if (!handlesByKey.has(key)) handlesByKey.set(key, item.handle_id);
      }
    }
  }

  const withHandle = (kind, list) =>
    (list ?? []).map(item => {
      const copy = deepCopy(item);
      if (includeHandles && isNonEmptyText(copy.id)) {
        const hid = handlesByKey.get(`${kind}:${copy.id}`);
        if (hid) copy.handle_id = hid;
      } else {
        delete copy.handle_id;
      }
      return copy;
    });

  const assetIdentity = fingerprint?.asset ?? rawEnv?.asset ?? snapshotView?.asset ?? {};
  const declNode = contentNodes.find(n => n?.role === 'asset_declaration')?.value
    ?? snapshotView?.ir?.nodes?.find(n => n?.role === 'asset_declaration')?.value;

  const revisions = withHandle('revision', meta.revisions);
  const sharedDeclarations = withHandle('shared_declaration', meta.shared_declarations);
  const sources = withHandle('source', meta.sources);
  const examples = withHandle('example', meta.examples);
  const conflicts = deepCopy(meta.conflicts ?? []);
  const boundaries = deepCopy(meta.boundaries ?? []);
  const misuse = deepCopy(meta.misuse ?? []);
  const worldview = deepCopy(meta.worldview ?? []);
  const valueOrder = deepCopy(
    (Array.isArray(meta.value_order) && meta.value_order.length ? meta.value_order : null) ??
    (Array.isArray(sideOrientation.value_order) && sideOrientation.value_order.length ? sideOrientation.value_order : null) ??
    (Array.isArray(catalogOverview?.value_order) ? catalogOverview.value_order : [])
  );

  const rawCatalog = content?.catalog ?? snapshotView?.ir?.catalog ?? [];
  const catalog = (Array.isArray(rawCatalog) ? rawCatalog : []).map(entry => ({
    judgment_id: entry.judgment_id,
    focus: entry.focus ?? null,
    ...(entry.lifecycle ? { lifecycle: deepCopy(entry.lifecycle) } : {}),
  }));

  const rawSections = catalogOverview?.sections ?? meta.sections ?? extractReadingSections(declNode?.extensions) ?? [];
  const sections = (Array.isArray(rawSections) ? rawSections : []).map((row, index) => ({
    id: row.id ?? `section:${index + 1}`,
    number: row.number ?? String(index + 1),
    title: row.title,
    range: row.range ?? null,
    judgment_ids: [...(row.judgment_ids ?? [])],
  }));

  const revCount = revisions.length || catalogOverview?.deferred_counts?.revisions || sideOrientation.history?.revision_count || 0;
  const historyBase = isObject(sideOrientation.history)
    ? deepCopy(sideOrientation.history)
    : (isObject(catalogOverview?.history) ? deepCopy(catalogOverview.history) : undefined);
  const history = historyBase
    ? { ...historyBase, ...(revCount > 0 ? { revision_count: revCount } : {}) }
    : (revCount > 0 ? { revision_count: revCount } : undefined);

  const asset = prune({
    ...assetIdentity,
    asset_uid: sideOrientation.asset_uid ?? declNode?.asset_uid ?? catalogOverview?.asset_uid,
    title: catalogOverview?.display_name ?? catalogOverview?.title ?? declNode?.title ?? sideOrientation.title,
    summary: sideOrientation.summary ?? declNode?.summary ?? catalogOverview?.summary,
    purpose: sideOrientation.purpose ?? declNode?.kernel?.purpose?.statement ?? catalogOverview?.purpose,
    scope: sideOrientation.scope ?? declNode?.scope?.statement ?? catalogOverview?.scope,
    languages: sideOrientation.languages ?? declNode?.languages ?? catalogOverview?.languages,
    creator: sideOrientation.creator ?? catalogOverview?.creator,
    license: sideOrientation.license ?? catalogOverview?.license,
    created_at: sideOrientation.created_at ?? declNode?.created_at ?? catalogOverview?.created_at,
    updated_at: sideOrientation.updated_at ?? declNode?.updated_at ?? catalogOverview?.updated_at,
    history,
  }) ?? {};

  const trust = fingerprint?.trust ?? extractTrustSummary(rawEnv) ?? (snapshotView ? extractTrustSummary({ verification: snapshotView.verification }) : null) ?? undefined;
  const attested = fingerprint?.attested ?? observedDigestsFrom(rawEnv?.digests ?? snapshotView?.digests);
  const highestQuestion = meta.highest_question ?? catalogOverview?.highest_question ?? undefined;
  const status = modelView?.status ?? rawEnv?.status ?? 'ready';
  const requestId = fingerprint?.request_id ?? rawEnv?.request_id;
  const snapshotId = fingerprint?.snapshot_id ?? rawEnv?.snapshot_id ?? snapshotView?.snapshot_id;

  const overviewObj = {
    precedence_notice: REALITY_FIRST_PREAMBLE,
    overview: OVERVIEW_READ_CONTRACT,
    status,
    asset,
    ...(trust ? { trust: deepCopy(trust) } : {}),
    ...(attested ? { attested: deepCopy(attested) } : {}),
    ...(isNonEmptyText(highestQuestion) ? { highest_question: highestQuestion } : {}),
    ...(sections.length ? { sections } : {}),
    catalog,
    ...(worldview.length ? { worldview } : {}),
    ...(valueOrder.length ? { value_order: valueOrder } : {}),
    ...(boundaries.length ? { boundaries } : {}),
    ...(misuse.length ? { misuse } : {}),
    ...(conflicts.length ? { conflicts } : {}),
    ...(revisions.length ? { revisions } : {}),
    ...(sharedDeclarations.length ? { shared_declarations: sharedDeclarations } : {}),
    ...(sources.length ? { sources } : {}),
    ...(examples.length ? { examples } : {}),
    counts: {
      judgments: catalog.length,
      sections: sections.length,
      revisions: revisions.length,
      shared_declarations: sharedDeclarations.length,
      sources: sources.length,
      examples: examples.length,
      conflicts: conflicts.length,
    },
    ...(catalogOverview?.deferred_counts ? { deferred_counts: deepCopy(catalogOverview.deferred_counts) } : {}),
  };

  const overviewOmitted = new Set();
  if (catalog.length > 0) overviewOmitted.add('judgments');
  if (examples.length > 0 || (catalogOverview?.deferred_counts?.examples ?? 0) > 0) overviewOmitted.add('examples');
  if (revisions.length > 0 || (catalogOverview?.deferred_counts?.revisions ?? 0) > 0) overviewOmitted.add('revisions');
  finalizeTruncationFields(
    overviewObj,
    overviewOmitted,
    'Use --mode exact_selection --judgment-id <id> or --mode whole_asset to read full judgment statements.',
  );
  if (isNonEmptyText(requestId)) overviewObj.request_id = requestId;
  if (isNonEmptyText(snapshotId)) overviewObj.snapshot_id = snapshotId;

  return applyOverviewBudget(overviewObj, maxBytes, budgetStrategy);
}

function applyMultiCatalogBudget(batchObj, maxBytes, budgetStrategy) {
  if (maxBytes === undefined) return pinVolatileKeysToTail(batchObj);
  pinVolatileKeysToTail(batchObj);
  const initialBytes = byteLen(batchObj);
  if (initialBytes <= maxBytes) return batchObj;
  if (budgetStrategy === 'reject') {
    throw Object.assign(new RangeError('Multi-asset compact catalog exceeds maxBytes'), {
      code: 'READ_BUDGET_INSUFFICIENT',
      requiredBytes: initialBytes,
    });
  }
  const degraded = deepCopy(batchObj);
  const tiersApplied = [];
  const omitted = [];
  const tryTier = (tierNum, name, mutate) => {
    const removed = mutate(degraded);
    if (!removed.length) return false;
    tiersApplied.push(name);
    omitted.push({ tier: tierNum, fields: removed });
    const bytes = measureWithDiagnostic(degraded, {
      code: 'READ_COMPACT_DEGRADED',
      policy: 'rfc-0005-safety-first',
      budget_bytes: maxBytes,
      untruncated_bytes: initialBytes,
      tiers_applied: [...tiersApplied],
      omitted: deepCopy(omitted),
      safety_floor_preserved: true,
    });
    return bytes <= maxBytes;
  };
  const assetPayloadOf = item => (isObject(item?.catalog) ? item.catalog : item);
  if (tryTier(3, 'tier3_multi_catalog_aux_metadata', target => {
    const removed = [];
    for (const item of target.assets ?? []) {
      const p = assetPayloadOf(item);
      if (!isObject(p)) continue;
      if (Object.hasOwn(p, 'deferred_summary')) { delete p.deferred_summary; removed.push('deferred_summary'); }
      if (Object.hasOwn(p, 'deferred_counts')) { delete p.deferred_counts; removed.push('deferred_counts'); }
      if (isObject(p.asset)) {
        if (Object.hasOwn(p.asset, 'history')) { delete p.asset.history; removed.push('asset.history'); }
        if (Object.hasOwn(p.asset, 'summary')) { delete p.asset.summary; removed.push('asset.summary'); }
      }
    }
    return [...new Set(removed)];
  })) return degraded;

  if (tryTier(2, 'tier2_multi_catalog_sections_and_orientation', target => {
    const removed = [];
    for (const item of target.assets ?? []) {
      const p = assetPayloadOf(item);
      if (!isObject(p)) continue;
      if (Object.hasOwn(p, 'sections')) { delete p.sections; removed.push('sections'); }
      if (Object.hasOwn(p, 'highest_question')) { delete p.highest_question; removed.push('highest_question'); }
      if (Object.hasOwn(p, 'value_order')) { delete p.value_order; removed.push('value_order'); }
      if (Object.hasOwn(p, 'trust')) { delete p.trust; removed.push('trust'); }
    }
    return [...new Set(removed)];
  })) return degraded;

  const floorBytes = measureWithDiagnostic(degraded, {
    code: 'READ_COMPACT_DEGRADED',
    policy: 'rfc-0005-safety-first',
    budget_bytes: maxBytes,
    untruncated_bytes: initialBytes,
    tiers_applied: [...tiersApplied],
    omitted: deepCopy(omitted),
    safety_floor_preserved: true,
  });
  throw Object.assign(new RangeError('Multi-asset compact catalog safety floor exceeds maxBytes'), {
    code: 'READ_BUDGET_INSUFFICIENT',
    requiredBytes: initialBytes,
    floorBytes,
    truncation_diagnostic: degraded.truncation_diagnostic,
  });
}

const SENSITIVE_SINGLE_ROOTS = new Set([
  'tmp',
  'var',
  'root',
  'etc',
  'opt',
  'usr',
  'system',
  'library',
  'volumes',
  'mnt',
  'proc',
  'sys',
  'dev',
]);

function isAbsOrHostPath(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return false;
  return raw.startsWith('/') || raw.startsWith('\\') || raw.startsWith('~') || /^[A-Za-z]:[\\/]/.test(raw);
}

function extractSafePathParts(raw) {
  const slashed = raw.replaceAll('\\', '/');
  let end = slashed.length;
  while (end > 0 && slashed.charCodeAt(end - 1) === 47) end -= 1;
  const norm = slashed.slice(0, end);
  const rawParts = norm.split('/').filter(Boolean);
  const parts = rawParts.filter((p, idx) => !(idx === 0 && /^[A-Za-z]:$/u.test(p)));
  if (parts.length === 0) return { norm, basename: raw, safeDirs: [] };
  const basename = parts[parts.length - 1];
  let start = 0;
  if (parts[0].startsWith('~')) {
    start = 1;
  } else {
    if (parts[start]?.toLowerCase() === 'private' && parts.length - start > 1) start += 1;
    const head = parts[start]?.toLowerCase();
    if (head === 'users' || head === 'home' || head === 'documents and settings') {
      // Skip both users/home AND the immediately following OS username segment
      start += 2;
    } else if (head === 'var' && parts[start + 1]?.toLowerCase() === 'folders') {
      // Skip /var/folders/<bucket>/<hash>/<T|C|0>
      start += 2;
      let skipped = 0;
      while (start < parts.length - 1 && skipped < 3) {
        const cur = parts[start];
        start += 1;
        skipped += 1;
        if (cur === 'T' || cur === 'C' || cur === '0') break;
      }
    } else if (head === 'var' && parts[start + 1]?.toLowerCase() === 'tmp') {
      start += 2;
    } else if (SENSITIVE_SINGLE_ROOTS.has(head)) {
      start += 1;
    }
  }
  const dirEnd = parts.length - 1;
  const safeDirs = start < dirEnd ? parts.slice(start, dirEnd) : [];
  return { norm, basename, safeDirs };
}

function sanitizeMultiAssetFileLabels(rawPaths) {
  const labels = [];
  const absEntries = [];
  for (let i = 0; i < rawPaths.length; i++) {
    const raw = rawPaths[i];
    if (!isNonEmptyText(raw) || !isAbsOrHostPath(raw)) {
      labels.push(raw);
      continue;
    }
    const { norm, basename, safeDirs } = extractSafePathParts(raw);
    labels.push(basename);
    absEntries.push({ idx: i, norm, basename, safeDirs, depth: 0 });
  }
  if (absEntries.length === 0) return labels;

  // Disambiguate ONLY colliding entries whose normalized full paths are actually distinct
  // (duplicate identical paths keep plain basename without walking up parent directories).
  const maxSafeDepth = 4;
  for (let step = 1; step <= maxSafeDepth; step++) {
    const byLabel = new Map();
    for (const e of absEntries) {
      const lbl = labels[e.idx];
      if (!byLabel.has(lbl)) byLabel.set(lbl, []);
      byLabel.get(lbl).push(e);
    }
    let progressed = false;
    for (const group of byLabel.values()) {
      const distinctNorms = new Set(group.map(e => e.norm));
      if (distinctNorms.size <= 1) continue;
      for (const e of group) {
        if (e.safeDirs.length >= step) {
          labels[e.idx] = [...e.safeDirs.slice(-step), e.basename].join('/');
          e.depth = step;
          progressed = true;
        }
      }
    }
    if (!progressed) break;
  }

  // Fallback for distinct paths that only differed in stripped OS/username roots
  // (e.g. /Users/alice/foo.kdna vs /Users/bob/foo.kdna): deterministic non-sensitive suffix #1, #2...
  const finalByLabel = new Map();
  for (const e of absEntries) {
    const lbl = labels[e.idx];
    if (!finalByLabel.has(lbl)) finalByLabel.set(lbl, []);
    finalByLabel.get(lbl).push(e);
  }
  for (const [lbl, group] of finalByLabel.entries()) {
    const distinctNorms = [];
    for (const e of group) {
      if (!distinctNorms.includes(e.norm)) distinctNorms.push(e.norm);
    }
    if (distinctNorms.length <= 1) continue;
    for (const e of group) {
      const ordinal = distinctNorms.indexOf(e.norm) + 1;
      labels[e.idx] = `${lbl}#${ordinal}`;
    }
  }
  return labels;
}

function composeMultiAssetCatalog(entries, options = {}) {
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array');
  }
  const {
    requestId,
    order = 'preserve',
    includePrecedenceNotice = true,
    compact = true,
    includeHandles = false,
    includeCatalogHints = true,
    includeCatalogSection = false,
    maxBytes,
    budgetStrategy = 'reject',
  } = options ?? {};

  if (!MULTI_CATALOG_ORDERS.includes(order)) {
    throw new TypeError("order must be 'preserve' or 'deterministic'");
  }
  if (maxBytes !== undefined && !uint(maxBytes)) {
    throw new TypeError('maxBytes must be a non-negative safe integer');
  }
  if (!BUDGET_STRATEGIES.includes(budgetStrategy)) {
    throw new TypeError("budgetStrategy must be 'reject' or 'degrade'");
  }
  if (typeof includePrecedenceNotice !== 'boolean') {
    throw new TypeError('includePrecedenceNotice must be a boolean');
  }
  if (typeof compact !== 'boolean') {
    throw new TypeError('compact must be a boolean');
  }

  const rawFileLabels = entries.map(rawEntry => (isObject(rawEntry) && isNonEmptyText(rawEntry.file) ? rawEntry.file : null));
  const safeFileLabels = sanitizeMultiAssetFileLabels(rawFileLabels);

  let firstInnerRequestId = null;
  const prepared = entries.map((rawEntry, origIndex) => {
    if (!isObject(rawEntry)) {
      throw new TypeError(`entries[${origIndex}] must be an object`);
    }
    const safeFile = safeFileLabels[origIndex];
    let item;
    let extractedReqId = isNonEmptyText(rawEntry.request_id) ? rawEntry.request_id : null;
    let extractedSnapId = isNonEmptyText(rawEntry.snapshot_id) ? rawEntry.snapshot_id : null;

    if (rawEntry.view_contract === MODEL_VIEW_CONTRACT && rawEntry.view === 'body') {
      const projected = compact
        ? compactReadResult(rawEntry, {
            includeHandles,
            includeCatalogHints,
            includeCatalogSection,
          })
        : rawEntry;
      const stripped = stripVolatileKeysFromAssetEntry(projected);
      if (!extractedReqId && stripped.requestId) extractedReqId = stripped.requestId;
      if (!extractedSnapId && stripped.snapshotId) extractedSnapId = stripped.snapshotId;
      item = stripped.cleaned;
    } else if (isObject(rawEntry.view) && rawEntry.view.view_contract === MODEL_VIEW_CONTRACT && rawEntry.view.view === 'body') {
      const projected = compact
        ? compactReadResult(rawEntry.view, {
            includeHandles,
            includeCatalogHints,
            includeCatalogSection,
            envelope: rawEntry.envelope,
            orientation: rawEntry.orientation,
          })
        : rawEntry.view;
      const stripped = stripVolatileKeysFromAssetEntry(projected);
      if (!extractedReqId && stripped.requestId) extractedReqId = stripped.requestId;
      if (!extractedSnapId && stripped.snapshotId) extractedSnapId = stripped.snapshotId;
      item = {
        ...(isNonEmptyText(safeFile) ? { file: safeFile } : {}),
        ...(Number.isSafeInteger(rawEntry.index) ? { index: rawEntry.index } : {}),
        ...(isNonEmptyText(rawEntry.file_name) ? { file_name: rawEntry.file_name } : {}),
        ...(isNonEmptyText(rawEntry.local_binding_digest) ? { local_binding_digest: rawEntry.local_binding_digest } : {}),
        ...(isNonEmptyText(rawEntry.artifact_digest) ? { artifact_digest: rawEntry.artifact_digest } : {}),
        ...stripped.cleaned,
      };
    } else if (isObject(rawEntry.compact)) {
      const stripped = stripVolatileKeysFromAssetEntry(rawEntry.compact);
      if (!extractedReqId && stripped.requestId) extractedReqId = stripped.requestId;
      if (!extractedSnapId && stripped.snapshotId) extractedSnapId = stripped.snapshotId;
      item = {
        ...(isNonEmptyText(safeFile) ? { file: safeFile } : {}),
        ...(Number.isSafeInteger(rawEntry.index) ? { index: rawEntry.index } : {}),
        ...(isNonEmptyText(rawEntry.file_name) ? { file_name: rawEntry.file_name } : {}),
        ...(isNonEmptyText(rawEntry.local_binding_digest) ? { local_binding_digest: rawEntry.local_binding_digest } : {}),
        ...(isNonEmptyText(rawEntry.artifact_digest) ? { artifact_digest: rawEntry.artifact_digest } : {}),
        ...stripped.cleaned,
      };
    } else {
      const stripped = stripVolatileKeysFromAssetEntry(rawEntry);
      if (!extractedReqId && stripped.requestId) extractedReqId = stripped.requestId;
      if (!extractedSnapId && stripped.snapshotId) extractedSnapId = stripped.snapshotId;
      item = stripped.cleaned;
      if (isNonEmptyText(safeFile)) item.file = safeFile;
    }

    if (!extractedSnapId) {
      const envSnap = rawEntry.envelope?.envelope?.snapshot_id ?? rawEntry.envelope?.snapshot_id ?? rawEntry.view?.snapshot_id ?? rawEntry.view?.fingerprint?.snapshot_id ?? rawEntry.fingerprint?.snapshot_id ?? null;
      if (isNonEmptyText(envSnap)) extractedSnapId = envSnap;
    }
    if (!firstInnerRequestId && extractedReqId) firstInnerRequestId = extractedReqId;

    const payloadRef = isObject(item?.catalog) ? item.catalog : item;
    const assetObj = payloadRef?.asset ?? payloadRef?.fingerprint?.asset ?? null;
    const sortKey = [
      String(assetObj?.asset_id ?? item?.asset_id ?? ''),
      String(assetObj?.asset_version ?? item?.asset_version ?? ''),
      String(item?.artifact_digest ?? payloadRef?.attested?.A ?? payloadRef?.fingerprint?.attested?.A ?? ''),
      String(item?.file ?? item?.file_name ?? ''),
    ];
    return { origIndex, sortKey, item, snapshotId: extractedSnapId };
  });

  if (order === 'deterministic') {
    prepared.sort((a, b) => {
      for (let i = 0; i < a.sortKey.length; i++) {
        if (a.sortKey[i] < b.sortKey[i]) return -1;
        if (a.sortKey[i] > b.sortKey[i]) return 1;
      }
      return a.origIndex - b.origIndex;
    });
  }

  const assets = [];
  const snapshotIds = [];
  let anyFailed = false;
  let readyAssets = 0;
  let totalJudgments = 0;
  let totalConflicts = 0;
  let totalQualifies = 0;
  let totalBoundaries = 0;
  let totalExceptions = 0;
  const assetBoundariesSummary = [];
  const omittedSet = new Set();
  let anyTruncated = false;

  for (const slot of prepared) {
    const item = slot.item;
    assets.push(item);
    snapshotIds.push(slot.snapshotId ?? null);

    const payloadRef = isObject(item?.catalog) ? item.catalog : item;
    const status = payloadRef?.status ?? item?.status;
    if (status === 'rejected' || status === 'unavailable' || status === 'error') {
      anyFailed = true;
      continue;
    }
    readyAssets++;
    const rows = Array.isArray(payloadRef?.catalog)
      ? payloadRef.catalog
      : Array.isArray(payloadRef?.content?.catalog)
        ? payloadRef.content.catalog
        : [];
    const rs = payloadRef?.catalog_routing_summary ?? payloadRef?.content?.catalog_routing_summary;
    totalJudgments += Number.isSafeInteger(rs?.counts?.judgments) ? rs.counts.judgments : rows.length;
    totalConflicts += Number.isSafeInteger(rs?.counts?.conflict) ? rs.counts.conflict : rows.filter(r => r?.has_conflict === true).length;
    totalQualifies += Number.isSafeInteger(rs?.counts?.qualify) ? rs.counts.qualify : rows.filter(r => r?.has_qualify === true).length;
    totalBoundaries += Number.isSafeInteger(rs?.counts?.boundary) ? rs.counts.boundary : rows.filter(r => r?.has_boundary === true).length;
    totalExceptions += Number.isSafeInteger(rs?.counts?.exception) ? rs.counts.exception : rows.filter(r => r?.has_exception === true).length;

    const aid = payloadRef?.asset?.asset_id ?? payloadRef?.fingerprint?.asset?.asset_id ?? item?.asset_id ?? null;
    if (Array.isArray(rs?.asset_boundaries) && rs.asset_boundaries.length) {
      assetBoundariesSummary.push({
        ...(isNonEmptyText(aid) ? { asset_id: aid } : {}),
        ...(isNonEmptyText(item?.artifact_digest) ? { artifact_digest: item.artifact_digest } : {}),
        boundaries: [...rs.asset_boundaries],
      });
    }
    if (payloadRef?.truncated === true || item?.deferred_summary?.truncated === true) {
      anyTruncated = true;
    }
    if (Array.isArray(payloadRef?.omitted_fields)) {
      for (const f of payloadRef.omitted_fields) omittedSet.add(f);
    }
    if (item?.deferred_summary?.truncated === true) omittedSet.add('deferred_summary.items');
  }

  const omittedFields = [...omittedSet].sort();
  if (omittedFields.length > 0) anyTruncated = true;

  const resolvedRequestId = isNonEmptyText(requestId) ? requestId : firstInnerRequestId;

  const out = {
    ...(includePrecedenceNotice ? { precedence_notice: REALITY_FIRST_PREAMBLE } : {}),
    multi_asset: MULTI_CATALOG_CONTRACT,
    ...(compact ? { compact: COMPACT_READ_CONTRACT } : {}),
    status: anyFailed ? 'partial' : 'ready',
    asset_count: assets.length,
    assets,
    routing_summary: {
      total_assets: assets.length,
      ready_assets: readyAssets,
      counts: {
        judgments: totalJudgments,
        conflict: totalConflicts,
        qualify: totalQualifies,
        boundary: totalBoundaries,
        exception: totalExceptions,
      },
      routing_guidance: {
        abstain_safety_gate: CATALOG_ROUTING_GUIDANCE.abstain_safety_gate,
        multi_asset_safety_gate: MULTI_ASSET_SAFETY_GATE,
        zero_selection_states: [...CATALOG_ROUTING_GUIDANCE.zero_selection_states],
      },
      ...(assetBoundariesSummary.length ? { asset_boundaries: assetBoundariesSummary } : {}),
    },
    truncated: anyTruncated,
    omitted_fields: omittedFields,
    ...(anyTruncated ? { full_read_hint: 'Inspect individual assets with --mode exact_selection --artifact-digest <sha256:...> --judgment-id <id>.' } : {}),
    action_authorized: false,
  };
  if (isNonEmptyText(resolvedRequestId)) out.request_id = resolvedRequestId;
  out.snapshot_ids = snapshotIds;

  return applyMultiCatalogBudget(out, maxBytes, budgetStrategy);
}

module.exports = {
  compactReadResult,
  COMPACT_READ_CONTRACT,
  composeMultiAssetCatalog,
  MULTI_CATALOG_CONTRACT,
  MULTI_ASSET_SAFETY_GATE,
  sanitizeMultiAssetFileLabels,
  stripVolatileKeysFromAssetEntry,
  projectAssetOverview,
  OVERVIEW_READ_CONTRACT,
  REALITY_FIRST_PREAMBLE,
  CATALOG_WHEN_MAX_UNITS,
  CATALOG_WHEN_CJK_WEIGHT,
  CATALOG_ROUTING_GUIDANCE,
  catalogWhenTotalWeight,
  extractCatalogRoutingHints,
  getCatalogRoutingHints,
};
