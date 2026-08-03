'use strict';

const {
  validateDecision,
  VALID_DECISIONS,
  ROLE_PERMISSIONS,
} = require('../../server/services/humanReviewService');
const { WORKFLOW_STATUSES } = require('../../server/schemas/workflowSchemas');

// ── Helper: build a minimal workflow state ────────────────────────────────────

function baseWorkflow(overrides = {}) {
  return {
    reviewId:           'RVW-TEST',
    contractId:         'CTR-001',
    vendor:             'Test Vendor',
    status:             WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
    aiRecommendation:   { recommendation: 'MANDATORY_REVIEW' },
    policyEngineResults: null,
    humanDecision:      null,
    auditTrail:         [],
    ...overrides,
  };
}

function basePayload(overrides = {}) {
  return {
    decision:     'APPROVED',
    reviewerId:   'reviewer-123',
    reviewerRole: 'legal',
    reason:       null,
    exceptionId:  null,
    ...overrides,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. validateDecision — basic field checks
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — required fields', () => {
  test('returns valid for a minimal correct APPROVED payload', () => {
    const r = validateDecision(basePayload(), baseWorkflow());
    expect(r.valid).toBe(true);
    expect(r.errors).toHaveLength(0);
  });

  test('rejects missing decision', () => {
    const r = validateDecision(basePayload({ decision: undefined }), baseWorkflow());
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('decision'))).toBe(true);
  });

  test('rejects invalid decision value', () => {
    const r = validateDecision(basePayload({ decision: 'MAYBE' }), baseWorkflow());
    expect(r.valid).toBe(false);
  });

  test('rejects missing reviewerId', () => {
    const r = validateDecision(basePayload({ reviewerId: '' }), baseWorkflow());
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('reviewerId'))).toBe(true);
  });

  test('rejects unknown reviewerRole', () => {
    const r = validateDecision(basePayload({ reviewerRole: 'janitor' }), baseWorkflow());
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. validateDecision — role authorization
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — role authorization', () => {
  test('legal role can APPROVE', () => {
    const r = validateDecision(basePayload({ reviewerRole: 'legal', decision: 'APPROVED' }), baseWorkflow());
    expect(r.valid).toBe(true);
  });

  test('procurement role can APPROVE', () => {
    const r = validateDecision(basePayload({ reviewerRole: 'procurement', decision: 'APPROVED' }), baseWorkflow());
    expect(r.valid).toBe(true);
  });

  test('VALID_DECISIONS contains expected values', () => {
    expect(VALID_DECISIONS.has('APPROVED')).toBe(true);
    expect(VALID_DECISIONS.has('REJECTED')).toBe(true);
    expect(VALID_DECISIONS.has('APPROVED_WITH_EXCEPTION')).toBe(true);
    expect(VALID_DECISIONS.has('NEEDS_MORE_INFORMATION')).toBe(true);
    expect(VALID_DECISIONS.has('NEEDS_MORE_ANALYSIS')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. validateDecision — mandatory legal reviewer
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — mandatory legal review policy', () => {
  test('rejects non-legal approver when MANDATORY_LEGAL_REVIEW policy fired', () => {
    const ws = baseWorkflow({
      policyEngineResults: { requiresLegalReviewer: true, overallDecision: 'MANDATORY_LEGAL_REVIEW' },
    });
    const r = validateDecision(basePayload({ reviewerRole: 'procurement' }), ws);
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('legal'))).toBe(true);
  });

  test('allows legal reviewer when MANDATORY_LEGAL_REVIEW policy fired', () => {
    const ws = baseWorkflow({
      policyEngineResults: { requiresLegalReviewer: true, overallDecision: 'MANDATORY_LEGAL_REVIEW' },
    });
    const r = validateDecision(basePayload({ reviewerRole: 'legal' }), ws);
    expect(r.valid).toBe(true);
  });

  test('allows cfo reviewer when MANDATORY_LEGAL_REVIEW policy fired', () => {
    const ws = baseWorkflow({
      policyEngineResults: { requiresLegalReviewer: true, overallDecision: 'MANDATORY_LEGAL_REVIEW' },
    });
    const r = validateDecision(basePayload({ reviewerRole: 'cfo' }), ws);
    expect(r.valid).toBe(true);
  });

  test('allows any role when no mandatory policy rule fired', () => {
    const ws = baseWorkflow({ policyEngineResults: { requiresLegalReviewer: false } });
    const r = validateDecision(basePayload({ reviewerRole: 'compliance' }), ws);
    expect(r.valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. validateDecision — override reason requirement
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — reason requirement', () => {
  test('REJECTED requires a reason', () => {
    const r = validateDecision(basePayload({ decision: 'REJECTED', reason: null }), baseWorkflow());
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('reason'))).toBe(true);
  });

  test('REJECTED with short reason is rejected', () => {
    const r = validateDecision(basePayload({ decision: 'REJECTED', reason: 'hi' }), baseWorkflow());
    expect(r.valid).toBe(false);
  });

  test('REJECTED with sufficient reason is valid', () => {
    const r = validateDecision(
      basePayload({ decision: 'REJECTED', reason: 'Contract terms are unacceptable per legal policy.' }),
      baseWorkflow()
    );
    expect(r.valid).toBe(true);
  });

  test('APPROVED does not require a reason', () => {
    const r = validateDecision(basePayload({ decision: 'APPROVED', reason: null }), baseWorkflow());
    expect(r.valid).toBe(true);
  });

  test('NEEDS_MORE_INFORMATION requires a reason', () => {
    const r = validateDecision(
      basePayload({ decision: 'NEEDS_MORE_INFORMATION', reason: null }),
      baseWorkflow()
    );
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. validateDecision — exception ID requirement
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — exception ID requirement', () => {
  test('APPROVED_WITH_EXCEPTION requires exceptionId', () => {
    const r = validateDecision(
      basePayload({
        decision:    'APPROVED_WITH_EXCEPTION',
        reason:      'Approved subject to revised liability language.',
        exceptionId: null,
      }),
      baseWorkflow()
    );
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('exceptionId'))).toBe(true);
  });

  test('APPROVED_WITH_EXCEPTION with valid exceptionId is valid', () => {
    const r = validateDecision(
      basePayload({
        decision:    'APPROVED_WITH_EXCEPTION',
        reason:      'Approved subject to revised liability language.',
        exceptionId: 'EXC-2026-014',
      }),
      baseWorkflow()
    );
    expect(r.valid).toBe(true);
  });

  test('APPROVED_WITH_EXCEPTION with invalid exceptionId format is rejected', () => {
    const r = validateDecision(
      basePayload({
        decision:    'APPROVED_WITH_EXCEPTION',
        reason:      'Approved with conditions.',
        exceptionId: 'x',  // too short
      }),
      baseWorkflow()
    );
    expect(r.valid).toBe(false);
  });

  test('APPROVED does not require exceptionId', () => {
    const r = validateDecision(basePayload({ decision: 'APPROVED' }), baseWorkflow());
    expect(r.valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. validateDecision — workflow status check
// ─────────────────────────────────────────────────────────────────────────────

describe('validateDecision — workflow status gate', () => {
  test('rejects decision when workflow is already APPROVED', () => {
    const ws = baseWorkflow({ status: WORKFLOW_STATUSES.APPROVED });
    const r  = validateDecision(basePayload(), ws);
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.includes('APPROVED'))).toBe(true);
  });

  test('rejects decision when workflow is FAILED', () => {
    const ws = baseWorkflow({ status: WORKFLOW_STATUSES.FAILED });
    const r  = validateDecision(basePayload(), ws);
    expect(r.valid).toBe(false);
  });

  test('accepts decision when workflow is WAITING_FOR_HUMAN_REVIEW', () => {
    const ws = baseWorkflow({ status: WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW });
    const r  = validateDecision(basePayload(), ws);
    expect(r.valid).toBe(true);
  });

  test('accepts decision when workflow is WAITING_FOR_INFORMATION', () => {
    const ws = baseWorkflow({ status: WORKFLOW_STATUSES.WAITING_FOR_INFORMATION });
    const r  = validateDecision(basePayload(), ws);
    expect(r.valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. ROLE_PERMISSIONS structure
// ─────────────────────────────────────────────────────────────────────────────

describe('ROLE_PERMISSIONS', () => {
  test('legal role has all decision types', () => {
    expect(ROLE_PERMISSIONS.legal.has('APPROVED')).toBe(true);
    expect(ROLE_PERMISSIONS.legal.has('REJECTED')).toBe(true);
    expect(ROLE_PERMISSIONS.legal.has('APPROVED_WITH_EXCEPTION')).toBe(true);
  });

  test('cfo role can approve but permissions are more restricted', () => {
    expect(ROLE_PERMISSIONS.cfo.has('APPROVED')).toBe(true);
    expect(ROLE_PERMISSIONS.cfo.has('REJECTED')).toBe(true);
  });
});
