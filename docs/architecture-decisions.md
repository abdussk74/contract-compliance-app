# Architecture Decision Records

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Version:** 2.0  
**Date:** 2026-06-05

---

## ADR-001: Deterministic Policy Engine as Primary Decision Authority

**Status:** Accepted

**Context:**  
An LLM-only decision path would allow models to produce different outcomes on identical inputs, making compliance decisions non-reproducible and non-auditable.

**Decision:**  
A versioned, deterministic policy engine (`server/policies/policyRules.js`) governs all mandatory outcomes. The engine runs after all agent findings are collected. Rule firings cannot be overridden by model output.

**Consequences:**  
- Every outcome for a mandatory rule is reproducible and traceable to a rule ID and version.
- LLMs provide risk scoring and clause extraction; they cannot change whether a rule fires.
- Adding a new policy threshold requires a rule version bump, not a model change.

---

## ADR-002: Agentic Loop with Deterministic Fast-Path

**Status:** Accepted

**Context:**  
Pure prompt-chain architectures have no fallback when a model produces invalid output; the entire pipeline stalls. A structured loop with tool calls, schema validation, and a deterministic resolution pass at the end makes the system more resilient.

**Decision:**  
The orchestrator (`server/orchestration/workflowEngine.js`) runs an agentic loop: agents propose tool calls, the governed executor authorizes and runs them, findings are collected, then the policy engine and conflict resolver produce a final decision deterministically. No LLM call is made in the final decision step.

**Consequences:**  
- The final decision is always deterministic given the same agent findings.
- Agent failures can be retried or escalated without affecting the decision logic.
- Easier to unit-test the policy engine in isolation.

---

## ADR-003: Governed Tool Executor (Single Authorization Gateway)

**Status:** Accepted

**Context:**  
Individual agents calling tools directly creates an authorization gap: each agent would need to implement its own permission checks, sanitization, and audit logging — and these could diverge.

**Decision:**  
All tool calls are routed through a single `ToolExecutor` (`server/tools/toolExecutor.js`) that enforces a 14-step pipeline: schema validation → authorization → input sanitization → audit log → execution → output validation → sanitization → audit log.

**Consequences:**  
- Permission policy is defined once (`TOOL_PERMISSIONS`) and enforced uniformly.
- Every tool invocation is auditable with consistent fields.
- Agents cannot bypass the executor; they propose calls and receive results.

---

## ADR-004: AJV Runtime Schema Validation

**Status:** Accepted

**Context:**  
LLM outputs are untyped strings. Without runtime validation, invalid model output can silently propagate through the system and corrupt workflow state.

**Decision:**  
AJV v8 with strict mode is used to validate: (a) all API request bodies, (b) all tool call inputs and outputs, (c) all agent finding objects. Validation failures produce structured errors and route to human review rather than crashing.

**Consequences:**  
- Every data boundary is explicitly typed and enforced at runtime.
- Schema mismatches surface as validation errors rather than downstream null-pointer exceptions.
- Schema definitions serve as living documentation of expected data shapes.

---

## ADR-005: Retrieval Failure Blocks Autonomous Approval

**Status:** Accepted

**Context:**  
If ChromaDB is unavailable, agents cannot retrieve policy documents. A silent fallback to model general knowledge would allow unvetted contracts to pass as if they were properly grounded — a critical safety gap.

**Decision:**  
If `retrievalService.searchPolicies()` fails or returns empty results, the agent sets `policyRetrievalStatus` to `FAILED` or `EMPTY` and labels its analysis `PRELIMINARY_UNGROUNDED_ANALYSIS`. The workflow engine aggregates grounding status across all agents; if any agent reports `RETRIEVAL_FAILED`, autonomous approval is blocked and the workflow routes to `WAITING_FOR_HUMAN_REVIEW`.

**Consequences:**  
- Retrieval failure is treated as a safety signal, not a recoverable error to ignore.
- Contracts reviewed during an outage always get human eyes.
- The trade-off: slightly higher human review rate during outages is acceptable.

---

## ADR-006: Append-Only JSONL Audit Trail

**Status:** Accepted

**Context:**  
A mutable audit log can be altered to conceal decisions. For regulatory and compliance use cases, the audit trail must be tamper-evident.

**Decision:**  
`server/storage/auditRepository.js` uses `fs.appendFile` to write one JSON object per line. Log files are never modified after initial write. Log rotation creates a new file with a timestamp suffix.

**Consequences:**  
- An audit entry cannot be deleted without deleting the entire file (detectable via file integrity monitoring).
- Log volume grows unboundedly; production deployment requires an external log management system.

---

## ADR-007: Atomic Workflow State Persistence

**Status:** Accepted

**Context:**  
If the process is killed mid-write, a partial JSON file leaves workflow state unreadable. The next attempt to load the review would fail with a parse error, causing the workflow to appear lost.

**Decision:**  
`server/storage/workflowRepository.js` writes to a temp file in `os.tmpdir()` then renames it over the target path. On POSIX systems, `rename` is atomic at the filesystem level. Schema version and timestamp fields are written on every save; the `load()` function validates required fields and rejects files with unknown status values.

**Consequences:**  
- Partial writes are contained in the temp file and never replace the valid state.
- Load failures fail loudly with a descriptive error rather than silently returning corrupt state.
- Rename-based atomicity is not guaranteed on cross-device moves; temp and data paths should be on the same filesystem.

---

## ADR-008: In-Process Metrics with OTel Adapter Interface

**Status:** Accepted

**Context:**  
Integrating the full OpenTelemetry SDK adds significant dependency weight and requires a configured exporter for the demo to function at all. However, building observability on ad-hoc `console.log` statements leaves no upgrade path.

**Decision:**  
`server/observability/metricsCollector.js` maintains in-memory counters and histograms. `server/observability/otelAdapter.js` provides a no-op default with a `setAdapter(impl)` injection point for a real OTel SDK binding. This keeps the demo zero-dependency for observability while providing a clear upgrade path.

**Consequences:**  
- Metrics are lost on process restart; acceptable for a demo.
- Production deployment replaces the no-op adapter without changing any call sites.
- The adapter interface is not an official OTel SDK; it must be kept in sync if the SDK API changes.

---

## ADR-009: Single Model (GPT-4o-mini), No Multi-Provider

**Status:** Accepted

**Context:**  
Multi-provider support adds abstraction complexity and requires testing across model variants. For a reference implementation, the primary value is the architectural patterns, not model portability.

**Decision:**  
All LLM calls use GPT-4o-mini exclusively, called directly via the OpenAI Node.js SDK. No model abstraction layer is provided.

**Consequences:**  
- Simpler, more readable agent code.
- Upgrading to GPT-4o requires changing the `model` parameter in each agent (four files).
- See `docs/model-selection.md` for the rationale and upgrade criteria.

---

## ADR-010: No TypeScript

**Status:** Accepted

**Context:**  
TypeScript provides compile-time type safety but adds tooling complexity (build step, tsconfig, type definitions for all dependencies). The project uses AJV for runtime schema validation at all boundaries, which provides equivalent safety for the agentic data flow.

**Decision:**  
Plain JavaScript (ES2022) throughout. AJV v8 schemas provide runtime type enforcement at every data boundary.

**Consequences:**  
- No build step; files are served and executed as written.
- Type errors at internal call sites are not caught at compile time; they surface as validation failures at runtime.
- If the project grows significantly, a TypeScript migration would be straightforward given the existing AJV schemas.
