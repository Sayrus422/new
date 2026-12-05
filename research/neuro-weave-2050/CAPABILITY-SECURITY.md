# NeuroWeave Capability Broker and Authority Model

Status: NW-07-01 specification baseline  
Scope: authorization of runtime effects; not a grant of execution capability by model data

## 1. Security invariant

**A model declaration is not an authority grant.** A `capability` node and IR `capabilityRequirements` state what an operation requires. They do not authorize an operation. The only authority source is a trusted Capability Broker that validates a grant issued by a trusted policy authority and bound to the current principal, project, operation, resource and execution context.

Default decision is deny. Missing, malformed, expired, revoked, replayed, ambiguous or out-of-scope grants fail closed.

The current reference backend accepts `grantedCapabilities` as a list of capability node IDs. It is a deterministic, side-effect-free test profile only. It is not a production security boundary and must not be used to authorize filesystem, network, process, financial or other external effects.

## 2. Trust boundaries

1. **Untrusted authoring surface** — visual model, imported projects, AI output, plugin metadata and user-provided files.
2. **Canonical model and IR verifier** — validate semantic shape, references, digest, unresolved behavior and declared requirements. They do not grant permissions.
3. **Identity provider** — authenticates human/service principals. Display names and proposal author fields are not authentication.
4. **Policy authority** — owner/admin policy that defines who may request/approve a capability.
5. **Capability Broker** — issues short-lived, context-bound leases and evaluates each request.
6. **Sandboxed executor/plugin host** — receives only the narrow operation and resources authorized by the broker; no ambient authority.
7. **External target** — filesystem, network service, process, device, database, money movement or other side-effect boundary.

No untrusted layer may impersonate a higher-trust layer by adding a field to the visual model or IR.

## 3. Capability grant

A grant is an authority artifact, not a model node. It is issued by a trusted authority and binds:

- immutable `grantId`, issuer and authenticated subject principal;
- exact project and capability ID;
- exact allowed action set and exact resource type/ID scope;
- effect class and required confirmation policy;
- issue/expiry time and policy ID/revision;
- bounded usage budget: maximum uses, bytes, cost and duration;
- revocation state and optional single-use semantics.

Wildcards, ambient filesystem/network access, implicit inheritance and transitive delegation are forbidden by default. Delegation requires a separately reviewed grant with a narrower scope and explicit parent grant reference. A grant must never contain a secret value; it may reference a secret-vault handle that is resolved only inside the authorized sandbox.

## 4. Capability request and decision

A request binds the principal, project, model ID/version, execution ID, IR operation ID, capability ID, action, resource, effect class, idempotency key and requested budget.

The broker evaluates all of the following:
1. authenticated principal is active and belongs to the project;
2. a current policy permits the principal to request this action;
3. a grant exists and matches the exact subject/project/capability/action/resource;
4. effect class and required human confirmation are satisfied;
5. grant and policy are current, not expired or revoked;
6. request is bound to the current model/operation and has not been replayed;
7. remaining usage and resource budgets cover the request;
8. the sandbox/backend declares support for the requested operation.

The decision is one of `allow`, `deny` or `require-confirmation`, with stable reason code, policy revision, decision ID and (for allow) a short-lived execution lease. A lease is bound to the exact operation, resource, principal, project, model version, execution ID and idempotency key. The executor rechecks it immediately before the side effect to reduce time-of-check/time-of-use risk.

## 5. Effect classes and confirmation

| Effect class | Examples | Default policy |
|---|---|---|
| `read-local` | Read a declared project file | Exact file/directory scope; no ambient home-directory access |
| `write-local` | Create or modify a file | Exact destination scope; preview/diff; confirmation for overwrite/delete |
| `read-network` | Fetch a named HTTPS endpoint | Host allowlist, response-size and timeout limits |
| `write-network` | Submit data or change remote state | Exact service/action scope; explicit confirmation |
| `process-exec` | Launch a declared executable | Sandbox, executable allowlist, argument and time limits |
| `device-control` | Control hardware or OS integrations | Explicit device/action grant and user confirmation |
| `financial` | Spend, transfer, trade or incur financial liability | Separate high-risk policy, hard limits, confirmation and independent risk checks |
| `irreversible` | Delete, publish, send or permanently commit | Explicit confirmation immediately before execution; compensation plan where possible |

The effect class is assigned by the trusted backend/operation registry, not by an untrusted proposal. An AI proposal cannot lower the risk class.

## 6. Budget and scheduler contract

Every grant and execution has finite limits:
- wall-clock duration and CPU time;
- memory and temporary storage;
- network bytes, request count and allowed hosts;
- cost/financial exposure where applicable;
- concurrency, queue depth and retry count.

Budgets are reserved before an operation, charged on actual use and released on cancellation/failure. A retry consumes budget and requires a declared idempotency policy. Infinite retries, unbounded recursion and unbounded fan-out are invalid. The scheduler propagates cancellation and timeout to the sandbox; the broker revokes the lease when the execution is cancelled or expires.

## 7. Grant lifecycle

`requested → approved → issued → reserved → consumed | released | revoked | expired`

- `requested`: no authority exists yet.
- `approved`: policy/required human confirmation satisfied.
- `issued`: signed or otherwise integrity-protected grant created by trusted authority.
- `reserved`: finite budget allocated to a specific execution lease.
- `consumed`: operation completed and usage charged.
- `released`: unused reservation returned after safe cancellation/failure.
- `revoked`: authority removed; new and not-yet-started operations denied.
- `expired`: time window ended; no new use permitted.

A consumed single-use grant cannot be replayed. Revocation and expiry are checked at execution time, not only when the workflow is planned.

## 8. Audit requirements

Append-only audit records cover `capability.requested`, `capability.denied`, `capability.confirmation-required`, `capability.approved`, `capability.issued`, `capability.reserved`, `capability.used`, `capability.released`, `capability.revoked`, `capability.expired` and `capability.budget-exceeded`.

Each record binds decision/grant IDs, principal, project, model version, execution/operation, action/resource, policy revision, timestamp, outcome and usage. Secret values, access tokens and private payloads must not be copied into audit logs. The audit store is not writable by the sandboxed executor.

## 9. Threats and required controls

| Threat | Required control |
|---|---|
| Confused deputy | Broker checks authenticated subject and exact resource scope for every operation |
| Forged model capability | Model/IR declarations never count as grants |
| Forged/imported grant | Trusted issuer integrity check; reject unknown issuers |
| Replay | Single-use/idempotency key, lease expiry and consumed-use tracking |
| TOCTOU | Short-lived lease bound to operation/resource; recheck immediately before effect |
| Privilege escalation | No wildcard/inherited grants; action/resource/effect class exact match |
| Prompt injection/data exfiltration | Treat fetched/plugin/model content as untrusted; no secret access without separate grant |
| Resource exhaustion | Hard budgets, bounded queues, timeout, cancellation and retry ceilings |
| Plugin compromise | Process/container isolation, explicit IPC and no ambient credentials |
| Audit tampering | Append-only external audit sink; executor cannot modify audit records |

## 10. Implementation sequence

1. NW-07-01: publish the grant/request/decision contracts and threat boundaries.
2. NW-07-02: implement scheduler, cancellation, timeout, bounded retries and resource limits.
3. NW-07-03: implement idempotency keys, reservations, compensation and partial-failure semantics.
4. NW-07-04: implement plugin/backend manifests and sandbox contract.
5. NW-07-05: implement trusted grant integrity, revocation, audit records and access policies.
6. NW-07-06: threat-model review, abuse tests and security verification.

## 11. Current implementation boundary

Implemented today: IR verifier checks capability symbol references and the reference backend can block when symbolic capability IDs are absent from its test grant list. That backend has no external side effects.

Not implemented: trusted identity provider, grant issuer/signatures, broker leases, revocation service, sandboxed external executor, scheduler quotas, production audit sink or RBAC. Until those exist, the system must not execute real external effects.
