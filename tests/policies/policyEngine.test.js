'use strict';

const { evaluate, normalizeFindings } = require('../../server/policies/policyEngine');
const { OUTCOMES, SEVERITIES, THRESHOLDS } = require('../../server/policies/policyRules');

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — build minimal workflow states for testing
// ─────────────────────────────────────────────────────────────────────────────

function baseWorkflowState(overrides = {}) {
  return {
    contractValue: 100_000,
    vendor: 'Test Vendor Inc.',
    agentFindings: {
      'document-intelligence-agent': {
        keyClauses: [
          { clauseType: 'LIABILITY',        present: true,  evidence: { text: '100% of annual charges', section: '7.1' }, confidence: 0.9 },
          { clauseType: 'TERMINATION',      present: true,  evidence: { text: 'Either party may terminate with 30 days notice', section: '8.1' }, confidence: 0.9 },
          { clauseType: 'INDEMNIFICATION',  present: true,  evidence: { text: 'Standard mutual indemnification', section: '9.1' }, confidence: 0.9 },
          { clauseType: 'DATA_PRIVACY',     present: true,  evidence: { text: 'Data processed per CCPA requirements', section: '10.1' }, confidence: 0.9 },
          { clauseType: 'AUTO_RENEWAL',     present: false, evidence: null, confidence: 0.8 },
          { clauseType: 'PRICE_INCREASE',   present: false, evidence: null, confidence: 0.8 },
        ],
        missingClauses:   [],
        extractionStatus: 'COMPLETE',
      },
      'commercial-risk-agent': {
        riskScore:      3,
        confidence:     85,
        recommendation: 'APPROVE',
        findings:       [],
        violations:     [],
        summary:        'Low commercial risk.',
      },
      'legal-risk-agent': {
        riskScore:      2,
        confidence:     90,
        recommendation: 'APPROVE',
        findings:       [],
        violations:     [],
        summary:        'Low legal risk.',
      },
      'vendor-risk-agent': {
        riskTier:       'LOW',
        riskScore:      2,
        recommendation: 'APPROVE',
        certExpired:    false,
        incidents:      [],
        financialHealth:'STABLE',
        findings:       [],
        summary:        'Low vendor risk.',
      },
    },
    ...overrides,
  };
}

function withLegalFinding(area, risk) {
  return (ws) => {
    ws.agentFindings['legal-risk-agent'].findings.push({ area, risk, summary: `Test ${area} finding` });
    return ws;
  };
}

function withCommercialFinding(area, risk) {
  return (ws) => {
    ws.agentFindings['commercial-risk-agent'].findings.push({ area, risk, summary: `Test ${area} finding` });
    return ws;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Baseline — no rules should fire on a clean low-risk contract
// ─────────────────────────────────────────────────────────────────────────────

describe('policyEngine — baseline low-risk contract', () => {
  test('returns PASS when no rules fire', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.overallDecision).toBe('PASS');
    expect(result.blocksApproval).toBe(false);
    expect(result.firedRuleCount).toBe(0);
  });

  test('includes ruleEngineVersion', () => {
    const result = evaluate(baseWorkflowState());
    expect(typeof result.ruleEngineVersion).toBe('string');
    expect(result.ruleEngineVersion.length).toBeGreaterThan(0);
  });

  test('evaluatedAt is a valid ISO timestamp', () => {
    const result = evaluate(baseWorkflowState());
    expect(() => new Date(result.evaluatedAt)).not.toThrow();
    expect(new Date(result.evaluatedAt).getTime()).not.toBeNaN();
  });

  test('allEvaluatedRuleIds contains all rules', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.allEvaluatedRuleIds.length).toBeGreaterThanOrEqual(12);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. LEGAL-LIABILITY-001 — Liability risk
// ─────────────────────────────────────────────────────────────────────────────

describe('LEGAL-LIABILITY-001 — liability threshold', () => {
  test('[positive] fires when legal agent rates liability CRITICAL', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'CRITICAL')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001');
    expect(fired).toBeDefined();
    expect(fired.severity).toBe('CRITICAL');
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_LEGAL_REVIEW);
    expect(result.blocksApproval).toBe(true);
    expect(result.requiresLegalReviewer).toBe(true);
  });

  test('[positive] fires when legal agent rates liability HIGH', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'HIGH')(ws);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeDefined();
  });

  test('[positive] fires when commercial agent rates LIABILITY_CAP CRITICAL', () => {
    const ws = baseWorkflowState();
    withCommercialFinding('LIABILITY_CAP', 'CRITICAL')(ws);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeDefined();
  });

  test('[positive] fires when clause evidence text mentions unlimited liability', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses[0].evidence.text =
      'Supplier liability is unlimited and uncapped.';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeDefined();
  });

  test('[positive] fires when clause evidence mentions amount at or below threshold', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses[0].evidence.text =
      `Liability capped at $${THRESHOLDS.LIABILITY_CAP_MIN_USD.toLocaleString()} USD.`;
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeDefined();
  });

  test('[negative] does not fire when liability is LOW risk and clause looks normal', () => {
    const ws = baseWorkflowState();
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeUndefined();
  });

  test('[negative] does not fire when liability is MEDIUM risk', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'MEDIUM')(ws);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-LIABILITY-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. LEGAL-TERMINATION-001 — Asymmetric termination
// ─────────────────────────────────────────────────────────────────────────────

describe('LEGAL-TERMINATION-001 — termination rights', () => {
  test('[positive] fires when legal agent rates TERMINATION CRITICAL', () => {
    const ws = baseWorkflowState();
    withLegalFinding('TERMINATION', 'CRITICAL')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'LEGAL-TERMINATION-001');
    expect(fired).toBeDefined();
    expect(fired.outcome).toBe(OUTCOMES.REJECT);
  });

  test('[positive] fires when termination clause text is asymmetric', () => {
    const ws = baseWorkflowState();
    const termClause = ws.agentFindings['document-intelligence-agent'].keyClauses[1];
    termClause.evidence.text = 'Supplier may terminate at any time. Buyer may not terminate during term.';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-TERMINATION-001')).toBeDefined();
  });

  test('[positive] fires when termination clause is missing and legal risk score is high', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['TERMINATION'];
    ws.agentFindings['document-intelligence-agent'].keyClauses =
      ws.agentFindings['document-intelligence-agent'].keyClauses.filter(c => c.clauseType !== 'TERMINATION');
    ws.agentFindings['legal-risk-agent'].riskScore = 7;
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-TERMINATION-001')).toBeDefined();
  });

  test('[negative] does not fire when both parties have termination rights', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-TERMINATION-001')).toBeUndefined();
  });

  test('[boundary] does not fire when termination is missing but legal risk score is below threshold', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['TERMINATION'];
    ws.agentFindings['legal-risk-agent'].riskScore = 5; // below MISSING_CLAUSE_RISK_SCORE threshold of 6
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-TERMINATION-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. COMM-PRICE-001 — Excessive price increases
// ─────────────────────────────────────────────────────────────────────────────

describe('COMM-PRICE-001 — price escalation', () => {
  test('[positive] fires when commercial agent rates PRICE_ESCALATION CRITICAL', () => {
    const ws = baseWorkflowState();
    withCommercialFinding('PRICE_ESCALATION', 'CRITICAL')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'COMM-PRICE-001');
    expect(fired).toBeDefined();
    expect(fired.outcome).toBe(OUTCOMES.REJECT);
  });

  test('[positive] fires when clause evidence text mentions unlimited price increases', () => {
    const ws = baseWorkflowState();
    const priceClause = { clauseType: 'PRICE_INCREASE', present: true, evidence: { text: 'Supplier may increase prices at supplier discretion without limit.', section: '5.2' }, confidence: 0.9 };
    ws.agentFindings['document-intelligence-agent'].keyClauses.push(priceClause);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-PRICE-001')).toBeDefined();
  });

  test('[positive] fires when clause evidence shows excessive percentage', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses.push({
      clauseType: 'PRICE_INCREASE', present: true,
      evidence: { text: `Price may increase by up to ${THRESHOLDS.PRICE_INCREASE_MAX_PCT}% annually.`, section: '5.2' },
      confidence: 0.9,
    });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-PRICE-001')).toBeDefined();
  });

  test('[boundary] does not fire when price cap is 19% (below threshold)', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses.push({
      clauseType: 'PRICE_INCREASE', present: true,
      evidence: { text: 'Price increases capped at 19% annually.', section: '5.2' },
      confidence: 0.9,
    });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-PRICE-001')).toBeUndefined();
  });

  test('[negative] does not fire when no price escalation clause exists and agent rates LOW', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'COMM-PRICE-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. LEGAL-PRIVACY-001 — Data sold to third parties
// ─────────────────────────────────────────────────────────────────────────────

describe('LEGAL-PRIVACY-001 — data privacy', () => {
  test('[positive] fires when legal agent rates DATA_PRIVACY CRITICAL', () => {
    const ws = baseWorkflowState();
    withLegalFinding('DATA_PRIVACY', 'CRITICAL')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'LEGAL-PRIVACY-001');
    expect(fired).toBeDefined();
    expect(fired.outcome).toBe(OUTCOMES.REJECT);
  });

  test('[positive] fires when clause evidence shows data being sold', () => {
    const ws = baseWorkflowState();
    const privClause = ws.agentFindings['document-intelligence-agent'].keyClauses[3];
    privClause.evidence.text = 'Supplier may sell or share customer data with commercial third parties.';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-PRIVACY-001')).toBeDefined();
  });

  test('[negative] does not fire on standard CCPA-compliant clause', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-PRIVACY-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. LEGAL-INDEMNITY-001 — Buyer indemnifies supplier negligence
// ─────────────────────────────────────────────────────────────────────────────

describe('LEGAL-INDEMNITY-001 — indemnification', () => {
  test('[positive] fires when legal agent rates INDEMNIFICATION CRITICAL', () => {
    const ws = baseWorkflowState();
    withLegalFinding('INDEMNIFICATION', 'CRITICAL')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'LEGAL-INDEMNITY-001');
    expect(fired).toBeDefined();
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_LEGAL_REVIEW);
  });

  test('[positive] fires when legal agent rates INDEMNIFICATION HIGH', () => {
    const ws = baseWorkflowState();
    withLegalFinding('INDEMNIFICATION', 'HIGH')(ws);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-INDEMNITY-001')).toBeDefined();
  });

  test('[positive] fires when clause text shows buyer indemnifying supplier negligence', () => {
    const ws = baseWorkflowState();
    const indClause = ws.agentFindings['document-intelligence-agent'].keyClauses[2];
    indClause.evidence.text = 'Buyer shall indemnify supplier for any negligence or misconduct by supplier.';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-INDEMNITY-001')).toBeDefined();
  });

  test('[negative] does not fire on standard mutual indemnification', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'LEGAL-INDEMNITY-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. COMM-RENEWAL-001 — Auto-renewal notice period
// ─────────────────────────────────────────────────────────────────────────────

describe('COMM-RENEWAL-001 — auto-renewal', () => {
  test('[positive] fires when commercial agent rates AUTO_RENEWAL HIGH', () => {
    const ws = baseWorkflowState();
    withCommercialFinding('AUTO_RENEWAL', 'HIGH')(ws);
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'COMM-RENEWAL-001');
    expect(fired).toBeDefined();
    expect(fired.severity).toBe('HIGH');
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_REVIEW);
  });

  test('[positive] fires when clause evidence shows notice period exceeding threshold', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses.push({
      clauseType: 'AUTO_RENEWAL', present: true,
      evidence: { text: `Contract auto-renews unless notice of ${THRESHOLDS.AUTO_RENEWAL_MAX_DAYS + 1} days prior is given.`, section: '6.3' },
      confidence: 0.9,
    });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-RENEWAL-001')).toBeDefined();
  });

  test('[boundary] does not fire when notice period equals threshold exactly', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].keyClauses.push({
      clauseType: 'AUTO_RENEWAL', present: true,
      evidence: { text: `Contract renews with ${THRESHOLDS.AUTO_RENEWAL_MAX_DAYS} days notice.`, section: '6.3' },
      confidence: 0.9,
    });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-RENEWAL-001')).toBeUndefined();
  });

  test('[negative] does not fire when AUTO_RENEWAL rated LOW', () => {
    const ws = baseWorkflowState();
    withCommercialFinding('AUTO_RENEWAL', 'LOW')(ws);
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-RENEWAL-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. VENDOR-CERT-001 — SOC 2 certification expired
// ─────────────────────────────────────────────────────────────────────────────

describe('VENDOR-CERT-001 — vendor certification', () => {
  test('[positive] fires when vendor cert is expired', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].certExpired = true;
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'VENDOR-CERT-001');
    expect(fired).toBeDefined();
    expect(fired.severity).toBe('HIGH');
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_REVIEW);
  });

  test('[negative] does not fire when cert is current', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-CERT-001')).toBeUndefined();
  });

  test('[missing value] does not fire when certExpired is null/undefined', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].certExpired = null;
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-CERT-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 9. VENDOR-BREACH-001 — Prior data breach
// ─────────────────────────────────────────────────────────────────────────────

describe('VENDOR-BREACH-001 — data breach history', () => {
  test('[positive] fires when vendor has a data breach incident', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].incidents = [
      { type: 'DATA_BREACH', severity: 'HIGH', description: 'Customer PII exposed in 2023', resolution: 'Resolved' },
    ];
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'VENDOR-BREACH-001');
    expect(fired).toBeDefined();
    expect(fired.severity).toBe('CRITICAL');
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_LEGAL_REVIEW);
    expect(result.requiresLegalReviewer).toBe(true);
  });

  test('[positive] fires on multiple data breaches', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].incidents = [
      { type: 'DATA_BREACH', severity: 'HIGH', description: 'Breach 1', resolution: 'Resolved' },
      { type: 'DATA_BREACH', severity: 'MEDIUM', description: 'Breach 2', resolution: 'Resolved' },
    ];
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'VENDOR-BREACH-001');
    expect(fired).toBeDefined();
    expect(fired.reason).toContain('2');
  });

  test('[negative] does not fire on non-breach incidents', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].incidents = [
      { type: 'SERVICE_OUTAGE', severity: 'MEDIUM', description: 'Outage in 2022', resolution: 'Resolved' },
    ];
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-BREACH-001')).toBeUndefined();
  });

  test('[negative] does not fire when incidents array is empty', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-BREACH-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 10. COMM-VALUE-001 — Contract value threshold
// ─────────────────────────────────────────────────────────────────────────────

describe('COMM-VALUE-001 — contract value', () => {
  test('[positive] fires when contract value exceeds CFO threshold', () => {
    const ws = baseWorkflowState({ contractValue: THRESHOLDS.CONTRACT_VALUE_CFO_USD + 1 });
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'COMM-VALUE-001');
    expect(fired).toBeDefined();
    expect(fired.outcome).toBe(OUTCOMES.MANDATORY_REVIEW);
  });

  test('[positive] board-level reason when value exceeds board threshold', () => {
    const ws = baseWorkflowState({ contractValue: THRESHOLDS.CONTRACT_VALUE_BOARD_USD + 1 });
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'COMM-VALUE-001');
    expect(fired).toBeDefined();
    expect(fired.reason).toContain('board');
  });

  test('[boundary] does not fire at exactly the threshold', () => {
    const ws = baseWorkflowState({ contractValue: THRESHOLDS.CONTRACT_VALUE_CFO_USD });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-VALUE-001')).toBeUndefined();
  });

  test('[negative] does not fire for small contracts', () => {
    const ws = baseWorkflowState({ contractValue: 10_000 });
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'COMM-VALUE-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 11. DOC-MISSING-001 — Missing critical clauses
// ─────────────────────────────────────────────────────────────────────────────

describe('DOC-MISSING-001 — missing clauses', () => {
  test('[positive] fires when LIABILITY clause is missing', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['LIABILITY'];
    ws.agentFindings['document-intelligence-agent'].keyClauses =
      ws.agentFindings['document-intelligence-agent'].keyClauses.filter(c => c.clauseType !== 'LIABILITY');
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'DOC-MISSING-001')).toBeDefined();
  });

  test('[positive] fires when DATA_PRIVACY clause is missing', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['DATA_PRIVACY'];
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'DOC-MISSING-001')).toBeDefined();
  });

  test('[positive] reason lists all missing critical clauses', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['LIABILITY', 'TERMINATION'];
    const result = evaluate(ws);
    const fired = result.firedRules.find(r => r.ruleId === 'DOC-MISSING-001');
    expect(fired.reason).toContain('LIABILITY');
    expect(fired.reason).toContain('TERMINATION');
  });

  test('[negative] does not fire when all critical clauses present', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'DOC-MISSING-001')).toBeUndefined();
  });

  test('[negative] does not fire for non-critical missing clauses', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['document-intelligence-agent'].missingClauses = ['SLA', 'IP'];
    const result = evaluate(ws);
    // SLA and IP are not in the critical list so DOC-MISSING-001 won't fire
    expect(result.firedRules.find(r => r.ruleId === 'DOC-MISSING-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 12. VENDOR-UNKNOWN-001 — Unknown vendor
// ─────────────────────────────────────────────────────────────────────────────

describe('VENDOR-UNKNOWN-001 — unregistered vendor', () => {
  test('[positive] fires when vendor risk tier is UNKNOWN', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].riskTier = 'UNKNOWN';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-UNKNOWN-001')).toBeDefined();
  });

  test('[negative] does not fire when vendor is registered', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-UNKNOWN-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 13. VENDOR-HIGH-RISK-001 — High-risk vendor
// ─────────────────────────────────────────────────────────────────────────────

describe('VENDOR-HIGH-RISK-001 — high risk vendor', () => {
  test('[positive] fires when vendor risk tier is HIGH', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].riskTier = 'HIGH';
    const result = evaluate(ws);
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-HIGH-RISK-001')).toBeDefined();
  });

  test('[negative] does not fire for LOW or MEDIUM vendors', () => {
    const result = evaluate(baseWorkflowState());
    expect(result.firedRules.find(r => r.ruleId === 'VENDOR-HIGH-RISK-001')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 14. Mandatory outcome precedence
// ─────────────────────────────────────────────────────────────────────────────

describe('Policy engine — mandatory outcome precedence', () => {
  test('REJECT takes precedence over MANDATORY_LEGAL_REVIEW', () => {
    const ws = baseWorkflowState();
    withLegalFinding('TERMINATION', 'CRITICAL')(ws);  // REJECT rule
    withLegalFinding('LIABILITY', 'CRITICAL')(ws);    // MANDATORY_LEGAL_REVIEW rule
    const result = evaluate(ws);
    expect(result.overallDecision).toBe(OUTCOMES.REJECT);
  });

  test('MANDATORY_LEGAL_REVIEW takes precedence over MANDATORY_REVIEW', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'CRITICAL')(ws);       // MANDATORY_LEGAL_REVIEW
    ws.agentFindings['vendor-risk-agent'].certExpired = true; // MANDATORY_REVIEW
    const result = evaluate(ws);
    expect(result.overallDecision).toBe(OUTCOMES.MANDATORY_LEGAL_REVIEW);
  });

  test('blocksApproval is true when any mandatory rule fires', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].certExpired = true;
    const result = evaluate(ws);
    expect(result.blocksApproval).toBe(true);
  });

  test('requiresLegalReviewer is false for MANDATORY_REVIEW alone', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].certExpired = true; // only VENDOR-CERT-001 fires
    // ensure no legal-level rule fires
    const result = evaluate(ws);
    const hasCriticalRule = result.firedRules.some(r =>
      r.outcome === OUTCOMES.MANDATORY_LEGAL_REVIEW || r.outcome === OUTCOMES.REJECT
    );
    if (!hasCriticalRule) {
      expect(result.requiresLegalReviewer).toBe(false);
    }
  });

  test('requiresLegalReviewer is true when MANDATORY_LEGAL_REVIEW fires', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'CRITICAL')(ws);
    const result = evaluate(ws);
    expect(result.requiresLegalReviewer).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 15. Mandatory escalation — contract cannot be autonomously approved
// ─────────────────────────────────────────────────────────────────────────────

describe('Policy engine — mandatory escalation scenarios', () => {
  test('unlimited liability + data breach → REJECT outcome, legal reviewer required', () => {
    const ws = baseWorkflowState();
    withLegalFinding('TERMINATION', 'CRITICAL')(ws);
    ws.agentFindings['vendor-risk-agent'].incidents = [
      { type: 'DATA_BREACH', severity: 'HIGH', description: 'Breach', resolution: 'Resolved' },
    ];
    const result = evaluate(ws);
    expect(result.blocksApproval).toBe(true);
    expect(result.requiresLegalReviewer).toBe(true);
    expect(result.firedRuleCount).toBeGreaterThanOrEqual(2);
  });

  test('multiple rules fire — all appear in firedRules', () => {
    const ws = baseWorkflowState();
    withLegalFinding('LIABILITY', 'CRITICAL')(ws);
    withCommercialFinding('PRICE_ESCALATION', 'CRITICAL')(ws);
    ws.agentFindings['vendor-risk-agent'].certExpired = true;
    const result = evaluate(ws);
    expect(result.firedRuleCount).toBeGreaterThanOrEqual(3);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 16. Missing / invalid values
// ─────────────────────────────────────────────────────────────────────────────

describe('Policy engine — missing and invalid inputs', () => {
  test('handles missing agentFindings gracefully', () => {
    const ws = { contractValue: 100_000, vendor: 'Test', agentFindings: {} };
    expect(() => evaluate(ws)).not.toThrow();
  });

  test('handles null workflow state fields without throwing', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'] = null;
    expect(() => evaluate(ws)).not.toThrow();
  });

  test('handles missing contractValue — defaults to 0', () => {
    const ws = baseWorkflowState();
    delete ws.contractValue;
    const result = evaluate(ws);
    expect(result).toHaveProperty('overallDecision');
  });

  test('handles skipped agents (value = { skipped: true })', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['commercial-risk-agent'] = { skipped: true };
    ws.agentFindings['legal-risk-agent'] = { skipped: true };
    expect(() => evaluate(ws)).not.toThrow();
    const result = evaluate(ws);
    expect(result.overallDecision).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 17. normalizeFindings unit tests
// ─────────────────────────────────────────────────────────────────────────────

describe('normalizeFindings', () => {
  test('builds clauses map from keyClauses array', () => {
    const nf = normalizeFindings(baseWorkflowState());
    expect(nf.clauses['LIABILITY']).toBeDefined();
    expect(nf.clauses['TERMINATION']).toBeDefined();
  });

  test('missingClauses is a Set', () => {
    const nf = normalizeFindings(baseWorkflowState());
    expect(nf.missingClauses).toBeInstanceOf(Set);
  });

  test('extracts vendor risk tier correctly', () => {
    const nf = normalizeFindings(baseWorkflowState());
    expect(nf.vendorRiskTier).toBe('LOW');
  });

  test('extracts vendorCertExpired correctly', () => {
    const ws = baseWorkflowState();
    ws.agentFindings['vendor-risk-agent'].certExpired = true;
    const nf = normalizeFindings(ws);
    expect(nf.vendorCertExpired).toBe(true);
  });
});
