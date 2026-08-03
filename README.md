# Acme Contract Compliance AI — Agentic AI Reference Implementation

> **DEMO — Not production-ready.** See `docs/production-readiness.md` for the full gap analysis before using this in any production context.
>
> This application produces automated recommendations only. It does not provide legal advice. All escalated contracts must be reviewed by a qualified legal professional before signing.

---

## What This Is

A multi-agent contract compliance platform built as a reference architecture for enterprise agentic AI. It demonstrates how to build an agentic workflow that is:

- **Safe by default** — retrieval failure blocks autonomous approval; safe-fail on critical errors
- **Deterministic where it matters** — a versioned policy engine governs mandatory outcomes; LLMs cannot override it
- **Human-in-the-loop** — consequential decisions require human review; reviewers authorize with role-based access
- **Fully auditable** — every agent action, tool call, policy rule firing, and human decision is recorded
- **Grounded** — agent findings are backed by evidence IDs; ungrounded analysis is explicitly labeled

See `docs/architecture.md` for the full system diagram, `docs/responsible-ai.md` for the AI governance model, and `docs/architecture-decisions.md` for the reasoning behind key design choices.

---

## Quick Start

### Prerequisites

- Node.js 18+
- Python 3.9+ (for ChromaDB)
- OpenAI API key

### Installation

```bash
cd contract-compliance-app
npm install
cp .env.example .env
# Add your OPENAI_API_KEY to .env

# Install and start ChromaDB
pip install chromadb
chroma run --path ./chroma-data --port 8000

# Seed policy documents (run once)
node server/scripts/seedPolicies.js

# Start the app
npm start
```

Open `http://localhost:3000`.

---

## How It Works

```
Browser → POST /api/reviews
            │
            ├─ Input validation (AJV) + rate limit + prompt injection scan
            │
            ↓
         Workflow Engine (workflowEngine.js)
            │
            ├─ Document Intelligence Agent  ← extracts clauses, parties, terms
            ├─ Commercial Risk Agent        ← RAG + GPT risk scoring
            ├─ Legal Risk Agent             ← RAG + GPT risk scoring
            ├─ Vendor Risk Agent            ← tool-based vendor lookup
            │
            ├─ Governed Tool Executor       ← all tool calls authorized here
            ├─ Policy Engine (deterministic) ← fires mandatory rules; LLM cannot override
            ├─ Conflict Resolver            ← highest-risk recommendation wins
            │
            └─ Decision: APPROVED | APPROVED_WITH_EXCEPTION
                       | WAITING_FOR_HUMAN_REVIEW | REJECTED
```

### Role-Based Agent Scope

| Agent | Procurement | Legal | Supervisor |
|---|:---:|:---:|:---:|
| Document Intelligence | ✓ | ✓ | ✓ |
| Commercial Risk | ✓ | — | ✓ |
| Legal Risk | — | ✓ | ✓ |
| Vendor Risk | ✓ | — | ✓ |

### Workflow States

```
RECEIVED → ANALYZING → APPROVED
                     → APPROVED_WITH_EXCEPTION
                     → WAITING_FOR_HUMAN_REVIEW → APPROVED
                     → REJECTED                  → APPROVED_WITH_EXCEPTION
                     → FAILED                    → REJECTED
```

---

## Key Architectural Properties

### Deterministic Policy Engine

`server/policies/policyRules.js` contains 12 versioned rules. Every rule has a `ruleId`, `ruleVersion`, and deterministic predicate. When a rule fires, the model's recommendation is overridden. Rules include:

- `LIAB-001`: Liability cap below 12 months of contract value
- `INDEM-001`: One-sided indemnification
- `PRICE-001`: Price increase ≥ 20%
- `AUTO-001`: Auto-renewal without 90-day notice
- `PRIV-001`: Data processing without DPA
- `CFO-001`: Contract value above CFO approval threshold
- and 6 more — see `server/policies/policyRules.js`

### Retrieval Failure Safety

If ChromaDB is unavailable, agents do **not** fall back to model general knowledge. They label their analysis `PRELIMINARY_UNGROUNDED_ANALYSIS` and the workflow routes to `WAITING_FOR_HUMAN_REVIEW`. Contracts are never autonomously approved on ungrounded analysis.

### Evidence Grounding

Every agent finding carries evidence IDs (`CE-*`, `PE-*`, `F-*`) linking back to contract clauses or policy excerpts. The UI displays the grounding status of each finding.

### Governed Tool Execution

All tool calls pass through a 14-step pipeline in `server/tools/toolExecutor.js`:
schema validation → authorization → sanitization → audit → execution → output validation → audit.
Agents propose tool calls; the application authorizes and executes them.

### Per-Agent Retry with Backoff

Transient failures (rate limits, timeouts, invalid JSON) are retried up to 2 times with 500ms base exponential backoff. After max retries, critical agents route to human review; non-critical agents are marked skipped.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `OPENAI_API_KEY` | **Yes** | — | Server exits without this |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | LLM for all agent calls |
| `OPENAI_EMBEDDING_MODEL` | No | `text-embedding-3-small` | For ChromaDB embeddings |
| `OPENAI_TIMEOUT_MS` | No | `60000` | Per-call timeout |
| `CHROMA_URL` | No | `http://localhost:8000` | ChromaDB URL |
| `PORT` | No | `3000` | HTTP port |
| `MCP_ENABLED` | No | `false` | Enable MCP adapters (mock) |

---

## Tests

```bash
npm test             # run all 293 tests
npm run test:watch   # re-run on changes
npm run test:coverage
```

| Suite | Tests |
|---|---|
| `tests/policies/policyEngine.test.js` | 36 |
| `tests/tools/toolExecutor.test.js` | 32 |
| `tests/tools/toolAuthorization.test.js` | 28 |
| `tests/orchestration/conflictResolver.test.js` | 22 |
| `tests/orchestration/executionBudget.test.js` | 18 |
| `tests/routes/humanReview.test.js` | 30 |
| `tests/validation/validator.test.js` | 24 |
| `tests/services/parser.test.js` | 15 |
| `tests/security/promptInjection.test.js` | 20 |
| `tests/storage/workflowRepository.test.js` | 11 |
| `tests/agents/vendorRiskAgent.test.js` | 21 |
| `tests/e2e/workflowFullCycle.test.js` | 15 |
| **Total** | **293** |

---

## Evaluation

```bash
npm run eval         # run 25 deterministic scenarios, save JSON report
npm run eval:report  # generate markdown report from latest JSON
```

The evaluation framework validates decision accuracy and policy rule recall without LLM calls. See `docs/evaluation.md` for details.

Baseline (v2.0): 100% decision accuracy, 100% rule recall, F1 = 1.00 across 25 scenarios.

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/reviews` | Start a new contract review |
| `GET` | `/api/reviews` | List all reviews (supervisor) |
| `GET` | `/api/reviews/:id` | Get full workflow state |
| `POST` | `/api/reviews/:id/decision` | Submit human review decision |
| `GET` | `/api/metrics` | Full metrics report |
| `GET` | `/api/metrics/summary` | Summary counters for dashboard |

---

## Documentation

| File | Contents |
|---|---|
| `docs/architecture.md` | System diagram, component map, data flow |
| `docs/architecture-decisions.md` | 10 ADRs explaining key design choices |
| `docs/responsible-ai.md` | AI governance model, what rules govern vs what LLMs do |
| `docs/security.md` | 8 threat model entries, controls |
| `docs/model-selection.md` | GPT-4o-mini rationale, upgrade criteria |
| `docs/evaluation.md` | Eval framework design, scenario coverage, metrics |
| `docs/mcp.md` | MCP adapter integration guide |
| `docs/production-readiness.md` | Demo vs production gap analysis |

---

## Safe Packaging

```bash
node scripts/packageSafe.js
```

Creates a ZIP excluding `.env`, `node_modules/`, `storage/`, `chroma/`, `chroma-data/`, and `.git/`. Safe to share as a reference implementation without exposing secrets or runtime data.

---

## Security Notes

- Secrets: never commit `.env`. Server validates `OPENAI_API_KEY` at startup and exits if absent.
- Prompt injection: contract text is wrapped in `<CONTRACT_CONTENT>` tags and never interpolated into system prompts. The `promptInjectionDetector.js` scans all inputs for 16 injection patterns.
- Tool execution: agents cannot call tools directly. The governed executor enforces an explicit allowlist per role.
- Workflow state: each review is an independent atomic file. Path traversal is prevented in all storage reads.
- Audit: every state transition and human decision is written to an append-only JSONL log.

---

## Not Production-Ready — Key Gaps

1. **No authentication** — reviewer identity is caller-supplied, not verified
2. **File-based storage** — not suitable for horizontal scaling
3. **In-memory metrics** — lost on restart; need export to Prometheus/Datadog
4. **Mock integrations** — vendor database, email, MCP adapters are all mocked

See `docs/production-readiness.md` for the complete list with remediation steps.
