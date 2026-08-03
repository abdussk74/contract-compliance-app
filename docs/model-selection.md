# Model Selection Rationale

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Version:** 2.0

---

## 1. Current Selection: GPT-4o-mini (Exclusive)

The platform uses `gpt-4o-mini` as its single LLM throughout all agents.

### Why GPT-4o-mini

| Factor | Rationale |
|--------|-----------|
| **Cost** | ~40× cheaper than GPT-4o per token. A typical 5-agent workflow costs < $0.01, enabling high-volume demo usage without budget risk. |
| **Latency** | Median response ~800ms vs ~3s for GPT-4o. Agent chains of 4 complete in < 5s on average. |
| **JSON reliability** | `response_format: { type: 'json_object' }` produces stable, parseable output with this model at temperature 0.1. |
| **Reasoning quality** | Sufficient for extracting structured data from contract text, identifying clause types, and producing risk scores. Policy thresholds are enforced by the deterministic engine — the model does not need to reason about exact thresholds. |
| **Context window** | 128k tokens — sufficient for contracts up to ~200,000 characters (the API input limit). |

### When to upgrade to GPT-4o

- If clause extraction quality degrades on complex multi-party contracts (>30 pages)
- If legal risk agent misses ambiguous indemnification language at an unacceptable rate
- If evaluation metrics (decision accuracy, rule recall) fall below 90%

### When NOT to use a more powerful model

- Do not use GPT-4o for vendor risk scoring — that agent is deterministic and makes no model calls
- Do not use a reasoning model (o1, o3) for routine extraction tasks — cost/latency tradeoff is unfavourable

---

## 2. RAG vs. Fine-Tuning

### Current approach: RAG (ChromaDB)

Policy documents are chunked and stored in ChromaDB. Agents retrieve the most relevant sections by semantic similarity before each LLM call. The model sees retrieved policy text alongside contract text.

**Why RAG is preferred here:**
- Policy documents change frequently (new rules, regulatory updates)
- Fine-tuning would require retraining on every policy update
- RAG makes the policy source explicit and auditable (retrieved chunk IDs are logged)
- Policy-free fallback is safely blocked (retrieval failure → WAITING_FOR_HUMAN_REVIEW)

**RAG limitations:**
- Retrieval quality depends on embedding model and chunk size; poor chunking reduces precision
- The model may misapply retrieved policies to different clause types if similarity scores are high for irrelevant sections
- Mitigation: each retrieved section includes `policyId`, `sectionId`, `sectionHeading`; the model is instructed to cite by section

### When fine-tuning would be appropriate

- If the contract corpus is large and stable (thousands of contracts, consistent clause structure)
- If extraction accuracy for specific clause types (liability, auto-renewal) needs to exceed RAG quality
- Fine-tuning does not eliminate the need for RAG — policy lookups should still be retrieval-based

---

## 3. Why No Multi-Provider Strategy

The platform uses OpenAI exclusively (no Anthropic, Gemini, or local models).

**Rationale:**
- Single-provider reduces integration surface and testing burden
- `response_format: json_object` is a stable OpenAI feature not universally available elsewhere
- Prompt engineering and AJV output schemas are tuned for this model family

**When to add a second provider:**
- If OpenAI has a multi-hour outage and business continuity requires a fallback
- If compliance requirements prohibit sending contract text outside a specific jurisdiction (consider Azure OpenAI or a local model)
- Implement via the `modelGateway.callModel()` interface — only one file needs to change

---

## 4. Regression Testing Approach

After any model change (version bump, provider switch, temperature change):

1. Run `npm run eval` — all 25 evaluation scenarios must pass at ≥ 90% decision accuracy
2. Run `npm test` — all 246+ unit tests must pass
3. Manual spot-check: submit one APPROVE scenario and one REJECT scenario via the demo UI; verify the policy engine fires the expected rules
4. Check `storage/audit/` for the test review — confirm evidence grounding status is not `RETRIEVAL_FAILED`

**Key metrics to monitor after a model change:**

| Metric | Acceptable threshold |
|--------|---------------------|
| Decision accuracy | ≥ 90% (25-scenario eval) |
| Rule recall | ≥ 0.90 |
| Rule precision | ≥ 0.50 |
| Avg workflow duration | ≤ 30s |
| Model cost per workflow | ≤ $0.05 |

---

## 5. Temperature Rationale

All agents use `temperature: 0.1`.

- Lower temperature → more deterministic, consistent JSON output
- 0.1 preserves some variability for nuanced clause interpretation while avoiding the flakiness of temperature 0
- Document agent and risk agents do not benefit from creative generation — correctness matters more than diversity

---

*This document is a living record. Update it when the model selection changes, when evaluation metrics shift, or when a new agent type is added.*
