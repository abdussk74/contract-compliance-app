# System Architecture

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Version:** 2.0

---

## Overview

The platform implements an agentic AI loop for contract compliance review. Specialist LLM agents analyse contracts; a deterministic policy engine governs mandatory outcomes; human reviewers handle escalated decisions.

```
┌─────────────────────────────────────────────────────────────┐
│                        API Layer                            │
│  POST /api/reviews/start  ·  POST /api/reviews/:id/decision │
│  POST /api/reviews/:id/resume  ·  GET /api/metrics          │
└──────────────────────────────┬──────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────┐
│                    Workflow Engine                           │
│  Deterministic fast-path  ──► ExecutionBudget               │
│  StateMachine transitions ──► workflowRepository (save/load) │
└──────────────────────────────┬──────────────────────────────┘
                               │
       ┌───────────────────────┼───────────────────────┐
       │                       │                       │
┌──────▼──────┐  ┌─────────────▼──────┐  ┌────────────▼────────┐
│  Document    │  │  Commercial Risk    │  │   Legal Risk        │
│  Agent (LLM) │  │  Agent (LLM + RAG)  │  │   Agent (LLM + RAG) │
└──────┬──────┘  └─────────────┬──────┘  └────────────┬────────┘
       │                       │                       │
       └───────────────────────┼───────────────────────┘
                               │
                ┌──────────────▼──────────────┐
                │      Vendor Risk Agent       │
                │   (Deterministic — no LLM)   │
                └──────────────┬──────────────┘
                               │
                ┌──────────────▼──────────────┐
                │     Policy Engine            │
                │   (Deterministic — no LLM)   │
                │   12 versioned rules         │
                └──────────────┬──────────────┘
                               │
            ┌──────────────────┼──────────────────┐
            │                  │                  │
     ┌──────▼──────┐  ┌────────▼────────┐  ┌─────▼──────┐
     │  APPROVED   │  │ WAITING_FOR_    │  │  REJECTED  │
     │             │  │ HUMAN_REVIEW    │  │            │
     └─────────────┘  └────────┬────────┘  └────────────┘
                               │
                    ┌──────────▼──────────┐
                    │   Human Reviewer     │
                    │   (legal/cfo/etc.)   │
                    └─────────────────────┘
```

---

## Key Architectural Principles

1. **LLMs interpret; deterministic rules govern** — Agent recommendations are inputs to the policy engine, not final decisions. Mandatory policy outcomes cannot be overridden by model output.

2. **Models propose; application code authorizes and executes** — All tool calls are routed through `toolExecutor.js` (governed execution layer) regardless of which agent requests them.

3. **Retrieval failure must not silently approve** — When ChromaDB returns no results or errors, the grounding status is marked `RETRIEVAL_FAILED` and the workflow routes to human review.

4. **Human review for consequential decisions** — Any policy rule with `blocksApproval: true` forces `WAITING_FOR_HUMAN_REVIEW`. Autonomous approval only happens when all rules return `PASS`.

5. **Every action is auditable** — An append-only JSONL audit trail records every state transition, tool call, and human decision.

---

## Component Map

| Component | File | Responsibility |
|-----------|------|---------------|
| Workflow Engine | `server/orchestration/workflowEngine.js` | Agentic loop, agent dispatch, state transitions |
| State Machine | `server/orchestration/stateMachine.js` | Valid status transitions |
| Execution Budget | `server/orchestration/executionBudget.js` | Step/token/time limits |
| Conflict Resolver | `server/orchestration/conflictResolver.js` | Resolve disagreements between agent recommendations |
| Policy Engine | `server/policies/policyEngine.js` | Deterministic rule evaluation |
| Policy Rules | `server/policies/policyRules.js` | 12 versioned rules |
| Supervisor Agent | `server/agents/supervisorAgent.js` | LLM fallback for ambiguous situations |
| Document Agent | `server/agents/documentAgent.js` | Contract clause extraction |
| Commercial Risk Agent | `server/agents/commercialRiskAgent.js` | Payment, pricing, auto-renewal |
| Legal Risk Agent | `server/agents/legalRiskAgent.js` | Liability, IP, indemnification |
| Vendor Risk Agent | `server/agents/vendorRiskAgent.js` | Deterministic vendor scoring |
| Tool Executor | `server/tools/toolExecutor.js` | Governed tool execution (14-step pipeline) |
| Tool Authorization | `server/tools/toolAuthorization.js` | Per-agent tool permissions |
| Human Review Service | `server/services/humanReviewService.js` | Reviewer authorization, decision recording |
| Retrieval Service | `server/retrieval/retrievalService.js` | ChromaDB semantic search |
| Model Gateway | `server/services/modelGateway.js` | OpenAI calls with retry and cost tracking |
| Workflow Repository | `server/storage/workflowRepository.js` | Atomic file persistence |
| Audit Repository | `server/storage/auditRepository.js` | Append-only JSONL audit log |
| AJV Validator | `server/validation/validator.js` | Runtime schema validation |
| Prompt Injection Detector | `server/security/promptInjectionDetector.js` | Pre-LLM injection scanning |
| Metrics Collector | `server/observability/metricsCollector.js` | In-memory metrics aggregation |
| OTel Adapter | `server/observability/otelAdapter.js` | OpenTelemetry interface |

---

## Workflow Statuses

```
RECEIVED → ANALYZING → WAITING_FOR_HUMAN_REVIEW → APPROVED
                    ↘ APPROVED_WITH_EXCEPTION
                    ↘ REJECTED
                    ↘ FAILED
                    ↘ WAITING_FOR_INFORMATION → ANALYZING (resume)
```

---

## Data Flow: Contract Text → Decision

1. `POST /api/reviews/start` — validate input (AJV), scan for prompt injection
2. `createWorkflowState()` — initialise state, pre-mark scoped agents as skipped
3. `runLoop()` — deterministic fast-path dispatches agents in sequence
4. Each agent: retrieve relevant policies (ChromaDB), call GPT-4o-mini, return structured findings
5. All agents complete → `handleCompleteReview()`:
   - Aggregate grounding status across agents
   - If `RETRIEVAL_FAILED`: route to human review immediately
   - Run deterministic policy engine (12 rules)
   - If any mandatory rule fired: route to human review
   - Else: run conflict resolver → autonomous decision
6. Workflow reaches terminal state: APPROVED / APPROVED_WITH_EXCEPTION / REJECTED / WAITING_FOR_HUMAN_REVIEW
