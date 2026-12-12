# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use one of these private channels:

- **GitHub Private Vulnerability Reporting**: Go to the [Security Advisories](https://github.com/aikdna/kdna/security/advisories/new) page
- **Email**: **hi@aikdna.com** or **security@aikdna.com**

We aim to respond within 72 hours and provide a timeline for resolution within 1 week.
Please do not disclose the vulnerability publicly until we have had a chance to address it.

## Supported Versions

We actively support the latest release for security updates.

| Component | Supported Versions |
|-----------|-------------------|
| KDNA Protocol & Core (`@aikdna/kdna-core`, `@aikdna/kdna-read`) | Latest tagged release (`0.37.16` / `0.13.10`, Container `0.6.0` & `0.5.0`) |
| Official CLI (`@aikdna/kdna-cli`) | Latest minor release (`0.47.x`, Container `0.6.0`) |
| Official MCP Server (`@aikdna/kdna-mcp-server`) | Latest minor release (`0.8.x`, Container `0.6.0`) |
| Legacy Studio CLI / Core (`@aikdna/kdna-studio-cli`, `@aikdna/kdna-studio-core`) | Archived Container `0.5.0` compatibility line (`0.14.0` / `4.1.0`; no new features) |
| Public reference works (`aikdna/kdna-assets`) | *AIKDNA Whitepaper* `2.1.0` (`kdna-whitepaper-2.1.0.{en,zh-CN}.kdna`, Container `0.6.0`) |

Older versions may receive critical security patches on a case-by-case basis.

## Official Packages

Install official KDNA software only from these coordinates:

- **npm** — everything official is published under the **`@aikdna`** scope
  (for example `@aikdna/kdna-cli`, `@aikdna/kdna-core`, `@aikdna/kdna-read`).
  The bare `kdna` package name on npm is an unrelated third-party placeholder;
  do not install it.
- **PyPI (`aikdna`)** — the project owns the **`aikdna`** coordinate on PyPI
  (whereas the bare `kdna` name on PyPI is an unrelated third-party
  placeholder; never `pip install kdna`). **Published versions:** PyPI
  `aikdna==0.6.0` is the stable release and `aikdna==0.8.0rc2` is a published
  prerelease. Both implement the **retired historical Container `0.1.0` /
  Runtime Capsule line** (`kdna.json` + `payload.cbor` + `checksums.sha256`)
  and **cannot** create, validate, or read current **Container `0.6.0`**
  `.kdna` works (such as *AIKDNA Whitepaper* `2.1.0`). The in-repo
  `python-sdk` source candidate `aikdna==0.9.0` does implement native Container
  `0.6.0` with RFC-0024 Tier-0/Tier-1 support, but **`0.9.0` is not published
  to PyPI**: `pip install aikdna` still installs `0.6.0`, and
  `pip install --pre aikdna` still installs `0.8.0rc2`. For all published
  Container `0.6.0` workflows, use the official Node.js packages on npm
  (`@aikdna/kdna-cli`, `@aikdna/kdna-core`, `@aikdna/kdna-read`), or build the
  `0.9.0` source candidate and review its local evidence.

If you find a package that impersonates these names or coordinates, please
report it through the private channels above.

## Current source security boundary

The current [Core](./packages/kdna-core/README.md) and
[Read](./packages/kdna-read/README.md) packages admit captured bytes into a
private snapshot and disclose content only through public Read with independent
trusted control and Host providers. Technical admission does not authenticate
an author, establish content quality or grant action permission.

- **Local password encryption (`Container 0.6.0` — `RFC-0018` Draft / Pre-Audit):**
  Offline password-based AEAD protection (`kdna.encryption.password` /
  `kdna.envelope.aead`, `scrypt-sha256` / `argon2id` KDF + OpenSSL native
  `id-aes256-wrap` `AES-256-KW` key wrapping + `AES-256-GCM` payload encryption
  per [`rfcs/RFC-0018-envelope-aead.md`](./rfcs/RFC-0018-envelope-aead.md)) is
  supported in `@aikdna/kdna-cli` (`kdna protect`, `kdna unprotect`, and
  `kdna read --password-env` / `--password-prompt` / `--password-file` /
  `--password-fd`), Desktop `KDNA Reader`, and the explicit Node protection
  entrypoints (`@aikdna/kdna-core/protection-node` and
  `@aikdna/kdna-read/protection-node`)—permanently without any online account.
  **Audit status notice:** `RFC-0018` (`kdna.envelope.aead` `0.1.0`) is
  currently a **draft — pre-release candidate** that has **not yet undergone an
  independent third-party cryptographic audit**. It is suitable for personal and
  team offline privacy hygiene, and should not yet be relied upon for
  regulated, high-value, or nation-state-grade secrets until an independent
  security audit is completed and a stable profile version is published.
- **Default root/browser admission boundary:** The unprivileged root/browser
  exports of `@aikdna/kdna-core` and `@aikdna/kdna-read` do not accept secrets
  or perform implicit I/O; encrypted containers, signatures, and
  checksums-document admission are refused on the default root/browser surface
  unless routed through the explicit `/protection-node` contract with an
  independently trusted provider. Unsupported metadata always fails closed, and
  optional static Runtime Capsule/Plan reference helpers live separately under
  `@aikdna/kdna-core/execution`.

## Published Core 0.22.0 asset signatures

The following properties belong to the published `@aikdna/kdna-core@0.22.0`
implementation and its matching assets. Current Core/Read source does not export
these signing APIs or admit signed containers. Historical conformance vectors
remain evidence for their own pinned line.

In the published Core 0.22.0 line, `.kdna` assets support the optional `signature.kdsig` bundle
(`kdsig.ed25519`, RFC-0021 M1). Security properties:

- Verification is offline and fail-closed: a malformed, unsupported, or
  unverifiable bundle rejects validation, LoadPlan, and loading. It never
  downgrades to "unsigned".
- The bundle carries its own Ed25519 public key. A valid signature proves
  integrity and key-bound provenance only; trusting the key is the
  consumer's pinning decision (`expectedPublicKey`). Identity binding,
  rotation, and revocation are future RFC-0021 milestones.
- A signature never proves expertise, truthfulness, safety, or fitness for
  purpose.
- Signing keys are the signer's responsibility; this project does not define
  key custody or escrow. Conformance vectors under `conformance/signature/`
  use a public seed that must never be reused for real signing.

## Security Model

For the KDNA Protocol security architecture, see [docs/SECURITY.md](./docs/SECURITY.md).
