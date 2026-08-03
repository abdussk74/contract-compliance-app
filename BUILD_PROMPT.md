# Acme Contract Compliance AI — Full Build Prompt (v3)

Paste this entire prompt to rebuild the application from scratch in any environment.
This version includes complete verbatim code for all UI and infrastructure files.

---

## What to Build

A full-stack **multi-agent contract compliance platform** for Acme Corporation.

- Users submit a contract text, vendor name, value, and role (procurement / legal / supervisor)
- The server runs a **4-agent agentic workflow**:
  - **Document Intelligence Agent** — extracts clauses, parties, term, jurisdiction
  - **Commercial Risk Agent** — RAG + LLM risk scoring for commercial terms
  - **Legal Risk Agent** — RAG + LLM risk scoring for legal/regulatory terms
  - **Vendor Risk Agent** — deterministic vendor database lookup (no LLM)
- All tool calls authorized by a **governed tool executor** (14-step pipeline)
- A **versioned deterministic policy engine** (12 rules) governs outcomes — LLM cannot override
- A **conflict resolver** reconciles disagreeing agents
- Consequential decisions route to **human review**
- Every action is audited; state persisted atomically as JSON files

---

## Tech Stack

- **Backend**: Node.js 18+ + Express (plain JavaScript, no TypeScript)
- **LLM**: `@anthropic-ai/sdk`, model `claude-haiku-4-5-20251001`
- **Embeddings**: `openai` SDK, model `text-embedding-3-small` — ONLY for ChromaDB, not agent calls
- **Vector DB**: ChromaDB (Python) on port 8000
- **Schema validation**: AJV v8
- **Testing**: Jest (forceExit: true), 293 tests
- **Storage**: File-based JSON, atomic write-then-rename
- **Frontend**: Plain HTML + CSS + Vanilla JS (no build step)

---

## package.json dependencies

```json
{
  "dependencies": {
    "@anthropic-ai/sdk": "^0.27.0",
    "ajv": "^8.20.0",
    "chromadb": "^1.9.0",
    "cors": "^2.8.5",
    "dotenv": "^16.0.0",
    "express": "^4.18.0",
    "express-rate-limit": "^7.0.0",
    "nodemailer": "^6.9.0",
    "openai": "^4.52.7",
    "uuid": "^9.0.1"
  }
}
```

---

## Environment Variables (.env)

```
ANTHROPIC_API_KEY=your-anthropic-api-key
ANTHROPIC_MODEL=claude-haiku-4-5-20251001
ANTHROPIC_TIMEOUT_MS=60000

OPENAI_API_KEY=your-openai-api-key
OPENAI_EMBEDDING_MODEL=text-embedding-3-small

CHROMA_URL=http://localhost:8000
PORT=3000
MCP_ENABLED=false
```

---

## Setup

```bash
npm install
cp .env.example .env        # fill in both API keys
pip install chromadb
chroma run --path ./chroma-data --port 8000
node server/scripts/seedPolicies.js   # run once
npm start
```

---

## server/config/config.js

```javascript
'use strict';

const REQUIRED_VARS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];

function validateConfig() {
  const missing = REQUIRED_VARS.filter(k => !process.env[k] || !process.env[k].trim());
  if (missing.length) {
    console.error('\n[CONFIG ERROR] Missing:', missing.join(', '));
    process.exit(1);
  }
}

const config = {
  port: parseInt(process.env.PORT, 10) || 3000,

  anthropic: {
    apiKey:       process.env.ANTHROPIC_API_KEY,
    model:        process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001',
    timeoutMs:    parseInt(process.env.ANTHROPIC_TIMEOUT_MS, 10) || 60_000,
    maxRetries:   3,
    retryDelayMs: 1_000,
  },

  openai: {
    apiKey:         process.env.OPENAI_API_KEY,
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
  },

  chroma: {
    url:                process.env.CHROMA_URL || 'http://localhost:8000',
    policiesCollection: process.env.CHROMA_POLICIES_COLLECTION || 'acme_policies',
    clausesCollection:  process.env.CHROMA_CLAUSES_COLLECTION  || 'acme_approved_clauses',
    topK:               parseInt(process.env.CHROMA_TOP_K, 10) || 3,
  },

  rateLimit: {
    windowMs:    parseInt(process.env.RATE_LIMIT_WINDOW_MS,    10) || 15 * 60 * 1000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 10,
  },

  workflow: {
    maxSteps:      parseInt(process.env.WORKFLOW_MAX_STEPS,       10) || 30,
    maxModelCalls: parseInt(process.env.WORKFLOW_MAX_MODEL_CALLS, 10) || 25,
    maxToolCalls:  parseInt(process.env.WORKFLOW_MAX_TOOL_CALLS,  10) || 30,
    timeoutMs:     parseInt(process.env.WORKFLOW_TIMEOUT_MS,      10) || 300_000,
  },
};

module.exports = { config, validateConfig };
```

---

## server/services/modelGateway.js

```javascript
'use strict';

const Anthropic  = require('@anthropic-ai/sdk');
const { config } = require('../config/config');
const log        = require('../observability/logger');

const client = new Anthropic({ apiKey: config.anthropic.apiKey, timeout: config.anthropic.timeoutMs });

const PRICING = {
  'claude-haiku-4-5-20251001': { input: 0.80,  output: 4.00  },
  'claude-haiku-4-5':          { input: 0.80,  output: 4.00  },
  'claude-sonnet-4-6':         { input: 3.00,  output: 15.00 },
};

function estimateCost(usage, model) {
  const rates = PRICING[model] || PRICING['claude-haiku-4-5-20251001'];
  const inputCost  = ((usage?.prompt_tokens     || 0) / 1_000_000) * rates.input;
  const outputCost = ((usage?.completion_tokens || 0) / 1_000_000) * rates.output;
  return Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function callModel({ agentName, promptName, messages, temperature = 0.1 }) {
  const model      = config.anthropic.model;
  const maxRetries = config.anthropic.maxRetries;
  const retryDelay = config.anthropic.retryDelayMs;

  let systemPrompt = 'You are a helpful assistant. Respond with valid JSON only. No markdown fences or extra text.';
  const userMessages = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systemPrompt = m.content.includes('valid JSON')
        ? m.content
        : m.content + '\n\nRespond with valid JSON only. No markdown fences or extra text outside the JSON.';
    } else {
      userMessages.push(m);
    }
  }

  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const t0 = Date.now();
    try {
      const response = await client.messages.create({
        model,
        max_tokens:  4096,
        temperature,
        system:      systemPrompt,
        messages:    userMessages,
      });

      const latency = Date.now() - t0;
      const usage = {
        prompt_tokens:     response.usage.input_tokens,
        completion_tokens: response.usage.output_tokens,
        total_tokens:      response.usage.input_tokens + response.usage.output_tokens,
      };
      const cost = estimateCost(usage, model);
      log.modelCall(agentName, promptName, { tokens: usage.total_tokens, cost, latency, attempt });

      return { content: response.content[0].text, usage, cost, latency, model, promptName, agentName, attempt };
    } catch (err) {
      lastError = err;
      log.modelRetry(agentName, attempt, maxRetries, err.message);
      if (attempt < maxRetries) await sleep(retryDelay * attempt);
    }
  }
  throw Object.assign(lastError, { agentName, promptName });
}

module.exports = { callModel, estimateCost };
```

---

## server/retrieval/chromaRetriever.js

```javascript
'use strict';

const _origInfo = console.info.bind(console);
console.info = (...a) => { if (typeof a[0] === 'string' && a[0].includes('OpenTelemetry')) return; _origInfo(...a); };
const { ChromaClient } = require('chromadb');
console.info = _origInfo;

const OpenAI     = require('openai');
const { config } = require('../config/config');

let _openai = null;
function getOpenAI() { if (!_openai) _openai = new OpenAI({ apiKey: config.openai.apiKey }); return _openai; }

let _client = null, _available = null;
function getClient() { if (!_client) _client = new ChromaClient({ path: config.chroma.url }); return _client; }

async function embed(text) {
  const safe = typeof text === 'string' ? text.trim() : '';
  if (!safe) throw new Error('embed() called with empty input');
  const r = await getOpenAI().embeddings.create({ model: config.openai.embeddingModel, input: safe });
  return r.data[0].embedding;
}

async function isAvailable() {
  if (_available !== null) return _available;
  try { await getClient().heartbeat(); _available = true; }
  catch { _available = false; console.warn('[ChromaDB] Not reachable — run: chroma run --path ./chroma-data --port 8000'); }
  setTimeout(() => { _available = null; }, 30_000);
  return _available;
}

async function searchPolicies(query, category = null, topK = 3) {
  if (!(await isAvailable())) return [];
  try {
    const embedding  = await embed(query);
    const collection = await getClient().getCollection({ name: config.chroma.policiesCollection });
    const opts = { queryEmbeddings: [embedding], nResults: topK, include: ['documents','metadatas','distances'] };
    if (category) opts.where = { category };
    return fmt(await collection.query(opts));
  } catch (e) { console.error('[ChromaDB] searchPolicies:', e.message); return []; }
}

async function searchApprovedClauses(clauseType, topK = 2) {
  if (!(await isAvailable())) return [];
  try {
    const embedding  = await embed(clauseType);
    const collection = await getClient().getCollection({ name: config.chroma.clausesCollection });
    return fmt(await collection.query({ queryEmbeddings: [embedding], nResults: topK, include: ['documents','metadatas','distances'] }));
  } catch (e) { console.error('[ChromaDB] searchApprovedClauses:', e.message); return []; }
}

function fmt(raw) {
  const docs = raw.documents?.[0] || [], metas = raw.metadatas?.[0] || [], dists = raw.distances?.[0] || [];
  return docs.map((doc, i) => {
    const m = metas[i] || {}, score = Math.max(0, Math.min(1, 1 - (dists[i] ?? 1)));
    return { documentId: m.documentId||`doc-${i}`, policyId: m.policyId||null, title: m.title||null,
      category: m.category||null, sectionId: m.sectionId||null, sectionHeading: m.sectionHeading||null,
      content: doc, score: Math.round(score*1000)/1000, version: m.version||null,
      effectiveDate: m.effectiveDate||null, source: 'chromadb' };
  });
}

module.exports = { searchPolicies, searchApprovedClauses, isAvailable };
```

---

## server/retrieval/retrievalService.js

```javascript
'use strict';
const c = require('./chromaRetriever');
async function searchPolicies(q, cat=null, k=3) { return c.searchPolicies(q, cat, k); }
async function searchApprovedClauses(t, k=2)    { return c.searchApprovedClauses(t, k); }
async function isAvailable()                     { return c.isAvailable(); }
module.exports = { searchPolicies, searchApprovedClauses, isAvailable };
```

---

## server/scripts/seedPolicies.js

```javascript
#!/usr/bin/env node
'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const path = require('path'), fs = require('fs');
const { ChromaClient } = require('chromadb');
const OpenAI = require('openai');
const { config } = require('../config/config');

const DIR = path.join(__dirname, '../data/policies');
const POLICY_FILES = ['liability.json','termination.json','payment-terms.json','auto-renewal.json',
  'privacy-data.json','indemnification.json','price-increases.json','information-security.json',
  'governing-law.json','intellectual-property.json','confidentiality.json','dispute-resolution.json','insurance.json'];
const CLAUSE_FILES = ['approved-clauses.json'];

const openai = new OpenAI({ apiKey: config.openai.apiKey });

async function embedBatch(texts) {
  const r = await openai.embeddings.create({ model: config.openai.embeddingModel, input: texts });
  return r.data.map(d => d.embedding);
}

async function seedCollection(client, name, files) {
  console.log(`\n  Seeding "${name}"`);
  try { await client.deleteCollection({ name }); } catch {}
  const col = await client.createCollection({ name, metadata: { 'hnsw:space': 'cosine' } });
  const ids=[], docs=[], metas=[];
  for (const f of files) {
    const fp = path.join(DIR, f);
    if (!fs.existsSync(fp)) { console.warn('  ⚠ missing:', f); continue; }
    const p = JSON.parse(fs.readFileSync(fp, 'utf8'));
    for (const s of p.sections) {
      ids.push(`${p.policyId}-${s.sectionId}`);
      docs.push(s.content);
      metas.push({ documentId:`${p.policyId}-${s.sectionId}`, policyId:p.policyId, title:p.title,
        category:p.category, sectionId:s.sectionId, sectionHeading:s.heading,
        version:p.version, effectiveDate:p.effectiveDate });
    }
    console.log(`  ✓ ${p.sections.length} sections — ${f}`);
  }
  if (!ids.length) return;
  console.log(`  Embedding ${ids.length} sections…`);
  const embeddings = await embedBatch(docs);
  await col.upsert({ ids, documents:docs, metadatas:metas, embeddings });
  console.log(`  ✓ stored ${ids.length}`);
}

async function main() {
  const client = new ChromaClient({ path: config.chroma.url });
  try { await client.heartbeat(); console.log('✓ ChromaDB OK'); }
  catch { console.error('✗ ChromaDB not running. Start: chroma run --path ./chroma-data --port 8000'); process.exit(1); }
  await seedCollection(client, config.chroma.policiesCollection, POLICY_FILES);
  await seedCollection(client, config.chroma.clausesCollection,  CLAUSE_FILES);
  console.log('\n✓ Done\n');
}
main().catch(e => { console.error(e.message); process.exit(1); });
```

---

## Policy JSON Schema (server/data/policies/)

All 13 files plus `approved-clauses.json` follow this shape:

```json
{
  "policyId": "POL-LIABILITY-001",
  "title": "Supplier Liability Cap Policy",
  "version": "2.1",
  "effectiveDate": "2025-01-01",
  "category": "liability",
  "owner": "Legal",
  "sections": [
    { "sectionId": "1", "heading": "Minimum Acceptable Liability Cap", "content": "..." },
    { "sectionId": "2", "heading": "Exceptions", "content": "..." }
  ]
}
```

Required files and their identifiers:

| File | policyId | category |
|---|---|---|
| liability.json | POL-LIABILITY-001 | liability |
| termination.json | POL-TERMINATION-001 | termination |
| payment-terms.json | POL-PAYMENT-001 | payment |
| auto-renewal.json | POL-RENEWAL-001 | renewal |
| privacy-data.json | POL-PRIVACY-001 | privacy |
| indemnification.json | POL-INDEMNITY-001 | indemnification |
| price-increases.json | POL-PRICE-001 | pricing |
| information-security.json | POL-SECURITY-001 | security |
| governing-law.json | POL-GOVLAW-001 | legal |
| intellectual-property.json | POL-IP-001 | ip |
| confidentiality.json | POL-CONF-001 | confidentiality |
| dispute-resolution.json | POL-DISPUTE-001 | legal |
| insurance.json | POL-INSURANCE-001 | insurance |

---

## Key Architecture

### Workflow State Machine (8 states)

```
RECEIVED → ANALYZING → APPROVED
                     → APPROVED_WITH_EXCEPTION
                     → WAITING_FOR_HUMAN_REVIEW → APPROVED
                     → REJECTED                  → APPROVED_WITH_EXCEPTION
                     → FAILED                    → REJECTED
```

### Role-Based Agent Scope

| Agent | Procurement | Legal | Supervisor |
|---|:---:|:---:|:---:|
| Document Intelligence | ✓ | ✓ | ✓ |
| Commercial Risk | ✓ | — | ✓ |
| Legal Risk | — | ✓ | ✓ |
| Vendor Risk | ✓ | — | ✓ |

When an agent is out of scope: `agentFindings[agentId] = { skipped: true }`.

### Governed Tool Executor

All tool calls route through `toolExecutor.executeTool()`:
```javascript
executeTool({ requestingAgent, toolName, arguments, workflowContext, traceContext, toolImplementation })
```

### 12 Policy Rules (policyRules.js)

- `DOC-MISSING-001` — critical clause missing (LIABILITY/TERMINATION/INDEMNIFICATION/DATA_PRIVACY)
- `LEGAL-LIABILITY-001` — cap ≤ $50,000 absolute or < 1× annual contract value
- `LEGAL-PRIVACY-001` — personal data without DPA
- `LEGAL-INDEMNITY-001` — one-sided indemnification
- `LEGAL-TERMINATION-001` — no termination for convenience
- `LEGAL-IP-001` — vendor retains IP rights
- `COMM-PRICE-001` — price escalation ≥ 20% annually
- `COMM-RENEWAL-001` — auto-renewal notice > 150 days
- `COMM-VALUE-001` — contract value > $500,000 (CFO threshold)
- `VENDOR-UNKNOWN-001` — vendor not in database (only when vendor agent ran, not skipped)
- `VENDOR-CERT-001` — missing required certifications
- `VENDOR-BREACH-001` — active data breach history

### normalizeFindings() — critical skipped-agent logic

```javascript
const vendorSkipped     = vendor?.skipped === true;
const vendorRiskTier    = vendorSkipped ? null : (vendor.riskTier || 'UNKNOWN');
const vendorCertExpired = vendorSkipped ? false : vendor.certExpired === true;
const vendorIncidents   = vendorSkipped ? [] : (vendor.incidents || []);
```

`vendorRiskTier = null` (not `'UNKNOWN'`) when vendor agent is skipped. VENDOR-UNKNOWN-001 checks `=== 'UNKNOWN'` so it will NOT fire for roles where vendor agent is out of scope.

### startReview() Return Shape

```javascript
{
  reviewId, contractId, status, decision, summary,
  workflowState: {
    vendor, contractValue, agentFindings,
    policyEngineResults, conflictResolution,
    aiRecommendation, humanReviewRequest, groundingStatus
  }
}
```

`vendor`, `agentFindings`, `policyEngineResults` are under `workflowState`, not top-level.

### Retrieval Failure Safety

If `searchPolicies()` throws, agents set `groundingStatus = 'RETRIEVAL_FAILED'` and label output `PRELIMINARY_UNGROUNDED_ANALYSIS`. Any RETRIEVAL_FAILED agent blocks autonomous approval → routes to WAITING_FOR_HUMAN_REVIEW.

---

## Test Mocking Pattern

```javascript
jest.mock('../../server/services/modelGateway', () => ({
  callModel:    jest.fn(),
  estimateCost: jest.fn().mockReturnValue(0),
}));
```

E2E tests mock `modelGateway`, `retrievalService`, `vendorTools` but run real `workflowEngine`, agents, `toolExecutor`, `policyEngine`, `conflictResolver`.

---

## Evaluation Framework

25 scenarios in `evaluation/scenarios/index.js`. Runner calls `policyEngine.evaluate()` directly — no LLM calls.

Each scenario:
- `expectedPolicyRules` — must fire (recall check)
- `acceptedAdditionalRules` — may fire without counting as false positives

Baseline: precision = 1.000, recall = 1.000, F1 = 1.000, decision accuracy = 100%.

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| GET | /api/health | Health check |
| POST | /api/reviews | Start review |
| GET | /api/reviews | List reviews |
| GET | /api/reviews/:id | Get full state |
| POST | /api/reviews/:id/decision | Human decision |
| GET | /api/metrics/summary | Dashboard counters |

---

## Security Constraints

1. Never expose secrets from `.env`
2. Contract text wrapped in `<CONTRACT_CONTENT>` tags — never interpolated into system prompts
3. `promptInjectionDetector.js` scans all inputs before any LLM call
4. All tool calls route through `toolExecutor.executeTool()` — agents cannot call implementations directly
5. Path traversal prevented in all `workflowRepository` reads
6. Append-only JSONL audit log for all state transitions

---

## Complete Client UI Code

The UI consists of exactly three files. Copy them verbatim — do not regenerate or the styling will differ.

### client/index.html

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Contract Compliance AI — Acme Corporation</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>

<header class="site-header">
  <div class="logo-wrap">
    <div class="logo">&#128196; Acme Contract Compliance AI</div>
    <div class="sub">Agentic AI Platform — Powered by Claude Haiku</div>
  </div>
  <div class="live-dot">
    <span class="dot"></span>
    <span style="font-size:12px;color:#86EFAC;font-weight:600">Live</span>
  </div>
</header>

<div class="status-legend">
  <span class="sl-label">Decisions:</span>
  <span class="sl-item sl-approved">&#10003; Approved</span>
  <span class="sl-item sl-exception">&#9888; Approved with Exception</span>
  <span class="sl-item sl-escalated">&#128100; Human Review</span>
  <span class="sl-item sl-rejected">&#10007; Rejected</span>
</div>

<div class="role-bar">
  <span class="role-bar-label">Your role:</span>
  <div id="role-procurement" class="role-card active-procurement" onclick="selectRole('procurement')">
    <div class="role-icon">&#128230;</div>
    <div class="role-body">
      <div class="role-title">Procurement</div>
      <div class="role-desc">Submit contracts for analysis</div>
    </div>
    <div class="role-check">&#10003;</div>
  </div>
  <div id="role-legal" class="role-card" onclick="selectRole('legal')">
    <div class="role-icon">&#9878;</div>
    <div class="role-body">
      <div class="role-title">Legal</div>
      <div class="role-desc">Review and approve legal findings</div>
    </div>
    <div class="role-check">&#10003;</div>
  </div>
  <div id="role-supervisor" class="role-card" onclick="selectRole('supervisor')">
    <div class="role-icon">&#128269;</div>
    <div class="role-body">
      <div class="role-title">Supervisor</div>
      <div class="role-desc">View all reviews and re-run analyses</div>
    </div>
    <div class="role-check">&#10003;</div>
  </div>
</div>

<div class="tab-bar">
  <span class="tab-bar-label">Contracts:</span>
  <button id="tab-A" class="tab" onclick="loadContract('A')">
    <div class="tab-letter" style="background:rgba(22,163,74,.15);color:#16A34A">A</div>
    <div class="tab-info">
      <div class="tab-vendor">ClearPath IT Services</div>
      <div class="tab-detail">USD 250k &middot; 24 mo &middot; Compliant</div>
    </div>
    <span id="pill-A" class="tab-pill pill-A">APPROVED</span>
  </button>
  <button id="tab-B" class="tab" onclick="loadContract('B')">
    <div class="tab-letter" style="background:rgba(217,119,6,.15);color:#D97706">B</div>
    <div class="tab-info">
      <div class="tab-vendor">NationalNet Solutions Corp.</div>
      <div class="tab-detail">USD 300k &middot; 36 mo &middot; Issues</div>
    </div>
    <span id="pill-B" class="tab-pill pill-B">REVIEW</span>
  </button>
  <button id="tab-C" class="tab" onclick="loadContract('C')">
    <div class="tab-letter" style="background:rgba(220,38,38,.15);color:#DC2626">C</div>
    <div class="tab-info">
      <div class="tab-vendor">NextGen Telecom Ventures</div>
      <div class="tab-detail">USD 1.8M &middot; 60 mo &middot; Critical violations</div>
    </div>
    <span id="pill-C" class="tab-pill pill-C">REJECTED</span>
  </button>
</div>

<div class="workspace">

  <div style="display:flex;flex-direction:column;gap:16px">

    <div class="card">
      <div class="card-hd">
        <h3>&#128196; Contract Text</h3>
        <span id="preview-chars" class="hd-sub"></span>
      </div>
      <div class="card-bd">
        <textarea class="contract-textarea" id="contract-text" rows="16"
          placeholder="Load a demo contract above, or paste contract text here&hellip;"></textarea>
      </div>
    </div>

    <div class="card">
      <div class="card-hd"><h3>&#9881; Analysis Settings</h3></div>
      <div class="card-bd">
        <div class="form-row">
          <div class="field">
            <label for="inp-vendor">Vendor Name</label>
            <input type="text" id="inp-vendor" placeholder="ClearPath IT Services">
          </div>
          <div class="field">
            <label for="inp-value">Contract Value (USD)</label>
            <input type="number" id="inp-value" placeholder="250000" min="0">
          </div>
          <div class="field">
            <label for="inp-id">Contract ID</label>
            <input type="text" id="inp-id" placeholder="CTR-2026-A01">
          </div>
          <div class="field">
            <label for="inp-by">Submitted By</label>
            <input type="email" id="inp-by" placeholder="procurement@acme.com">
          </div>
        </div>
        <button class="btn-submit" id="submit-btn" onclick="submitReview()" disabled>
          &#9889; Analyse Contract
        </button>
        <div class="loading" id="loading-state">
          <div class="spinner"></div>
          <div>
            <p>Agentic AI is analysing the contract&hellip;</p>
            <small>Extracting clauses &#8594; Risk scoring &#8594; Policy check &#8594; Decision</small>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-hd">
        <h3>&#128200; Platform Metrics</h3>
        <span class="hd-sub">Session counters</span>
      </div>
      <div class="card-bd">
        <div id="metrics-dashboard" style="display:none"></div>
        <p id="metrics-empty" style="color:var(--g400);font-size:13px;margin:0">
          Submit an analysis to see session metrics
        </p>
      </div>
    </div>

    <div id="past-reviews-card" class="card" style="display:none">
      <div class="card-hd">
        <h3>&#128203; Recent Reviews</h3>
        <button class="btn-sm" onclick="loadPastReviews()">&#8635; Refresh</button>
      </div>
      <div class="card-bd">
        <div id="past-reviews-list">
          <p style="color:var(--g400);font-size:13px;margin:0">No reviews yet</p>
        </div>
      </div>
    </div>

  </div>

  <div>
    <div class="card">
      <div class="card-hd">
        <h3>&#128202; Compliance Decision</h3>
        <span id="result-id-badge" style="font-size:11px;font-weight:700;background:var(--g100);padding:2px 8px;border-radius:10px;color:var(--g500);font-family:monospace"></span>
      </div>
      <div class="card-bd">
        <div id="placeholder" class="placeholder">
          <div class="ph-icon">&#128203;</div>
          <p>No analysis yet</p>
          <small>Load a demo contract and click <strong>Analyse Contract</strong></small>
        </div>
        <div id="result-content" style="display:none"></div>
      </div>
    </div>
  </div>

</div>

<footer>
  Acme Contract Compliance AI &mdash; Agentic AI Reference Implementation &middot;
  <span style="color:#64748B">DEMO — Not production-ready. See docs/production-readiness.md</span>
</footer>

<script src="app.js"></script>
</body>
</html>
```

### client/style.css

```css
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}

:root{
  --green:#16A34A;--green-bg:#F0FDF4;--green-bd:#BBF7D0;--green-dk:#14532D;
  --amber:#D97706;--amber-bg:#FFFBEB;--amber-bd:#FDE68A;--amber-dk:#78350F;
  --red:#DC2626;  --red-bg:#FEF2F2;  --red-bd:#FECACA;  --red-dk:#7F1D1D;
  --blue:#2563EB; --blue-h:#1D4ED8;  --blue-bg:#EFF6FF;
  --purple:#7C3AED;--purple-bg:#F5F3FF;
  --g50:#F9FAFB;--g100:#F3F4F6;--g200:#E5E7EB;--g300:#D1D5DB;
  --g400:#9CA3AF;--g500:#6B7280;--g700:#374151;--g900:#111827;
  --r:10px;
}

body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#0F172A;color:var(--g900);min-height:100vh;line-height:1.5}

.site-header{background:linear-gradient(135deg,#0F172A 0%,#1E293B 100%);border-bottom:1px solid rgba(255,255,255,.08);padding:20px 32px;display:flex;align-items:center;gap:16px}
.site-header .logo-wrap{flex:1}
.site-header .logo{font-size:20px;font-weight:800;color:#fff;letter-spacing:-.3px}
.site-header .sub{font-size:12px;color:#94A3B8;margin-top:3px}
.live-dot{display:flex;align-items:center;gap:6px;background:rgba(22,163,74,.15);border:1px solid rgba(22,163,74,.3);border-radius:20px;padding:6px 14px;color:#4ADE80;font-size:12px;font-weight:600}
.live-dot::before{content:'';width:7px;height:7px;border-radius:50%;background:#4ADE80;animation:pulse 2s infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}

.role-bar{background:#172033;border-bottom:1px solid rgba(255,255,255,.06);padding:14px 32px;display:flex;gap:12px;flex-wrap:wrap;align-items:stretch}
.role-bar-label{display:flex;align-items:center;font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.8px;white-space:nowrap;padding-right:4px}
.role-card{flex:1;min-width:200px;display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border-radius:10px;cursor:pointer;border:2px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);transition:all .2s}
.role-card:hover{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.15)}
.role-card.active-procurement{border-color:#3B82F6;background:rgba(59,130,246,.12)}
.role-card.active-legal{border-color:#8B5CF6;background:rgba(139,92,246,.12)}
.role-card.active-supervisor{border-color:#F59E0B;background:rgba(245,158,11,.12)}
.role-icon{width:36px;height:36px;border-radius:8px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:17px;background:rgba(255,255,255,.08)}
.role-body{flex:1;min-width:0}
.role-title{font-size:13px;font-weight:700;color:#E2E8F0;margin-bottom:2px}
.role-desc{font-size:11px;color:#64748B;line-height:1.4}
.role-check{width:18px;height:18px;border-radius:50%;flex-shrink:0;margin-top:2px;margin-left:auto;border:2px solid rgba(255,255,255,.15);display:flex;align-items:center;justify-content:center;font-size:10px;color:transparent;transition:all .2s}
.active-procurement .role-check{background:#3B82F6;border-color:#3B82F6;color:#fff}
.active-legal .role-check{background:#8B5CF6;border-color:#8B5CF6;color:#fff}
.active-supervisor .role-check{background:#F59E0B;border-color:#F59E0B;color:#fff}

.tab-bar{background:#1E293B;border-bottom:1px solid rgba(255,255,255,.06);padding:14px 32px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.tab-bar-label{font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.8px;white-space:nowrap;padding-right:8px}
.tab{flex:1;min-width:200px;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:10px;cursor:pointer;border:2px solid transparent;background:rgba(255,255,255,.04);transition:all .2s}
.tab:hover{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.12)}
.tab.active{border-color:#3B82F6;background:rgba(59,130,246,.12)}
.tab-letter{width:38px;height:38px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:900;flex-shrink:0}
.tab-info{min-width:0}
.tab-vendor{font-size:13px;font-weight:700;color:#E2E8F0}
.tab-detail{font-size:11px;color:#64748B;margin-top:2px}
.tab-pill{margin-left:auto;flex-shrink:0;font-size:10px;font-weight:800;letter-spacing:.5px;padding:3px 9px;border-radius:20px;display:none}
.tab-pill.show{display:inline-block}
.pill-A{background:var(--green-bg);color:var(--green);border:1px solid var(--green-bd)}
.pill-B{background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bd)}
.pill-C{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}

.workspace{max-width:1400px;margin:0 auto;padding:24px 28px 60px;display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}
@media(max-width:900px){.workspace{grid-template-columns:1fr}}

.card{background:#fff;border-radius:var(--r);border:1px solid var(--g200);box-shadow:0 1px 3px rgba(0,0,0,.06);overflow:hidden}
.card-hd{padding:14px 18px 12px;border-bottom:1px solid var(--g100);display:flex;align-items:center;gap:8px}
.card-hd h3{font-size:14px;font-weight:700;color:var(--g900)}
.card-hd .hd-sub{font-size:12px;color:var(--g500);margin-left:auto}
.card-bd{padding:16px 18px}

.contract-textarea{width:100%;min-height:260px;padding:12px;border:1.5px solid var(--g200);border-radius:8px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:11.5px;line-height:1.7;color:var(--g700);background:var(--g50);resize:vertical;outline:none;transition:border-color .15s}
.contract-textarea:focus{border-color:var(--blue);box-shadow:0 0 0 3px rgba(37,99,235,.1)}

.form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px}
.field label{display:block;font-size:12px;font-weight:600;color:var(--g700);margin-bottom:4px}
.field input{width:100%;padding:8px 11px;border:1.5px solid var(--g200);border-radius:6px;font-size:13px;font-family:inherit;color:var(--g900);outline:none;transition:border-color .15s,box-shadow .15s}
.field input:focus{border-color:var(--blue);box-shadow:0 0 0 3px rgba(37,99,235,.1)}

.btn-submit{width:100%;padding:13px;margin-top:6px;background:var(--blue);color:#fff;border:none;border-radius:8px;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:background .15s,transform .08s}
.btn-submit:hover:not(:disabled){background:var(--blue-h)}
.btn-submit:active:not(:disabled){transform:scale(.99)}
.btn-submit:disabled{background:var(--g300);cursor:not-allowed}
.btn-run-again{width:100%;padding:11px;margin-top:10px;background:#F59E0B;color:#fff;border:none;border-radius:8px;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:background .15s}
.btn-run-again:hover{background:#D97706}
.btn-sm{margin-left:auto;padding:5px 12px;font-size:12px;font-weight:600;background:var(--g100);border:1px solid var(--g200);border-radius:6px;cursor:pointer;font-family:inherit;color:var(--g700);transition:background .15s}
.btn-sm:hover{background:var(--g200)}

.loading{display:none;align-items:center;gap:14px;padding:16px 0 8px}
.loading.show{display:flex}
.spinner{width:36px;height:36px;flex-shrink:0;border:3px solid var(--g200);border-top-color:var(--blue);border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.loading p{font-size:14px;font-weight:600;color:var(--g700)}
.loading small{font-size:12px;color:var(--g400);display:block;margin-top:2px}

.placeholder{text-align:center;padding:60px 20px;color:var(--g400)}
.ph-icon{font-size:48px;margin-bottom:12px}
.placeholder p{font-size:15px;font-weight:600;color:var(--g500)}
.placeholder small{font-size:13px;margin-top:6px;display:block}

.contract-header{background:var(--g50);border:1px solid var(--g200);border-radius:10px;padding:14px 16px;margin-bottom:14px;display:grid;grid-template-columns:repeat(2,1fr);gap:6px 16px}
.ch-item{display:flex;flex-direction:column;gap:2px}
.ch-label{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--g400)}
.ch-value{font-size:13px;font-weight:600;color:var(--g900);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.role-badge{display:inline-block;font-size:10px;font-weight:700;padding:2px 8px;border-radius:10px;text-transform:uppercase}
.role-badge.rb-procurement{background:var(--blue-bg);color:var(--blue)}
.role-badge.rb-legal{background:var(--purple-bg);color:var(--purple)}
.role-badge.rb-supervisor{background:var(--amber-bg);color:var(--amber)}

.decision-badge{display:flex;align-items:center;gap:14px;padding:16px 18px;border-radius:10px;margin-bottom:14px;border:2px solid}
.badge-APPROVED,.badge-APPROVE{background:var(--green-bg);border-color:var(--green);color:var(--green-dk)}
.badge-REJECTED,.badge-REJECT{background:var(--red-bg);border-color:var(--red);color:var(--red-dk)}
.badge-APPROVED_WITH_EXCEPTION,.badge-APPROVE_WITH_REVIEW{background:var(--amber-bg);border-color:var(--amber);color:var(--amber-dk)}
.badge-WAITING_FOR_HUMAN_REVIEW,.badge-MANDATORY_REVIEW{background:var(--purple-bg);border-color:var(--purple);color:var(--purple)}
.badge-FAILED{background:var(--red-bg);border-color:var(--red);color:var(--red-dk)}
.badge-icon{font-size:28px;flex-shrink:0}
.badge-label{font-size:20px;font-weight:900;letter-spacing:.3px}
.badge-sub{font-size:12px;opacity:.75;margin-top:3px}

.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px}
.metric{background:var(--g50);border:1px solid var(--g200);border-radius:8px;padding:12px;text-align:center}
.metric .val{font-size:20px;font-weight:800;color:var(--g900)}
.metric .lbl{font-size:10px;color:var(--g500);text-transform:uppercase;letter-spacing:.4px;margin-top:3px}

.risk-gauge{background:var(--g50);border:1px solid var(--g200);border-radius:8px;padding:12px 14px;margin-bottom:14px}
.rg-header{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px}
.rg-title{font-size:12px;font-weight:700;color:var(--g700)}
.rg-score{font-size:20px;font-weight:900;color:var(--g900)}
.rg-score span{font-size:12px;font-weight:400;color:var(--g500)}
.rg-bar-wrap{height:10px;background:var(--g200);border-radius:5px;overflow:hidden;margin-bottom:10px}
.rg-bar{height:100%;border-radius:5px;transition:width .6s cubic-bezier(.4,0,.2,1)}
.rg-agents{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.rg-agent{background:#fff;border:1px solid var(--g200);border-radius:6px;padding:6px 8px;text-align:center}
.rg-agent-skipped{background:var(--g100);opacity:.5}
.rg-agent-name{font-size:9px;font-weight:700;text-transform:uppercase;color:var(--g500);letter-spacing:.3px;margin-bottom:3px}
.rg-agent-score{font-size:16px;font-weight:900;color:var(--g900)}
.rg-agent-score.sc-low{color:var(--green)}
.rg-agent-score.sc-medium{color:var(--amber)}
.rg-agent-score.sc-high{color:var(--red)}

.violations-section{margin-bottom:14px}
.section-title{font-size:12px;font-weight:700;color:var(--g700);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px;display:flex;align-items:center;gap:6px}
.section-title .st-count{font-size:11px;font-weight:700;background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd);padding:1px 7px;border-radius:10px}
.section-title .st-count.ok{background:var(--green-bg);color:var(--green);border-color:var(--green-bd)}
.violation-row{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-radius:7px;margin-bottom:5px;font-size:12px}
.violation-row.vr-CRITICAL{background:#FFF1F2;border:1px solid #FECDD3}
.violation-row.vr-HIGH{background:var(--red-bg);border:1px solid var(--red-bd)}
.violation-row.vr-MEDIUM{background:var(--amber-bg);border:1px solid var(--amber-bd)}
.violation-row.vr-LOW{background:var(--green-bg);border:1px solid var(--green-bd)}
.vr-icon{flex-shrink:0;font-size:13px;margin-top:1px}
.vr-source{font-size:10px;font-weight:700;color:var(--g400);flex-shrink:0;min-width:60px}
.vr-text{color:var(--g700);line-height:1.4}

.agent-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
.agent-card{border:1.5px solid var(--g200);border-radius:8px;background:var(--g50);overflow:hidden}
.agent-card-skipped{border-color:var(--g200)!important;background:var(--g100)!important;opacity:.55}
.agent-card.risk-APPROVE,.agent-card.risk-LOW{border-color:var(--green-bd);background:var(--green-bg)}
.agent-card.risk-APPROVE_WITH_REVIEW,.agent-card.risk-MEDIUM{border-color:var(--amber-bd);background:var(--amber-bg)}
.agent-card.risk-MANDATORY_REVIEW,.agent-card.risk-HIGH{border-color:#FCA5A5;background:var(--red-bg)}
.agent-card.risk-REJECT,.agent-card.risk-CRITICAL{border-color:var(--red);background:#FFF1F2}
.ac-head{padding:10px 12px 8px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgba(0,0,0,.06)}
.ac-name{font-size:10px;font-weight:700;color:var(--g500);text-transform:uppercase;letter-spacing:.5px}
.ac-rec{font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px}
.rec-APPROVE{background:var(--green-bg);color:var(--green);border:1px solid var(--green-bd)}
.rec-APPROVE_WITH_REVIEW{background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bd)}
.rec-MANDATORY_REVIEW{background:var(--purple-bg);color:var(--purple);border:1px solid #DDD6FE}
.rec-REJECT{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}
.rec-skipped{background:var(--g100);color:var(--g400);border:1px solid var(--g200)}
.ac-body{padding:10px 12px}
.ac-score-row{display:flex;align-items:center;gap:6px;margin-bottom:8px}
.ac-score-val{font-size:18px;font-weight:900;color:var(--g900)}
.ac-score-label{font-size:10px;color:var(--g500)}
.ac-summary{font-size:11px;color:var(--g700);line-height:1.5;margin-bottom:8px;font-style:italic}
.finding-list{display:flex;flex-direction:column;gap:5px}
.finding-row{background:rgba(255,255,255,.7);border:1px solid rgba(0,0,0,.07);border-radius:5px;padding:7px 9px}
.fr-top{display:flex;align-items:center;gap:5px;margin-bottom:3px}
.fr-area{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.3px;color:var(--g500)}
.fr-risk{font-size:9px;font-weight:800;padding:1px 6px;border-radius:8px}
.fr-risk.risk-CRITICAL{background:#FFF1F2;color:#BE123C}
.fr-risk.risk-HIGH{background:var(--red-bg);color:var(--red)}
.fr-risk.risk-MEDIUM{background:var(--amber-bg);color:var(--amber)}
.fr-risk.risk-LOW{background:var(--green-bg);color:var(--green)}
.fr-summary{font-size:11px;color:var(--g700);line-height:1.4}
.fr-policy{font-size:10px;color:var(--g500);margin-top:3px;font-style:italic}
.fr-evidence{font-size:10px;color:var(--g600);background:rgba(0,0,0,.04);border-radius:4px;padding:4px 7px;margin-top:4px;font-family:monospace;line-height:1.5;border-left:2px solid var(--g300)}

.agent-doc-row{display:block}
.agent-card-doc{border:1.5px solid #BFDBFE;border-radius:8px;background:var(--blue-bg);overflow:hidden}
.ac-doc-status{font-size:10px;font-weight:700;padding:2px 8px;border-radius:8px;margin-left:auto}
.doc-ok{background:#DCFCE7;color:var(--green)}
.doc-warn{background:var(--amber-bg);color:var(--amber)}
.ac-doc-body{padding:10px 14px}
.doc-meta-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px}
@media(max-width:700px){.doc-meta-grid{grid-template-columns:repeat(2,1fr)}}
.doc-meta-item{display:flex;flex-direction:column;gap:2px}
.dm-label{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--g500)}
.dm-val{font-size:12px;font-weight:600;color:var(--g900)}
.doc-clauses-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px;font-size:11px}
.clause-chip{font-size:10px;font-weight:600;padding:2px 8px;border-radius:10px;display:inline-block}
.cc-found{background:#DCFCE7;color:#166534;border:1px solid #BBF7D0}
.cc-missing{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}

.resolution-box{padding:10px 14px;border-radius:8px;margin-bottom:14px;font-size:13px;background:var(--blue-bg);border:1px solid #BFDBFE;color:#1D4ED8}

.timeline-section{margin-bottom:14px}
.step-timeline{display:flex;flex-direction:column;gap:0}
.step-row{display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-bottom:1px solid var(--g100);font-size:12px}
.step-row:last-child{border-bottom:none}
.step-num{flex-shrink:0;width:22px;height:22px;border-radius:50%;background:var(--g200);color:var(--g700);font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;margin-top:1px}
.step-num.sn-success{background:#DCFCE7;color:var(--green)}
.step-num.sn-error{background:var(--red-bg);color:var(--red)}
.step-icon{flex-shrink:0;font-size:14px;margin-top:2px}
.step-body{flex:1;min-width:0}
.step-action{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;padding:1px 7px;border-radius:8px;display:inline-block;margin-bottom:3px}
.sa-DELEGATE_TO_AGENT{background:var(--blue-bg);color:var(--blue)}
.sa-CALL_TOOL{background:#F0FFF4;color:#166534}
.sa-COMPLETE_REVIEW{background:var(--green-bg);color:var(--green)}
.sa-FAIL_SAFELY{background:var(--red-bg);color:var(--red)}
.sa-REQUEST_HUMAN_REVIEW{background:var(--purple-bg);color:var(--purple)}
.step-target{font-size:12px;font-weight:600;color:var(--g900)}
.step-reason{font-size:11px;color:var(--g500);line-height:1.4;margin-top:2px}
.step-meta{flex-shrink:0;text-align:right;font-size:10px;color:var(--g400);display:flex;flex-direction:column;gap:2px;align-items:flex-end}
.step-outcome{font-size:9px;font-weight:700;padding:1px 6px;border-radius:8px}
.so-success{background:var(--green-bg);color:var(--green)}
.so-error{background:var(--red-bg);color:var(--red)}
.so-pending{background:var(--g100);color:var(--g500)}
.step-duration{color:var(--g400)}
.step-cost{color:var(--g500)}

.past-review-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--g100);font-size:13px;cursor:pointer;transition:background .15s}
.past-review-row:hover{background:var(--g50)}
.past-review-row:last-child{border-bottom:none}
.pr-id{font-weight:700;color:var(--g900);font-size:12px;min-width:90px}
.pr-vendor{flex:1;color:var(--g700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-date{font-size:11px;color:var(--g400);flex-shrink:0}
.pr-status{font-size:10px;font-weight:800;padding:3px 9px;border-radius:20px;flex-shrink:0}
.st-APPROVED{background:var(--green-bg);color:var(--green);border:1px solid var(--green-bd)}
.st-APPROVED_WITH_EXCEPTION{background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bd)}
.st-REJECTED{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}
.st-WAITING_FOR_HUMAN_REVIEW{background:var(--purple-bg);color:var(--purple);border:1px solid #DDD6FE}
.st-FAILED{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}
.st-ANALYZING{background:var(--blue-bg);color:var(--blue);border:1px solid #BFDBFE}

.status-legend{background:#172033;border-bottom:1px solid rgba(255,255,255,.06);padding:8px 32px;display:flex;gap:16px;flex-wrap:wrap;align-items:center}
.sl-label{font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.7px;white-space:nowrap}
.sl-item{font-size:11px;font-weight:600;padding:2px 10px;border-radius:20px;white-space:nowrap}
.sl-approved{background:var(--green-bg);color:var(--green);border:1px solid var(--green-bd)}
.sl-exception{background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bd)}
.sl-escalated{background:var(--purple-bg);color:var(--purple);border:1px solid #DDD6FE}
.sl-rejected{background:var(--red-bg);color:var(--red);border:1px solid var(--red-bd)}

.err-box{background:var(--red-bg);border:1px solid var(--red-bd);border-radius:8px;padding:14px 16px;color:var(--red);font-size:14px;margin-bottom:14px}

footer{text-align:center;padding:20px;font-size:12px;color:#475569;background:#1E293B;border-top:1px solid rgba(255,255,255,.06)}

.policy-engine-section{background:#fff;border:1px solid var(--g200);border-radius:var(--r);padding:16px;margin-bottom:14px}
.pe-meta{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:var(--g500);margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--g100)}
.pe-rule{border-radius:6px;padding:10px 12px;margin-bottom:8px;border-left:3px solid transparent}
.pe-rule:last-child{margin-bottom:0}
.rule-reject{background:#FEF2F2;border-left-color:#DC2626}
.rule-legal{background:#F5F3FF;border-left-color:#7C3AED}
.rule-review{background:#FFFBEB;border-left-color:#D97706}
.rule-warning{background:#FFF7ED;border-left-color:#EA580C}
.rule-pass{background:#F0FDF4;border-left-color:#16A34A}
.pe-rule-head{display:flex;align-items:center;gap:10px;margin-bottom:4px;flex-wrap:wrap}
.pe-rule-id{font-family:monospace;font-size:11px;font-weight:700;color:var(--g700);background:var(--g100);padding:2px 6px;border-radius:4px}
.pe-rule-outcome{font-size:12px;font-weight:600;color:var(--g700);flex:1}
.pe-rule-sev{font-size:10px;font-weight:700;padding:2px 7px;border-radius:10px;text-transform:uppercase}
.sev-CRITICAL{background:#FEE2E2;color:#991B1B}
.sev-HIGH{background:#FFEDD5;color:#9A3412}
.sev-MEDIUM{background:#FFFBEB;color:#92400E}
.sev-LOW{background:#F0FDF4;color:#166534}
.pe-rule-reason{font-size:12px;color:var(--g500)}

.human-review-panel{background:linear-gradient(135deg,#F5F3FF 0%,#EDE9FE 100%);border:2px solid #C4B5FD;border-radius:var(--r);padding:20px;margin-bottom:14px}
.hrp-header{display:flex;align-items:center;gap:14px;margin-bottom:14px}
.hrp-icon{font-size:28px;line-height:1}
.hrp-title{font-size:16px;font-weight:700;color:#3B0764}
.hrp-urgency{font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px;margin-top:4px;display:inline-block}
.urge-CRITICAL{background:#FEE2E2;color:#991B1B}
.urge-HIGH{background:#FFEDD5;color:#9A3412}
.urge-MEDIUM{background:#FFFBEB;color:#92400E}
.urge-LOW{background:#F0FDF4;color:#166534}
.hrp-reason{font-size:13px;color:#4C1D95;margin-bottom:12px;background:rgba(139,92,246,.1);padding:8px 12px;border-radius:6px}
.hrp-legal-notice{font-size:12px;background:#EDE9FE;border:1px solid #C4B5FD;border-radius:6px;padding:8px 12px;margin-bottom:12px;color:#5B21B6}
.hrp-form{background:#fff;border-radius:8px;padding:16px;border:1px solid #DDD6FE}
.hrp-fields{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:600px){.hrp-fields{grid-template-columns:1fr}}
.hrp-form .field label{display:block;font-size:12px;font-weight:600;color:var(--g700);margin-bottom:4px}
.hrp-form .field input,.hrp-form .field select,.hrp-form .field textarea{width:100%;padding:8px 10px;border:1px solid var(--g300);border-radius:6px;font-size:13px;font-family:inherit;background:#fff;color:var(--g900);transition:border-color .15s}
.hrp-form .field input:focus,.hrp-form .field select:focus,.hrp-form .field textarea:focus{outline:none;border-color:#7C3AED;box-shadow:0 0 0 2px rgba(124,58,237,.15)}
.hr-decision-btns{display:flex;gap:10px;flex-wrap:wrap}
.hr-btn{padding:8px 16px;border-radius:6px;border:2px solid transparent;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}
.hr-approve{background:#F0FDF4;color:#166534;border-color:#86EFAC}
.hr-reject{background:#FEF2F2;color:#991B1B;border-color:#FCA5A5}
.hr-exception{background:#FFFBEB;color:#92400E;border-color:#FDE68A}
.hr-btn:hover,.hr-btn-active{transform:translateY(-1px);box-shadow:0 2px 8px rgba(0,0,0,.12)}
.hr-approve.hr-btn-active{background:#DCFCE7;border-color:#16A34A}
.hr-reject.hr-btn-active{background:#FEE2E2;border-color:#DC2626}
.hr-exception.hr-btn-active{background:#FEF9C3;border-color:#D97706}
.btn-submit{width:100%;padding:10px;background:#7C3AED;color:#fff;border:none;border-radius:6px;font-size:14px;font-weight:700;cursor:pointer;transition:background .15s}
.btn-submit:hover:not(:disabled){background:#6D28D9}
.btn-submit:disabled{background:#C4B5FD;cursor:not-allowed}

.metrics-dash{display:flex;gap:12px;flex-wrap:wrap;padding:14px 0 6px}
.md-item{background:#fff;border:1px solid var(--g200);border-radius:8px;padding:10px 16px;text-align:center;min-width:80px}
.md-green{border-color:var(--green-bd);background:var(--green-bg)}
.md-red{border-color:var(--red-bd);background:var(--red-bg)}
.md-amber{border-color:var(--amber-bd);background:var(--amber-bg)}
.md-val{font-size:22px;font-weight:800;color:var(--g900);line-height:1}
.md-lbl{font-size:11px;color:var(--g500);margin-top:3px;text-transform:uppercase;letter-spacing:.5px}
.md-green .md-val{color:var(--green)}
.md-red .md-val{color:var(--red)}
.md-amber .md-val{color:var(--amber)}
```

### client/app.js

```javascript
'use strict';

const state = {
  role:           'procurement',
  activeContract: null,
  lastSubmission: null,
  lastReviewId:   null,
};

const CONTRACTS = {
  A: {
    vendor: 'ClearPath IT Services', contractId: 'CTR-2026-A01', contractValue: 250000,
    text: `MASTER SERVICES AGREEMENT

This Master Services Agreement ("Agreement") is entered into as of January 1, 2026, between Acme Corporation ("Buyer") and ClearPath IT Services Ltd. ("Supplier").

1. SERVICES
Supplier shall provide managed IT infrastructure services including cloud hosting, monitoring, and helpdesk support as detailed in Schedule A.

2. PAYMENT TERMS
Buyer shall pay invoices within thirty (30) days of receipt (Net 30). Late payments shall accrue interest at 1.0% per month.

3. CONTRACT VALUE AND TERM
The total contract value is USD 250,000 per annum. This Agreement commences January 1, 2026 and continues for twenty-four (24) months unless terminated in accordance with Section 9.

4. LIABILITY
Each party's liability under this Agreement shall be limited to 100% of the fees paid in the twelve (12) months preceding the claim. Neither party shall be liable for indirect or consequential damages.

5. TERMINATION
Either party may terminate this Agreement for convenience upon ninety (90) days written notice. Buyer may terminate immediately for Supplier's material breach.

6. PRICE INCREASES
Supplier may increase fees annually by no more than 5% or the US Consumer Price Index (CPI), whichever is lower. Supplier must provide sixty (60) days written notice.

7. AUTO-RENEWAL
This Agreement shall not automatically renew. Renewal requires written agreement of both parties sixty (60) days prior to expiry.

8. DATA PROTECTION
Supplier shall process Buyer data solely to perform the Services. Supplier shall not sell, monetize, or transfer Buyer data to third parties. Supplier shall maintain a Data Processing Agreement as required by CCPA/CPRA.

9. INDEMNIFICATION
Each party shall indemnify the other for its own negligence or wilful misconduct. Buyer shall not be required to indemnify Supplier for Supplier's negligent acts.

10. GOVERNING LAW
This Agreement shall be governed by the laws of the State of California, United States.

11. INFORMATION SECURITY
Supplier holds a current SOC 2 Type II certification (valid through September 2026) and shall notify Buyer within seventy-two (72) hours of any confirmed data breach.

12. CONFIDENTIALITY
Each party agrees to keep the other's Confidential Information strictly confidential for a period of five (5) years following termination of this Agreement.`,
  },
  B: {
    vendor: 'NationalNet Solutions Corp.', contractId: 'CTR-2026-B01', contractValue: 300000,
    text: `MASTER SERVICES AGREEMENT

This Agreement is entered into as of March 1, 2026, between Acme Corporation ("Buyer") and NationalNet Solutions Corp. ("Supplier").

1. SERVICES
Supplier shall provide wide-area network connectivity, SD-WAN management, and network security monitoring services.

2. PAYMENT TERMS
Buyer shall pay all invoices within sixty (60) days of receipt (Net 60). Overdue balances shall accrue interest at 1.5% per month (18% per annum).

3. CONTRACT VALUE AND TERM
Total contract value is USD 300,000 annually. This Agreement commences March 1, 2026 for a term of thirty-six (36) months.

4. LIABILITY
Supplier's aggregate liability shall not exceed USD 50,000. This cap applies regardless of the nature of the claim.

5. TERMINATION
Buyer may terminate this Agreement upon one hundred twenty (120) days written notice. Supplier may terminate for Buyer's non-payment after thirty (30) days written notice.

6. AUTO-RENEWAL
This Agreement shall automatically renew for successive one-year terms unless either party provides written notice of non-renewal at least ninety (90) days prior to the end of the then-current term.

7. PRICE INCREASES
Supplier may increase annual fees by up to 8% with sixty (60) days prior written notice. Buyer may terminate within thirty (30) days of such notice if increases exceed 5%.

8. DATA PROTECTION
Supplier agrees to maintain appropriate technical and organisational measures to protect Buyer data. A Data Processing Addendum is attached as Exhibit B.

9. INDEMNIFICATION
Buyer shall indemnify, defend and hold harmless Supplier from any third-party claims arising out of Buyer's use of the Services, including claims arising from Supplier's own errors.

10. GOVERNING LAW
This Agreement is governed by the laws of the State of New York.

11. MINIMUM SPEND
Buyer commits to minimum annual spend of USD 250,000. Any shortfall shall be payable as a termination fee.

12. CONFIDENTIALITY
Confidentiality obligations shall survive termination for a period of two (2) years.`,
  },
  C: {
    vendor: 'PrimeLink Networks Inc.', contractId: 'CTR-2026-C01', contractValue: 500000,
    text: `MASTER SERVICES AGREEMENT

This Agreement is made as of June 1, 2026 between Acme Corporation ("Buyer") and PrimeLink Networks Inc. ("Supplier").

1. SERVICES
Supplier shall provide enterprise data centre co-location, cross-connect, and managed firewall services.

2. PAYMENT TERMS
Payment is due forty-five (45) days from invoice date. Late payments accrue interest at 2% per month.

3. CONTRACT VALUE AND TERM
Contract value is USD 500,000 per year for forty-eight (48) months commencing June 1, 2026.

4. LIABILITY
Supplier's maximum aggregate liability under this Agreement shall not exceed USD 50,000 regardless of the form of action or number of claims. This limitation applies even in cases of gross negligence.

5. TERMINATION
Buyer may terminate this Agreement only upon one hundred eighty (180) days written notice. Early termination shall incur a fee equal to 50% of remaining contract value.

6. AUTO-RENEWAL
This Agreement automatically renews for two-year terms unless Buyer provides written notice of non-renewal at least one hundred eighty (180) days prior to expiry.

7. PRICE INCREASES
Supplier may unilaterally modify pricing at any time upon thirty (30) days notice. Increases are not capped.

8. DATA PROTECTION
Supplier may share anonymised Buyer usage data with its commercial partners for benchmarking and product improvement purposes.

9. INDEMNIFICATION
Buyer shall fully indemnify, defend and hold Supplier harmless against any and all claims, including claims arising from Supplier's own negligence or misconduct.

10. GOVERNING LAW
This Agreement is governed by the laws of the State of Delaware.

11. INFORMATION SECURITY
Supplier's SOC 2 Type II certification is currently under review. Interim security posture is managed through internal policy.

12. INTELLECTUAL PROPERTY
All data processed through Supplier's platform, including usage patterns and traffic metadata, may be used by Supplier for product improvement and may be shared with affiliated entities in anonymised form.

13. DISPUTE RESOLUTION
Any disputes shall be submitted to binding arbitration in the Cayman Islands under ICC rules. Acme waives all rights to litigate in US courts.`,
  },
};

function selectRole(role) {
  state.role = role;
  ['procurement','legal','supervisor'].forEach(r => {
    const el = document.getElementById('role-' + r);
    ['active-procurement','active-legal','active-supervisor'].forEach(c => el.classList.remove(c));
  });
  document.getElementById('role-' + role).classList.add('active-' + role);
  const pastCard = document.getElementById('past-reviews-card');
  if (role === 'supervisor') { pastCard.style.display = ''; loadPastReviews(); }
  else { pastCard.style.display = 'none'; }
  syncRunAgainButton();
}

function loadContract(key) {
  const c = CONTRACTS[key];
  if (!c) return;
  state.activeContract = key;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + key).classList.add('active');
  document.getElementById('contract-text').value = c.text;
  document.getElementById('inp-vendor').value    = c.vendor;
  document.getElementById('inp-value').value     = c.contractValue;
  document.getElementById('inp-id').value        = c.contractId;
  updateCharCount(); checkSubmitReady();
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('contract-text').addEventListener('input', () => { updateCharCount(); checkSubmitReady(); });
  ['inp-vendor','inp-value','inp-id','inp-by'].forEach(id =>
    document.getElementById(id).addEventListener('input', checkSubmitReady));
  loadContract('A');
});

function updateCharCount() {
  const len = document.getElementById('contract-text').value.length;
  document.getElementById('preview-chars').textContent = len ? `${len.toLocaleString()} chars` : '';
}

function checkSubmitReady() {
  const hasText   = document.getElementById('contract-text').value.trim().length > 50;
  const hasVendor = document.getElementById('inp-vendor').value.trim().length > 0;
  const hasId     = document.getElementById('inp-id').value.trim().length > 0;
  document.getElementById('submit-btn').disabled = !(hasText && hasVendor && hasId);
}

async function submitReview(overrideData) {
  const contractText  = document.getElementById('contract-text').value.trim();
  const vendor        = document.getElementById('inp-vendor').value.trim();
  const contractValue = parseFloat(document.getElementById('inp-value').value) || 0;
  const contractId    = document.getElementById('inp-id').value.trim();
  const submittedBy   = document.getElementById('inp-by').value.trim() || 'anonymous@acme.com';
  const payload = overrideData || { contractText, vendor, contractValue, contractId, submittedBy, submittedByRole: state.role };
  state.lastSubmission = payload;

  document.getElementById('submit-btn').disabled = true;
  document.getElementById('loading-state').classList.add('show');
  document.getElementById('placeholder').style.display = 'none';
  document.getElementById('result-content').style.display = 'none';
  document.getElementById('result-id-badge').textContent = '';

  let result;
  try {
    const res = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    result = await res.json();
  } catch (err) { showError(`Network error: ${err.message}`); return; }
  finally { document.getElementById('loading-state').classList.remove('show'); document.getElementById('submit-btn').disabled = false; checkSubmitReady(); }

  if (result.error) { showError(result.error + (result.message ? ': ' + result.message : '')); return; }
  state.lastReviewId = result.reviewId;

  let fullState = null;
  try { const r2 = await fetch('/api/reviews/' + result.reviewId); fullState = await r2.json(); } catch {}

  renderResult(result, fullState);
  updateTabPill(state.activeContract, result.status);
  syncRunAgainButton();
}

function renderResult(result, fullState) {
  const area     = document.getElementById('result-content');
  const status   = result.status   || 'FAILED';
  const decision = result.decision || {};
  const summary  = result.summary  || {};

  const vendor        = fullState?.vendor         || result.vendor        || '—';
  const contractId    = fullState?.contractId     || result.contractId    || '—';
  const submittedBy   = fullState?.submittedBy    || result.submittedBy   || '—';
  const submittedRole = fullState?.submittedByRole|| result.submittedByRole|| 'procurement';
  const contractValue = fullState?.contractValue  || result.contractValue || 0;
  const createdAt     = fullState?.createdAt ? new Date(fullState.createdAt).toLocaleString() : '—';

  document.getElementById('result-id-badge').textContent = result.reviewId || '';

  const STATUS_ICON  = { APPROVED:'✅', APPROVED_WITH_EXCEPTION:'⚠️', REJECTED:'❌', WAITING_FOR_HUMAN_REVIEW:'👤', FAILED:'🔴' };
  const STATUS_LABEL = { APPROVED:'Approved', APPROVED_WITH_EXCEPTION:'Approved with Review', REJECTED:'Rejected', WAITING_FOR_HUMAN_REVIEW:'Human Review Required', FAILED:'Failed' };

  const statusIcon  = STATUS_ICON[status]  || '❓';
  const statusLabel = STATUS_LABEL[status] || status;
  const decisionSub = decision.resolution || decision.reason || decision.recommendation || status;

  const roleClass = `rb-${submittedRole}`;
  const roleLabel = { procurement:'Procurement', legal:'Legal', supervisor:'Supervisor' }[submittedRole] || submittedRole;

  const contractHtml = `
    <div class="contract-header">
      <div class="ch-item"><div class="ch-label">Vendor</div><div class="ch-value">${esc(vendor)}</div></div>
      <div class="ch-item"><div class="ch-label">Contract ID</div><div class="ch-value">${esc(contractId)}</div></div>
      <div class="ch-item"><div class="ch-label">Submitted By</div><div class="ch-value">${esc(submittedBy)}</div></div>
      <div class="ch-item">
        <div class="ch-label">Role · Value · Date</div>
        <div class="ch-value">
          <span class="role-badge ${roleClass}">${roleLabel}</span>
          &nbsp;$${Number(contractValue).toLocaleString()}
          &nbsp;·&nbsp;${createdAt}
        </div>
      </div>
    </div>`;

  const badgeHtml = `
    <div class="decision-badge badge-${status}">
      <div class="badge-icon">${statusIcon}</div>
      <div><div class="badge-label">${statusLabel}</div><div class="badge-sub">${esc(decisionSub)}</div></div>
    </div>`;

  const metricsHtml = `
    <div class="metrics">
      <div class="metric"><div class="val">${summary.totalSteps||'—'}</div><div class="lbl">Steps</div></div>
      <div class="metric"><div class="val">${summary.totalTokens?summary.totalTokens.toLocaleString():'—'}</div><div class="lbl">Tokens</div></div>
      <div class="metric"><div class="val">$${(summary.totalCostUSD||0).toFixed(4)}</div><div class="lbl">Cost</div></div>
    </div>`;

  const gaugeHtml        = buildRiskGauge(fullState?.agentFindings);
  const violationsHtml   = buildViolations(fullState?.agentFindings);
  const agentHtml        = buildAgentFindings(fullState?.agentFindings);
  const policyEngineHtml = buildPolicyEngineSection(fullState?.policyEngineResults);
  const humanReviewHtml  = status === 'WAITING_FOR_HUMAN_REVIEW' ? buildHumanReviewPanel(fullState, result.reviewId||state.lastReviewId) : '';

  let conflictHtml = '';
  if (fullState?.conflictResolution) {
    const cr = fullState.conflictResolution;
    const crTitle = cr.hadConflicts ? '⚡ Agents disagreed — highest-risk recommendation chosen' : '✓ All agents agreed';
    conflictHtml = `<div class="resolution-box"><strong>${crTitle}</strong><br><span style="font-size:12px">${esc(cr.explanation||'')}</span></div>`;
  }

  const timelineHtml = buildTimeline(fullState?.steps);
  const canRerun = state.role === 'supervisor' && state.lastSubmission?.contractText?.length > 50;
  const runAgainHtml = canRerun ? `<button class="btn-run-again" onclick="runAgain()">&#8635; Run Again</button>` : '';

  area.innerHTML = contractHtml + badgeHtml + metricsHtml + gaugeHtml + policyEngineHtml + humanReviewHtml + violationsHtml + conflictHtml + agentHtml + timelineHtml + runAgainHtml;
  area.style.display = '';
  document.getElementById('placeholder').style.display = 'none';

  if (state.role === 'supervisor') loadPastReviews();
  const metricsEmpty = document.getElementById('metrics-empty');
  if (metricsEmpty) metricsEmpty.style.display = 'none';
  loadMetricsDashboard();
}

function buildRiskGauge(agentFindings) {
  if (!agentFindings) return '';
  const AGENTS  = [
    { id:'document-intelligence-agent', label:'Document' },
    { id:'commercial-risk-agent',       label:'Commercial' },
    { id:'legal-risk-agent',            label:'Legal' },
    { id:'vendor-risk-agent',           label:'Vendor' },
  ];
  const WEIGHTS = { 'document-intelligence-agent':0.5, 'commercial-risk-agent':1.5, 'legal-risk-agent':2, 'vendor-risk-agent':1 };
  let totalWeight=0, weightedSum=0;
  const cards = AGENTS.map(({ id, label }) => {
    const f = agentFindings[id];
    if (f?.skipped) return `<div class="rg-agent rg-agent-skipped"><div class="rg-agent-name">${label}</div><div class="rg-agent-score">N/A</div></div>`;
    const score = f?.riskScore ?? null;
    const cls   = score==null?'':score<=3?'sc-low':score<=6?'sc-medium':'sc-high';
    if (score!=null) { const w=WEIGHTS[id]||1; weightedSum+=score*w; totalWeight+=w; }
    return `<div class="rg-agent"><div class="rg-agent-name">${label}</div><div class="rg-agent-score ${cls}">${score!=null?score:'—'}</div></div>`;
  }).join('');
  const avg = totalWeight>0?weightedSum/totalWeight:null;
  const pct = avg!=null?(avg/10*100).toFixed(0):0;
  const barColor = avg==null?'#D1D5DB':avg<=3?'var(--green)':avg<=6?'var(--amber)':'var(--red)';
  return `<div class="risk-gauge">
    <div class="rg-header"><div class="rg-title">Aggregate Risk Score</div><div class="rg-score">${avg!=null?avg.toFixed(1):'—'}<span>/10</span></div></div>
    <div class="rg-bar-wrap"><div class="rg-bar" style="width:${pct}%;background:${barColor}"></div></div>
    <div class="rg-agents">${cards}</div>
  </div>`;
}

function buildViolations(agentFindings) {
  if (!agentFindings) return '';
  const RISK_ICON = { CRITICAL:'🚨', HIGH:'⛔', MEDIUM:'⚠️', LOW:'ℹ️' };
  const SOURCE_LABEL = { 'commercial-risk-agent':'Commercial', 'legal-risk-agent':'Legal', 'vendor-risk-agent':'Vendor' };
  const rows = [];
  for (const agentId of ['commercial-risk-agent','legal-risk-agent','vendor-risk-agent']) {
    const f = agentFindings[agentId];
    if (!f?.findings) continue;
    const src = SOURCE_LABEL[agentId]||agentId;
    for (const item of f.findings) {
      if (!item||item.risk==='LOW') continue;
      rows.push({ risk:item.risk||'MEDIUM', text:item.summary||'', source:src });
    }
    for (const v of (f.violations||[])) { if (typeof v==='string'&&v.trim()) rows.push({ risk:'HIGH', text:v.trim(), source:src }); }
  }
  const seen=new Set(), unique=rows.filter(r=>{ if(seen.has(r.text))return false; seen.add(r.text); return true; });
  const RANK={CRITICAL:0,HIGH:1,MEDIUM:2,LOW:3};
  unique.sort((a,b)=>(RANK[a.risk]||3)-(RANK[b.risk]||3));
  const countCls=unique.length===0?'ok':'';
  const rowsHtml = unique.length===0
    ? `<div style="font-size:13px;color:var(--green);padding:6px 0">✓ No policy violations detected</div>`
    : unique.map(r=>`<div class="violation-row vr-${r.risk}"><div class="vr-icon">${RISK_ICON[r.risk]||'⚠️'}</div><div class="vr-source">${r.source}</div><div class="vr-text">${esc(r.text)}</div></div>`).join('');
  return `<div class="violations-section"><div class="section-title">Policy Violations<span class="st-count ${countCls}">${unique.length===0?'None':unique.length}</span></div>${rowsHtml}</div>`;
}

function buildAgentFindings(agentFindings) {
  if (!agentFindings) return '';
  const docCard   = buildDocumentCard(agentFindings['document-intelligence-agent']);
  const riskCards = [
    { id:'commercial-risk-agent', label:'Commercial Risk' },
    { id:'legal-risk-agent',      label:'Legal Risk' },
    { id:'vendor-risk-agent',     label:'Vendor Risk' },
  ].map(({ id, label }) => buildRiskCard(agentFindings[id], label)).join('');
  return `<div class="section-title" style="margin-bottom:8px">Agent Findings</div>
    <div class="agent-doc-row" style="margin-bottom:8px">${docCard}</div>
    <div class="agent-grid" style="margin-bottom:14px">${riskCards}</div>`;
}

function buildDocumentCard(f) {
  if (!f) return `<div class="agent-card-doc"><div class="ac-head"><div class="ac-name">📄 Document Intelligence</div><div class="ac-doc-status">Not run</div></div></div>`;
  if (f.skipped) return '';
  const statusClass = f.extractionStatus==='COMPLETE'?'doc-ok':'doc-warn';
  const parties = f.parties?`${esc(f.parties.buyer||'—')} ↔ ${esc(f.parties.supplier||'—')}`:'—';
  const keyClauses = Array.isArray(f.keyClauses)?f.keyClauses.filter(c=>c.present):[];
  const missing    = Array.isArray(f.missingClauses)?f.missingClauses:[];
  const clauseChips  = keyClauses.map(c=>`<span class="clause-chip cc-found" title="${esc(c.summary||'')}">${esc(c.clauseType)}</span>`).join('');
  const missingChips = missing.map(m=>`<span class="clause-chip cc-missing">${esc(m)}</span>`).join('');
  return `<div class="agent-card-doc">
    <div class="ac-head"><div class="ac-name">📄 Document Intelligence</div><div class="ac-doc-status ${statusClass}">${f.extractionStatus||'UNKNOWN'}</div></div>
    <div class="ac-doc-body">
      <div class="doc-meta-grid">
        <div class="doc-meta-item"><div class="dm-label">Contract Type</div><div class="dm-val">${esc(f.contractType||'—')}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Parties</div><div class="dm-val">${parties}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Term</div><div class="dm-val">${f.termMonths?f.termMonths+' months':'—'}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Jurisdiction</div><div class="dm-val">${esc(f.jurisdiction||'—')}</div></div>
      </div>
      ${clauseChips?`<div class="doc-clauses-row"><span class="dm-label" style="margin-right:6px">Clauses found:</span>${clauseChips}</div>`:''}
      ${missingChips?`<div class="doc-clauses-row" style="margin-top:5px"><span class="dm-label" style="margin-right:6px;color:var(--red)">Missing:</span>${missingChips}</div>`:''}
    </div>
  </div>`;
}

function buildRiskCard(f, label) {
  if (!f) return `<div class="agent-card"><div class="ac-head"><div class="ac-name">${label}</div></div><div class="ac-body" style="color:var(--g400);font-size:12px">Not run</div></div>`;
  if (f.skipped) return `<div class="agent-card agent-card-skipped"><div class="ac-head"><div class="ac-name">${label}</div><div class="ac-rec rec-skipped">Not in scope</div></div><div class="ac-body" style="color:var(--g400);font-size:12px">Not evaluated for this role</div></div>`;
  const rec=f.recommendation||'—', score=f.riskScore??'—', summary=f.summary||'';
  const findings=Array.isArray(f.findings)?f.findings:[];
  const findingRows=findings.slice(0,4).map(item=>{
    const policyRef=item.policyComparison||item.legalBasis||'', evidence=item.evidence?.text||'';
    return `<div class="finding-row">
      <div class="fr-top"><div class="fr-area">${esc(item.area||'')}</div><div class="fr-risk risk-${item.risk}">${item.risk||''}</div></div>
      <div class="fr-summary">${esc(item.summary||'')}</div>
      ${policyRef?`<div class="fr-policy">${esc(policyRef.slice(0,120))}</div>`:''}
      ${evidence?`<div class="fr-evidence">"${esc(evidence.slice(0,200))}"</div>`:''}
    </div>`;
  }).join('');
  return `<div class="agent-card risk-${rec}">
    <div class="ac-head"><div class="ac-name">${label}</div>${rec!=='—'?`<div class="ac-rec rec-${rec}">${rec.replace(/_/g,' ')}</div>`:''}</div>
    <div class="ac-body">
      <div class="ac-score-row"><div class="ac-score-val">${score}</div><div class="ac-score-label">/10 risk score</div></div>
      ${summary?`<div class="ac-summary">${esc(summary)}</div>`:''}
      <div class="finding-list">${findingRows||'<div style="font-size:11px;color:var(--g400)">No individual findings</div>'}</div>
    </div>
  </div>`;
}

function buildTimeline(steps) {
  if (!steps||steps.length===0) return '';
  const ACTION_ICON = { DELEGATE_TO_AGENT:'🤖', CALL_TOOL:'🔧', COMPLETE_REVIEW:'✅', FAIL_SAFELY:'❌', REQUEST_HUMAN_REVIEW:'👤', REQUEST_MORE_INFORMATION:'❓' };
  const AGENT_SHORT = { 'document-intelligence-agent':'Document AI', 'commercial-risk-agent':'Commercial Risk', 'legal-risk-agent':'Legal Risk', 'vendor-risk-agent':'Vendor Risk', 'supervisor':'Supervisor' };
  const rows=steps.map(s=>{
    const icon=ACTION_ICON[s.action]||'▶';
    const target=s.targetAgent?AGENT_SHORT[s.targetAgent]||s.targetAgent:s.toolName?s.toolName.replace(/_/g,' '):s.action.replace(/_/g,' ');
    const dur=s.startedAt&&s.endedAt?((new Date(s.endedAt)-new Date(s.startedAt))/1000).toFixed(1)+'s':s.latency?(s.latency/1000).toFixed(1)+'s':'';
    const outcomeClass=s.outcome==='success'?'so-success':s.outcome==='error'?'so-error':'so-pending';
    const numClass=s.outcome==='success'?'sn-success':s.outcome==='error'?'sn-error':'';
    const reason=s.input?.reason||'';
    let outputLine='';
    if (s.output) { const o=s.output; if(o.recommendation) outputLine=`→ ${o.recommendation} (score: ${o.riskScore??'—'})`; else if(o.finalRecommendation) outputLine=`→ Final: ${o.finalRecommendation}`; else if(typeof o.summary==='string') outputLine=`→ ${o.summary.slice(0,80)}`; }
    if (s.error) outputLine=`⚠ ${s.error.slice(0,100)}`;
    return `<div class="step-row">
      <div class="step-num ${numClass}">${s.stepNumber}</div>
      <div class="step-icon">${icon}</div>
      <div class="step-body">
        <div><span class="step-action sa-${s.action}">${s.action.replace(/_/g,' ')}</span><span class="step-target"> ${esc(target)}</span></div>
        ${reason?`<div class="step-reason">${esc(reason.slice(0,120))}</div>`:''}
        ${outputLine?`<div class="step-reason" style="color:var(--g700)">${esc(outputLine)}</div>`:''}
      </div>
      <div class="step-meta">
        <span class="step-outcome ${outcomeClass}">${s.outcome||'pending'}</span>
        ${dur?`<span class="step-duration">${dur}</span>`:''}
        ${s.cost?`<span class="step-cost">$${s.cost.toFixed(4)}</span>`:''}
      </div>
    </div>`;
  }).join('');
  return `<div class="timeline-section"><div class="section-title">Workflow Steps</div><div class="step-timeline">${rows}</div></div>`;
}

async function runAgain() {
  if (!state.lastSubmission?.contractText||state.lastSubmission.contractText.length<50) { alert('Contract text not available for re-run.'); return; }
  const base=state.lastSubmission.contractId.replace(/-R\d+$/,'');
  const newId=base+'-R'+Date.now().toString().slice(-4);
  document.getElementById('inp-id').value=newId;
  await submitReview({ ...state.lastSubmission, contractId:newId });
}

function syncRunAgainButton() {
  const content=document.getElementById('result-content');
  if (content.style.display==='none') return;
  const existing=content.querySelector('.btn-run-again');
  const canRerun=state.role==='supervisor'&&state.lastSubmission?.contractText?.length>50;
  if (canRerun&&!existing) { const btn=document.createElement('button'); btn.className='btn-run-again'; btn.innerHTML='&#8635; Run Again'; btn.onclick=runAgain; content.appendChild(btn); }
  else if (!canRerun&&existing) { existing.remove(); }
}

function updateTabPill(key, status) {
  if (!key) return;
  const pill=document.getElementById('pill-'+key);
  if (!pill) return;
  const labels={ APPROVED:'APPROVED', APPROVED_WITH_EXCEPTION:'REVIEW', REJECTED:'REJECTED', WAITING_FOR_HUMAN_REVIEW:'ESCALATED', FAILED:'FAILED' };
  pill.textContent=labels[status]||status;
  pill.classList.add('show');
}

async function loadPastReviews() {
  const list=document.getElementById('past-reviews-list');
  list.innerHTML='<p style="color:var(--g400);font-size:13px">Loading…</p>';
  let data;
  try { const res=await fetch('/api/reviews'); data=await res.json(); }
  catch { list.innerHTML='<p style="color:var(--red);font-size:13px">Failed to load</p>'; return; }
  if (!data.reviews||data.reviews.length===0) { list.innerHTML='<p style="color:var(--g400);font-size:13px">No reviews yet</p>'; return; }
  list.innerHTML=data.reviews.slice(0,15).map(r=>{
    const date=r.createdAt?new Date(r.createdAt).toLocaleDateString():'—';
    return `<div class="past-review-row" onclick="loadReviewDetails('${r.reviewId}')"><span class="pr-id">${r.reviewId}</span><span class="pr-vendor">${r.vendor||'—'}</span><span class="pr-date">${date}</span><span class="pr-status st-${r.status}">${r.status}</span></div>`;
  }).join('');
}

async function loadReviewDetails(reviewId) {
  let data;
  try { const res=await fetch('/api/reviews/'+reviewId); data=await res.json(); } catch { return; }
  if (data.vendor)        document.getElementById('inp-vendor').value=data.vendor;
  if (data.contractValue) document.getElementById('inp-value').value=data.contractValue;
  if (data.contractId)    document.getElementById('inp-id').value=data.contractId;
  state.lastReviewId=reviewId;
  state.lastSubmission={ contractText:data.contractText||'', vendor:data.vendor, contractValue:data.contractValue, contractId:data.contractId, submittedBy:data.submittedBy, submittedByRole:data.submittedByRole };
  renderResult({ reviewId:data.reviewId, status:data.status, vendor:data.vendor, contractId:data.contractId, submittedBy:data.submittedBy, submittedByRole:data.submittedByRole, contractValue:data.contractValue, decision:data.finalDecision||data.aiRecommendation||{}, summary:{ totalSteps:(data.steps||[]).length, totalCostUSD:0, totalTokens:0 } }, data);
}

function esc(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function showError(msg) {
  const area=document.getElementById('result-content');
  area.innerHTML=`<div class="err-box"><strong>Error</strong> — ${esc(msg)}</div>`;
  area.style.display='';
  document.getElementById('placeholder').style.display='none';
  document.getElementById('loading-state').classList.remove('show');
}

function buildPolicyEngineSection(policyEngineResults) {
  if (!policyEngineResults) return '';
  const pr=policyEngineResults, firedRules=pr.firedRules||[];
  const OUTCOME_COLOR={ REJECT:'rule-reject', MANDATORY_LEGAL_REVIEW:'rule-legal', MANDATORY_REVIEW:'rule-review', WARNING:'rule-warning', PASS:'rule-pass' };
  const OUTCOME_ICON={ REJECT:'🚫', MANDATORY_LEGAL_REVIEW:'⚖️', MANDATORY_REVIEW:'👤', WARNING:'⚠️', PASS:'✅' };
  const overallColor=pr.blocksApproval?'var(--red)':'var(--green)';
  const overallLabel=pr.overallDecision==='PASS'?'All rules passed — no mandatory policy violations':pr.overallDecision.replace(/_/g,' ');
  const ruleRows=firedRules.length===0
    ?'<div style="font-size:13px;color:var(--green);padding:4px 0">✓ No mandatory rules triggered</div>'
    :firedRules.map(r=>`<div class="pe-rule ${OUTCOME_COLOR[r.outcome]||'rule-review'}">
      <div class="pe-rule-head"><span class="pe-rule-id">${esc(r.ruleId)}</span><span class="pe-rule-outcome">${OUTCOME_ICON[r.outcome]||'▶'} ${r.outcome.replace(/_/g,' ')}</span><span class="pe-rule-sev sev-${r.severity}">${r.severity}</span></div>
      <div class="pe-rule-reason">${esc(r.reason||'')}</div>
    </div>`).join('');
  return `<div class="policy-engine-section">
    <div class="section-title">Policy Engine<span style="font-weight:400;font-size:12px;color:${overallColor};margin-left:8px">${esc(overallLabel)}</span></div>
    <div class="pe-meta">
      <span>${firedRules.length} rule(s) fired</span>
      <span>${pr.criticalRuleCount||0} critical</span>
      <span style="color:${pr.blocksApproval?'var(--red)':'var(--green)'}">${pr.blocksApproval?'⛔ Blocks approval':'✓ Does not block'}</span>
      <span style="font-size:11px;color:var(--g400)">engine v${pr.ruleEngineVersion||'1.0'}</span>
    </div>
    ${ruleRows}
  </div>`;
}

function buildHumanReviewPanel(fullState, reviewId) {
  const req=fullState?.humanReviewRequest, urgency=req?.urgency||'HIGH', reason=req?.reason||'Human review required', requiresLegal=req?.requiresLegalReviewer===true;
  return `<div class="human-review-panel" id="human-review-panel">
    <div class="hrp-header"><span class="hrp-icon">👤</span><div><div class="hrp-title">Human Review Required</div><div class="hrp-urgency urge-${urgency}">${urgency} PRIORITY</div></div></div>
    <div class="hrp-reason">${esc(reason)}</div>
    ${requiresLegal?'<div class="hrp-legal-notice">⚖️ This contract requires a <strong>Legal or CFO reviewer</strong> due to mandatory policy rules.</div>':''}
    <div class="hrp-form">
      <div class="hrp-fields">
        <div class="field"><label>Reviewer ID / Email</label><input id="hr-reviewer-id" type="text" placeholder="reviewer@acme.com"></div>
        <div class="field"><label>Reviewer Role</label><select id="hr-reviewer-role">${requiresLegal?'<option value="legal">Legal</option><option value="cfo">CFO</option>':'<option value="legal">Legal</option><option value="compliance">Compliance</option><option value="procurement">Procurement</option><option value="cfo">CFO</option>'}</select></div>
      </div>
      <div class="field" style="margin-top:10px"><label>Decision</label>
        <div class="hr-decision-btns">
          <button class="hr-btn hr-approve" onclick="setDecision('APPROVED')">✅ Approve</button>
          <button class="hr-btn hr-reject" onclick="setDecision('REJECTED')">❌ Reject</button>
          <button class="hr-btn hr-exception" onclick="setDecision('APPROVED_WITH_EXCEPTION')">⚠️ Approve with Exception</button>
        </div>
      </div>
      <div class="field" style="margin-top:10px"><label>Reason / Notes <span style="color:var(--g400);font-weight:400">(required for override or exception)</span></label><textarea id="hr-reason" rows="3" placeholder="Explain your decision…"></textarea></div>
      <div id="hr-exception-field" style="display:none;margin-top:10px"><div class="field"><label>Exception ID <span style="color:var(--red);font-weight:400">*required for Approve with Exception</span></label><input id="hr-exception-id" type="text" placeholder="EXC-2026-001"></div></div>
      <input type="hidden" id="hr-decision" value="">
      <button class="btn-submit" id="hr-submit-btn" onclick="submitHumanDecision('${esc(reviewId||')}')" style="margin-top:12px" disabled>Submit Review Decision</button>
      <div id="hr-loading" style="display:none;margin-top:8px;font-size:13px;color:var(--g500)">Submitting…</div>
      <div id="hr-result-msg" style="margin-top:8px"></div>
    </div>
  </div>`;
}

function setDecision(decision) {
  document.getElementById('hr-decision').value=decision;
  document.querySelectorAll('.hr-btn').forEach(b=>b.classList.remove('hr-btn-active'));
  const btn=document.querySelector(`.hr-btn.hr-${decision==='APPROVED'?'approve':decision==='REJECTED'?'reject':'exception'}`);
  if (btn) btn.classList.add('hr-btn-active');
  document.getElementById('hr-exception-field').style.display=decision==='APPROVED_WITH_EXCEPTION'?'':'none';
  checkHrReady();
}

function checkHrReady() {
  const decision=document.getElementById('hr-decision')?.value;
  const reviewerId=document.getElementById('hr-reviewer-id')?.value.trim();
  const reviewerRole=document.getElementById('hr-reviewer-role')?.value;
  const btn=document.getElementById('hr-submit-btn');
  if (btn) btn.disabled=!(decision&&reviewerId&&reviewerRole);
}

document.addEventListener('input', e => { if (['hr-reviewer-id','hr-reviewer-role','hr-reason'].includes(e.target.id)) checkHrReady(); });

async function submitHumanDecision(reviewId) {
  const decision=document.getElementById('hr-decision').value;
  const reviewerId=document.getElementById('hr-reviewer-id').value.trim();
  const reviewerRole=document.getElementById('hr-reviewer-role').value;
  const reason=document.getElementById('hr-reason').value.trim();
  const exceptionId=document.getElementById('hr-exception-id')?.value.trim();
  if (!decision||!reviewerId||!reviewerRole) { alert('Please fill in reviewer details and select a decision.'); return; }
  const payload={ decision, reviewerId, reviewerRole };
  if (reason) payload.reason=reason;
  if (exceptionId) payload.exceptionId=exceptionId;
  document.getElementById('hr-submit-btn').disabled=true;
  document.getElementById('hr-loading').style.display='';
  document.getElementById('hr-result-msg').textContent='';
  try {
    const res=await fetch(`/api/reviews/${reviewId}/decision`,{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
    const data=await res.json();
    if (data.error||!res.ok) { document.getElementById('hr-result-msg').innerHTML=`<span style="color:var(--red)">Error: ${esc(data.message||data.error||'Unknown error')}</span>`; document.getElementById('hr-submit-btn').disabled=false; return; }
    document.getElementById('hr-result-msg').innerHTML=`<span style="color:var(--green);font-weight:600">✓ Decision recorded: ${esc(data.newStatus||decision)}</span>`;
    setTimeout(async()=>{ try { const r2=await fetch('/api/reviews/'+reviewId); const fs=await r2.json(); renderResult({ reviewId, status:fs.status, decision:fs.finalDecision||fs.humanDecision||{}, summary:{ totalSteps:(fs.steps||[]).length, totalCostUSD:0, totalTokens:0 } },fs); } catch {} },800);
  } catch (err) { document.getElementById('hr-result-msg').innerHTML=`<span style="color:var(--red)">Network error: ${esc(err.message)}</span>`; document.getElementById('hr-submit-btn').disabled=false; }
  finally { document.getElementById('hr-loading').style.display='none'; }
}

async function loadMetricsDashboard() {
  const panel=document.getElementById('metrics-dashboard');
  if (!panel) return;
  try {
    const res=await fetch('/api/metrics/summary'), data=await res.json();
    panel.innerHTML=`<div class="metrics-dash">
      <div class="md-item"><div class="md-val">${data.workflows?.started||0}</div><div class="md-lbl">Started</div></div>
      <div class="md-item"><div class="md-val">${data.workflows?.completed||0}</div><div class="md-lbl">Completed</div></div>
      <div class="md-item md-green"><div class="md-val">${data.decisions?.approved||0}</div><div class="md-lbl">Approved</div></div>
      <div class="md-item md-red"><div class="md-val">${data.decisions?.rejected||0}</div><div class="md-lbl">Rejected</div></div>
      <div class="md-item md-amber"><div class="md-val">${data.decisions?.humanReview||0}</div><div class="md-lbl">Human Review</div></div>
      <div class="md-item"><div class="md-val">${data.model?.calls||0}</div><div class="md-lbl">Model Calls</div></div>
    </div>`;
    panel.style.display='';
  } catch { panel.style.display='none'; }
}
```

---

## Not Production-Ready — Key Gaps

1. No authentication — reviewer identity is caller-supplied
2. File-based storage — not suitable for horizontal scaling
3. In-memory metrics — lost on restart
4. Mock integrations — vendor DB, email, MCP adapters are all mocked
