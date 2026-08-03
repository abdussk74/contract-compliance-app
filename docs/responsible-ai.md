# Responsible AI Controls

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Version:** 2.0

---

## Principles Applied

### 1. Human oversight of consequential decisions

Every outcome that carries legal or commercial risk requires human review before taking effect. The system cannot autonomously approve a contract that:
- Has a liability cap below the minimum threshold
- Involves data processing without a DPA
- Has a vendor on the exclusion list
- Exceeds the CFO approval threshold
- Has any agent reporting a CRITICAL risk score

**Implementation:** `OUTCOME_PRECEDENCE` in `policyRules.js` enforces this deterministically. The LLM cannot override it.

### 2. Grounded recommendations

Agent findings must be backed by evidence. Findings without retrieved policy evidence are explicitly marked `UNVERIFIED` via the `groundingStatus` field. If policy retrieval fails entirely, the analysis is labelled `PRELIMINARY_UNGROUNDED_ANALYSIS` and the model is instructed not to substitute general knowledge.

**Implementation:** `findingSchemas.js`, `commercialRiskAgent.js`, `legalRiskAgent.js`

### 3. No chain-of-thought storage

The LLM's internal reasoning is not stored, logged, or surfaced to users. Only structured findings, risk scores, and recommendations are persisted. This prevents reasoning traces from being used to reverse-engineer policy thresholds or craft more effective injections.

**Implementation:** Output schemas exclude CoT fields. System prompts instruct models explicitly.

### 4. Transparent AI recommendations

The AI recommendation is always stored alongside the human decision in the audit trail, so reviewers and auditors can compare what the AI recommended with what the human decided. Override reasons are required for any decision that contradicts the policy engine.

**Implementation:** `humanReviewService.js` records `overrodeAI` and `reason` on every decision.

### 5. Explainable policy rules

All policy rule firings include a human-readable `reason` field describing exactly which threshold was breached or which finding triggered the rule. Reviewers see the rule IDs and reasons in the human review request.

**Implementation:** `policyRules.js` — each rule returns a `reason` string.

### 6. No autonomous action on critical failures

If the policy engine itself fails (e.g., throws an exception), the workflow routes to human review rather than silently auto-approving. Safe failure is the default.

**Implementation:** `handleCompleteReview()` in `workflowEngine.js`

### 7. Auditable every step

Every state transition, tool call, agent run, policy engine evaluation, and human decision is recorded in an append-only JSONL audit file. The audit trail cannot be modified in place — only appended.

**Implementation:** `auditRepository.js`

---

## What the AI Does vs. What the Rules Govern

| Decision | Made by | Can LLM override? |
|----------|---------|-------------------|
| Which clauses to extract | LLM (document agent) | N/A |
| Risk score (1–10) | LLM (risk agents) | N/A |
| Recommendation (APPROVE/REJECT) | LLM (risk agents) | Overridden by policy engine for mandatory outcomes |
| Whether mandatory rules fire | Deterministic policy engine | No |
| Final decision for mandatory outcomes | Human reviewer | Yes, with audit record |
| Autonomous approval (no mandatory rules) | Conflict resolver | N/A (no LLM involved) |

---

## Chief AI Architect Competency Mapping

| Competency Area | Evidence in Codebase |
|----------------|---------------------|
| Responsible AI governance | Deterministic policy engine overrides LLM recommendations for mandatory outcomes |
| Human-in-the-loop design | `humanReviewService.js` — role-based authorization, mandatory escalation |
| Grounding and evidence | `findingSchemas.js` — evidence IDs, grounding status; retrieval failure blocks approval |
| Prompt safety | `promptInjectionDetector.js`, `UNTRUSTED_CONTENT_NOTICE` in all prompts |
| Output safety | `toolExecutor.js` sanitization; AJV validation on all agent outputs |
| Auditability | Append-only JSONL audit trail with full provenance |
| Agentic safety | Execution budget, tool authorization, governed tool executor |
| Evaluation | 25-scenario eval suite; decision accuracy, rule recall/precision metrics |
| Observability | Structured logging, metrics collector, OTel adapter interface |
| Privacy | No PII in chain-of-thought; sanitization of sensitive output fields |

---

*This platform is a reference implementation. It is NOT claimed to be production-ready. See `docs/production-readiness.md` for a gap analysis.*
