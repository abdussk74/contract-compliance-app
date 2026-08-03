# Acme Contract Compliance AI — Code Documentation (v2)

> A complete walkthrough of every component, how data flows through the system,
> and the decisions made in each layer.

---

## Table of Contents

1. [What the App Does](#1-what-the-app-does)
2. [System Architecture](#2-system-architecture)
3. [End-to-End Data Flow](#3-end-to-end-data-flow)
4. [Workflow State Machine](#4-workflow-state-machine)
5. [File-by-File Breakdown](#5-file-by-file-breakdown)
   - [server/orchestration/workflowEngine.js](#serverorchestrationworkflowenginejs)
   - [server/agents/](#serveragents)
   - [server/tools/toolExecutor.js](#servertoolstoolexecutorjs)
   - [server/policies/policyEngine.js](#serverpoliciespoicyenginejs)
   - [server/policies/policyRules.js](#serverpoliciespoliyrulesjs)
   - [server/orchestration/conflictResolver.js](#serverorchestrationconflictresolverjs)
   - [server/retrieval/retrievalService.js](#serverretrievalretrievalservicejs)
   - [server/services/modelGateway.js](#serverservicesmodelgatewayjs)
   - [server/storage/workflowRepository.js](#serverstorageworkflowrepositoryjs)
   - [server/routes/](#serverroutes)
   - [server/security/promptInjectionDetector.js](#serversecuritypromptinjectiondetectorjs)
   - [client/](#client)
   - [evaluation/](#evaluation)
6. [The Policy Engine — 12 Rules](#6-the-policy-engine--12-rules)
7. [Role-Based Agent Scope](#7-role-based-agent-scope)
8. [Governed Tool Execution](#8-governed-tool-execution)
9. [Retrieval Failure Safety](#9-retrieval-failure-safety)
10. [API Reference](#10-api-reference)
11. [Environment Variables](#11-environment-variables)
12. [Key Design Decisions](#12-key-design-decisions)

---

## 1. What the App Does

A user opens the web page, selects a role (procurement / legal / supervisor), enters a contract, and clicks **Analyse**. The app then:

1. Validates the input with AJV schema validation and scans for prompt injection
2. Runs a **4-agent agentic workflow** in deterministic sequence — each agent calls the LLM or a tool and returns structured findings
3. All tool calls are authorized through a **governed tool executor** — agents cannot call tools directly
4. A **deterministic policy engine** (12 versioned rules) evaluates all agent findings and mandates workflow outcomes — LLM recommendations cannot override it
5. A **conflict resolver** reconciles disagreeing agents when no policy rule blocks
6. If any mandatory rule fires, the contract routes to **human review** before any approval
7. Every agent action, tool call, policy rule firing, and human decision is recorded in an append-only audit log
8. The final decision (APPROVED / APPROVED_WITH_EXCEPTION / WAITING_FOR_HUMAN_REVIEW / REJECTED) and full workflow state are returned to the browser

---

## 2. System Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         BROWSER (client)                            │
│                                                                     │
│  index.html + app.js + style.css                                    │
│    Role selector → Contract input → Analyse button                  │
│    Human review panel → Metrics dashboard                           │
│                │  POST /api/reviews                                 │
└────────────────┼────────────────────────────────────────────────────┘
                 │
┌────────────────▼────────────────────────────────────────────────────┐
│                     EXPRESS SERVER  (Node.js)                       │
│                                                                     │
│  server/routes/reviews.js                                           │
│    └─► server/validation/validator.js (AJV schema check)           │
│    └─► server/security/promptInjectionDetector.js                  │
│    └─► server/orchestration/workflowEngine.js ◄── startReview()    │
│                                                                     │
│         Agentic Loop (deterministic sequence):                      │
│           │                                                         │
│           ├─ Document Intelligence Agent                            │
│           │    └─ modelGateway.callModel() → GPT-4o-mini           │
│           │    └─ retrievalService.searchPolicies() → ChromaDB      │
│           │                                                         │
│           ├─ Commercial Risk Agent  (procurement / supervisor only) │
│           │    └─ modelGateway.callModel() → GPT-4o-mini           │
│           │    └─ retrievalService.searchPolicies() → ChromaDB      │
│           │                                                         │
│           ├─ Legal Risk Agent  (legal / supervisor only)            │
│           │    └─ modelGateway.callModel() → GPT-4o-mini           │
│           │    └─ retrievalService.searchPolicies() → ChromaDB      │
│           │                                                         │
│           └─ Vendor Risk Agent  (procurement / supervisor only)     │
│                └─ toolExecutor.executeTool()                        │
│                     └─ vendorTools.getVendorRiskProfile()           │
│                          └─ server/data/vendors.json               │
│                                                                     │
│         After all agents:                                           │
│           ├─ policyEngine.evaluate(workflowState)  ← deterministic │
│           ├─ conflictResolver.resolveConflicts()                    │
│           └─ applyTransition() → final status                       │
│                                                                     │
│  server/routes/humanReview.js                                       │
│    └─► POST /api/reviews/:id/decision                               │
│                                                                     │
│  server/storage/workflowRepository.js  (atomic file I/O)           │
│  server/observability/  (logger, metrics, OpenTelemetry adapter)    │
└─────────────────────────────────────────────────────────────────────┘
                 │
┌────────────────▼────────────────────────────────────────────────────┐
│                     EXTERNAL SERVICES                               │
│   OpenAI API (GPT-4o-mini)  │  ChromaDB (vector DB for RAG)        │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 3. End-to-End Data Flow

```
Step 1 — Browser
         User selects role, enters contract text, vendor, value, submittedBy.
         Clicks Analyse → POST /api/reviews

Step 2 — server/routes/reviews.js
         AJV schema validates request body.
         If invalid → 400 with validation errors.

Step 3 — server/orchestration/workflowEngine.js  [startReview()]
         Creates workflowState (status: RECEIVED → ANALYZING).
         Saves initial state to storage/reviews/<reviewId>.json
         Scans contractText, vendor, submittedBy for prompt injection.

Step 4 — Agentic loop (deterministic sequence, no supervisor LLM)
         For each agent in scope (based on submittedByRole):

         a. Document Intelligence Agent:
            - Calls retrievalService.searchPolicies() → ChromaDB
            - Calls modelGateway.callModel() with contract text + policy context
            - GPT-4o-mini returns: keyClauses, missingClauses, parties,
              contractType, jurisdiction, termMonths, riskScore, recommendation
            - AJV validates output; retry up to 2× on invalid JSON or timeout
            - Findings stored in workflowState.agentFindings['document-intelligence-agent']

         b. Commercial Risk Agent (if in scope):
            - Same pattern: RAG → LLM → validate → store findings

         c. Legal Risk Agent (if in scope):
            - Same pattern: RAG → LLM → validate → store findings

         d. Vendor Risk Agent (if in scope):
            - NO LLM call — purely deterministic
            - Calls toolExecutor.executeTool({ toolName: 'get_vendor_risk_profile', ... })
            - Executor: validates arguments → checks authorization → calls
              vendorTools.getVendorRiskProfile() → validates output
            - Scores risk tier (LOW/MEDIUM/HIGH/UNKNOWN) deterministically
            - Findings stored in workflowState.agentFindings['vendor-risk-agent']

         For out-of-scope agents:
            workflowState.agentFindings[agentId] = { skipped: true }

Step 5 — handleCompleteReview()
         a. Aggregate grounding status across all agents.
            If RETRIEVAL_FAILED → route to WAITING_FOR_HUMAN_REVIEW (blocked).

         b. policyEngine.evaluate(workflowState):
            - normalizeFindings() builds a flat, safe NF object from agentFindings
            - 12 versioned rules each run evaluate(nf) → matched/unmatched
            - Returns: overallDecision, blocksApproval, firedRules[], firedRuleCount

         c. If blocksApproval:
            - Record AI recommendation (for audit only)
            - Route to WAITING_FOR_HUMAN_REVIEW
            - Populate humanReviewRequest with urgency, reason, firedRuleIds

         d. If no mandatory rules:
            - conflictResolver.detectConflicts(agentFindings)
            - conflictResolver.resolveConflicts(conflictReport)
            - Map resolved recommendation → workflow status:
              APPROVE → APPROVED
              APPROVE_WITH_REVIEW → APPROVED_WITH_EXCEPTION
              REJECT → REJECTED
              anything else → WAITING_FOR_HUMAN_REVIEW

Step 6 — workflowRepository.save(workflowState)
         Atomic write: write to <reviewId>.json.tmp → rename to <reviewId>.json

Step 7 — startReview() returns:
         { reviewId, contractId, status, decision, summary, workflowState }
         (vendor / agentFindings / policyEngineResults are on workflowState, not top-level)

Step 8 — Browser renders result (decision, agent timeline, policy rules, human review panel if needed)

Step 9 — Human review (if WAITING_FOR_HUMAN_REVIEW):
         Reviewer submits POST /api/reviews/:id/decision
         { decision: APPROVED|REJECTED|APPROVED_WITH_EXCEPTION, reviewedBy, notes, exceptionId? }
         workflowEngine.submitHumanDecision() → validates → transitions state → saves
```

---

## 4. Workflow State Machine

```
RECEIVED
   │  (on startReview())
   ▼
ANALYZING
   │
   ├─────────────────────────────────────────────────► APPROVED
   │  (no policy blocks, conflict resolver: APPROVE)
   │
   ├─────────────────────────────────────────────────► APPROVED_WITH_EXCEPTION
   │  (no policy blocks, conflict resolver: APPROVE_WITH_REVIEW)
   │
   ├─────────────────────────────────────────────────► REJECTED
   │  (no policy blocks, conflict resolver: REJECT)
   │
   ├─────────────────────────────────────────────────► WAITING_FOR_HUMAN_REVIEW
   │  (any mandatory policy rule blocks, OR retrieval failed,
   │   OR conflict resolver: MANDATORY_REVIEW)
   │        │
   │        ├─ reviewer submits APPROVED ──────────► APPROVED
   │        ├─ reviewer submits APPROVED_WITH_EXCEPTION → APPROVED_WITH_EXCEPTION
   │        └─ reviewer submits REJECTED ──────────► REJECTED
   │
   └─────────────────────────────────────────────────► FAILED
      (unhandled engine error, safe-fail path)
```

Transitions are validated by a state machine — invalid transitions are blocked and logged with a warning. The only valid terminal states for a completed review are APPROVED, APPROVED_WITH_EXCEPTION, and REJECTED.

---

## 5. File-by-File Breakdown

### `server/orchestration/workflowEngine.js`

**Role:** The central controller. Exports `startReview()` and `submitHumanDecision()`.

**Key responsibilities:**
- Creates and persists `workflowState` (the single source of truth for a review)
- Runs the deterministic agent sequence via `getDeterministicAction()` fast-path
- Manages the execution budget (`ExecutionBudget`) — cost ceiling, step limit, time limit
- Calls `handleCompleteReview()` when all agents have run
- Applies state machine transitions via `applyTransition()`

**`getDeterministicAction()`** — decides the next step without an LLM supervisor:
1. Document agent must always run first
2. Then each in-scope agent in sequence
3. When all are done → `COMPLETE_REVIEW` action → `handleCompleteReview()`

**`handleCompleteReview()`** — the decision gateway:
1. Aggregate grounding → block if `RETRIEVAL_FAILED`
2. Run policy engine → if `blocksApproval`, route to human review
3. Run conflict resolver → map recommendation to final status

---

### `server/agents/`

Four agent modules. Each exports `run(workflowState)` and `AGENT_ID`.

**Return shape (all agents):**
```javascript
{
  agentId:     string,
  success:     boolean,
  findings:    object | null,  // stored in agentFindings[agentId]
  error:       string | null,
  completedAt: string,
}
```

**`documentIntelligenceAgent.js`** — Calls ChromaDB then GPT-4o-mini. Extracts:
`contractType, parties, contractValueUSD, termMonths, jurisdiction, keyClauses[], missingClauses[], riskScore, recommendation, extractionStatus, confidence, findings[], violations[]`

**`commercialRiskAgent.js`** — Calls ChromaDB then GPT-4o-mini. Extracts:
`riskScore, confidence, recommendation, findings[], violations[], contractValueUSD`
Findings use `area: 'PRICE_ESCALATION' | 'AUTO_RENEWAL' | ...` with `risk: 'CRITICAL' | 'HIGH' | ...`

**`legalRiskAgent.js`** — Same pattern as commercial. Findings use:
`area: 'LIABILITY' | 'DATA_PRIVACY' | 'INDEMNIFICATION' | 'TERMINATION' | 'IP' | ...`

**`vendorRiskAgent.js`** — No LLM. Routes through governed tool executor:
```javascript
executeTool({
  requestingAgent:    AGENT_ID,
  toolName:           'get_vendor_risk_profile',
  arguments:          { vendorName },
  workflowContext:    workflowState,
  traceContext:       { traceId: workflowState.reviewId },
  toolImplementation: getVendorRiskProfile,
})
```
Scores `riskTier` deterministically from the vendor database. Returns:
`vendorId, vendorName, riskTier, riskScore (1–10), certExpired, incidents[], recommendation, findings[]`

Agents that are out-of-scope for the submitted role are skipped:
```javascript
workflowState.agentFindings[agentId] = { skipped: true, reason: '...' }
```

---

### `server/tools/toolExecutor.js`

**Role:** The security and governance layer for all tool calls. No agent may call a tool implementation directly.

**14-step pipeline inside `executeTool()`:**
1. Validate arguments against AJV schema
2. Check `requestingAgent` is in the authorized agents list
3. Check `toolName` is in the agent's allowlist (`toolAuthorization.js`)
4. Sanitize arguments (remove unexpected keys)
5. Apply rate limit per agent
6. Write pre-execution audit entry
7. Call `toolImplementation(arguments)`
8. Validate output against AJV schema
9. Write post-execution audit entry
10. Return `{ success: true, output }` or `{ success: false, error }`

**`toolAuthorization.js`** — defines which agents can call which tools:
```javascript
'vendor-risk-agent': ['get_vendor_risk_profile'],
'document-intelligence-agent': ['search_policies', 'search_approved_clauses'],
// ...
```

---

### `server/policies/policyEngine.js`

**Role:** Applies 12 versioned deterministic rules to normalized agent findings. No LLM calls.

**`normalizeFindings(workflowState)`** — builds a flat `NF` object:
- Reads `agentFindings` for each of the 4 agents
- Builds `clauses` map from document agent `keyClauses[]`
- Builds `missingClauses` Set
- **Critical:** When vendor agent is skipped (`vendor.skipped === true`), sets `vendorRiskTier = null` (not `'UNKNOWN'`). This prevents `VENDOR-UNKNOWN-001` from firing for roles where the vendor agent is out of scope.

**`evaluate(workflowState)`** — runs all 12 rules, aggregates outcomes:
- Returns `{ overallDecision, blocksApproval, requiresLegalReviewer, firedRules[], firedRuleCount, criticalRuleCount, ... }`
- Outcome precedence: `REJECT > MANDATORY_LEGAL_REVIEW > MANDATORY_REVIEW > WARNING > PASS`
- Any `REJECT`, `MANDATORY_LEGAL_REVIEW`, or `MANDATORY_REVIEW` → `blocksApproval = true`

---

### `server/policies/policyRules.js`

**Role:** Defines the 12 versioned rules. Each is a pure function `evaluate(nf) → { matched, reason, evidenceRefs }`.

See [Section 6](#6-the-policy-engine--12-rules) for full rule documentation.

---

### `server/orchestration/conflictResolver.js`

**Role:** Resolves disagreements between active agent recommendations when no policy rule blocks.

**`detectConflicts(agentFindings)`:**
- Iterates `agentFindings` entries; includes only those with a `recommendation` field
- Skipped agents (`{ skipped: true }`) have no `recommendation` → excluded
- Returns `{ conflicts[], hasConflicts, recommendations[] }`

**`resolveConflicts(conflictReport)`:**
- Precedence: `REJECT > MANDATORY_REVIEW > APPROVE_WITH_REVIEW > APPROVE`
- Tie-break: `legal-risk-agent` and `vendor-risk-agent` take priority; higher `riskScore` breaks remaining ties
- Returns `{ resolved, winningAgent, rule, explanation, hadConflicts }`

If `recommendations.length === 0` (all agents skipped), returns `APPROVE_WITH_REVIEW` as a safe default.

---

### `server/retrieval/retrievalService.js`

**Role:** Abstracts ChromaDB access. Provides `searchPolicies()` and `searchApprovedClauses()`.

**`isAvailable()`** — checks ChromaDB connection before each agent run. If unavailable, agents proceed ungrounded rather than throwing.

**`searchPolicies(query, options)`** — returns relevant policy excerpts as `{ id, document, metadata, distance }[]`.

**Grounding status semantics:**
- `FULLY_GROUNDED` — results returned, distance within threshold
- `PARTIALLY_GROUNDED` — results returned but empty, or marginal relevance
- `RETRIEVAL_FAILED` — ChromaDB threw an error (connection refused, timeout)

Only `RETRIEVAL_FAILED` blocks autonomous approval. Empty results are `PARTIALLY_GROUNDED` and do not block.

---

### `server/services/modelGateway.js`

**Role:** The only module that calls the OpenAI API. All agents call `callModel()` — never the SDK directly.

**`callModel({ agentName, promptName, messages, schema })`:**
- Applies per-call timeout (`OPENAI_TIMEOUT_MS`)
- Retries up to 2 times with 500ms base exponential backoff on:
  - Rate limit errors (429)
  - Timeout errors
  - Invalid JSON responses
- Returns `{ content, usage, cost, latency, model, attempt }`
- On all retries exhausted: throws so the agent can mark itself failed

---

### `server/storage/workflowRepository.js`

**Role:** Saves and loads workflow state as JSON files.

**Atomic write pattern:**
```
write to storage/reviews/<reviewId>.json.tmp
→ fs.renameSync() to storage/reviews/<reviewId>.json
```
`renameSync` is atomic on all POSIX systems — a reader never sees a partially-written file. The `.tmp` file is cleaned up on startup if a previous crash left one.

Each saved file includes a `_version` field incremented on every save — used for corruption detection.

---

### `server/routes/`

**`reviews.js`:**
- `POST /api/reviews` — validates body → calls `startReview()` → returns result
- `GET /api/reviews` — lists all reviews from storage (supervisor view)
- `GET /api/reviews/:id` — returns full workflow state for a review

**`humanReview.js`:**
- `POST /api/reviews/:id/decision` — validates reviewer decision → calls `submitHumanDecision()` → transitions state → saves

**`metrics.js`:**
- `GET /api/metrics` — full metrics report (all counters)
- `GET /api/metrics/summary` — lightweight counters for the dashboard card

---

### `server/security/promptInjectionDetector.js`

**Role:** Scans all untrusted user inputs before any LLM call.

Checks `contractText`, `vendor`, and `submittedBy` against 16 injection patterns including:
- `ignore previous instructions`
- `you are now`, `act as`, `pretend to be`
- `system:`, `<|im_start|>`, `[INST]`
- Base64-encoded instructions
- Role escalation attempts

On detection: logs a security event to the audit log and sanitizes the input (strips the injection text). Does not throw — a detected injection is a security log event, not a request rejection, so the analysis still proceeds with the sanitized text.

---

### `client/`

**`index.html`** — structure only; no contract-specific data.

Key IDs:
- `id="loading-state"` with class `loading` — shown via `.loading.show`
- `id="result-content"` — result panel
- `id="metrics-dashboard"` / `id="metrics-empty"` — metrics card
- `id="role-procurement"` / `id="role-legal"` / `id="role-supervisor"` — role cards
- `id="tab-A"` / `id="tab-B"` / `id="tab-C"` — contract tabs

**`app.js`** — all client logic:
- `selectRole(role)` — highlights role card, resets result panel
- `selectContract(key)` — loads contract text preview from tab data attributes
- `runAnalysis()` — POSTs to `/api/reviews`, shows loading spinner
- `renderResult(data, reviewId)` — renders decision, agent timeline, policy engine section
- `buildPolicyEngineSection(results)` — renders fired rules with color-coded outcomes
- `buildHumanReviewPanel(state, reviewId)` — renders reviewer form when `WAITING_FOR_HUMAN_REVIEW`
- `submitHumanDecision(reviewId)` — POSTs to `/api/reviews/:id/decision`
- `loadMetricsDashboard()` — fetches `/api/metrics/summary`, renders counters

**`style.css`** — CSS custom properties on `:root` for color consistency. Layout uses CSS Grid (`.workspace` for two-column, `.fields-grid` for field cards). Key classes: `.policy-engine-section`, `.pe-rule`, `.human-review-panel`, `.hr-btn`, `.metrics-dash`, `.md-item`.

---

### `evaluation/`

**`evaluation/runner.js`** — deterministic evaluation, no LLM:
1. For each scenario, calls `buildSyntheticWorkflowState()` — synthesizes agent findings from scenario contract text using keyword detection
2. Runs `policyEngine.evaluate()` directly
3. Compares `actualDecision` vs `expectedDecision` and `firedRuleIds` vs `expectedPolicyRules`
4. Collects precision/recall/F1 metrics; writes JSON report to `evaluation/reports/`

**Precision calculation:**
```javascript
for (const id of firedRuleIds) {
  if (!expected.has(id) && !accepted.has(id)) falsePositiveRules++;
}
```
Rules in `scenario.acceptedAdditionalRules` may fire without counting as false positives — they represent valid incidental findings from minimal contract texts. See `docs/evaluation-precision-analysis.md`.

**`evaluation/scenarios/index.js`** — 25 scenarios covering: happy path, liability violations, price escalation, auto-renewal traps, data privacy, CFO threshold, IP rights, missing clauses, vendor risk, termination, indemnification, multi-violation, boundary cases, role-scoped workflows.

---

## 6. The Policy Engine — 12 Rules

All rules are in `server/policies/policyRules.js`. Each rule is pure and stateless.

| Rule ID | Category | Severity | Outcome | Condition |
|---------|----------|----------|---------|-----------|
| `DOC-MISSING-001` | document | HIGH | MANDATORY_REVIEW | Any of LIABILITY, TERMINATION, INDEMNIFICATION, DATA_PRIVACY missing from contract |
| `LEGAL-LIABILITY-001` | legal | CRITICAL | MANDATORY_LEGAL_REVIEW | Liability cap ≤ $50,000 absolute OR < 1 year of contract value; OR unlimited/no cap |
| `LEGAL-PRIVACY-001` | legal | CRITICAL | MANDATORY_LEGAL_REVIEW | Personal data processed without DPA (legal finding `area: DATA_PRIVACY, risk: CRITICAL`) |
| `LEGAL-INDEMNITY-001` | legal | HIGH | MANDATORY_LEGAL_REVIEW | One-sided indemnification (legal finding `area: INDEMNIFICATION`) |
| `LEGAL-TERMINATION-001` | legal | CRITICAL | MANDATORY_LEGAL_REVIEW | No termination for convenience (legal finding `area: TERMINATION, risk: CRITICAL`) |
| `LEGAL-IP-001` | legal | HIGH | MANDATORY_LEGAL_REVIEW | Vendor retains IP rights (legal finding `area: IP`) |
| `COMM-PRICE-001` | commercial | HIGH | MANDATORY_REVIEW | Price escalation ≥ 20% (clause `escalationPct >= 20` or commercial finding `PRICE_ESCALATION`) |
| `COMM-RENEWAL-001` | commercial | HIGH | MANDATORY_REVIEW | Auto-renewal notice > 150 days (clause `noticeDays > 150` or commercial finding `AUTO_RENEWAL`) |
| `COMM-VALUE-001` | commercial | HIGH | MANDATORY_REVIEW | Contract value ≥ $500,000 (CFO approval threshold) |
| `VENDOR-UNKNOWN-001` | vendor | HIGH | MANDATORY_REVIEW | `vendorRiskTier === 'UNKNOWN'` — fires only when vendor agent ran; never when skipped (`null`) |
| `VENDOR-CERT-001` | vendor | MEDIUM | MANDATORY_REVIEW | `vendorCertExpired === true` |
| `VENDOR-BREACH-001` | vendor | HIGH | MANDATORY_REVIEW | Vendor has a `DATA_BREACH` incident in `vendorIncidents[]` |
| `VENDOR-HIGH-RISK-001` | vendor | CRITICAL | REJECT | `vendorRiskTier === 'HIGH'` (exclusion list flag) |

**Outcome precedence** (highest wins across all fired rules):
```
REJECT (4) > MANDATORY_LEGAL_REVIEW (3) > MANDATORY_REVIEW (2) > WARNING (1) > PASS (0)
```

Any outcome ≥ `MANDATORY_REVIEW` sets `blocksApproval = true`.

---

## 7. Role-Based Agent Scope

| Agent | procurement | legal | supervisor |
|-------|:-----------:|:-----:|:----------:|
| Document Intelligence | ✓ | ✓ | ✓ |
| Commercial Risk | ✓ | — | ✓ |
| Legal Risk | — | ✓ | ✓ |
| Vendor Risk | ✓ | — | ✓ |

Out-of-scope agents are recorded as:
```javascript
workflowState.agentFindings['vendor-risk-agent'] = { skipped: true, reason: 'Out of scope for role: legal' }
```

The policy engine's `normalizeFindings()` checks `vendor?.skipped === true` and sets:
```javascript
vendorRiskTier    = null   // not 'UNKNOWN' — prevents VENDOR-UNKNOWN-001 from firing
vendorCertExpired = false
vendorIncidents   = []
```

This is critical: if skipped agents defaulted to `'UNKNOWN'`, every legal-role submission would incorrectly trigger `VENDOR-UNKNOWN-001`.

---

## 8. Governed Tool Execution

Agents propose tool calls; the tool executor authorizes and runs them.

**Why this matters:** It creates a hard boundary between what agents can request and what the application will actually execute. An agent cannot call a tool implementation directly — it must route through `executeTool()` which enforces authorization, input/output validation, rate limiting, and audit logging.

**Authorization check (`toolAuthorization.js`):**
```javascript
const AGENT_TOOL_ALLOWLIST = {
  'vendor-risk-agent':              ['get_vendor_risk_profile'],
  'document-intelligence-agent':    ['search_policies', 'search_approved_clauses'],
  'commercial-risk-agent':          ['search_policies', 'search_approved_clauses', 'find_previous_contracts'],
  'legal-risk-agent':               ['search_policies', 'search_approved_clauses'],
};
```

If an agent requests a tool not in its allowlist, `executeTool()` returns `{ success: false, error: { errorCode: 'TOOL_AUTHORIZATION_FAILED' } }` without calling the implementation.

---

## 9. Retrieval Failure Safety

ChromaDB policy retrieval happens inside each LLM agent's run. If it fails:

1. The agent catches the error and sets `groundingStatus = 'RETRIEVAL_FAILED'` in its findings
2. It labels its analysis `PRELIMINARY_UNGROUNDED_ANALYSIS` in the prompt
3. The agent still completes (it just calls the LLM without policy context)
4. `aggregateGroundingStatus()` in `handleCompleteReview()` checks all agents
5. If any agent has `RETRIEVAL_FAILED` → the workflow routes to `WAITING_FOR_HUMAN_REVIEW`

**Empty results are not failures.** If ChromaDB returns zero results, that is `PARTIALLY_GROUNDED` — the analysis proceeds. The safety check is specifically for connection/query errors.

This is a deliberate safe-fail: a contract should never be autonomously approved on analysis that couldn't access policy data.

---

## 10. API Reference

### `POST /api/reviews`

Starts a new contract review.

**Request body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `contractText` | string | **Yes** | Full contract text |
| `contractId` | string | No | Your reference ID (auto-generated if omitted) |
| `vendor` | string | **Yes** | Vendor name |
| `contractValue` | number | **Yes** | Contract value in USD |
| `submittedBy` | string | **Yes** | Identity of the submitter |
| `submittedByRole` | string | **Yes** | `procurement` / `legal` / `supervisor` |

**Response (success):**

```json
{
  "reviewId": "RVW-A1B2C3D4",
  "contractId": "CTR-2026-001",
  "status": "APPROVED",
  "decision": { "recommendation": "APPROVE", "resolution": "...", "hadConflicts": false },
  "summary": { "totalSteps": 3, "totalCostUSD": 0.0004, "elapsedMs": 1240 },
  "workflowState": {
    "vendor": "TestVendor",
    "agentFindings": { ... },
    "policyEngineResults": { "firedRules": [], "blocksApproval": false, ... },
    "conflictResolution": { ... },
    "groundingStatus": "PARTIALLY_GROUNDED"
  }
}
```

Note: `vendor`, `agentFindings`, and `policyEngineResults` are on `workflowState`, not top-level.

---

### `GET /api/reviews/:id`

Returns the full workflow state for a review.

---

### `GET /api/reviews`

Lists all reviews (supervisor view). Returns array of `{ reviewId, contractId, status, vendor, submittedAt }`.

---

### `POST /api/reviews/:id/decision`

Submits a human review decision.

**Request body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `decision` | string | **Yes** | `APPROVED` / `REJECTED` / `APPROVED_WITH_EXCEPTION` |
| `reviewedBy` | string | **Yes** | Reviewer identity |
| `notes` | string | No | Reviewer rationale |
| `exceptionId` | string | Conditional | Required when `decision = APPROVED_WITH_EXCEPTION` |

---

### `GET /api/metrics/summary`

Returns lightweight counters:
```json
{
  "totalReviews": 42,
  "approved": 18,
  "rejected": 7,
  "waitingForReview": 5,
  "failed": 2,
  "avgCostUSD": 0.0004
}
```

---

## 11. Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `OPENAI_API_KEY` | **Yes** | — | Server exits on startup without this |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | LLM for all agent calls |
| `OPENAI_EMBEDDING_MODEL` | No | `text-embedding-3-small` | For ChromaDB embeddings |
| `OPENAI_TIMEOUT_MS` | No | `60000` | Per-call timeout |
| `CHROMA_URL` | No | `http://localhost:8000` | ChromaDB URL |
| `PORT` | No | `3000` | HTTP port |
| `MCP_ENABLED` | No | `false` | Enable MCP adapters (mock) |

---

## 12. Key Design Decisions

### Deterministic layer governs; LLM layer informs

The policy engine and conflict resolver are 100% deterministic. The LLM's recommendation is recorded in `aiRecommendation` for audit purposes but can never bypass a mandatory policy outcome. This makes the system auditable and reliable.

### Skipped agents default to no-data, not unknown

When the vendor agent is out of scope (e.g. legal role), `vendorRiskTier = null` — not `'UNKNOWN'`. The string `'UNKNOWN'` means "the vendor agent ran but found no record". `null` means "the vendor agent did not run". This distinction is what prevents `VENDOR-UNKNOWN-001` from incorrectly firing on every legal-role submission.

### All tool calls route through the governed executor

Agents cannot call tool implementations directly. The executor enforces authorization, validates inputs/outputs with AJV, rate-limits per agent, and writes to the audit log. This means a compromised or misbehaving agent cannot escalate its tool access.

### Retrieval failure is a hard block on autonomous approval

If ChromaDB is unavailable, agents analyze without policy context and the workflow routes to `WAITING_FOR_HUMAN_REVIEW`. Contracts are never autonomously approved on ungrounded analysis.

### Atomic file writes prevent partial state reads

All workflow state saves write to a `.tmp` file and rename atomically. No reader ever sees a partial file. The `_version` counter detects corruption from unexpected files left by crashes.

### E2E tests mock external services with factory functions

```javascript
jest.mock('../../server/services/modelGateway', () => ({
  callModel: jest.fn(),
  estimateCost: jest.fn().mockReturnValue(0),
}));
```
Factory functions prevent the real module from being evaluated at load time. Without the factory, `new OpenAI({ apiKey: config.openai.apiKey })` throws during Jest module resolution when `OPENAI_API_KEY` is absent.

### Evaluation precision uses `acceptedAdditionalRules`

Minimal evaluation scenario contract texts sometimes cause valid but incidental rules to fire (e.g. `DOC-MISSING-001` when a scenario for price escalation omits indemnification keywords). These are classified as `acceptedAdditionalRules` — correct firings that are not false positives. The precision denominator excludes them. See `docs/evaluation-precision-analysis.md` for the full root-cause analysis.
