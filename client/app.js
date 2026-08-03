'use strict';

// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  role:           'procurement',
  activeContract: null,
  lastSubmission: null,
  lastReviewId:   null,
};

// ── Demo contracts ────────────────────────────────────────────────────────────
const CONTRACTS = {
  A: {
    vendor:        'ClearPath IT Services',
    contractId:    'CTR-2026-A01',
    contractValue: 250000,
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
    vendor:        'NationalNet Solutions Corp.',
    contractId:    'CTR-2026-B01',
    contractValue: 300000,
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
    vendor:        'PrimeLink Networks Inc.',
    contractId:    'CTR-2026-C01',
    contractValue: 500000,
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

// ── Role selection ─────────────────────────────────────────────────────────────
function selectRole(role) {
  state.role = role;
  ['procurement','legal','supervisor'].forEach(r => {
    const el = document.getElementById('role-' + r);
    ['active-procurement','active-legal','active-supervisor'].forEach(c => el.classList.remove(c));
  });
  document.getElementById('role-' + role).classList.add('active-' + role);

  const pastCard = document.getElementById('past-reviews-card');
  if (role === 'supervisor') {
    pastCard.style.display = '';
    loadPastReviews();
  } else {
    pastCard.style.display = 'none';
  }
  syncRunAgainButton();
}

// ── Contract tab loading ──────────────────────────────────────────────────────
function loadContract(key) {
  const c = CONTRACTS[key];
  if (!c) return;
  state.activeContract = key;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + key).classList.add('active');
  document.getElementById('contract-text').value = c.text;
  document.getElementById('inp-vendor').value     = c.vendor;
  document.getElementById('inp-value').value      = c.contractValue;
  document.getElementById('inp-id').value         = c.contractId;
  updateCharCount();
  checkSubmitReady();
}

// ── Char count / submit guard ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('contract-text').addEventListener('input', () => {
    updateCharCount(); checkSubmitReady();
  });
  ['inp-vendor','inp-value','inp-id','inp-by'].forEach(id =>
    document.getElementById(id).addEventListener('input', checkSubmitReady)
  );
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

// ── Submit review ─────────────────────────────────────────────────────────────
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
    const res = await fetch('/api/reviews', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
    });
    result = await res.json();
  } catch (err) {
    showError(`Network error: ${err.message}`);
    return;
  } finally {
    document.getElementById('loading-state').classList.remove('show');
    document.getElementById('submit-btn').disabled = false;
    checkSubmitReady();
  }

  if (result.error) { showError(result.error + (result.message ? ': ' + result.message : '')); return; }

  state.lastReviewId = result.reviewId;

  let fullState = null;
  try {
    const r2 = await fetch('/api/reviews/' + result.reviewId);
    fullState = await r2.json();
  } catch {}

  renderResult(result, fullState);
  updateTabPill(state.activeContract, result.status);
  syncRunAgainButton();
}

// ── Render result ─────────────────────────────────────────────────────────────
function renderResult(result, fullState) {
  const area     = document.getElementById('result-content');
  const status   = result.status || 'FAILED';
  const decision = result.decision || {};
  const summary  = result.summary  || {};

  // Prefer fields from fullState (GET response has full data)
  const vendor        = fullState?.vendor        || result.vendor        || '—';
  const contractId    = fullState?.contractId    || result.contractId    || '—';
  const submittedBy   = fullState?.submittedBy   || result.submittedBy   || '—';
  const submittedRole = fullState?.submittedByRole|| result.submittedByRole || 'procurement';
  const contractValue = fullState?.contractValue || result.contractValue || 0;
  const createdAt     = fullState?.createdAt ? new Date(fullState.createdAt).toLocaleString() : '—';

  document.getElementById('result-id-badge').textContent = result.reviewId || '';

  const STATUS_ICON = {
    APPROVED:                '✅',
    APPROVED_WITH_EXCEPTION: '⚠️',
    REJECTED:                '❌',
    WAITING_FOR_HUMAN_REVIEW:'👤',
    FAILED:                  '🔴',
  };
  const STATUS_LABEL = {
    APPROVED:                'Approved',
    APPROVED_WITH_EXCEPTION: 'Approved with Review',
    REJECTED:                'Rejected',
    WAITING_FOR_HUMAN_REVIEW:'Human Review Required',
    FAILED:                  'Failed',
  };

  const statusIcon  = STATUS_ICON[status]  || '❓';
  const statusLabel = STATUS_LABEL[status] || status;
  const decisionSub = decision.resolution || decision.reason || decision.recommendation || status;

  // ── Contract header ─────────────────────────────────────────────────────────
  const roleClass  = `rb-${submittedRole}`;
  const roleLabel  = { procurement:'Procurement', legal:'Legal', supervisor:'Supervisor' }[submittedRole] || submittedRole;
  const contractHtml = `
    <div class="contract-header">
      <div class="ch-item">
        <div class="ch-label">Vendor</div>
        <div class="ch-value">${esc(vendor)}</div>
      </div>
      <div class="ch-item">
        <div class="ch-label">Contract ID</div>
        <div class="ch-value">${esc(contractId)}</div>
      </div>
      <div class="ch-item">
        <div class="ch-label">Submitted By</div>
        <div class="ch-value">${esc(submittedBy)}</div>
      </div>
      <div class="ch-item">
        <div class="ch-label">Role · Value · Date</div>
        <div class="ch-value">
          <span class="role-badge ${roleClass}">${roleLabel}</span>
          &nbsp;$${Number(contractValue).toLocaleString()}
          &nbsp;·&nbsp;${createdAt}
        </div>
      </div>
    </div>`;

  // ── Decision badge ──────────────────────────────────────────────────────────
  const badgeHtml = `
    <div class="decision-badge badge-${status}">
      <div class="badge-icon">${statusIcon}</div>
      <div>
        <div class="badge-label">${statusLabel}</div>
        <div class="badge-sub">${esc(decisionSub)}</div>
      </div>
    </div>`;

  // ── Metrics ─────────────────────────────────────────────────────────────────
  const metricsHtml = `
    <div class="metrics">
      <div class="metric"><div class="val">${summary.totalSteps || '—'}</div><div class="lbl">Steps</div></div>
      <div class="metric"><div class="val">${summary.totalTokens ? summary.totalTokens.toLocaleString() : '—'}</div><div class="lbl">Tokens</div></div>
      <div class="metric"><div class="val">$${(summary.totalCostUSD || 0).toFixed(4)}</div><div class="lbl">Cost</div></div>
    </div>`;

  // ── Aggregate risk gauge ────────────────────────────────────────────────────
  const gaugeHtml = buildRiskGauge(fullState?.agentFindings);

  // ── Policy violations ────────────────────────────────────────────────────────
  const violationsHtml = buildViolations(fullState?.agentFindings);

  // ── Agent findings ──────────────────────────────────────────────────────────
  const agentHtml = buildAgentFindings(fullState?.agentFindings);

  // ── Conflict resolution ──────────────────────────────────────────────────────
  let conflictHtml = '';
  if (fullState?.conflictResolution) {
    const cr = fullState.conflictResolution;
    // "Conflict resolved" means agents disagreed and the system picked the highest-risk answer.
    // "Consensus" means all agents agreed on the same recommendation.
    const crTitle = cr.hadConflicts
      ? '⚡ Agents disagreed — highest-risk recommendation chosen'
      : '✓ All agents agreed';
    conflictHtml = `<div class="resolution-box">
      <strong>${crTitle}</strong><br>
      <span style="font-size:12px">${esc(cr.explanation || '')}</span>
    </div>`;
  }

  // ── Step timeline ─────────────────────────────────────────────────────────
  const timelineHtml = buildTimeline(fullState?.steps);

  // ── Run Again button (supervisor + has contractText) ──────────────────────
  const canRerun = state.role === 'supervisor' && state.lastSubmission?.contractText?.length > 50;
  const runAgainHtml = canRerun
    ? `<button class="btn-run-again" onclick="runAgain()">&#8635; Run Again</button>`
    : '';

  // ── Policy engine section ─────────────────────────────────────────────────
  const policyEngineHtml = buildPolicyEngineSection(fullState?.policyEngineResults);

  // ── Human review panel (shown only for WAITING_FOR_HUMAN_REVIEW) ──────────
  const humanReviewHtml = status === 'WAITING_FOR_HUMAN_REVIEW'
    ? buildHumanReviewPanel(fullState, result.reviewId || state.lastReviewId)
    : '';

  area.innerHTML =
    contractHtml +
    badgeHtml    +
    metricsHtml  +
    gaugeHtml    +
    policyEngineHtml +
    humanReviewHtml  +
    violationsHtml +
    conflictHtml +
    agentHtml    +
    timelineHtml +
    runAgainHtml;

  area.style.display = '';
  document.getElementById('placeholder').style.display = 'none';

  if (state.role === 'supervisor') loadPastReviews();

  // Refresh platform metrics panel after each analysis
  const metricsEmpty = document.getElementById('metrics-empty');
  if (metricsEmpty) metricsEmpty.style.display = 'none';
  loadMetricsDashboard();
}

// ── Risk gauge ─────────────────────────────────────────────────────────────────
function buildRiskGauge(agentFindings) {
  if (!agentFindings) return '';
  const AGENTS = [
    { id: 'document-intelligence-agent', label: 'Document' },
    { id: 'commercial-risk-agent',       label: 'Commercial' },
    { id: 'legal-risk-agent',            label: 'Legal' },
    { id: 'vendor-risk-agent',           label: 'Vendor' },
  ];
  const WEIGHTS = { 'document-intelligence-agent': 0.5, 'commercial-risk-agent': 1.5, 'legal-risk-agent': 2, 'vendor-risk-agent': 1 };

  let totalWeight = 0, weightedSum = 0;
  const cards = AGENTS.map(({ id, label }) => {
    const f = agentFindings[id];
    if (f?.skipped) {
      return `<div class="rg-agent rg-agent-skipped">
        <div class="rg-agent-name">${label}</div>
        <div class="rg-agent-score">N/A</div>
      </div>`;
    }
    const score = f?.riskScore ?? null;
    const cls   = score == null ? '' : score <= 3 ? 'sc-low' : score <= 6 ? 'sc-medium' : 'sc-high';
    if (score != null) {
      const w = WEIGHTS[id] || 1;
      weightedSum += score * w;
      totalWeight += w;
    }
    return `<div class="rg-agent">
      <div class="rg-agent-name">${label}</div>
      <div class="rg-agent-score ${cls}">${score != null ? score : '—'}</div>
    </div>`;
  }).join('');

  const avg = totalWeight > 0 ? weightedSum / totalWeight : null;
  const pct = avg != null ? (avg / 10 * 100).toFixed(0) : 0;
  const barColor = avg == null ? '#D1D5DB' : avg <= 3 ? 'var(--green)' : avg <= 6 ? 'var(--amber)' : 'var(--red)';

  return `
    <div class="risk-gauge">
      <div class="rg-header">
        <div class="rg-title">Aggregate Risk Score</div>
        <div class="rg-score">${avg != null ? avg.toFixed(1) : '—'}<span>/10</span></div>
      </div>
      <div class="rg-bar-wrap"><div class="rg-bar" style="width:${pct}%;background:${barColor}"></div></div>
      <div class="rg-agents">${cards}</div>
    </div>`;
}

// ── Policy violations ─────────────────────────────────────────────────────────
function buildViolations(agentFindings) {
  if (!agentFindings) return '';
  const RISK_ICON = { CRITICAL: '🚨', HIGH: '⛔', MEDIUM: '⚠️', LOW: 'ℹ️' };
  const SOURCE_LABEL = {
    'commercial-risk-agent': 'Commercial',
    'legal-risk-agent':      'Legal',
    'vendor-risk-agent':     'Vendor',
  };

  const rows = [];
  // Collect from agent findings array items (each has .risk and .summary)
  const ORDER = ['commercial-risk-agent','legal-risk-agent','vendor-risk-agent'];
  for (const agentId of ORDER) {
    const f = agentFindings[agentId];
    if (!f?.findings) continue;
    const src = SOURCE_LABEL[agentId] || agentId;
    for (const item of f.findings) {
      if (!item || item.risk === 'LOW') continue;
      rows.push({ risk: item.risk || 'MEDIUM', text: item.summary || '', source: src });
    }
    // Also include the violations string array if present
    for (const v of (f.violations || [])) {
      if (typeof v === 'string' && v.trim()) {
        rows.push({ risk: 'HIGH', text: v.trim(), source: src });
      }
    }
  }

  // Deduplicate by text
  const seen = new Set();
  const unique = rows.filter(r => {
    if (seen.has(r.text)) return false;
    seen.add(r.text);
    return true;
  });

  // Sort by severity
  const RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  unique.sort((a, b) => (RANK[a.risk] || 3) - (RANK[b.risk] || 3));

  const countCls = unique.length === 0 ? 'ok' : '';
  const countLabel = unique.length === 0 ? 'None' : unique.length;

  const rowsHtml = unique.length === 0
    ? `<div style="font-size:13px;color:var(--green);padding:6px 0">✓ No policy violations detected</div>`
    : unique.map(r => `
        <div class="violation-row vr-${r.risk}">
          <div class="vr-icon">${RISK_ICON[r.risk] || '⚠️'}</div>
          <div class="vr-source">${r.source}</div>
          <div class="vr-text">${esc(r.text)}</div>
        </div>`).join('');

  return `
    <div class="violations-section">
      <div class="section-title">
        Policy Violations
        <span class="st-count ${countCls}">${countLabel}</span>
      </div>
      ${rowsHtml}
    </div>`;
}

// ── Agent findings ────────────────────────────────────────────────────────────
function buildAgentFindings(agentFindings) {
  if (!agentFindings) return '';

  const docCard  = buildDocumentCard(agentFindings['document-intelligence-agent']);
  const riskCards = [
    { id: 'commercial-risk-agent', label: 'Commercial Risk' },
    { id: 'legal-risk-agent',      label: 'Legal Risk' },
    { id: 'vendor-risk-agent',     label: 'Vendor Risk' },
  ].map(({ id, label }) => buildRiskCard(agentFindings[id], label)).join('');

  return `
    <div class="section-title" style="margin-bottom:8px">Agent Findings</div>
    <div class="agent-doc-row" style="margin-bottom:8px">${docCard}</div>
    <div class="agent-grid" style="margin-bottom:14px">${riskCards}</div>`;
}

// Document Intelligence Agent — shows extraction results, NOT a risk score
function buildDocumentCard(f) {
  if (!f) {
    return `<div class="agent-card-doc">
      <div class="ac-head"><div class="ac-name">📄 Document Intelligence</div><div class="ac-doc-status">Not run</div></div>
    </div>`;
  }
  if (f.skipped) return ''; // role scope excluded this agent

  const statusClass = f.extractionStatus === 'COMPLETE' ? 'doc-ok' : 'doc-warn';
  const parties = f.parties ? `${esc(f.parties.buyer || '—')} ↔ ${esc(f.parties.supplier || '—')}` : '—';

  // Key clauses found
  const keyClauses = Array.isArray(f.keyClauses) ? f.keyClauses.filter(c => c.present) : [];
  const missing    = Array.isArray(f.missingClauses) ? f.missingClauses : [];

  const clauseChips = keyClauses.map(c =>
    `<span class="clause-chip cc-found" title="${esc(c.summary || '')}">${esc(c.clauseType)}</span>`
  ).join('');
  const missingChips = missing.map(m =>
    `<span class="clause-chip cc-missing">${esc(m)}</span>`
  ).join('');

  return `<div class="agent-card-doc">
    <div class="ac-head">
      <div class="ac-name">📄 Document Intelligence</div>
      <div class="ac-doc-status ${statusClass}">${f.extractionStatus || 'UNKNOWN'}</div>
    </div>
    <div class="ac-doc-body">
      <div class="doc-meta-grid">
        <div class="doc-meta-item"><div class="dm-label">Contract Type</div><div class="dm-val">${esc(f.contractType || '—')}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Parties</div><div class="dm-val">${parties}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Term</div><div class="dm-val">${f.termMonths ? f.termMonths + ' months' : '—'}</div></div>
        <div class="doc-meta-item"><div class="dm-label">Jurisdiction</div><div class="dm-val">${esc(f.jurisdiction || '—')}</div></div>
      </div>
      ${clauseChips ? `<div class="doc-clauses-row"><span class="dm-label" style="margin-right:6px">Clauses found:</span>${clauseChips}</div>` : ''}
      ${missingChips ? `<div class="doc-clauses-row" style="margin-top:5px"><span class="dm-label" style="margin-right:6px;color:var(--red)">Missing:</span>${missingChips}</div>` : ''}
    </div>
  </div>`;
}

// Risk agents — shows risk score, recommendation, and individual findings
function buildRiskCard(f, label) {
  if (!f) {
    return `<div class="agent-card">
      <div class="ac-head"><div class="ac-name">${label}</div></div>
      <div class="ac-body" style="color:var(--g400);font-size:12px">Not run</div>
    </div>`;
  }
  if (f.skipped) {
    return `<div class="agent-card agent-card-skipped">
      <div class="ac-head"><div class="ac-name">${label}</div><div class="ac-rec rec-skipped">Not in scope</div></div>
      <div class="ac-body" style="color:var(--g400);font-size:12px">Not evaluated for this role</div>
    </div>`;
  }

  const rec      = f.recommendation || '—';
  const score    = f.riskScore ?? '—';
  const summary  = f.summary || '';
  const findings = Array.isArray(f.findings) ? f.findings : [];

  const findingRows = findings.slice(0, 4).map(item => {
    const policyRef = item.policyComparison || item.legalBasis || '';
    const evidence  = item.evidence?.text || '';
    return `<div class="finding-row">
      <div class="fr-top">
        <div class="fr-area">${esc(item.area || '')}</div>
        <div class="fr-risk risk-${item.risk}">${item.risk || ''}</div>
      </div>
      <div class="fr-summary">${esc(item.summary || '')}</div>
      ${policyRef ? `<div class="fr-policy">${esc(policyRef.slice(0, 120))}</div>` : ''}
      ${evidence  ? `<div class="fr-evidence">"${esc(evidence.slice(0, 200))}"</div>` : ''}
    </div>`;
  }).join('');

  return `<div class="agent-card risk-${rec}">
    <div class="ac-head">
      <div class="ac-name">${label}</div>
      ${rec !== '—' ? `<div class="ac-rec rec-${rec}">${rec.replace(/_/g,' ')}</div>` : ''}
    </div>
    <div class="ac-body">
      <div class="ac-score-row">
        <div class="ac-score-val">${score}</div>
        <div class="ac-score-label">/10 risk score</div>
      </div>
      ${summary ? `<div class="ac-summary">${esc(summary)}</div>` : ''}
      <div class="finding-list">${findingRows || '<div style="font-size:11px;color:var(--g400)">No individual findings</div>'}</div>
    </div>
  </div>`;
}

// ── Step timeline ─────────────────────────────────────────────────────────────
function buildTimeline(steps) {
  if (!steps || steps.length === 0) return '';

  const ACTION_ICON = {
    DELEGATE_TO_AGENT:    '🤖',
    CALL_TOOL:            '🔧',
    COMPLETE_REVIEW:      '✅',
    FAIL_SAFELY:          '❌',
    REQUEST_HUMAN_REVIEW: '👤',
    REQUEST_MORE_INFORMATION: '❓',
  };
  const AGENT_SHORT = {
    'document-intelligence-agent': 'Document AI',
    'commercial-risk-agent':       'Commercial Risk',
    'legal-risk-agent':            'Legal Risk',
    'vendor-risk-agent':           'Vendor Risk',
    'supervisor':                  'Supervisor',
  };

  const rows = steps.map(s => {
    const icon    = ACTION_ICON[s.action] || '▶';
    const target  = s.targetAgent ? AGENT_SHORT[s.targetAgent] || s.targetAgent
                  : s.toolName    ? s.toolName.replace(/_/g, ' ')
                  : s.action.replace(/_/g, ' ');

    const dur = s.startedAt && s.endedAt
      ? ((new Date(s.endedAt) - new Date(s.startedAt)) / 1000).toFixed(1) + 's'
      : s.latency ? (s.latency / 1000).toFixed(1) + 's' : '';

    const outcomeClass = s.outcome === 'success' ? 'so-success'
                       : s.outcome === 'error'   ? 'so-error' : 'so-pending';
    const numClass     = s.outcome === 'success' ? 'sn-success'
                       : s.outcome === 'error'   ? 'sn-error' : '';
    const reason       = s.input?.reason || '';

    // Output summary
    let outputLine = '';
    if (s.output) {
      const o = s.output;
      if (o.recommendation) outputLine = `→ ${o.recommendation} (score: ${o.riskScore ?? '—'})`;
      else if (o.finalRecommendation) outputLine = `→ Final: ${o.finalRecommendation}`;
      else if (typeof o.summary === 'string') outputLine = `→ ${o.summary.slice(0, 80)}`;
    }
    if (s.error) outputLine = `⚠ ${s.error.slice(0, 100)}`;

    return `<div class="step-row">
      <div class="step-num ${numClass}">${s.stepNumber}</div>
      <div class="step-icon">${icon}</div>
      <div class="step-body">
        <div>
          <span class="step-action sa-${s.action}">${s.action.replace(/_/g,' ')}</span>
          <span class="step-target"> ${esc(target)}</span>
        </div>
        ${reason    ? `<div class="step-reason">${esc(reason.slice(0, 120))}</div>` : ''}
        ${outputLine ? `<div class="step-reason" style="color:var(--g700)">${esc(outputLine)}</div>` : ''}
      </div>
      <div class="step-meta">
        <span class="step-outcome ${outcomeClass}">${s.outcome || 'pending'}</span>
        ${dur  ? `<span class="step-duration">${dur}</span>` : ''}
        ${s.cost ? `<span class="step-cost">$${s.cost.toFixed(4)}</span>` : ''}
      </div>
    </div>`;
  }).join('');

  return `
    <div class="timeline-section">
      <div class="section-title">Workflow Steps</div>
      <div class="step-timeline">${rows}</div>
    </div>`;
}

// ── Run Again ────────────────────────────────────────────────────────────────
async function runAgain() {
  if (!state.lastSubmission?.contractText || state.lastSubmission.contractText.length < 50) {
    alert('Contract text not available for re-run. Select the contract tab and submit again.');
    return;
  }
  const base  = state.lastSubmission.contractId.replace(/-R\d+$/, '');
  const newId = base + '-R' + Date.now().toString().slice(-4);
  const payload = { ...state.lastSubmission, contractId: newId };
  document.getElementById('inp-id').value = newId;
  await submitReview(payload);
}

function syncRunAgainButton() {
  const content = document.getElementById('result-content');
  if (content.style.display === 'none') return;
  const existing = content.querySelector('.btn-run-again');
  const canRerun = state.role === 'supervisor' && state.lastSubmission?.contractText?.length > 50;
  if (canRerun && !existing) {
    const btn = document.createElement('button');
    btn.className = 'btn-run-again';
    btn.innerHTML = '&#8635; Run Again';
    btn.onclick = runAgain;
    content.appendChild(btn);
  } else if (!canRerun && existing) {
    existing.remove();
  }
}

// ── Tab pill ─────────────────────────────────────────────────────────────────
function updateTabPill(key, status) {
  if (!key) return;
  const pill = document.getElementById('pill-' + key);
  if (!pill) return;
  const labels = {
    APPROVED:                'APPROVED',
    APPROVED_WITH_EXCEPTION: 'REVIEW',
    REJECTED:                'REJECTED',
    WAITING_FOR_HUMAN_REVIEW:'ESCALATED',
    FAILED:                  'FAILED',
  };
  pill.textContent = labels[status] || status;
  pill.classList.add('show');
}

// ── Past reviews (Supervisor) ─────────────────────────────────────────────────
async function loadPastReviews() {
  const list = document.getElementById('past-reviews-list');
  list.innerHTML = '<p style="color:var(--g400);font-size:13px">Loading…</p>';
  let data;
  try {
    const res = await fetch('/api/reviews');
    data = await res.json();
  } catch {
    list.innerHTML = '<p style="color:var(--red);font-size:13px">Failed to load reviews</p>';
    return;
  }
  if (!data.reviews || data.reviews.length === 0) {
    list.innerHTML = '<p style="color:var(--g400);font-size:13px">No reviews yet</p>';
    return;
  }
  list.innerHTML = data.reviews.slice(0, 15).map(r => {
    const date = r.createdAt ? new Date(r.createdAt).toLocaleDateString() : '—';
    return `<div class="past-review-row" onclick="loadReviewDetails('${r.reviewId}')">
      <span class="pr-id">${r.reviewId}</span>
      <span class="pr-vendor">${r.vendor || '—'}</span>
      <span class="pr-date">${date}</span>
      <span class="pr-status st-${r.status}">${r.status}</span>
    </div>`;
  }).join('');
}

async function loadReviewDetails(reviewId) {
  let data;
  try {
    const res = await fetch('/api/reviews/' + reviewId);
    data = await res.json();
  } catch { return; }

  if (data.vendor)        document.getElementById('inp-vendor').value = data.vendor;
  if (data.contractValue) document.getElementById('inp-value').value  = data.contractValue;
  if (data.contractId)    document.getElementById('inp-id').value     = data.contractId;

  state.lastReviewId   = reviewId;
  state.lastSubmission = {
    contractText:    data.contractText || '',
    vendor:          data.vendor,
    contractValue:   data.contractValue,
    contractId:      data.contractId,
    submittedBy:     data.submittedBy,
    submittedByRole: data.submittedByRole,
  };

  renderResult({
    reviewId:        data.reviewId,
    status:          data.status,
    vendor:          data.vendor,
    contractId:      data.contractId,
    submittedBy:     data.submittedBy,
    submittedByRole: data.submittedByRole,
    contractValue:   data.contractValue,
    decision:        data.finalDecision || data.aiRecommendation || {},
    summary:         { totalSteps: (data.steps || []).length, totalCostUSD: 0, totalTokens: 0 },
  }, data);
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function showError(msg) {
  const area = document.getElementById('result-content');
  area.innerHTML = `<div class="err-box"><strong>Error</strong> — ${esc(msg)}</div>`;
  area.style.display = '';
  document.getElementById('placeholder').style.display = 'none';
  document.getElementById('loading-state').classList.remove('show');
}

// ── Policy engine results section ─────────────────────────────────────────────
function buildPolicyEngineSection(policyEngineResults) {
  if (!policyEngineResults) return '';
  const pr = policyEngineResults;
  const firedRules = pr.firedRules || [];

  const OUTCOME_COLOR = {
    REJECT:                 'rule-reject',
    MANDATORY_LEGAL_REVIEW: 'rule-legal',
    MANDATORY_REVIEW:       'rule-review',
    WARNING:                'rule-warning',
    PASS:                   'rule-pass',
  };
  const OUTCOME_ICON = {
    REJECT:                 '🚫',
    MANDATORY_LEGAL_REVIEW: '⚖️',
    MANDATORY_REVIEW:       '👤',
    WARNING:                '⚠️',
    PASS:                   '✅',
  };

  const overallColor = pr.blocksApproval ? 'var(--red)' : 'var(--green)';
  const overallLabel = pr.overallDecision === 'PASS'
    ? 'All rules passed — no mandatory policy violations'
    : pr.overallDecision.replace(/_/g, ' ');

  const ruleRows = firedRules.length === 0
    ? '<div style="font-size:13px;color:var(--green);padding:4px 0">✓ No mandatory rules triggered</div>'
    : firedRules.map(r => `
        <div class="pe-rule ${OUTCOME_COLOR[r.outcome] || 'rule-review'}">
          <div class="pe-rule-head">
            <span class="pe-rule-id">${esc(r.ruleId)}</span>
            <span class="pe-rule-outcome">${OUTCOME_ICON[r.outcome] || '▶'} ${r.outcome.replace(/_/g,' ')}</span>
            <span class="pe-rule-sev sev-${r.severity}">${r.severity}</span>
          </div>
          <div class="pe-rule-reason">${esc(r.reason || '')}</div>
        </div>`).join('');

  return `
    <div class="policy-engine-section">
      <div class="section-title">
        Policy Engine
        <span style="font-weight:400;font-size:12px;color:${overallColor};margin-left:8px">${esc(overallLabel)}</span>
      </div>
      <div class="pe-meta">
        <span>${firedRules.length} rule(s) fired</span>
        <span>${pr.criticalRuleCount || 0} critical</span>
        <span style="color:${pr.blocksApproval ? 'var(--red)' : 'var(--green)'}">
          ${pr.blocksApproval ? '⛔ Blocks approval' : '✓ Does not block'}
        </span>
        <span style="font-size:11px;color:var(--g400)">engine v${pr.ruleEngineVersion || '1.0'}</span>
      </div>
      ${ruleRows}
    </div>`;
}

// ── Human review panel ────────────────────────────────────────────────────────
function buildHumanReviewPanel(fullState, reviewId) {
  const req = fullState?.humanReviewRequest;
  const urgency = req?.urgency || 'HIGH';
  const reason  = req?.reason  || 'Human review required';
  const requiresLegal = req?.requiresLegalReviewer === true;

  return `
    <div class="human-review-panel" id="human-review-panel">
      <div class="hrp-header">
        <span class="hrp-icon">👤</span>
        <div>
          <div class="hrp-title">Human Review Required</div>
          <div class="hrp-urgency urge-${urgency}">${urgency} PRIORITY</div>
        </div>
      </div>
      <div class="hrp-reason">${esc(reason)}</div>
      ${requiresLegal ? '<div class="hrp-legal-notice">⚖️ This contract requires a <strong>Legal or CFO reviewer</strong> due to mandatory policy rules.</div>' : ''}
      <div class="hrp-form">
        <div class="hrp-fields">
          <div class="field">
            <label>Reviewer ID / Email</label>
            <input id="hr-reviewer-id" type="text" placeholder="reviewer@acme.com" value="">
          </div>
          <div class="field">
            <label>Reviewer Role</label>
            <select id="hr-reviewer-role">
              ${requiresLegal
                ? '<option value="legal">Legal</option><option value="cfo">CFO</option>'
                : '<option value="legal">Legal</option><option value="compliance">Compliance</option><option value="procurement">Procurement</option><option value="cfo">CFO</option>'}
            </select>
          </div>
        </div>
        <div class="field" style="margin-top:10px">
          <label>Decision</label>
          <div class="hr-decision-btns">
            <button class="hr-btn hr-approve" onclick="setDecision('APPROVED')">✅ Approve</button>
            <button class="hr-btn hr-reject"  onclick="setDecision('REJECTED')">❌ Reject</button>
            <button class="hr-btn hr-exception" onclick="setDecision('APPROVED_WITH_EXCEPTION')">⚠️ Approve with Exception</button>
          </div>
        </div>
        <div class="field" style="margin-top:10px">
          <label>Reason / Notes <span style="color:var(--g400);font-weight:400">(required for override or exception)</span></label>
          <textarea id="hr-reason" rows="3" placeholder="Explain your decision, especially if overriding AI recommendation…"></textarea>
        </div>
        <div id="hr-exception-field" style="display:none;margin-top:10px">
          <div class="field">
            <label>Exception ID <span style="color:var(--red);font-weight:400">*required for Approve with Exception</span></label>
            <input id="hr-exception-id" type="text" placeholder="EXC-2026-001">
          </div>
        </div>
        <input type="hidden" id="hr-decision" value="">
        <button class="btn-submit" id="hr-submit-btn" onclick="submitHumanDecision('${esc(reviewId || '')}')" style="margin-top:12px" disabled>
          Submit Review Decision
        </button>
        <div id="hr-loading" style="display:none;margin-top:8px;font-size:13px;color:var(--g500)">Submitting…</div>
        <div id="hr-result-msg" style="margin-top:8px"></div>
      </div>
    </div>`;
}

function setDecision(decision) {
  document.getElementById('hr-decision').value = decision;
  // Highlight active button
  document.querySelectorAll('.hr-btn').forEach(b => b.classList.remove('hr-btn-active'));
  const btn = document.querySelector(`.hr-btn.hr-${decision === 'APPROVED' ? 'approve' : decision === 'REJECTED' ? 'reject' : 'exception'}`);
  if (btn) btn.classList.add('hr-btn-active');
  // Show exception ID field if needed
  document.getElementById('hr-exception-field').style.display =
    decision === 'APPROVED_WITH_EXCEPTION' ? '' : 'none';
  checkHrReady();
}

function checkHrReady() {
  const decision    = document.getElementById('hr-decision')?.value;
  const reviewerId  = document.getElementById('hr-reviewer-id')?.value.trim();
  const reviewerRole = document.getElementById('hr-reviewer-role')?.value;
  const ready = decision && reviewerId && reviewerRole;
  const btn = document.getElementById('hr-submit-btn');
  if (btn) btn.disabled = !ready;
}

// Wire inputs after DOM is ready
document.addEventListener('input', e => {
  if (['hr-reviewer-id','hr-reviewer-role','hr-reason'].includes(e.target.id)) checkHrReady();
});

async function submitHumanDecision(reviewId) {
  const decision    = document.getElementById('hr-decision').value;
  const reviewerId  = document.getElementById('hr-reviewer-id').value.trim();
  const reviewerRole = document.getElementById('hr-reviewer-role').value;
  const reason      = document.getElementById('hr-reason').value.trim();
  const exceptionId = document.getElementById('hr-exception-id')?.value.trim();

  if (!decision || !reviewerId || !reviewerRole) {
    alert('Please fill in reviewer details and select a decision.');
    return;
  }

  const payload = { decision, reviewerId, reviewerRole };
  if (reason)      payload.reason      = reason;
  if (exceptionId) payload.exceptionId = exceptionId;

  document.getElementById('hr-submit-btn').disabled = true;
  document.getElementById('hr-loading').style.display = '';
  document.getElementById('hr-result-msg').textContent = '';

  try {
    const res = await fetch(`/api/reviews/${reviewId}/decision`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
    });
    const data = await res.json();

    if (data.error || !res.ok) {
      document.getElementById('hr-result-msg').innerHTML =
        `<span style="color:var(--red)">Error: ${esc(data.message || data.error || 'Unknown error')}</span>`;
      document.getElementById('hr-submit-btn').disabled = false;
      return;
    }

    document.getElementById('hr-result-msg').innerHTML =
      `<span style="color:var(--green);font-weight:600">✓ Decision recorded: ${esc(data.newStatus || decision)}</span>`;

    // Refresh the review display after a short delay
    setTimeout(async () => {
      try {
        const r2 = await fetch('/api/reviews/' + reviewId);
        const fullState = await r2.json();
        renderResult({
          reviewId,
          status:      fullState.status,
          decision:    fullState.finalDecision || fullState.humanDecision || {},
          summary:     { totalSteps: (fullState.steps || []).length, totalCostUSD: 0, totalTokens: 0 },
        }, fullState);
      } catch {}
    }, 800);

  } catch (err) {
    document.getElementById('hr-result-msg').innerHTML =
      `<span style="color:var(--red)">Network error: ${esc(err.message)}</span>`;
    document.getElementById('hr-submit-btn').disabled = false;
  } finally {
    document.getElementById('hr-loading').style.display = 'none';
  }
}

// ── Metrics dashboard ─────────────────────────────────────────────────────────
async function loadMetricsDashboard() {
  const panel = document.getElementById('metrics-dashboard');
  if (!panel) return;
  try {
    const res  = await fetch('/api/metrics/summary');
    const data = await res.json();
    panel.innerHTML = `
      <div class="metrics-dash">
        <div class="md-item"><div class="md-val">${data.workflows?.started || 0}</div><div class="md-lbl">Started</div></div>
        <div class="md-item"><div class="md-val">${data.workflows?.completed || 0}</div><div class="md-lbl">Completed</div></div>
        <div class="md-item md-green"><div class="md-val">${data.decisions?.approved || 0}</div><div class="md-lbl">Approved</div></div>
        <div class="md-item md-red"><div class="md-val">${data.decisions?.rejected || 0}</div><div class="md-lbl">Rejected</div></div>
        <div class="md-item md-amber"><div class="md-val">${data.decisions?.humanReview || 0}</div><div class="md-lbl">Human Review</div></div>
        <div class="md-item"><div class="md-val">${data.model?.calls || 0}</div><div class="md-lbl">Model Calls</div></div>
      </div>`;
    panel.style.display = '';
  } catch {
    panel.style.display = 'none';
  }
}
