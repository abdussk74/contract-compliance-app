# Evaluation Framework

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Version:** 2.0  
**Date:** 2026-06-05

---

## Overview

The evaluation framework provides deterministic, reproducible measurement of the platform's decision accuracy and policy rule recall without requiring live LLM calls. It runs entirely from synthetic workflow state built from scenario metadata.

---

## Running the Evaluation

```bash
# Run all 25 scenarios and save a JSON report
npm run eval

# Generate a markdown report from the latest JSON report
npm run eval:report
```

Reports are saved to `evaluation/reports/`. This directory is in `.gitignore` to prevent generated output from being committed.

---

## Scenario Coverage

The evaluation suite contains 25 scenarios (`evaluation/scenarios/index.js`) covering:

| Tag | Count | Description |
|-----|-------|-------------|
| `happy-path` | 4 | Contracts that should be autonomously approved |
| `liability` | 5 | Liability cap below threshold, indemnification asymmetry |
| `price-escalation` | 3 | Price increase at/above 20% limit |
| `auto-renewal` | 2 | Auto-renewal without adequate notice |
| `data-privacy` | 3 | Missing DPA, jurisdiction issues |
| `threshold` | 3 | CFO threshold, exact boundary values |
| `ip-rights` | 1 | IP ownership in data processing contracts |
| `missing-clause` | 2 | Required clauses absent (indemnification, termination) |
| `vendor-risk` | 3 | Vendor on exclusion list, no certifications |
| `multi-violation` | 2 | Multiple mandatory rules firing simultaneously |
| `boundary` | 2 | Values at exact policy thresholds |

---

## Metrics Collected

| Metric | Description |
|--------|-------------|
| **Decision accuracy** | % of scenarios where `actualDecision == expectedDecision` |
| **Rule precision** | Of rules the system fired, what % were expected to fire |
| **Rule recall** | Of rules expected to fire, what % did the system fire |
| **Rule F1** | Harmonic mean of precision and recall |
| **Avg latency (ms)** | Synthetic — measures framework overhead, not LLM latency |

---

## Baseline Results (v2.0)

| Metric | Value |
|--------|-------|
| Decision accuracy | 100% (25/25) |
| Rule precision | 100% |
| Rule recall | 100% |
| Rule F1 | 1.00 |

These results validate that the deterministic policy engine and conflict resolver produce the correct decision for every scenario given accurate agent findings.

---

## How Synthetic Workflow State Works

The evaluation runner (`evaluation/runner.js`) does not call any LLM. For each scenario, it:

1. Reads `expectedPolicyRules` from the scenario definition.
2. Synthesizes agent findings for each agent (document, commercial, legal, vendor) that contain the correct `area`, `risk`, and evidence fields to trigger the expected policy rules.
3. Runs the same `policyEngine.evaluate()` and `conflictResolver.resolve()` functions used in production.
4. Compares the result against `expectedDecision`.

This design separates two concerns:
- **LLM quality** (whether agents extract the right findings from real contracts)
- **Decision logic quality** (whether the policy engine and conflict resolver produce correct outcomes given accurate findings)

The evaluation framework measures decision logic quality only. LLM quality is assessed via manual review and integration testing against the demo contracts.

---

## Scenario Schema

Each scenario in `evaluation/scenarios/index.js` defines:

| Field | Required | Description |
|-------|----------|-------------|
| `id` | yes | Unique scenario ID (S01–S25) |
| `name` | yes | Short descriptive name |
| `description` | yes | What this scenario tests |
| `input` | yes | `startReview()` params: contractText, vendor, contractValue, submittedByRole, etc. |
| `expectedDecision` | yes | The decision the system must reach: APPROVED, WAITING_FOR_HUMAN_REVIEW, etc. |
| `expectedPolicyRules` | yes | Rule IDs that MUST fire — recall failures cause the scenario to fail |
| `acceptedAdditionalRules` | no | Rule IDs that MAY fire without counting as false positives. Used when a minimal contract text causes a valid but incidental rule to fire alongside the primary rule under test. |
| `expectedGrounding` | yes | FULLY_GROUNDED, PARTIALLY_GROUNDED, RETRIEVAL_FAILED, or PENDING |
| `tags` | yes | Labels for filtering (e.g. `happy-path`, `policy-violation`, `vendor-risk`) |

### `acceptedAdditionalRules` — precision false-positive classification

Evaluation scenario texts are intentionally minimal. This causes some rules to fire as valid
incidental side-effects of short contract texts that omit clauses not relevant to the scenario.
The two rules most commonly accepted as additional are:

- **DOC-MISSING-001** — fires when the contract text lacks any of four critical clause keywords
  (liability, termination, indemnification, data-privacy). Minimal scenarios that test price
  escalation or vendor risk naturally omit these keywords.
- **LEGAL-LIABILITY-001** — fires when a liability cap is at or below the $50,000 absolute
  minimum. Scenarios that set the cap equal to a small contract value trigger this correctly.

See `docs/evaluation-precision-analysis.md` for the full root-cause analysis.

---

## Maintenance

When adding new policy rules:

1. Add at least one scenario to `evaluation/scenarios/index.js` with the new rule in `expectedPolicyRules`.
2. Update the synthesis functions in `evaluation/runner.js` to produce findings that trigger the new rule predicate.
3. Run `npm run eval` and check the `unexpectedFiredRules` field in the output for any unintended side-effect firings.
4. For each unexpected firing: if it is a genuine policy engine bug, fix the rule; if it is a valid incidental finding from a minimal contract text, add it to `acceptedAdditionalRules`.
5. Confirm 100% accuracy and precision is maintained.

When changing policy thresholds:

1. Update any scenarios with values at the old threshold boundary.
2. Run `npm run eval` to confirm all scenarios still pass.

---

## Limitations

- The evaluation does not test LLM extraction quality. A model that consistently misses a liability clause would pass the eval but fail in production.
- Latency figures are synthetic and do not reflect actual OpenAI API response times.
- The 25 scenarios cover the primary policy rules; edge cases with unusual contract structures are not covered.
