# ADR-001: Offline-first storage and multi-device sync

**Status:** Proposed for EVL-114 review. Revised on 1 December 2026; the open decisions are listed at the end.
**First draft:** 29 September 2026 (single cash-register writer). This revision replaces it.

## Context

- Karma runs on **at least 2 tablets and 3 phones at the same time** (Levi, 24 November 2026). All of them capture operations: waiters take orders on phones and the register charges on a tablet. An account opened on a phone must show up on the register tablet.
- The network must never block a sale.
- The business signs in with one Supabase account (Carlos's, `abboth.com@outlook.com`). Staff use the roles **Admin**, **Barra** and **Mesero**, each with a PIN, as sub-accounts of that account (EVL-118 [C], [D]).
- Customer data (name, phone, delivery address) travels inside order headers. Loyalty needs it (EVL-196), so it is kept, behind RLS and the privacy notice (EVL-202).

### What exists today (`main`, 1 December 2026)

Every device keeps a **journal** of immutable command batches in RxDB over IndexedDB (`src/data/rxdb-storage.ts`). State is rebuilt by replaying the journal in local append order (`replay` / `applyBatch` in `src/domain/journal.ts`). Tabs on the same device share the journal through Web Locks, and saves and charges carry `expectedVersion` so a stale tab is rejected with `account-changed`. See `docs/architecture.md`.

Nothing leaves the device yet. EVL-126 [C] (push queue) has failing tests on branch `evl-126-c-cola-de-sincronizacion`; [D] adds Supabase.

Three things in the current code assume a single device and must change before devices share a journal:

1. **`applyBatch` trusts every batch.** The rules (`expectedVersion`, `table-unavailable`, "already paid") run only when the deciding device builds the batch. Replaying another device's batch applies it blindly, so a second `order-saved` silently replaces the first device's lines, and a second `sale-closed` silently replaces the first payment.
2. **Folios are one counter.** `folioFor(state.lastFolioNumber + 1)` gives `A-0005` to two devices that each create an account while offline.
3. **The first draft's single writer.** It allowed one "active cash-register writer" with a lease. That contradicts two tablets and three phones that all capture and charge.

## Decision

### 1. The journal is the only thing that syncs

Batches travel unchanged, in both directions. No mutable document is replicated, and state is never sent: every device derives it by replaying the same batches.

### 2. The server is an append-only log

Supabase Postgres has one table, `command_batches`:

| Column        | Meaning                                                                        |
| ------------- | ------------------------------------------------------------------------------ |
| `server_seq`  | `bigint generated always as identity`: the one order every device replays in   |
| `command_id`  | unique; the batch's `commandId`                                                |
| `device_id`   | the device that decided the batch                                              |
| `batch`       | the complete `CommandBatch` as `jsonb`                                         |
| `received_at` | server time, for diagnostics only                                              |

RLS allows the business account to insert and select, and nobody to update or delete. Pushing a `command_id` that already exists with identical content answers "duplicate"; with different content it answers "conflict" and changes nothing. That is `receiveBatch` in the EVL-126 [C] tests.

### 3. Push own batches, pull everyone's

- **Push (EVL-126 [C], [D]).** Each device sends its unacknowledged batches one at a time, in local order, and stops at the first failure so that later batches never overtake an earlier one. An acknowledgement is stored locally, apart from the batch.
- **Pull (new).** Each device keeps a checkpoint, the highest `server_seq` it has. It asks for `server_seq > checkpoint` when it starts, when it reconnects, and when Supabase Realtime announces an insert. Polling is a fallback if Realtime drops.

### 4. One order for everyone: the server sequence

A device's journal has two parts:

1. **Confirmed:** every batch the server has, its own and other devices', in `server_seq` order.
2. **Pending:** its own batches the server hasn't acknowledged yet, in local order, after the confirmed ones.

State = replay(confirmed) followed by replay(pending). When a pulled batch arrives, it goes into the confirmed part, and the pending part is replayed again on top of it (a rebase). Replay is deterministic, so two devices that have seen the same confirmed prefix have the same state. Nobody waits for the server to keep selling. The server only fixes the order afterwards.

Timestamps (`at`) stay device-local time with offset. They are shown and reported, but never used for ordering, so a wrong clock moves a time on a ticket, not a result.

### 5. Replay detects conflicts instead of trusting the deciding device

An event that depends on the state it was decided against records that state:

- `order-saved`, `comanda-sent` and `sale-closed` (and EVL-125's cancellations) carry the order's `baseVersion`.

On replay, if the order's current version is not `baseVersion`, the batch is **kept in the journal but not applied**. It is listed as "requiere revisión", together with the account it targeted. This is EVL-157 [A]. Nothing is overwritten and nothing is dropped. Every device reaches the same verdict, because they all replay the same order.

Consequences:

- **Two devices edit the same account offline.** The first one the server receives wins. The other one's edit waits for review, and both versions are kept.
- **Two devices charge the same account.** The second `sale-closed` is a conflict. Admin sees that the account was charged twice and corrects it with EVL-125 [C] (anulación). Money is never merged or replaced.
- **Comanda progress** (`preparation-advanced`) needs no version: kitchen state only moves forward. A step that arrives late on replay is recorded in `statusHistory` and doesn't move the status backwards.

### 6. Last write wins only where no money is involved

Menu edits (`product-updated` and the other menu events), table count and product availability merge field by field. Whatever comes later in server order wins. Admin sees the result on every device. Two products created with the same name on two offline devices both survive (EVL-198 [C] can't see across devices). They can be renamed afterwards.

### 7. Folios are per device

Each device gets a letter when it is enrolled (§8): the first is `A`, then `B`, `C`… Its folios are `<letter>-<n>`, counting only its own accounts. A device can print a folio offline, folios never collide, and the existing `A-` folios stay valid.

### 8. Devices and sign-in; no single writer

- **Enrolment.** A device is enrolled by signing in once with the business account (Supabase Auth, EVL-118 [D]). Enrolment stores the device's ID and folio letter. Staff then unlock it with their PIN.
- **No single writer.** Any enrolled device may charge when the person signed in has a role that allows it (Admin, Barra). §5 handles two devices charging the same account. The cash-register lease from the first draft is dropped.
- **Users are journal events.** Users, roles and PIN digests are journal events (EVL-118 [C]), so they reach every device. A four-digit PIN protects only on a trusted device. The real gate is the business account on the device.
- **Revocation.** Signing a device out in Supabase revokes its session. A device that is offline keeps working until it reconnects; that is accepted.

### 9. Without internet, devices don't see each other

There is no device-to-device sync on the local network. During an outage:

- every device keeps selling;
- devices converge when the connection returns;
- an account opened on a phone doesn't reach the register tablet or the kitchen until then.

A mobile-data fallback (a phone hotspot, or a router with LTE backup) keeps them connected. That is far cheaper than LAN sync. How often the café's internet fails is a question for Carlos.

### 10. Backups

The Supabase copy is operational, not a historical backup. EVL-111 still applies: Karma doesn't promise automatic history, and the owner keeps manual exports (EVL-127). The Supabase Pro plan, with daily backups kept 7 days, is the production target; check current pricing before budgeting.

## Alternatives considered

| Option                                                        | Why not                                                                                                                                                                                         |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single cash-register writer with a lease (first draft)        | Contradicts several devices that capture and charge.                                                                                                                                            |
| RxDB's built-in Supabase replication                          | Built for mutable documents with last-write-wins conflict handling. Our batches are immutable, and we need the server's sequence and the duplicate/conflict answer. Revisit if the custom pull code grows. |
| Server re-validates every command (domain rules in Postgres)  | Duplicates the domain in SQL. Deterministic replay already gives every device the same verdict.                                                                                                 |
| CRDTs (Automerge, Yjs)                                        | They merge concurrent edits automatically, and money must not merge silently. Adds a large dependency.                                                                                          |
| Line-level events instead of whole-order `order-saved`        | Two waiters adding to the same account would merge without a conflict. That is a larger change to the journal. Revisit if conflicts on the same account turn out to be frequent (decision 2 below). |
| LAN sync (WebRTC or a local hub)                              | WebRTC needs a signalling server, which means internet. A hub is one more device to maintain. A mobile-data fallback is cheaper.                                                                |
| Supabase as the only write store                              | An outage stops sales.                                                                                                                                                                          |

## Plan

| Step                                                                 | Where                     |
| -------------------------------------------------------------------- | ------------------------- |
| Push queue: rebase the red tests on `main`, remove their comments    | EVL-126 [C]               |
| `command_batches` table, RLS, local acknowledgements                 | EVL-126 [D]               |
| Pull, checkpoint, Realtime and rebase (§3, §4)                       | New slice, see decision 1 |
| `baseVersion` on events, conflicts kept on replay (§5)               | EVL-157 [A], moved to M1  |
| Device enrolment and folio letters (§7, §8)                          | EVL-118 [D]               |
| Users as journal events                                              | EVL-118 [C]               |
| Snapshots, so startup doesn't replay months of five devices          | Later; measure first      |

`docs/domain/order-lifecycle.md` drops its single-writer rule in the same change as this ADR.

## Open decisions (Levi)

1. **Where does pull live?** Recommendation: a new EVL-126 [E], "Recibir las operaciones de otros dispositivos", so that M1 holds the whole sync.
2. **Two devices editing the same account.** Recommendation: a version check on the whole account now (§5), and line-level events only if conflicts turn out to be frequent. In a café, one waiter usually owns a table.
3. **Folio letters per device** (§7). Recommendation: yes. The alternative, a folio assigned by the server, doesn't exist offline, and the ticket needs one.
4. **Conflict detection in M1.** Recommendation: yes. Pull makes conflicts real, so EVL-157 [A] has to ship with it. The resolution screen can stay in M3; until then, Admin sees the "requiere revisión" list.
5. **Outage behaviour** (§9). Recommendation: accept it and ask Carlos how often the internet fails and whether a phone hotspot is an option.
