'use strict';

const { parseAndValidate } = require('../../server/services/parser.service');

// ── Helpers ───────────────────────────────────────────────────────────────────

// Returns a minimal valid object that satisfies all fields with safe values.
// Individual tests override only the fields they care about.
function base(overrides = {}) {
  return {
    vendor:                     'Test Vendor Inc.',
    riskScore:                  3,
    confidence:                 80,
    paymentTermsDays:           30,
    deliverySLADays:            null,
    penaltyClause:              false,
    autoRenewal:                false,
    autoRenewalNoticeDays:      null,
    expiryDate:                 '2029-01-01',
    liabilityCap:               '100% of annual charges',
    liabilityCapFixedGBP:       null,   // null → no fixed-cap rule
    buyerHasTerminationRight:   true,
    supplierHasTerminationRight:false,
    priceIncreasePctCap:        5,
    buyerDataSoldToThirdParties:false,
    buyerIndemnifiesSupplierNeg:false,
    violations:                 [],
    summary:                    'Low-risk contract with balanced terms.',
    ...overrides,
  };
}

// ── 1. JSON parsing & input validation ───────────────────────────────────────

describe('parseAndValidate — input handling', () => {
  test('accepts a valid JSON string', () => {
    const result = parseAndValidate(JSON.stringify(base()));
    expect(result).toHaveProperty('decision');
  });

  test('accepts a plain object directly', () => {
    const result = parseAndValidate(base());
    expect(result).toHaveProperty('decision');
  });

  test('throws on invalid JSON string', () => {
    expect(() => parseAndValidate('not json {')).toThrow();
  });

  test('throws on null', () => {
    expect(() => parseAndValidate(null)).toThrow();
  });

  test('throws on a JSON string that is not an object', () => {
    expect(() => parseAndValidate('"just a string"')).toThrow();
  });
});

// ── 2. Normalisation ──────────────────────────────────────────────────────────

describe('parseAndValidate — field normalisation', () => {
  test('clamps riskScore below 1 to 1', () => {
    const result = parseAndValidate(base({ riskScore: -5 }));
    expect(result.riskScore).toBe(1);
  });

  test('clamps riskScore above 10 to 10', () => {
    const result = parseAndValidate(base({ riskScore: 99 }));
    expect(result.riskScore).toBe(10);
  });

  test('clamps confidence below 0 to 0', () => {
    const result = parseAndValidate(base({ confidence: -1 }));
    expect(result.confidence).toBe(0);
  });

  test('clamps confidence above 100 to 100', () => {
    const result = parseAndValidate(base({ confidence: 150 }));
    expect(result.confidence).toBe(100);
  });

  test('converts a numeric string paymentTermsDays to integer', () => {
    const result = parseAndValidate(base({ paymentTermsDays: '45' }));
    expect(result.paymentTermsDays).toBe(45);
  });

  test('sets paymentTermsDays to null when value is non-numeric', () => {
    const result = parseAndValidate(base({ paymentTermsDays: 'unknown' }));
    expect(result.paymentTermsDays).toBeNull();
  });

  test('initialises violations to [] when missing', () => {
    const input = base();
    delete input.violations;
    const result = parseAndValidate(input);
    expect(Array.isArray(result.violations)).toBe(true);
  });

  test('preserves an existing violations array', () => {
    const result = parseAndValidate(base({ violations: ['Pre-existing concern'] }));
    expect(result.violations).toContain('Pre-existing concern');
  });
});

// ── 3. Decision: APPROVED ─────────────────────────────────────────────────────

describe('parseAndValidate — APPROVED decision', () => {
  test('approves a clean contract with riskScore 1', () => {
    const result = parseAndValidate(base({ riskScore: 1 }));
    expect(result.decision).toBe('APPROVED');
  });

  test('approves a clean contract with riskScore 4 (upper boundary)', () => {
    const result = parseAndValidate(base({ riskScore: 4 }));
    expect(result.decision).toBe('APPROVED');
  });
});

// ── 4. Decision: REVIEW ───────────────────────────────────────────────────────

describe('parseAndValidate — REVIEW decision', () => {
  test('routes to REVIEW when riskScore is 5 and no violations', () => {
    const result = parseAndValidate(base({ riskScore: 5 }));
    expect(result.decision).toBe('REVIEW');
  });

  test('routes to REVIEW when riskScore is 10 and no rule violations', () => {
    const result = parseAndValidate(base({ riskScore: 10 }));
    expect(result.decision).toBe('REVIEW');
  });
});

// ── 5. Rule 1 — Liability cap ≤ USD 10,000 ───────────────────────────────────

describe('Rule 1: liabilityCapFixedGBP ≤ 10,000 → REJECTED', () => {
  test('rejects when cap is USD 5,000', () => {
    const result = parseAndValidate(base({ liabilityCapFixedGBP: 5000 }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.includes('5,000'))).toBe(true);
  });

  test('rejects when cap is exactly USD 10,000 (boundary: ≤ 10,000)', () => {
    const result = parseAndValidate(base({ liabilityCapFixedGBP: 10000 }));
    expect(result.decision).toBe('REJECTED');
  });

  test('does NOT reject when cap is USD 10,001', () => {
    const result = parseAndValidate(base({ liabilityCapFixedGBP: 10001 }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when liabilityCapFixedGBP is null', () => {
    const result = parseAndValidate(base({ liabilityCapFixedGBP: null }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when liabilityCapFixedGBP is undefined', () => {
    const input = base();
    delete input.liabilityCapFixedGBP;
    const result = parseAndValidate(input);
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 6. Rule 2 — Buyer cannot terminate; supplier can ─────────────────────────

describe('Rule 2: buyer cannot terminate but supplier can → REJECTED', () => {
  test('rejects when buyer cannot terminate and supplier can', () => {
    const result = parseAndValidate(base({
      buyerHasTerminationRight:    false,
      supplierHasTerminationRight: true,
    }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.toLowerCase().includes('terminat'))).toBe(true);
  });

  test('does NOT reject when both parties can terminate', () => {
    const result = parseAndValidate(base({
      buyerHasTerminationRight:    true,
      supplierHasTerminationRight: true,
    }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when buyer cannot terminate and neither can supplier', () => {
    const result = parseAndValidate(base({
      buyerHasTerminationRight:    false,
      supplierHasTerminationRight: false,
    }));
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 7. Rule 3 — Price increase ≥ 20% or unlimited ────────────────────────────

describe('Rule 3: priceIncreasePctCap ≥ 20 → REJECTED', () => {
  test('rejects when price cap is exactly 20% (boundary: ≥ 20)', () => {
    const result = parseAndValidate(base({ priceIncreasePctCap: 20 }));
    expect(result.decision).toBe('REJECTED');
  });

  test('rejects when price cap is 50%', () => {
    const result = parseAndValidate(base({ priceIncreasePctCap: 50 }));
    expect(result.decision).toBe('REJECTED');
  });

  test('rejects when price increases are unlimited (9999)', () => {
    const result = parseAndValidate(base({ priceIncreasePctCap: 9999 }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.toLowerCase().includes('unlimited'))).toBe(true);
  });

  test('does NOT reject when price cap is 19%', () => {
    const result = parseAndValidate(base({ priceIncreasePctCap: 19 }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when priceIncreasePctCap is null (no clause)', () => {
    const result = parseAndValidate(base({ priceIncreasePctCap: null }));
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 8. Rule 4 — Buyer data sold to third parties ─────────────────────────────

describe('Rule 4: buyerDataSoldToThirdParties → REJECTED', () => {
  test('rejects when buyer data is sold to third parties', () => {
    const result = parseAndValidate(base({ buyerDataSoldToThirdParties: true }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.toLowerCase().includes('third part'))).toBe(true);
  });

  test('does NOT reject when buyerDataSoldToThirdParties is false', () => {
    const result = parseAndValidate(base({ buyerDataSoldToThirdParties: false }));
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 9. Rule 5 — Buyer indemnifies supplier negligence ────────────────────────

describe('Rule 5: buyerIndemnifiesSupplierNeg → REJECTED', () => {
  test('rejects when buyer is required to indemnify supplier negligence', () => {
    const result = parseAndValidate(base({ buyerIndemnifiesSupplierNeg: true }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.toLowerCase().includes('indemni'))).toBe(true);
  });

  test('does NOT reject when buyerIndemnifiesSupplierNeg is false', () => {
    const result = parseAndValidate(base({ buyerIndemnifiesSupplierNeg: false }));
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 10. Rule 6 — Auto-renewal notice > 150 days ──────────────────────────────

describe('Rule 6: autoRenewal notice > 150 days → REJECTED', () => {
  test('rejects when auto-renewal is true and notice period is 151 days', () => {
    const result = parseAndValidate(base({
      autoRenewal:           true,
      autoRenewalNoticeDays: 151,
    }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.some(v => v.includes('151'))).toBe(true);
  });

  test('rejects when auto-renewal is true and notice period is 180 days', () => {
    const result = parseAndValidate(base({
      autoRenewal:           true,
      autoRenewalNoticeDays: 180,
    }));
    expect(result.decision).toBe('REJECTED');
  });

  test('does NOT reject when notice period is exactly 150 days (boundary)', () => {
    const result = parseAndValidate(base({
      autoRenewal:           true,
      autoRenewalNoticeDays: 150,
    }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when autoRenewal is false even with long notice period', () => {
    const result = parseAndValidate(base({
      autoRenewal:           false,
      autoRenewalNoticeDays: 365,
    }));
    expect(result.decision).not.toBe('REJECTED');
  });

  test('does NOT reject when autoRenewal is true but noticeDays is null', () => {
    const result = parseAndValidate(base({
      autoRenewal:           true,
      autoRenewalNoticeDays: null,
    }));
    expect(result.decision).not.toBe('REJECTED');
  });
});

// ── 11. Multiple rules firing simultaneously ──────────────────────────────────

describe('Multiple rules firing simultaneously', () => {
  test('all violation messages appear when rules 4 + 5 both fire', () => {
    const result = parseAndValidate(base({
      buyerDataSoldToThirdParties: true,
      buyerIndemnifiesSupplierNeg: true,
    }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.length).toBeGreaterThanOrEqual(2);
  });

  test('pre-existing violations are preserved and new ones appended', () => {
    const result = parseAndValidate(base({
      violations:                 ['Pre-existing concern'],
      buyerIndemnifiesSupplierNeg: true,
    }));
    expect(result.violations).toContain('Pre-existing concern');
    expect(result.violations.length).toBeGreaterThanOrEqual(2);
  });

  test('duplicate violation messages are not added twice', () => {
    // The rule fires and generates a violation. If the same text is already
    // present in violations[], it must not be duplicated.
    const dupViolation = 'Buyer is required to indemnify supplier for supplier\'s own negligence or misconduct';
    const result = parseAndValidate(base({
      buyerIndemnifiesSupplierNeg: true,
      violations: [dupViolation],
    }));
    const count = result.violations.filter(v => v === dupViolation).length;
    expect(count).toBe(1);
  });
});

// ── 12. Contract A scenario (expected: APPROVED) ─────────────────────────────

describe('Demo scenario: Contract A (ClearPath) — expected APPROVED', () => {
  test('produces APPROVED for a clean low-risk contract', () => {
    const result = parseAndValidate(base({
      riskScore:                   2,
      confidence:                  94,
      paymentTermsDays:            30,
      autoRenewal:                 false,
      autoRenewalNoticeDays:       null,
      liabilityCapFixedGBP:        null,
      buyerHasTerminationRight:    true,
      supplierHasTerminationRight: false,
      priceIncreasePctCap:         5,
      buyerDataSoldToThirdParties: false,
      buyerIndemnifiesSupplierNeg: false,
      violations:                  [],
    }));
    expect(result.decision).toBe('APPROVED');
    expect(result.violations).toHaveLength(0);
  });
});

// ── 13. Contract C scenario (expected: REJECTED) ─────────────────────────────

describe('Demo scenario: Contract C (PrimeLink) — expected REJECTED', () => {
  test('produces REJECTED for a contract with multiple critical violations', () => {
    const result = parseAndValidate(base({
      riskScore:                   10,
      liabilityCapFixedGBP:        5000,
      buyerHasTerminationRight:    false,
      supplierHasTerminationRight: true,
      priceIncreasePctCap:         9999,
      buyerDataSoldToThirdParties: true,
      buyerIndemnifiesSupplierNeg: true,
      autoRenewal:                 true,
      autoRenewalNoticeDays:       180,
      violations:                  [],
    }));
    expect(result.decision).toBe('REJECTED');
    expect(result.violations.length).toBeGreaterThanOrEqual(5);
  });
});
