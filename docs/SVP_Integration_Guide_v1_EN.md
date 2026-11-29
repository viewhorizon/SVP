# Architecture and Integration Guide — SVP Ecosystem
### Global Voting and Points System

| Field | Value |
|---|---|
| **Version** | 1.0 — Final |
| **Date** | November 2026 |
| **Audience** | Developer agent for the SVP core and for client platforms (Global Inventory, Ranking, Local Inventories) |
| **Purpose** | Master integration document: economic model, business rules, linking requirements and API contract |

---

## Index

1. [Vision and Tech Stack](#1-vision-and-tech-stack)
2. [Economic Model and Points Formula](#2-economic-model-and-points-formula)
3. [Voting Rules and Security](#3-voting-rules-and-security)
4. [Identity and Authentication](#4-identity-and-authentication)
5. [Information Required to Link a Platform](#5-information-required-to-link-a-platform)
6. [API Contract (Platform ↔ SVP)](#6-api-contract-platform--svp)
7. [Asset Management and Bidirectional Economy](#7-asset-management-and-bidirectional-economy)
8. [Design Notes for Internal Game Mechanics](#8-design-notes-for-internal-game-mechanics)
9. [Next Steps for the Developer Agent](#9-next-steps-for-the-developer-agent)
10. [Decision Log](#10-decision-log)

---

## 1. Vision and Tech Stack

### 1.1 Role of the SVP in the ecosystem

The SVP (Voting and Points System) is the central infrastructure of the platform ecosystem. It acts as the **Central Bank and Ledger**: it does not manage the internal logic of games or client platforms, but guarantees a unified and auditable economy.

**Core responsibilities:**

1. **Platform registration** — each client platform receives a unique `platform_id` and its `platform_secret`.
2. **Activity logging** — reception of validated hours reported by authenticated platforms.
3. **Points calculation** — application of the official formula and crediting to the user's history.
4. **Voting management** — local and global votes on activities.
5. **Asset ledger** — freezing, release and valuation of points tied to objects.
6. **Identity** — central Identity Provider (IdP): issuance and validation of JWTs.

**Key rule:** the SVP **does not actively push points** to platforms. Platforms *query* the balance (`GET /balance`) and *request* debits (`/spend`), credits (`/valuations`) or releases (`/release`). The SVP is the Single Source of Truth for the ecosystem economy.

### 1.2 Definitive Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | React + TSX | Deployed on Vercel |
| Backend | NestJS | Migrated from Express; serverless deployment on Vercel |
| Database | PostgreSQL (Neon) | Immutable ledger and source of truth |
| Cache / Security | Redis | Distributed rate limiting and voting-threshold control |

### 1.3 Historical note

The initial prototype was a Telegram chatbot backed by MongoDB. That architecture was discarded for the SVP core: the definitive system uses **PostgreSQL hosted on Neon** (serverless, integrated with the Vercel deployment flow). The original bot README remains only as historical reference for concepts (daily votes, daily points, transfers) that **do not apply** to the current model.

---

## 2. Economic Model and Points Formula

### 2.1 Official Formula

```text
total_points = ((global_votes + local_votes) ÷ worldwide_similar_activities_count) × registered_user_activity_hours + svp_voting_bonus
```

**Components:**

| Term | Meaning | Defined by |
|---|---|---|
| `local_votes` | Votes on a local instance/brand within a domain | User |
| `global_votes` | Votes on the domain-level activity across platforms | User |
| `registered_user_activity_hours` | Registered user's formal work hours, verified against work time-card and payslip | Linked platform (source evidence) |
| `worldwide_similar_activities_count` | Global population count for the matching similar-job/activity code; precise counting rule is listed below | SVP (anti-inflation divisor) |
| `svp_voting_bonus` | Additive participation incentive for engagement on SVP or linked platforms; not a vote multiplier | SVP |

### 2.2 Definition of Activities

An **activity** is formal work performed by a registered worker within a domain, not an internal digital event of a game. A domain can have global and local scopes (for example, hair-salon activity globally and a specific salon brand locally); similar activities are the specific jobs/tasks within that domain (for example, hairdresser).

The divisor is global for the matching similar-activity code. The clarified example uses a population of 150 similar activities/workers. The exact population unit and active-registration snapshot rule are still open; the agent's default proposal is one distinct active SVP worker profile per canonical activity code at calculation time, versioned and recorded with the ledger entry.

### 2.3 Generation Flow

```text
Registered user performs formal work and records hours
        ↓
Platform validates and reports hours → POST /api/v1/activity
        ↓
SVP logs hours in the user's ledger
        ↓
User votes on activities (local/global) → POST /api/v1/votes
        ↓
SVP computes: ((global_votes + local_votes) ÷ similar_activities_count) × registered_user_activity_hours + participation_bonus
        ↓
Points credited (permanent)
```

### 2.4 Immutability of Points

Points earned from hours of activity represent the user's **real work** and are **permanent**: they are never removed from the total history. Practical consequences:

- Buying an object **freezes** (locks) points; it does not destroy them.
- Melting an object **releases** the frozen base points: the user always recovers the original investment.
- Object depreciation changes the Vault object's properties/market value only; it never debits SVP points or changes the fixed base lock.

---

## 3. Voting Rules and Security

### 3.1 Unlimited votes

There is no daily vote limit. A user may vote on as many activities as desired.

### 3.2 Two-Phase Anti-Abuse System

To prevent unlimited votes from degenerating into meaningless spam:

1. **Phase 1 (single click):** the first N votes from a user are registered with a single click.
2. **Phase 2 (criterion/confirmation):** once the threshold is exceeded, the system requires a confirmation step with a criterion (the `criterion` field) before registering the vote.

The threshold N is configurable by the SVP.

### 3.3 Distributed Rate Limiting (Backend)

Mandatory technical backing: implement `distributedRateLimit.ts` with Redis to limit the voting rate (example: at most 1 vote per second per user/IP, or 100 votes per hour). This prevents automation via scripts without restricting legitimate users.

---

## 4. Identity and Authentication

### 4.1 The SVP as Identity Provider (IdP)

- **Forbidden:** client platforms creating their own SVP users or replacing SVP authentication.
- **Mandatory for user-facing actions:** validate the SVP-issued JWT and derive `user_id` from its `sub` claim. For M2M work reports, use an SVP identity linked to that platform with recorded user consent; do not trust a submitted `user_id` by itself.

### 4.2 User Flow

```text
User → Login on SVP → JWT issued
        ↓
Platform receives the user's JWT
        ↓
Platform validates the JWT against the SVP
        ↓
Access granted + user_id known
```

Header for user requests: `Authorization: Bearer <user_jwt>`

### 4.3 Platform → SVP Authentication (M2M)

For M2M operations (including activity reports, valuations, and Vault lock transfers), each platform signs the request with its provisioned secret. Never send the raw secret in request headers.

Required headers:

- `x-platform-id: <id>`
- `x-platform-key-id: <key-version>`
- `x-platform-timestamp: <Unix seconds>`
- `x-platform-nonce: <unique random value>`
- `x-platform-signature: v1=<HMAC-SHA256 hex>`
- `Idempotency-Key: <stable operation key>` for every mutation

The canonical HMAC input is `PLATFORM_ID + "\n" + KEY_ID + "\n" + UPPERCASE_METHOD + "\n" + RAW_REQUEST_TARGET + "\n" + TIMESTAMP + "\n" + NONCE + "\n" + IDEMPOTENCY_KEY + "\n" + HEX(SHA256(raw_request_body))`. `RAW_REQUEST_TARGET` is the exact path and query string received on the wire; do not reorder query parameters or re-encode it before verification. Timestamp is base-10 Unix seconds, nonce is at least 128 random bits encoded as base64url, and digest/signature hex is lowercase. For read-only requests, use `-` as the idempotency-key value. Accept timestamps within 5 minutes; reject reused nonces for the platform. Verify and consume the nonce atomically with request processing. The signing key is provisioned once through a secure onboarding channel, stored encrypted under KMS/HSM-backed key protection, and never logged or transmitted in request headers. Rotate every 90 days, keep old/new key IDs valid for a 24-hour overlap, and revoke immediately on suspected compromise.

---

## 5. Information Required to Link a Platform

Any platform wishing to integrate with the SVP must provide the following information, organized into four blocks.

### Block A — Platform Registration (Onboarding)

| # | Field | Description | Example |
|---|-------|-------------|---------|
| A1 | `platform_id` | Unique identifier assigned by the SVP | `inventory-global` |
| A2 | `platform_secret` | One-time provisioned HMAC signing key; never sent in request headers; stored encrypted in the SVP's KMS/HSM-backed secret store and in the partner's secret manager | `••••••••` |
| A3 | Commercial name | Human-readable name | `Global Inventory` |
| A4 | Platform type | Functional category | `inventory`, `ranking`, `local` |
| A5 | Technical contact | Integration owner | `tech@platform.app` |
| A6 | Optional callback URL | Not used for balance/point pushes in v1; reserve for separately specified signed async events | `https://.../svp/webhook` |
| A7 | Estimated volume | Expected reports/day (sizing) | `~5,000` |

### Block B — Activity Data (per report)

| # | Field | Type | Required | Description |
|---|-------|------|-------------|-------------|
| B1 | `user_id` | string | Yes | Canonical SVP identity linked to this platform with recorded user consent; never an arbitrary platform-created ID |
| B2 | `activity_code` | string | Yes | Stable SVP taxonomy code for the similar job/activity (e.g. `hairdresser`) |
| B3 | `activity_name` | string | Yes | Human-readable formal job/activity label |
| B4 | `activity_hours` | float | Yes | Registered user's hours verified against their work time-card and payslip |
| B5 | `evidence.verification_ref` | string | Yes | Opaque reference to the secure verification record; do not send raw documents |
| B6 | `session_id` | string | Yes | Traceability and idempotency; unique per platform |
| B7 | `timestamp` | ISO 8601 | Yes | Moment of the report |

### Block C — User Identity

| # | Requirement | Detail |
|---|-----------|---------|
| C1 | Valid JWT issued by the SVP | Required for actions on behalf of the user |
| C2 | Unified `user_id` | Recognized by the SVP and all platforms |
| C3 | Token validation | The platform validates the JWT against the SVP before operating |

### Block D — Operational Information (Recommended)

| # | Field | Purpose |
|---|-------|-----------|
| D1 | Supported activity types | Cataloging in the points engine |
| D2 | Hours validation policy | How the platform checks the registered user's time-card and payslip before reporting; minimize and protect evidence data |
| D3 | Expected SLA | SVP sizing |
| D4 | Retry strategy | Internal retry/DLQ so hours are not lost if the SVP goes down |

---

## 6. API Contract (Platform ↔ SVP)

Base URL: `/api/v1`. Format: JSON. Timestamps: ISO 8601.

### 6.1 Activity Reporting (Platform → SVP)

**`POST /api/v1/activity`** — Headers: M2M HMAC headers from §4.3 + `Idempotency-Key` (must equal or be derived from `session_id`)

Request:
```json
{
  "user_id": "usr_abc123",
  "activity_code": "pc_repair_technician",
  "activity_name": "PC Repair Technician",
  "activity_hours": 3.5,
  "evidence": {
    "verified_against": ["work_time_card", "payslip"],
    "verification_ref": "work-verification-001"
  },
  "session_id": "sess_xyz789",
  "timestamp": "2026-04-18T20:00:00Z"
}
```

Response `200 OK`:
```json
{
  "status": "hours_registered",
  "activity_id": "act_987",
  "hours_registered": 3.5,
  "message": "Verified work hours recorded; point calculation follows the v1 formula."
}
```

*Idempotency:* a repeated `session_id` returns the original result without duplicating the record.

### 6.2 Vote Casting (User → SVP)

**`POST /api/v1/votes`** — Headers: `Authorization: Bearer <user_jwt>` + `Idempotency-Key`

Request:
```json
{
  "activity_id": "act_987",
  "scope": "global"
}
```

- `scope`: `global` (domain-level activity) | `local` (specific local brand/activity instance).
- SVP—not the client—decides whether Phase 2 confirmation is required from the user's vote history and anti-abuse policy. The first response returns a confirmation challenge when needed; the follow-up includes its `confirmation_id` and a concise, meaningful `criterion` explaining the vote:

```json
{
  "activity_id": "act_987",
  "scope": "global",
  "confirmation_id": "confirm_123",
  "criterion": "I verified this hairdresser's work in person"
}
```

Response `201 Created`:
```json
{
  "status": "vote_registered",
  "activity_id": "act_987",
  "points_generated_this_vote": 15.4,
  "participation_bonus_applied": 2.0
}
```

### 6.3 Balance Query

**`GET /api/v1/users/{user_id}/balance`** — Headers: `Authorization: Bearer <user_jwt>` or M2M HMAC headers from §4.3.

Response `200 OK`:
```json
{
  "user_id": "usr_abc123",
  "total_points": 1540.75,
  "available_points": 1440.75,
  "frozen_points": 100.0,
  "spent_points": 0.0,
  "breakdown": {
    "local_votes": 12,
    "global_votes": 8,
    "total_hours_accumulated": 45.0,
    "similar_activities_worldwide": 150,
    "total_bonus": 20.0
  }
}
```

- `total_points`: permanent cumulative earned history (immutable; transfers and locks do not change it).
- `frozen_points`: points locked as object base backing.
- `spent_points`: points consumed by any explicitly authorized non-asset spend; the meaning of `lock_asset: false` must be confirmed before implementation.
- `available_points`: current spendable balance, `total_points − frozen_points − spent_points + transfers_in − transfers_out`. Transfers remain inside SVP; lock/release/transfer events do not mint or destroy points.

### 6.4 Activity Catalog

**`GET /api/v1/activities?category=technology`**

Response `200 OK`:
```json
{
  "activities": [
    {
      "activity_id": "act_987",
      "activity_code": "pc_repair_technician",
      "name": "PC Repair Technician",
      "domain": "technology",
      "category": "technology",
      "global_vote_count": 450,
      "similar_activities_count": 150
    }
  ]
}
```

`similar_activities_count` is the formula's divisor; it lets the frontend preview the points to be generated.

### 6.5 Spending / Freezing Points (Points → Object)

**`POST /api/v1/users/{user_id}/spend`** — Headers: `Authorization: Bearer <user_jwt>` + `x-platform-id` + `Idempotency-Key`; the request must also carry the platform's §4.3 signature when submitted by a platform server

Request:
```json
{
  "amount": 100.0,
  "reason": "Object Redemption: Legendary Sword",
  "reference_id": "inv_obj_998",
  "lock_asset": true
}
```

- `lock_asset: true` → **freezes** (does not destroy) the fixed base points required to create that object and returns a `lock_id` (e.g. 20 points for a specific base object).
- `lock_asset: false` → simple spend (consumption with no associated asset).

Response `200 OK`:
```json
{
  "status": "success",
  "lock_id": "lock_555",
  "points_locked": 100.0,
  "remaining_available": 1340.75,
  "transaction_id": "txn_svp_999"
}
```

Response `400` — insufficient balance:
```json
{
  "status": "error",
  "code": "INSUFFICIENT_FUNDS",
  "message": "The user does not have enough available points."
}
```

### 6.6 Asset Valuation (Appreciation / Depreciation)

**`POST /api/v1/valuations`** — Headers: M2M HMAC headers from §4.3 + `Idempotency-Key`

Request:
```json
{
  "user_id": "usr_abc123",
  "reference_id": "inv_obj_998",
  "lock_id": "lock_555",
  "object_revision": 12,
  "property_changes": [{"property": "level", "from": 1, "to": 2}],
  "reason": "Level 2 Evolution"
}
```

Vault is authoritative for the object's identity and verified gameplay properties; SVP is authoritative for every valuation denominated in SVP points and every point transaction. Vault submits signed property/revision evidence to SVP. SVP validates the platform, object reference, owner, active base lock, and monotonic revision, then records the valuation event and any resulting point transaction. Dynamic valuation does **not** mint, burn, unlock, or change the item's immutable 1:1 base cost. Any separately priced property/upgrade purchase is executed and recorded by SVP under the still-to-be-confirmed pricing and consent rules.

Response `200 OK`:
```json
{
  "status": "valuation_recorded",
  "reference_id": "inv_obj_998",
  "valuation_status": "recorded_by_svp",
  "points_balance_changed": false
}
```

### 6.7 Point Release (Object → Available Points)

**`POST /api/v1/users/{user_id}/release`** — Headers: `Authorization: Bearer <user_jwt>` + `x-platform-id` + `Idempotency-Key`; the request must also carry the platform's §4.3 signature when submitted by a platform server

Request:
```json
{
  "lock_id": "lock_555",
  "reference_id": "inv_obj_998",
  "reason": "Object melted by the user"
}
```

Response `200 OK`:
```json
{
  "status": "released",
  "points_released": 100.0,
  "remaining_frozen": 0.0
}
```

The user recovers the base points in full. The object must be marked inactive in the Inventory and will no longer accept valuations for that `reference_id`.

### 6.8 Proposed Vault Object Transfer (Base-Lock Handoff)

This additive route is the agent's proposed API contract to implement the user-confirmed lock handoff; it was not in the original v1 endpoint list and is pending review.

**`POST /api/v1/objects/{object_id}/transfer`** — Headers: M2M HMAC headers from §4.3 + `Idempotency-Key` (same stable value as `transfer_id`)

Request:
```json
{
  "transfer_id": "vault-transfer-001",
  "reference_id": "inv_obj_998",
  "seller_user_id": "usr_seller",
  "buyer_user_id": "usr_buyer",
  "seller_lock_id": "lock_555",
  "seller_consent_ref": "consent_seller_001",
  "buyer_consent_ref": "consent_buyer_001"
}
```

SVP verifies that the signed Vault platform owns the object reference, the active lock belongs to the seller, the buyer is eligible and has at least the locked base amount available, and Vault supplies validated seller and buyer consent references for the authorized transfer. In one database transaction, SVP releases the seller's original base lock and creates an equal-value base lock for the buyer, then records the ownership/lock handoff. If any step fails, none of the balances or ownership records change. In the example, the seller recovers 20 points and 20 points are locked from the buyer. The operation does not include upgrade compensation; that is a separate settlement, not part of the immutable base lock.

Response `200 OK`:
```json
{
  "status": "transferred",
  "reference_id": "inv_obj_998",
  "seller_points_released": 20.0,
  "buyer_lock_id": "lock_556",
  "buyer_points_locked": 20.0,
  "transfer_id": "vault-transfer-001"
}
```

### 6.9 Common Error Codes

| Code | HTTP | Meaning |
|--------|------|-------------|
| `INVALID_TOKEN` / `TOKEN_EXPIRED` | 401 | Invalid or expired JWT |
| `PLATFORM_NOT_REGISTERED` / `INVALID_PLATFORM_CREDENTIALS` | 401/403 | Invalid M2M credentials |
| `INSUFFICIENT_FUNDS` | 400 | Insufficient available balance |
| `ACTIVITY_NOT_FOUND` | 404 | Nonexistent `activity_id` |
| `LOCK_NOT_FOUND` | 404 | Nonexistent or already-released `lock_id` |
| `DUPLICATE_SESSION` / `IDEMPOTENT_REPLAY` | Original success status | Previously processed request; return the original response without repeating the effect |
| `IDEMPOTENCY_CONFLICT` | 409 | Same idempotency key reused with a different payload |
| `REPLAY_DETECTED` | 401 | M2M nonce was already used or the timestamp is outside tolerance |
| `OBJECT_TRANSFER_REJECTED` | 409 | Lock, owner, consent, or buyer funds do not match the transfer |
| `RATE_LIMITED` | 429 | Rate limit exceeded |
| `CONFIRMATION_REQUIRED` | 428 | SVP returned a challenge; submit `confirmation_id` and a meaningful `criterion` |

### 6.10 Cross-Cutting Security, Idempotency, and Audit Requirements

- **Idempotency (plain meaning):** if a client times out and retries a point-changing request, SVP must not apply it twice. Every mutation requires an `Idempotency-Key`, stored durably with the request hash and response. Scope it to the authenticated user or platform plus method/path. Same key + same payload returns the original result; same key + different payload returns `409 IDEMPOTENCY_CONFLICT`. For activity reports, enforce `(platform_id, session_id)` uniqueness as well. A database constraint/transaction—not Redis alone—prevents duplicate financial effects.
- **M2M signatures:** use the §4.3 HMAC-SHA256 canonical request, ±300-second timestamp tolerance, and a cryptographically random nonce. Store `(platform_id, nonce)` under a database uniqueness constraint for at least 10 minutes; a repeated nonce is rejected. Retries use a new nonce but the same idempotency key. Keys are versioned, encrypted at rest with KMS/HSM-backed protection, rotated every 90 days with a 24-hour overlap, and revoked immediately if compromised.
- **JWTs:** issue short-lived (10-minute) RS256 tokens with `iss`, `sub`, platform-specific `aud`, `exp`, `iat`, `jti`, and least-privilege scopes; publish verification keys through JWKS with `kid` and overlap during rotation. User routes must match `{user_id}` to `sub`. For M2M activity reports and balance reads, accept only an SVP identity linked to the reporting platform with active recorded user consent; never trust an arbitrary body/path `user_id` alone.
- **Vote uniqueness and rationale:** enforce at most one vote per `(user_id, canonical_target_id, scope)` in durable storage. Permit one local-brand vote and one domain-level vote when they are distinct targets; never count one vote in both `local_votes` and `global_votes`. SVP decides whether confirmation is required; never trust a client boolean to bypass the threshold. Require a meaningful `criterion` for a confirmation challenge or when a vote is eligible for an economic bonus. Criteria are evidence for review, not an automatic bonus.
- **Points ledger:** confirmed postings are append-only. Correct errors through compensating entries linked to the original. Object valuations are separate records and never issue or remove points.
- **Rate limits:** use Redis for distributed throttling by platform, user, and IP. Keep database uniqueness, balance checks, and lock transitions as the correctness/security boundary.
- **Callbacks:** v1 operations are synchronous and platforms poll the balance endpoint; do not push balance changes through callbacks. If asynchronous event callbacks are added later, deliver from a transactional outbox, sign them, assign immutable event IDs, retry safely, and require receiver deduplication.
- **Signed ledger anchors:** publish an hourly signed checkpoint outside the transactional database to immutable storage in a separately controlled account. Include ledger sequence/high-water mark, chain/hash algorithm version, current chain head, prior anchor hash, signature algorithm/key ID, and UTC timestamp. Serialize the manifest as RFC 8785 canonical JSON and sign it with a non-exportable ECDSA P-256/SHA-256 key in KMS/HSM; rotate annually and on compromise, retaining old public keys. Store in versioned WORM/immutable storage under a separately controlled account, with no personal data in the checkpoint; retain checkpoints for the life of the ledger and seven years after ledger closure. Run a daily independent verifier and alert on missing or invalid checkpoints.
- **Production gate:** do not expose partner writes until required JWT/M2M validation, HMAC replay protection, database idempotency, lock-transfer atomicity, and contract tests pass. Use NestJS and Redis as v1 specifies; migrate the current Express implementation before public partner onboarding.

### 6.11 Endpoint Summary

| Endpoint | Method | Authentication | Purpose |
|---|---|---|---|
| `/api/v1/activity` | POST | M2M HMAC | Report validated hours |
| `/api/v1/votes` | POST | User JWT | Cast a vote and calculate points |
| `/api/v1/users/{user_id}/balance` | GET | JWT or M2M HMAC | Balance + formula breakdown |
| `/api/v1/activities` | GET | Public | Catalog and similar-activity divisor |
| `/api/v1/users/{user_id}/spend` | POST | User JWT + platform | Freeze/spend points (asset creation) |
| `/api/v1/valuations` | POST | M2M HMAC | Submit Vault property revisions for SVP-side point valuation; no point issuance |
| `/api/v1/users/{user_id}/release` | POST | User JWT + platform | Release base points when object is destroyed |
| `/api/v1/objects/{object_id}/transfer` | POST | Vault M2M HMAC | Proposed: atomically release seller base lock and lock same amount for buyer |

---

## 7. Asset Management and Bidirectional Economy

The Inventory (and any platform with appreciable assets, e.g. Ranking with characters that level up) operates under this model.

### 7.1 Golden Rule

Vault is authoritative for object registration, legitimacy, and gameplay properties. SVP is authoritative for user identity, available/frozen point balances, the immutable item-to-point-cost mapping, point-denominated valuation, and all point transactions. Vault reports signed property changes; SVP validates and records their valuation under rules still to be defined. Dynamic property valuation never mints, burns, or reprices the immutable base item cost.

### 7.2 Asset Lifecycle

```text
Create base object: available points → fixed base amount frozen [POST /spend]
Upgrade/downgrade:  Vault reports property changes; SVP validates valuation [POST /valuations; no point change unless SVP confirms a separate purchase]
Transfer object:    seller base lock released; same amount locked for buyer [POST /objects/{object_id}/transfer]
Destroy object:     current owner's original base lock → available [POST /release]
Upgrade payment:    separate from base lock; payment rail/settlement still to be specified
```

### 7.3 Use Case: Switching Games

The user plays game A with an object bought for 100 points. They abandon game A:

1. Melt the object → `POST /release` → recover the full 100 base points.
2. Buy an object for game B → `POST /spend` with a new `reference_id` → new `lock_id`.

Gameplay appreciation changed object A's market value only; it did not create extra SVP points. Its fixed base lock is released in full when the object is destroyed.

---

## 8. Design Notes for Internal Game Mechanics

*This section goes beyond the API contract but guides the design of the Inventory and future games. Managing gameplay impact is the exclusive responsibility of the game/inventory; the SVP only records values.*

**Problem:** gameplay changes and demand may change what another user must pay to acquire an object, without changing the object's fixed SVP base lock.

**Suggested strategies:**

1. **Property changes:** Vault reports verified property revisions through `/valuations`; SVP validates and records any point-denominated valuation. Property updates alone do not change SVP balances or the immutable item cost.
2. **Object transfer:** Vault finalizes an authorized sale and calls `/api/v1/objects/{object_id}/transfer`; SVP atomically releases the seller's fixed base lock and locks the same base amount from the buyer. Do not mutate the existing lock's owner in place.
3. **Upgrade consideration:** treat payment for owner-funded upgrades separately from the base-lock handoff. The v1 settlement rail (SVP points or cash), recipient, and pricing rule must be specified before implementing premiums.

---

## 9. Next Steps for the Developer Agent

### 9.1 Initial Setup

1. NestJS project connected to PostgreSQL (Neon) via an ORM (Prisma or Drizzle recommended for serverless).
2. Redis for `distributedRateLimit.ts`.
3. JWT issuance (SVP as IdP).

### 9.2 SVPMockClient

Implement the mock first (same interface as the real client) so frontend development is not blocked:

- Deterministic data + simulated latency (200–800 ms).
- Error scenarios (DLQ, rate-limit, insufficient balance).
- Coverage of all v1 endpoints plus the proposed Vault base-lock transfer route (8 total if approved).

### 9.3 Initial SQL Migrations

| Table | Key contents |
|---|---|
| `users` | `user_id`, JWT subject, `created_at` |
| `platforms` | `platform_id`, encrypted HMAC key versions, type, status, optional callback |
| `activities` | `activity_id`, stable activity code, domain/category, scope |
| `activity_reports` | `user_id`, `platform_id`, `activity_id`, verified hours, evidence reference, `session_id` (unique per platform) |
| `votes` | `user_id`, `canonical_target_id`, `scope`, `criterion`, timestamp; unique `(user_id, canonical_target_id, scope)` |
| `user_platform_consents` | `user_id`, `platform_id`, scopes, granted/revoked timestamps, consent reference |
| `points_ledger` | `transaction_id`, `user_id`, type (credit/freeze/release/transfer/internal_spend/compensation), amount, reference — **immutable** |
| `valuation_events` | `reference_id`, revision, verified property change, market value, source platform, timestamp — no point posting |
| `asset_locks` | `lock_id`, `user_id`, `platform_id`, `reference_id`, base amount, status (active/released/transferred) |
| `object_transfers` | `transfer_id`, reference, seller/buyer, old/new lock IDs, consent refs; unique transfer ID |
| `idempotency_records` | principal, route, key, request hash, response reference, creation time; unique scoped key |

### 9.4 Sprint Plan (6 × 15–20 days)

| Sprint | Scope |
|--------|---------|
| 1 | SVPMockClient + activity/balance UI + TypeScript types for the contract |
| 2 | Real backend: `POST /activity` + JWT and M2M authentication |
| 3 | First real integration (Ranking ↔ SVP) |
| 4 | Complete voting module (incl. two-phase anti-abuse) |
| 5 | Accounting reconciliation, DLQ, operational alerts |
| 6 | Integration protocol for local inventories + SDK documentation |

---

## 10. Decision Log

| # | Decision | Resolution |
|---|----------|------------|
| 1 | Points model | `((global_votes + local_votes) / worldwide_similar_activities_count) × registered_user_activity_hours + svp_voting_bonus`; the clarified example yields 48 before bonus. The bonus is a participation incentive, not a vote-weight multiplier. |
| 2 | Voting | Unlimited subject to abuse controls; two-phase confirmation with a reason/criterion and Redis throttling; durable per-user/activity/scope uniqueness is required. |
| 3 | Backend | NestJS on Vercel, migrated from the current Express implementation before public platform onboarding. |
| 4 | Database | PostgreSQL on Neon; authoritative balance, idempotency, lock, and ledger state. |
| 5 | Identity | SVP as IdP; short-lived user JWTs with issuer/audience/scope validation. |
| 6 | Platform M2M | `x-platform-id` plus versioned HMAC-SHA256 request signature; raw shared secret is never sent in headers. |
| 7 | Activity definition | Formal work performed by a registered user, organized by domain and similar-activity code (e.g. hairdresser within hairdressing). |
| 8 | Base lock | Each object has a fixed base-point lock; destroy returns the original amount. A sale releases the seller's lock and locks the same base amount from the buyer atomically. |
| 9 | Object economy | Vault validates objects/properties and reports market value; appreciation/depreciation does not change SVP supply or base lock. Upgrade consideration is separate. |
| 10 | Gameplay | Vault owns object/property records; SVP owns point-denominated valuation and all point transactions. Vault submits signed property revisions to SVP via `/valuations`. |

---

*Master integration document. Any change to the API contract requires updating this document and notifying connected platforms.*

---

## Developer-Agent Review Addendum — updated 2026-11-28

This addendum records implementation findings and user-confirmed decisions. The user has confirmed that v1 is the target integration contract. Clarifications received on 2026-11-28 refine the formula denominator, hours evidence, Vault base-lock transfer, and the security defaults below; the current repository still needs to be brought into alignment.

### A. Verified differences from the current repository

| Guide v1 statement | Current implementation observed | Impact |
|---|---|---|
| NestJS backend | The current backend uses Express route factories and `express()` application setup. | The framework migration described in v1 is not reflected in this codebase. |
| Formula `((local_votes + global_votes) ÷ similar_activities) × hours + bonus` | External event ingestion currently calculates `activityHours × totalVotes` (or `score` for an achievement signal), then applies configured source rates and policy rules. The canonical `/api/svp/votes` endpoint grants points from `point_rules`. It does not implement the v1 divisor or `svp_voting_bonus`. | The user confirmed v1 is the target. Example: `((1200 + 1200) ÷ 150) × 3 = 48` points before any bonus. The current calculation must be migrated; this is not an open product decision. |
| Unlimited votes and threshold-triggered `criterion` confirmation | The canonical vote endpoint enforces a configurable daily limit from `point_limits` (fallback 5) and a rate limiter. Its validated request does not implement the guide's two-phase `criterion` field. | Vote limits and anti-abuse behavior contradict the guide. |
| `/api/v1/activity`, `/api/v1/votes`, balance, spend, valuation, release and Vault transfer routes | The repository exposes different contracts, including `/api/events/results`, `/api/v1/events/results`, `/api/svp/votes`, `/api/v1/svp/votes`, `/api/points/*`, and `/api/inventory/*`. The guide's listed paths were not found as implemented routes. | A client built directly against v1 endpoints will not interoperate with the current API. |
| SVP-issued user JWT and signed per-platform M2M requests (`x-platform-id`, key ID, timestamp, nonce, HMAC signature) | User vote routes use the existing `requireAuth` middleware; external event routes rely on the optional shared webhook secret and identity links. The inspected event routes do not validate the target HMAC headers or a Bearer JWT. | Identity and M2M authentication contracts are not aligned. |
| Spending freezes points in an `asset_lock`; melting releases the frozen base | Current inventory routes use a points wallet and ledger with inventory purchase/lifecycle operations; the guide's `spend` / `release` lock contract and `asset_locks` model were not found. | The permanent-earned / available / frozen accounting model is not implemented as described in v1. |
| SVP owns all point valuation and mutations; item cost is immutable | `inventory_catalog.price_spv` can be updated, and lifecycle transfer/destroy/transform accept optional client-provided point values/deltas. | Server-side ledger is used, but catalog cost immutability and SVP-only price determination are not enforced end-to-end. Do not treat the API as Vault-ready. |
| Redis-backed distributed rate limiting | The canonical vote route currently attaches `votesRateLimit`; the guide's Redis-based `distributedRateLimit.ts` requirement is not evidence of an active Redis implementation. | Confirm the production rate-limit backend before claiming distributed enforcement. |

The code supports PostgreSQL and an Express backend, so the high-level database choice aligns; v1's NestJS status does not.

### B. Security finding for external events

`POST /api/events/validate` and `POST /api/events/results` only compare `x-webhook-secret` when `WEBHOOK_SHARED_SECRET` is configured. If the secret is absent, those routes currently continue without it. They do not verify the target `x-platform-id` / key-id / timestamp / nonce / HMAC signature, or Bearer JWT. HMAC handling on `POST /api/webhooks/points/credit` is a separate route and does not secure event ingestion. Do not expose event ingestion publicly on the assumption that v1's authentication headers are enforced.

### C. Contributions and recommendations recorded

1. Treat the points ledger as append-only: never edit or delete a confirmed posting. Correct mistakes with compensating entries linked to the original, preserving the audit trail.
2. Keep operational records (such as profile, catalog, and identity-link data) mutable only where the workflow needs it, and record actor, timestamp, reason, and before/after values. The current identity-link upsert can reassign an existing `sourceApp + externalUserId` to another `svpUserId`; decide whether this requires versioning and explicit approval/audit.
3. A hash chain detects many alterations but cannot alone stop a privileged operator from rewriting the whole chain. The adopted target control is an hourly signed ledger checkpoint outside the transactional database, independently retained with hash/version metadata, timestamp, prior-anchor reference, and a daily verification procedure; this is not implemented in the current code.
4. Interpret gold/Bitcoin as inspiration for scarcity, predictable rules, and verifiability—not as proof that SVP points are money, a marketable asset, or redeemable for external value.
5. Require production event authentication, HMAC over the original request body and timestamp, replay protection, and contract tests before publishing the M2M integration contract.

### D. Direction confirmed by the user — 2026-11-27

- v1 is the target integration specification; its endpoint set is authoritative. Contributions added to the API contract must be implemented, not left as documentation-only proposals.
- Target formula: `((global_votes + local_votes) / worldwide_similar_activities_count) * registered_user_activity_hours + svp_voting_bonus`. The clarified example produces 48 points before bonus: `((1200 + 1200) / 150) * 3`.
- Global/local example: a global hair-salon activity and a local hair-salon brand are rated; the similar-activity denominator is the relevant hairdresser activity population.
- Vault is a linked inventory platform. SVP remains the source of truth for points, point valuation, and every transaction involving points. Vault does not maintain a parallel SVP balance or execute point transactions independently.
- Vault items and their associated properties are acquired using SVP points. Each item has an immutable 1:1 mapping to its point cost (one fixed base cost per item); an existing item's base point cost cannot be repriced. Item properties may change dynamically through gameplay and demand, and these changes do not alter SVP point supply or the fixed item cost by themselves.
- Dynamic property valuation is recorded/authorized through SVP. The precise relationship between a property's market valuation, the immutable item cost, and any optional upgrade purchase/compensation still needs definition; do not infer that property appreciation changes the item's purchase cost or creates points.

### E. Clarifications and implementation checklist — 2026-11-28

#### Confirmed by the user

- [x] The formula is `((global_votes + local_votes) / worldwide_similar_activities_count) × registered_user_activity_hours + svp_voting_bonus`; the worked example yields 48 before bonus.
- [x] An activity is formal work performed by a worker within a domain. Similar activities are the specific jobs/tasks within that domain (e.g. hairdresser in hairdressing); global activity and local brand are different scopes.
- [x] Reported work hours belong to a registered SVP user and are evidenced by their work time-card and payslip.
- [x] `svp_voting_bonus` is an additional incentive for participation on SVP or linked platforms; it is not a multiplier on votes.
- [x] Each Vault item has an immutable one-to-one mapping to its SVP point cost; an existing item's base cost does not change. Items and associated properties are acquired with SVP points.
- [x] Item properties may change dynamically through gameplay and demand. Those changes do not change the item's immutable base cost or create/destroy SVP points.
- [x] SVP alone determines/records point-denominated valuations and executes/records every point transaction; Vault supplies object identity and verified property data, not a parallel point ledger.
- [x] A given object has a fixed base creation lock. Example: creating a base object locks 20 points; destroying it releases those same 20.
- [x] On sale/transfer, the seller's original base lock is released and the same base amount is locked from the buyer. This base-lock handoff is separate from any property/upgrade consideration.
- [x] Vault registers objects and verifies their legitimacy. SVP remains the source of truth for points and lock balances.
- [x] v1 remains the target API; contributions to API contracts must be implemented. The base-lock handoff behavior is confirmed, but the specific transfer endpoint below is an agent-proposed addition pending review; the current backend has not been migrated.

#### Agent security defaults adopted in the target contract

- [x] **Idempotency:** a timeout retry must not apply the same point change twice. A repeated key with the same request returns the original response; the same key with different data returns `409`. Keys are persisted and scoped by authenticated principal + method/path; `(platform_id, session_id)` is unique for activity reports.
- [x] **M2M security:** versioned HMAC-SHA256, five-minute timestamp tolerance, unique random nonce stored durably for replay protection, encrypted keys, 90-day rotation with 24-hour overlap, and immediate revocation on compromise. The raw signing secret is never sent in request headers.
- [x] **JWT security:** 10-minute RS256 access tokens, platform-specific audience, least-privilege scopes, JWKS key rotation, and strict `path user_id == token sub` validation. M2M writes require a linked SVP identity and recorded user consent.
- [x] **Ledger/audit:** append-only postings with compensating corrections, no point issuance through valuation events, hourly signed checkpoints in independently controlled immutable storage, and a daily verifier.
- [x] **Callbacks/rate limits:** v1 is synchronous and balance is pulled, not pushed. Redis is for distributed throttling only; database constraints and transactions enforce uniqueness and balances. Migrate to the guide's NestJS/Redis target before public partner onboarding.

#### Still needs a business or product decision

**Formula, voting, and work evidence**

- [ ] Confirm the denominator unit. Agent default: count distinct, active, registered SVP worker profiles mapped to the same canonical `similar_activity_code` globally—not votes or raw work reports. Snapshot the count, taxonomy version, and calculation time in the points ledger; define the active-status rule and zero/minimum behavior.
- [ ] Confirm vote scope behavior. Agent default: one vote per `(user_id, canonical_target_id, scope)`; a person may vote on both the global domain activity and a distinct local brand. A local vote is counted only in `local_votes`, a global vote only in `global_votes`; do not double-count one event. Confirm how to handle the same logical target at both scopes, and set the confirmation threshold `N` plus moderation/evidence process.
- [ ] Define the verification workflow for matching the user's time-card and payslip, handling discrepancies/corrections, maximum report periods, and evidence retention. Default: store verified hours and an audit reference; keep raw documents private, encrypted, access-limited, and only as long as required.
- [ ] Set exact bonus triggers, award amount, period/cap, and anti-Sybil conditions for eligible participation actions on SVP or linked platforms.
- [ ] Set point precision/rounding and formula-version rules. Agent default: preserve full calculation inputs and use a fixed ledger precision; round only for display.

**SVP balance and transaction semantics**

- [ ] Define `lock_asset: false`: what SVP-internal action consumes/transfers these points, and how is it represented in the SVP ledger? SVP is the only transaction venue; do not implement a burn, external transfer, or balance mutation inside Vault without explicit policy.
- [ ] Confirm exact point precision, rounding, fees (if any), and whether any SVP-point transactions can occur outside the Vault item purchase/lock lifecycle.

**Vault items, immutable cost, and dynamic properties**

- [ ] Define the immutable key for the 1:1 mapping (item ID, SKU, or version), whether it means one fixed point price per item identity, and how reissued/replaced items or new versions receive new costs without changing history.
- [ ] Set the exact base point cost for each Vault item and determine whether quantity purchases simply multiply that fixed cost or whether SVP-authorized fees/discounts exist.
- [ ] Clarify whether dynamic property upgrades are purchased separately for SVP points, and specify their price/recipient, authorization and consent, and whether upgrade ownership follows the object on transfer. All point transactions remain SVP-owned and executed.
- [ ] Define the valuation rule for dynamic properties: affected attributes, demand inputs, precision/bounds, revision ordering and stale-update handling. SVP is the point-valuation authority; valuation cannot modify immutable item cost or SVP point supply.
- [ ] Review the proposed `POST /api/v1/objects/{object_id}/transfer` contract and confirm the consent fields and Vault's responsibility for authenticating both parties. SVP checks owner, active lock, buyer balance, and atomically releases/re-locks the same base amount; `transfer_id` is unique.
- [ ] Confirm whether object sale settlement is only the fixed base-lock handoff or also a separate SVP-points payment for dynamic properties/upgrades; specify payer, payee, and whether the lock transfer is accompanied by a point transfer.

**External activity and platform onboarding**

- [ ] For each linked platform, identify the system owner/technical contact, platform ID, scopes, user identity/consent linking, expected volume, retry/SLA, and evidence of activity reports. Do not share secrets in this checklist.
- [ ] Confirm whether any SVP points may ever be purchased with fiat; this is not implied by Vault purchasing items with already-held SVP points and is out of current implementation scope unless explicitly requested.

These are the remaining business decisions. The security protocol, idempotency behavior, anchor cadence, callback posture, and deployment gate above are agent-selected defaults and do not need additional security-design input unless the user wants to change them.

#### Decision response form

Reply with the IDs and chosen values. “Use default” accepts the agent default stated in the matching checklist item. “Defer” keeps that capability out of production scope; it must not be guessed by implementation. Do not include credentials, raw time-card/payslip files, or other personal data here.

- **F1 — Denominator:** unit, active-worker definition, zero/minimum behavior, snapshot/version requirements:
- **F2 — Votes:** local/global target identity, duplicate handling, threshold `N`, moderation/evidence owner:
- **F3 — Work evidence:** reviewer/verification flow, correction/dispute handling, maximum period, retention:
- **F4 — Bonus:** qualifying actions, award, period/cap, anti-Sybil rule:
- **F5 — Formula precision:** rounding/precision and formula-version transition:
- **T1 — Non-lock spending:** meaning of `lock_asset:false`; transaction types, fees, or explicitly “defer”:
- **V1 — Item cost identity:** immutable key/version and initial base cost per item/SKU:
- **V2 — Quantity and upgrades:** quantity pricing, fees/discounts, upgrade cost/recipient, consent/ownership:
- **V3 — Dynamic valuation:** attributes, permitted inputs, bounds/precision, revision ordering/stale updates:
- **V4 — Transfer settlement:** parties’ consent proof, Vault authentication responsibility, base-lock-only vs additional payment:
- **I1 — Platform onboarding:** owner/contact, platform ID, scopes, identity/consent model, expected volume, retry/SLA, evidence source (no secrets):
- **I2 — Fiat purchase of points:** yes/no/defer; any “yes” requires a separate compliance and payment design review before implementation:
