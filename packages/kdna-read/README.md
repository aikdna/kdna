# KDNA Read

Package `@aikdna/kdna-read` version `0.16.0`, declaring the exact peer
`@aikdna/kdna-core@0.39.3`. The browser/Node contract remains
`kdna.read/0.6.4`, Core `kdna.core/0.8.2` and Canonical IR `0.6.1`;
the native section route separately uses `kdna.read/0.7.0-candidate`.
This version uses the strict-CSP zero-eval schema runtime, preserves
mandatory-closure `scope`, `boundaries`, `exceptions`, and `misuse` fields in
body view, surfaces `deferred_summary` and `catalog_overview`, supports opt-in
`maxInlineBrakeHops` transitive closure hop-folding, deterministic
`cacheStable` projection, lossless `wireDedup` multi-asset selection, and
`calibration` / `decision_rule` budget-floor protection in `/compact-view`,
exports `REALITY_FIRST_PREAMBLE`, forwards `READ_UNSUPPORTED_VERSION`
compatibility diagnostics, and declares exact peer
`@aikdna/kdna-core@0.39.3`.
Read consumes a genuine private Core snapshot and preserves authored focus,
form, answer kind, method, core expression, typed Plan/policy and reference
closures. It does not parse containers or recreate an IR. Source availability
and local tests do not establish registry publication or content quality.

This file states the identity of the version it ships with. Which coordinate a
registry serves, and how to obtain it, is rendered from
[`docs/release-coordinates.json`](../../docs/release-coordinates.json) into the
[top-level entry](../../README.md); this package README makes no such claim, so
it stays true for this artifact after later versions appear.

Read `0.15.2` with exact Core `0.39.2`, Read `0.15.1` with exact Core `0.39.1`, Read `0.15.0` with exact Core `0.39.0`, Read `0.14.1` with exact Core `0.38.1`, Read `0.14.0` with exact Core `0.38.0`, Read `0.13.12` with exact Core `0.37.18`, Read `0.13.11` with exact Core `0.37.17`, Read `0.13.10` with exact Core `0.37.16`, Read `0.13.9` with exact Core `0.37.15`, Read `0.13.8` with exact Core `0.37.14`, Read `0.13.7` with exact Core `0.37.13`, Read `0.13.6` with exact Core `0.37.12`, Read `0.13.5` with exact Core `0.37.11`, Read `0.13.4` with exact Core `0.37.10`, Read `0.13.3` with exact Core `0.37.9`, Read `0.13.2` with exact Core `0.37.8`, Read `0.13.1` with exact Core `0.37.7`,
Read `0.13.0` with exact Core `0.37.6`, Read `0.12.1` with exact Core `0.37.4`,
Read `0.12.0` with exact Core `0.37.3` and Read `0.11.3` with exact Core
`0.37.2` are earlier coordinates that remain installable under their own
identities.

The source identity comes from [`package.json`](package.json).
The exact native and Studio companion graphs and separately published
historical coordinates are listed in the [top-level entry](../../README.md). See also the
[matching-delivery guide](../../docs/current-release-support.md).
A source README edit does not replace a fixed archive or renew its acceptance.
Use the manifest and member inventory delivered with the exact installed graph.

| Entry | Value exports |
| --- | --- |
| root | `admitReadRequest`, `project`, `projectModelView` |
| `/node` | `readNode` |
| `/browser` | `readBrowser` |
| `/compact-view` | `compactReadResult`, `COMPACT_READ_CONTRACT`, `composeMultiAssetCatalog`, `MULTI_CATALOG_CONTRACT`, `composeMultiAssetSelection`, `MULTI_SELECTION_CONTRACT`, `WIRE_DEDUP_CONTRACT`, `compactTrustBadge`, `sha256JcsDigest`, `projectAssetOverview`, `OVERVIEW_READ_CONTRACT`, `REALITY_FIRST_PREAMBLE` |
| `/embedding` | `createTrustedReadControlProvider`, `createTrustedHostReadProvider` |
| `/transport` | `admitReadTransportResponse` |
| `/package-set-node` | `getPackageReadContract`, `createTrustedPackageReadProvider`, `readPackageSetNode`, `sealPackageSetHandoff`, `admitPackageSetHandoff` |
| `/analysis` | `summarizeRead`, `compareReadSelections` |
| `/types` | Type declarations only |
| `/protection-node` | `createTrustedProtectedHostReadProvider`, `readProtectedNode`, `commitProtectedTransport` |
| `/protected-sections-browser` | `createTrustedProtectedPayloadHostJson`, `readProtectedSectionBrowser`, `commitProtectedSectionTransport` |

Request admission validates the candidate and trusted control provider before Core or Host work. Pure `project` requires the private admitted request and Core snapshot. It reads no file, clock, Host or DOM, grants no permission and issues no handles. Projections requiring deferred asset-index bodies or handles must use the trusted Host-facing adapters.

The Host-facing adapters produce exactly four channels: `read_envelope`, `admission_rejection`, `no_body_control` or `transport_failure`, with the other fields explicitly null. Errors preserve the independently known semantic cause. Admission rejection uses only the trusted control limit. A valid request's UInt budget, including zero, applies to the complete final JCS Envelope. Both byte counts are fixed-width decimal strings; exact equality fits. Content is never truncated to fit.

The embedding factory wraps an independently trusted Host callback. Its observation binds request, snapshot, A/C, Host identity/epoch, current time, decision, scope and policy. Read checks that observation before disclosure and again when finalizing the result. A provider may also supply `deliver(result)`, returning true only on confirmed delivery; false or an exception produces a sanitized transport failure. Handles are committed only after delivery succeeds. Omitting `deliver` uses the successful in-process return as the delivery boundary.

`whole_asset`, `catalog`, `exact_selection` and `expand` consume Core-provided ordering and mandatory support. Host scope cannot remove a mandatory selected node or return a success-shaped partial catalog/asset index. Any denied required entry rejects the complete mode without hidden identifiers or counts. Asset-level risk and extensions remain typed declarations in the modes that disclose the necessary asset declaration; catalog can omit it.

`whole_asset` returns the Core asset closure and may defer judgment bodies behind handles. A ready body-view answer can therefore contain the catalog with zero inline judgment bodies and omit the asset index and handles; `ready` means the requested projection was admitted and delivered, not that every judgment body is inline. Use `catalog` then `exact_selection`, or one session request with multiple `judgment_ids` values, when the task needs those bodies.

Each Node call accepts a path or bytes through Core Node admission and therefore creates a new snapshot. New admission invalidates an old snapshot-bound handle. A custom trusted embedding that retains a snapshot can use pure projection under the same current Host gate; pure projection alone is never a disclosure endpoint. The internal reference pipeline tests this lifecycle without adding a production injection or mint API.

Browser Core admits stored and deflated bytes synchronously through the shared implementation. Browser Read also accepts a retained Core snapshot for expansion. Node execution of a browser entry is not proof of a browser engine; native browser acceptance, platform coverage and external identity/confirmation services are recorded separately.

The declarations and schema mirror come from the single public semantic source.
The packages do not ship the conformance test issuer. See
[`conformance/README.md`](../../conformance/README.md) for the public suite
routes and
[`docs/current-release-support.md`](../../docs/current-release-support.md)
for the dated implementation status and the remaining external proof limits.
Independent acceptance records are internal evidence and are not part of this
package or this repository.

For an exact judgment selection, Read preserves the entire Core method value: native declaration, declared/undeclared field presence, original content and every supported interpretation body. It does not parse extension content or infer mechanisms from prose. An invalid explicit component prevents disclosure before Host evaluation. Profile absence remains explicit; a declared component must still satisfy its R2 role and native method requirements. Full-envelope budgeting includes all repeated raw and interpreted bytes, with no criteria truncation or partial semantics.

Read also supplies the complete Core-owned `IRNode_judgment.static_policy_interpretation` from the explicit `/2` carrier and its new definition digest as mandatory selected content. `priority` means a single first matching candidate in the explicit direction: a true entry requires every earlier condition to be explicitly false, an unknown prior condition blocks later candidates, and fallback requires every condition to be explicitly false. Read communicates these common static semantics; it neither evaluates conditions nor asserts that any candidate was actually selected. It never rewrites the rule from prose or changes an asset to fit this finite strategy. Publication, Studio creation, Reader presentation and other consumer support remain separately verified responsibilities.

## Budget, surfaces and tokens

`budget_bytes` limits the complete final JCS `read_envelope`, not the printed
model-view body. The measured envelope includes the envelope metadata, receipt,
verification, content and its own `budget` object; `budget.required_bytes` and
`budget.actual_bytes` report that measure as fixed-width decimal strings. Content
is never truncated to fit. A body that fits inside a budget does not imply the
read will be accepted, because the envelope also carries the contract, receipt,
verification, states and the budget fields themselves.

`--view body` is the author body plus one fingerprint. It omits the target index,
the expansion handles and the envelope fields; the fingerprint names what was
omitted and how to recover it. `--view raw` prints the library envelope unchanged,
including the handles; `--view full` is a model view and may be smaller than raw
(and may omit a handle). Use `--view raw` or a rejection envelope for the budget
measure, and the session route to resolve handles. The modes answer different
questions: `catalog` lists judgment ids without bodies; `exact_selection` returns
the selected judgment with its mandatory closure; `whole_asset` returns the Core
asset closure and may defer targets behind expansion handles.

Byte counts are UTF-8 bytes of canonical JSON, not model tokens. The CLI does not
tokenize; obtain token usage from the Host/model API.

### Compact client projection

The `/compact-view` entry works in browser and Node bundles. Use it after
the normal Read admission and Host delivery, including for protected assets.
It uses the body the Host delivered and performs no additional reads.

```js
import { projectModelView } from '@aikdna/kdna-read';
import { compactReadResult } from '@aikdna/kdna-read/compact-view';

const body = projectModelView(readResult, { mode: 'exact_selection' });
const compact = compactReadResult(body, {
  maxBytes: 64 * 1024,
  budgetStrategy: 'degrade',
  includeHandles: false,
});
```

The `kdna.read.compact/1.2.0` JSON groups the selected judgments in the requested
order, keeps related judgments separate, emits deterministic `loaded_judgment_ids`
(selected union related judgments, updated dynamically if Tier-2 degradation drops
support-only peers), eliminates duplicate local restriction
mirrors and verbatim `result` copies already present in judgment bodies, scopes
peer-only attachments to the selected judgments, preserves expanded `revisions`,
and surfaces lightweight asset orientation (`asset_uid`, `summary`, `purpose`,
`creator`, `license`, `history`) plus `trust` (`action_authorization`,
`confirmation`, signature/checksum status). Passing `target: { kind, id }` on an
`expand` result emits a focused target-only projection with its direct support.
`projectAssetOverview` (`kdna.read.overview/1.0.0`) projects a single-call bounded
asset overview (orientation, trust, sections/catalog, worldview, `value_order`,
asset boundaries/misuse, conflicts, and lightweight metadata headers for revisions,
shared declarations, sources, and examples including `adopted_judgment_ids`) with
parity across plaintext and unlocked protected assets under a hard `maxBytes`
budget (`reject` or RFC-0005 safety-first `degrade`).
Rejected or withheld reads pass through unchanged.

The optional `maxBytes` caps the compact JSON after projection. With the default
`budgetStrategy: 'reject'`, exceeding `maxBytes` throws a `RangeError` with
`code: 'READ_BUDGET_INSUFFICIENT'` and `requiredBytes`. With
`budgetStrategy: 'degrade'`, compression follows RFC-0005 priority order
(dropping auxiliary metadata, examples/background materials, prose reasons,
support-only peers, and worldview prose before touching any safety constraint)
and emits `truncation_diagnostic`; an unbreakable safety floor preserves
selected core expressions, boundaries, conditional exceptions and their
conditions, misuse warnings, `value_order`/`role` declarations, and
`conflict`/`qualify` brakes, throwing `READ_BUDGET_INSUFFICIENT` with
`floorBytes` if that floor still exceeds `maxBytes`.

For concurrent multi-asset or multi-edition reads (for example, localized
editions sharing an `asset_id` and `asset_version`), bind one isolated Host
provider per open artifact and disambiguate handles with `artifact_digest` in
`resolveExpansionHandle`. The original Read result remains available for full
contract and audit detail. Consumers that require the exact
`kdna.read.compact/1` JSON should continue to use the CLI at their pinned
coordinate. Adopt `1.2.0` by its explicit contract identifier when migrating
clients that consume the compact projection.

## Protected browser Read candidate

Use `@aikdna/kdna-read/protected-sections-browser` with an operation and normalized request returned by the [Core browser adapter](../kdna-core/README.md), plus its independently trusted Read authority. `createTrustedProtectedPayloadHostJson(observeJson, deliver)` creates the Host provider: `observeJson` returns closed observation JSON for the exact supplied binding and scope; `deliver(result, token)` acknowledges delivery with literal `true`. Call `readProtectedSectionBrowser(operation, request, authority, host)`. The [generated declarations](src/protected-sections-browser.d.ts) define all three callables.

If the Host hands the result to an external sink, use `commitProtectedSectionTransport` with that one-use delivery token during the delivery callback. It rechecks current authority and Host scope before the sink; the sink acknowledgement must be synchronous literal `true`. Delivery and commit histories describe local handoff, and do not certify remote receipt. Dispose the Core operation when finished; its handles and retained projection authority then close.

This candidate uses `kdna.protected-browser-read/0.1.0-candidate` and accepts either the base container `0.5.0` / `kdna.read/0.6.4` tuple or the `0.6.0` `ProtectedManifest06Candidate` (`CandidateVersionTuple06`) tuple when matched to an exact browser-admitted origin. The original browser admission consumes Host-supplied container bytes, plaintext and unlock observation; that triple is no proof of decryption or ciphertext/plaintext authentication. This Read performs no new decryption or physical read. Its `host_supplied_triple` observations and receipts confer no authority; current Read authority and independent Host scope govern disclosure. Node native-section witnesses cannot substitute for the genuine browser origin. Browser-engine, installed-consumer and publication acceptance remain separate.

## Supplied-content analysis

The optional `/analysis` entry is data-only. `summarizeRead(envelope)` and `compareReadSelections(before, after)` clone and check current Read-envelope schema shape; they do not admit transport, mint a Core witness, disclose additional content or increase authority. See [`src/analysis.d.ts`](src/analysis.d.ts) for inputs, result fields and explicit proof limits.

`summarizeRead` distinguishes a supplied producer definition, a supplied formation rule and an authored static result. Every current-run result remains `not_evaluated`. Its dependency inventory is disclosed-only, not a statement that missing/omitted upstream results exist or that a complete asset inventory was supplied. Declarations and authorship claims keep their declared provenance; they do not verify identity or authorization.

`compareReadSelections` requires ready selected closures for the same asset, protocol tuple and source judgment; versions may differ. Unselected catalogs, absent closures and ambiguous source identities reject. Comparison uses role, ownership and source identity plus complete nested values, normalizing only known wrapper references. A fresh request/snapshot or version-wrapped node ID alone does not become a domain-content change. Exact input asset/tuple, request, snapshot, digests, receipt and budget remain in `input_bindings` for review.

Domain content, shared declarations and metadata changes are reported separately. An ownership or attribution change is not automatically harmless; metadata explicitly requires review and is not certified equivalent. Opaque omitted target identities can leave `supply_scope.changed:null` even when observed supply shape matches. Neither unchanged supplied domain values nor equal supply shape proves behavioral equivalence, whole-asset equality, current-task results, improved quality or authority. Consumers must inspect these limits before inheriting a prior conclusion.


## Explicit Protection Node surface

Read `0.7.0-rc.protection.2` with Core `0.30.0-rc.protection.1` records the historical introduction of this surface. The current source package and exact Core peer are stated above. The explicit `/protection-node` entry follows [protection admission](../../specs/protection-admission.md). Closed generated declarations define credentials, trusted providers, opaque operations and disclosure results. Ordinary root/browser APIs retain capability refusal; they do not gain implicit secret handling or I/O. Its current artifact requires its own package/runtime evidence; this source description makes no account-service, product-adoption or publication claim.

Remote transport admission first validates the current Read schema. For schema-accepted ready and rejected responses, it then compares every observable non-null asset, A/C/E digest and body/receipt snapshot binding. Rejected envelopes retain their null information; a non-null receipt snapshot still binds to a non-null caller expectation. The catalog reading mode remains supported. The historical ReadEnvelope status `catalog_only` is outside the current schema and is rejected before these binding comparisons; retained defensive code does not make that status admissible. Transport validation does not add snapshot, authorization or action capability.

## Explicit key-grant issuer boundary

Core `0.31.1-rc.grant.2` / Read `0.7.2-rc.grant.2` are historical introduction coordinates, not the current package identity. The current bound Core includes the Node-only `@aikdna/kdna-core/key-grant-issuer-node` subpath with `getExternalGrantIssuerContract()` and `issueExternalKeyGrantForAsset(bytesOrAbsolutePath, options, secrets)`. All signed fields and `timeout_ms` are explicit. The issuer authenticates actual encrypted bytes before wrapping a device grant. Its R2 admission observation preserves complete admission or body-free rejection; unsupported critical meaning cannot enter a catalog fallback. It discloses existing grant metadata, never Payload/IR/CEK, and does not authorize account membership, Read scope or actions. Caller pins issuer identity independently. See `specs/external-grant-issuer.md` in the source distribution.

Four in-flight slots remain owned until I/O and handle closure settle. The unchanged synchronous grant primitive cannot be preempted; deadline checks before/after it and before publication prevent a late grant result, not internal computation already in progress. Account service final transaction/deadline/revocation is separate. Ordinary APIs, protection profiles, tuple and byte domains are unchanged; Read retains protected delivery expiry/history and transport observable-binding checks.

`/package-set-node` delivers an ordinary PackageSet read through the installer's own Host. It consumes the selected member as the genuine Core snapshot the `@aikdna/kdna-core/package-set-node` admission already produced, so it never re-parses a container or rebuilds a judgment, and it never creates a second control observation: the pure `inspectCandidate` pre-check is used because `admitReadRequest` consults the trusted control observer even for a malformed candidate. The own Host pins `host_id` and `host_epoch` on every observation, including the first and the post-sink one, because the shared gate compares Host identity only when `handle` is non-null and this line always fixes `handle: null`. Exactly one synchronous `sink` call is made and only a strict `true` confirms delivery; a `false`, a throw or a returned Promise is `delivery_unconfirmed`. A delivered token is opaque, is minted only after the last await and a final synchronous member recheck, and proves only that a past delivery happened. `sealPackageSetHandoff` and `admitPackageSetHandoff` correlate that past delivery with an independently admitted Plan and return `claims_not_authenticated`: they grant no Read scope, no execution permission and no handle. A protected PackageSet is **NOT SUPPORTED** by this surface and is not implied by it; a catalog-only or otherwise snapshotless member follows the existing `READ_CORE_INVALID` path instead.
