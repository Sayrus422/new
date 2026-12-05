# NeuroWeave Collaboration and Provenance Contract

Status: design baseline for NW-06-06  
Schema compatibility: current canonical model/history remain unchanged  
Scope: authorship, review, version ownership, proposal lineage and conflict resolution

## 1. Identity domains

NeuroWeave must keep four identities separate:

1. **Principal** — a human or service identity that owns an action in a collaboration workspace.
2. **Author** — the originator of a model command or Patch Proposal.
3. **Reviewer** — a human principal who accepts or rejects a proposal.
4. **Generator attribution** — provider, model, model/version label and request ID associated with AI-generated proposal content.

A generator attribution is provenance, not an authenticated principal and not an authorization grant. An AI author cannot approve its own proposal. A reviewer identity must be independently authorized by the collaboration service before a shared project accepts a review.

The current browser prototype uses `local-workspace-user` as a local review marker. It is not authentication, account identity or RBAC.

## 2. Version and event ownership

- The canonical model has one monotonically increasing version per accepted semantic command.
- Each command pins `expectedVersion`; a stale command is rejected.
- Successful commands append one immutable history event with actor, provenance, sequence, base/model version, timestamp and previous-event linkage.
- Undo/redo are compensating commands. Existing events are never deleted or rewritten.
- Each shared project has one authoritative event sequence. Clients may hold local presentation state, but presentation state does not own semantic versions.
- A collaboration server must validate the command and authorization against the authoritative current version before appending an event.

The existing history contract is the semantic audit trail. A future collaboration service may add transport/sync envelopes, but must not mutate or overload canonical model semantics.

## 3. Proposal lifecycle and provenance

The Patch Proposal lifecycle is:

`draft → accepted | rejected → applied`

A stale accepted proposal may be rebased only when the complete event suffix proves that its targets and dependencies do not overlap newer changes. Rebase creates a new draft with a new proposal ID, `supersedesProposalId` and `rebase` lineage. The source proposal remains unchanged and the new draft requires a fresh review.

An applied proposal retains:
- original proposal ID and generator attribution;
- author identity;
- human reviewer identity and review timestamp;
- base model version and applied model version;
- operation-level semantic history events with `ai-proposal` provenance;
- rebase lineage, when applicable.

Imported review metadata is not proof of approval. The current runtime gate uses an in-session approval object. A future shared service must replace the local marker with server-validated principal permissions and durable review records.

## 4. Authorization model

Recommended collaboration roles:

| Role | Read | Create proposals | Edit model | Review proposals | Apply accepted proposals | Manage members |
|---|---:|---:|---:|---:|---:|---:|
| Owner | Yes | Yes | Yes | Yes | Yes | Yes |
| Editor | Yes | Yes | Yes | No by default | No by default | No |
| Reviewer | Yes | Yes | No by default | Yes | Yes, after acceptance | No |
| Viewer | Yes | No | No | No | No | No |

Authorization is evaluated per action, not inferred from UI visibility or proposal fields. Organizations may configure separation-of-duties rules, such as requiring a reviewer different from the author. The browser prototype does not implement these roles.

## 5. Concurrency and conflict policy

- Concurrent writes use optimistic version checks; the first accepted command advances the version.
- A later command based on the old version receives a conflict response and cannot overwrite the new state.
- Conflict analysis uses the append-only history suffix to identify changed canonical IDs and proposal references.
- Automatic rebase is allowed only for a complete history suffix with no overlapping IDs, no create-ID collisions and no missing targets.
- Overlap, incomplete history or uncertain dependency scope requires human resolution. NeuroWeave does not perform guessed graph merges or implicit CRDT merges.
- Resolution produces a new proposal or a new explicit semantic command; it never rewrites the original proposal or event history.

## 6. Synchronization and recovery

A future shared workspace service should provide:
- project identity and authoritative model/history version;
- idempotent command submission keyed by command ID;
- append-only event distribution with sequence verification;
- reconnect from the last acknowledged event sequence;
- explicit conflict payloads with current version, changed IDs and affected constraints;
- durable proposal/review records and immutable author/generator attribution;
- audit events for proposal creation, review, rejection, rebase and application;
- permission checks on the server for every mutating action.

Offline clients may create local drafts, but cannot claim shared application until the server confirms the accepted command and resulting version. Duplicate submissions must return the original result rather than append a second event.

## 7. Non-goals and guarantees

- Provider/model metadata does not prove that a named model generated the proposal.
- A local reviewer marker does not provide identity assurance.
- A history event proves that the workspace recorded a command; it does not prove real-world execution or truth of external observations.
- No silent merge, silent overwrite or history rewrite is permitted.
- No proposal may bypass canonical validation, version checks, affected-constraint review or explicit human approval.

## 8. Implementation boundary

Implemented in the current prototype:
- canonical model versioning and append-only semantic history;
- actor/provenance on semantic commands;
- AI proposal author and generator attribution;
- explicit local human review and separate Apply action;
- proposal lineage across safe rebases;
- deterministic stale conflict analysis.

Not implemented:
- authenticated user accounts, shared RBAC, organization membership;
- server-authoritative multi-user synchronization;
- durable cross-device review records;
- cryptographic signatures or trusted model attestation;
- conflict UI for arbitrary simultaneous multi-user sessions.

These are future collaboration-service requirements, not capabilities claimed by the local prototype.
