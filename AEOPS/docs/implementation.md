# Implementation

This section describes the implemented AEOps prototype. It is written as source material for the
implementation section of a research paper; adapt its terminology and citation style to the target
venue. Claims about service integrations and evaluation should be read with the limitations at the
end of this document.

## System overview

AEOps is a plugin-based incident-remediation application. The React frontend sends requests to a
FastAPI backend, which runs a LangGraph workflow over a registry of discovered plugins. The
implemented plugins cover GitHub repository repair, GitHub Actions/CI failures, AWS operations, and
PostgreSQL diagnosis and remediation.

The implementation separates three responsibilities:

1. **Orchestration** selects plugins and plans their execution order.
2. **Adapters** implement domain-specific diagnosis, state fingerprinting, proposal, execution,
   verification, and revert behavior.
3. **The shared framework workflow** enforces permissions, approvals, commit-time validation,
   audit recording, and the optional revert approval.

```text
React UI
  -> FastAPI REST / WebSocket API
  -> LangGraph main engine
     -> knowledge recall (optional)
     -> plugin router
     -> ordered or resource-aware planner
     -> shared plugin subgraph
        -> preflight -> diagnose -> propose -> approval
        -> commit-time recheck -> execute -> verify
        -> separately approved revert when applicable
```

The framework constructs plugin subgraphs from discovered adapters; the central engine does not
hard-code individual plugin implementations. The main components and their principal source
locations are summarized below.

| Component | Implementation |
| --- | --- |
| Frontend | React, TypeScript, and Vite in `frontend/src/`; session and approval UI uses REST and WebSocket events. |
| API | FastAPI routes and application assembly in `backend/src/aeops/api/`. |
| Orchestrator | LangGraph routing, dispatch, findings, and stage planning in `backend/src/aeops/core/`. |
| Shared remediation workflow | Framework-owned gates and execution lifecycle in `backend/src/aeops/plugins/graph.py`. |
| Plugin contract and discovery | Adapter types in `plugins/base.py`; trusted folder discovery and manifests in `plugins/discovery.py` and each plugin directory. |
| Persistence | SQLAlchemy models, migrations, session/checkpoint storage, action ledger, and audit records in `backend/src/aeops/persistence/`. |
| Credentials | Environment, encrypted-file, or Vault providers in `backend/src/aeops/secrets/`. |
| Local live demo | `test-rrepo/` runs the API, frontend, and a disposable seeded PostgreSQL container with Docker Compose. |

## Request handling and plugin routing

A user starts a session by sending a natural-language issue description and optional structured
target data to `POST /api/sessions`. The frontend sends the issue text as `message`. Domain-specific
inputs are carried separately in `target`; for example, the PostgreSQL demo sends a SQL statement
in `target.query`. The runner invokes the engine and streams progress events to the session's
WebSocket subscribers.

The engine first optionally recalls relevant knowledge, then routes using the issue text. Plugin
manifests declare their names, keywords, excluded keywords, required credentials, requested
permissions, and execution order. The registry performs case-insensitive, whole-word keyword
matching. If exactly one plugin matches, the router uses that match. If zero or multiple plugins
match and a classifier is configured, the router can ask the small LLM tier to choose among
registered plugin names. Its prompt treats the issue as untrusted data and asks for a JSON list.
Returned names are restricted to known plugins. If there are no keyword matches and the classifier produces no valid selection, the engine reports
that it could not identify a plugin. If multiple keyword matches exist and the classifier produces
no valid selection, the current router can retain those keyword matches; this is a known
ambiguity-handling limitation, not a guaranteed ask-the-user behavior. If a selected plugin is not
active, the engine reports that it must be enabled rather than invoking it.

Plugin routing is distinct from intent-mode detection. The current mode detector uses regular
expressions over the issue text to choose between `diagnose_only` and `fix`; it does not use the LLM.
When the router selects several plugins, the planner orders them by manifest order by default.
Optional parallel execution groups independent plugins into stages and serializes plugins that
declare a shared resource. Findings from completed stages may be passed to later plugin prompts as
untrusted context.

The local live demo sets `LLM_PROVIDER=fake`. Its database issue normally matches the database
manifest directly, so it demonstrates the real keyword router but not model-based classification.
The separate `#/demo` frontend route uses local simulated classification and actions and does not
call the backend. Neither should be presented as evidence of real-model routing.

## Plugin lifecycle and adapter contract

Discovered plugins are not automatically available for remediation. The API lifecycle is
**install -> configure credentials -> review and grant permissions -> validate -> activate**.
Read permissions are checked before diagnosis. The framework checks requested write permissions
before presenting a proposal and checks them again at execution. The grant limits what AEOps will
run; it does not constrain the underlying credential, so credentials must themselves be
least-privilege.

An adapter implements the common domain operations:

- `diagnose`: inspect the target and return a structured diagnosis and evidence reference.
- `fingerprint`: produce a plugin-defined representation of relevant external state.
- `propose`: return an action, affected resources, risk level, required write permissions, and
  optional inverse action.
- `execute`: carry out the approved action.
- `verify`: check the postcondition.
- `revert`: apply the stored inverse after a separate approval.

Optional adapter methods describe tools, validate a connection, and declare resources. This
contract keeps domain-specific operations in adapters while the shared workflow owns the
governance policy. Plugin discovery imports only built-in or operator-trusted code; the API
lifecycle changes plugin state and is not a remote plugin-upload mechanism.

## Approval, commit-time validation, and revert

When an adapter returns a proposal, the framework creates an action record and persists its inverse
before presenting an approval request. The framework computes a SHA-256 digest of the serialized
proposal and records the adapter's fingerprint for the system state being approved. The approval
card includes the plugin, action description and command, reason, risk level, affected resources,
revertibility, and expiry.

An approval is not treated as general permission. After approval, immediately before execution, the
framework checks that:

1. the proposal digest still matches the approved proposal;
2. the approval has not expired;
3. the plugin remains active and its required write permission remains granted; and
4. the adapter's current fingerprint matches the recorded fingerprint.

If a check fails, the approval is voided and no action is run. Fingerprint errors fail closed. The
workflow can re-enter preflight and diagnose after a void at most once more; a fresh proposal
requires a fresh approval. Each adapter also receives an approval-bound tool context, and
mutating adapters call `require_approval` as a defense-in-depth check.

After execution, the adapter verifies its postcondition. A failed verification does not trigger an
automatic retry. If a stored inverse exists, the workflow requests a distinct revert approval; a
non-revertible action is reported as such. This makes revertability visible before the original
approval and ensures rollback is itself an explicitly authorized operation.

## PostgreSQL adapter and live demo

The PostgreSQL adapter is the integration used by the local live demo. It accepts a query through
`target.query`, validates that diagnosis uses one `SELECT` or `WITH` statement, and runs
`EXPLAIN (FORMAT JSON)` in a PostgreSQL session configured as read-only. It also checks for
blocking sessions. For the supported sequential-scan case, its proposal logic derives a simple
index proposal from the diagnosed table and column. The framework stores a corresponding index
drop action before asking for approval. On approval, execution creates the index concurrently
and analyzes the table; verification inspects the query plan again. The adapter also implements a
blocking-statement cancellation operation, which is not reversible and is not needed by the demo.

`test-rrepo/docker-compose.yml` runs three local services: the actual FastAPI application, the
React development server, and PostgreSQL 16. The PostgreSQL initialization script creates a
disposable `public.orders` table and inserts 30,000 synthetic rows. The API and database have no
published host ports; only the frontend is bound to `127.0.0.1:5174`. Containers communicate over
their Compose network. The database credential uses the internal hostname `db`.

The live database demo uses the production keyword router and database adapter, an offline fake
LLM provider, and development-only in-memory plugin credentials. It demonstrates real PostgreSQL
inspection and, if an operator approves the proposal, real DDL against the disposable container.
It is a local integration demonstration, not a production deployment, benchmark of database
performance, or demonstration of LLM classification.

## State, events, and audit

Application models represent users, sessions, plugin lifecycle state, plugin runs, actions,
approvals, and audit events. The graph checkpoint store supports pausing and resuming sessions at
interrupts, including pending approvals. The API associates sessions with their owner, and
approval decisions are submitted with the action identifier and action kind. High-risk approvals
also require a typed confirmation code.

The backend emits sequenced events for routing, diagnosis, approval, execution, verification,
revert, errors, and session completion. The frontend consumes these events over WebSocket and
fetches session state again on reconnect so pending interrupts can be restored. Audit entries
record decisions and outcomes without intentionally echoing credential values.

## Credential handling and execution boundaries

Plugins obtain credentials through `ToolContext.secret()` rather than embedding them in workflow
state or prompts. The environment provider can read environment variables and retain API-entered
values in process memory; those runtime-entered values do not survive process recreation. The
encrypted-file provider stores encrypted values locally, and a Vault provider is also implemented.
The production API refuses to accept plugin credentials into a non-persistent provider.

The GitHub plugin creates a session workspace and runs repository tests through the sandbox
wrapper. The intended sandbox disables network access, restricts filesystem writes, and scrubs
inherited environment secrets. The AWS adapter uses AWS APIs for its supported operations. These
adapters exist in the source tree, but their live external service behavior is not established by
the local PostgreSQL demo. The GitHub REST integration and real AWS have not been verified against
live services in this project.

The local Compose configuration sets `APP_ENV=dev`, uses the development env secret provider,
and supplies demo-only credentials. It binds the frontend to loopback and keeps API/database
ports inside Docker. It must not be exposed as-is or pointed at production systems.

## Implementation verification and evaluation

The frontend is built with TypeScript and tested with Vitest and Testing Library. Backend tests
cover API behavior, plugin adapters, persistence, integration workflows, and safety properties.
The evaluation harness in `eval/run.py` drives the engine with scripted conditions and independent
executor spies. It compares the full commit-time-validation system with ablations and measures
approval rejection, stale state, benign unrelated change, execution safety, and revert outcomes.
The scripted approver is confined to the evaluation harness; it is not part of the application
runtime.

Evaluation results and the exact fault set are documented in [evaluation.md](evaluation.md), with
research questions and hypotheses in [research.md](research.md). These experiments measure the
governance mechanism under deterministic test conditions; they do not establish model quality or
real-world incident success rates.

## Scope and reproducibility limits

- The local live demonstration uses one disposable PostgreSQL service and synthetic data; it does
  not use AWS, a live GitHub repository, or production infrastructure.
- The default/fake LLM is deterministic and does not establish general language understanding.
  Model-based classification and proposal generation require configuring a supported provider and
  evaluating it separately.
- The production router is keyword-based with an LLM fallback when enabled. Ambiguous multi-plugin
  selection and fallback behavior have known limitations; the router is not a calibrated
  confidence model.
- Live AWS, GitHub REST, real LLM, Vault, and some platform-specific sandbox behavior remain
  unverified as recorded in `PROGRESS.md`.
- Fingerprint quality depends on adapter implementations. A fingerprint that is too coarse can
  void approvals after harmless changes; one that omits relevant state may fail to detect a
  meaningful change.
- A permission grant restricts AEOps behavior, not the underlying credential's authority.
- This prototype has no per-resource authorization policy and is not suitable for exposure as a
  production multi-tenant service.
