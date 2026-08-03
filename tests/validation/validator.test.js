'use strict';

const { validate, validationErrorResponse, SCHEMAS } = require('../../server/validation/validator');

// ─────────────────────────────────────────────────────────────────────────────
// 1. Schema compilation
// ─────────────────────────────────────────────────────────────────────────────

describe('validator — schema library', () => {
  test('all schemas are accessible', () => {
    expect(Object.keys(SCHEMAS).length).toBeGreaterThan(5);
  });

  test('returns unknown schema error for invalid schema name', () => {
    const result = validate('nonexistentSchema', {});
    expect(result.valid).toBe(false);
    expect(result.errors[0].field).toBe('_schema');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. startReviewBody schema
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — startReviewBody', () => {
  const valid = {
    contractText: 'A'.repeat(100),
    contractId:   'CTR-001',
    vendor:       'Acme Vendor',
    contractValue: 100_000,
  };

  test('accepts valid start review body', () => {
    expect(validate('startReviewBody', valid).valid).toBe(true);
  });

  test('rejects missing contractText', () => {
    const r = validate('startReviewBody', { ...valid, contractText: undefined });
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.field === 'contractText' || e.issue.includes('contractText'))).toBe(true);
  });

  test('rejects contractText below minimum length', () => {
    const r = validate('startReviewBody', { ...valid, contractText: 'short' });
    expect(r.valid).toBe(false);
  });

  test('rejects contractText exceeding maximum length', () => {
    const r = validate('startReviewBody', { ...valid, contractText: 'x'.repeat(200_001) });
    expect(r.valid).toBe(false);
  });

  test('rejects contractId with invalid characters', () => {
    const r = validate('startReviewBody', { ...valid, contractId: 'CTR 001!@#' });
    expect(r.valid).toBe(false);
  });

  test('rejects negative contractValue', () => {
    const r = validate('startReviewBody', { ...valid, contractValue: -1 });
    expect(r.valid).toBe(false);
  });

  test('rejects invalid submittedByRole', () => {
    const r = validate('startReviewBody', { ...valid, submittedByRole: 'janitor' });
    expect(r.valid).toBe(false);
  });

  test('accepts contract without optional fields', () => {
    const r = validate('startReviewBody', { contractText: 'A'.repeat(100), contractId: 'CTR-001', vendor: 'V' });
    expect(r.valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. reviewDecisionBody schema
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — reviewDecisionBody', () => {
  const valid = {
    decision:     'APPROVED',
    reviewerId:   'reviewer-123',
    reviewerRole: 'legal',
  };

  test('accepts valid decision body', () => {
    expect(validate('reviewDecisionBody', valid).valid).toBe(true);
  });

  test('rejects invalid decision value', () => {
    const r = validate('reviewDecisionBody', { ...valid, decision: 'MAYBE' });
    expect(r.valid).toBe(false);
  });

  test('rejects missing reviewerId', () => {
    const r = validate('reviewDecisionBody', { ...valid, reviewerId: undefined });
    expect(r.valid).toBe(false);
  });

  test('rejects unknown reviewerRole', () => {
    const r = validate('reviewDecisionBody', { ...valid, reviewerRole: 'janitor' });
    expect(r.valid).toBe(false);
  });

  test('rejects reason exceeding max length', () => {
    const r = validate('reviewDecisionBody', { ...valid, reason: 'x'.repeat(5001) });
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. supervisorAction schema
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — supervisorAction', () => {
  test('accepts valid DELEGATE_TO_AGENT action', () => {
    const r = validate('supervisorAction', {
      action:      'DELEGATE_TO_AGENT',
      targetAgent: 'document-intelligence-agent',
      reason:      'Document agent has not run yet',
    });
    expect(r.valid).toBe(true);
  });

  test('rejects unknown action type', () => {
    const r = validate('supervisorAction', { action: 'INVENT_CONTRACT', reason: 'test' });
    expect(r.valid).toBe(false);
    expect(r.errors.some(e => e.issue.includes('one of'))).toBe(true);
  });

  test('rejects missing reason', () => {
    const r = validate('supervisorAction', { action: 'COMPLETE_REVIEW' });
    expect(r.valid).toBe(false);
  });

  test('rejects empty reason string', () => {
    const r = validate('supervisorAction', { action: 'COMPLETE_REVIEW', reason: '' });
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. riskAgentOutput schema
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — riskAgentOutput', () => {
  const valid = {
    riskScore:      5,
    confidence:     80,
    recommendation: 'APPROVE',
    findings:       [],
    violations:     [],
    summary:        'Low risk.',
  };

  test('accepts valid risk agent output', () => {
    expect(validate('riskAgentOutput', valid).valid).toBe(true);
  });

  test('rejects riskScore above 10', () => {
    const r = validate('riskAgentOutput', { ...valid, riskScore: 11 });
    expect(r.valid).toBe(false);
  });

  test('rejects riskScore below 1', () => {
    const r = validate('riskAgentOutput', { ...valid, riskScore: 0 });
    expect(r.valid).toBe(false);
  });

  test('rejects invalid recommendation enum', () => {
    const r = validate('riskAgentOutput', { ...valid, recommendation: 'APPROVE_IMMEDIATELY' });
    expect(r.valid).toBe(false);
  });

  test('rejects confidence above 100', () => {
    const r = validate('riskAgentOutput', { ...valid, confidence: 101 });
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. workflowState schema
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — workflowState', () => {
  const valid = {
    reviewId:    'RVW-ABC123',
    contractId:  'CTR-001',
    status:      'ANALYZING',
    createdAt:   new Date().toISOString(),
  };

  test('accepts valid workflow state', () => {
    expect(validate('workflowState', valid).valid).toBe(true);
  });

  test('rejects invalid status', () => {
    const r = validate('workflowState', { ...valid, status: 'IN_PROGRESS' });
    expect(r.valid).toBe(false);
  });

  test('rejects negative contractValue', () => {
    const r = validate('workflowState', { ...valid, contractValue: -100 });
    expect(r.valid).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. Tool input schemas
// ─────────────────────────────────────────────────────────────────────────────

describe('validate — tool input schemas', () => {
  test('retrieve_company_policy: rejects missing query', () => {
    const r = validate('toolInput_retrieve_company_policy', { topK: 3 });
    expect(r.valid).toBe(false);
  });

  test('retrieve_company_policy: rejects invalid category enum', () => {
    const r = validate('toolInput_retrieve_company_policy', { query: 'test', category: 'unknown-category' });
    expect(r.valid).toBe(false);
  });

  test('retrieve_company_policy: accepts valid input', () => {
    const r = validate('toolInput_retrieve_company_policy', { query: 'liability policy', category: 'liability', topK: 3 });
    expect(r.valid).toBe(true);
  });

  test('get_vendor_risk_profile: rejects missing vendorName', () => {
    const r = validate('toolInput_get_vendor_risk_profile', {});
    expect(r.valid).toBe(false);
  });

  test('get_vendor_risk_profile: accepts valid input', () => {
    const r = validate('toolInput_get_vendor_risk_profile', { vendorName: 'Acme Corp' });
    expect(r.valid).toBe(true);
  });

  test('request_human_approval: rejects missing escalationLevel', () => {
    const r = validate('toolInput_request_human_approval', { reason: 'Critical finding' });
    expect(r.valid).toBe(false);
  });

  test('request_human_approval: rejects invalid escalationLevel', () => {
    const r = validate('toolInput_request_human_approval', { reason: 'test', escalationLevel: 'LOW' });
    expect(r.valid).toBe(false);
  });

  test('request_human_approval: accepts valid input', () => {
    const r = validate('toolInput_request_human_approval', { reason: 'Critical liability finding', escalationLevel: 'CRITICAL' });
    expect(r.valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. Error response format
// ─────────────────────────────────────────────────────────────────────────────

describe('validationErrorResponse', () => {
  test('returns normalized error response', () => {
    const errors = [{ field: 'contractText', issue: 'Required field is missing' }];
    const response = validationErrorResponse('startReviewBody', errors, 'trace-123');
    expect(response.errorCode).toBe('VALIDATION_FAILED');
    expect(response.message).toContain('startReviewBody');
    expect(response.details).toEqual(errors);
    expect(response.traceId).toBe('trace-123');
  });

  test('omits traceId when not provided', () => {
    const response = validationErrorResponse('testSchema', []);
    expect(response.traceId).toBeUndefined();
  });
});
