'use strict';

const { authorizeToolCall } = require('../../server/tools/toolAuthorization');

describe('authorizeToolCall', () => {

  // ── Unknown tool ─────────────────────────────────────────────────────────────
  test('rejects an unknown tool name', () => {
    const result = authorizeToolCall('nonexistent_tool', 'supervisor', {});
    expect(result.authorized).toBe(false);
    expect(result.reason).toMatch(/not registered/i);
  });

  // ── Allowed agents ────────────────────────────────────────────────────────────
  test('allows supervisor to call retrieve_company_policy', () => {
    const result = authorizeToolCall('retrieve_company_policy', 'supervisor', {});
    expect(result.authorized).toBe(true);
  });

  test('allows supervisor to call get_vendor_risk_profile', () => {
    const result = authorizeToolCall('get_vendor_risk_profile', 'supervisor', {});
    expect(result.authorized).toBe(true);
  });

  test('allows supervisor to call calculate_financial_exposure', () => {
    const result = authorizeToolCall('calculate_financial_exposure', 'supervisor', {});
    expect(result.authorized).toBe(true);
  });

  test('allows supervisor to call request_human_approval', () => {
    const result = authorizeToolCall('request_human_approval', 'supervisor', {});
    expect(result.authorized).toBe(true);
  });

  test('allows supervisor to call update_review_status with non-terminal status', () => {
    const result = authorizeToolCall('update_review_status', 'supervisor', { status: 'ANALYZING' });
    expect(result.authorized).toBe(true);
  });

  // ── Terminal status protection ────────────────────────────────────────────────
  test('denies non-supervisor agent from setting APPROVED status', () => {
    const result = authorizeToolCall('update_review_status', 'commercial-risk-agent', { status: 'APPROVED' });
    expect(result.authorized).toBe(false);
    // The allowedAgents check fires first — either reason is correct
    expect(result.reason).toBeTruthy();
  });

  test('denies non-supervisor agent from setting REJECTED status', () => {
    const result = authorizeToolCall('update_review_status', 'legal-risk-agent', { status: 'REJECTED' });
    expect(result.authorized).toBe(false);
  });

  test('denies non-supervisor agent from setting APPROVED_WITH_EXCEPTION', () => {
    const result = authorizeToolCall('update_review_status', 'vendor-risk-agent', { status: 'APPROVED_WITH_EXCEPTION' });
    expect(result.authorized).toBe(false);
  });

  test('allows supervisor to set APPROVED status', () => {
    const result = authorizeToolCall('update_review_status', 'supervisor', { status: 'APPROVED' });
    expect(result.authorized).toBe(true);
  });

  // ── request_human_approval guard ─────────────────────────────────────────────
  test('denies non-supervisor from calling request_human_approval', () => {
    const result = authorizeToolCall('request_human_approval', 'commercial-risk-agent', {});
    expect(result.authorized).toBe(false);
    expect(result.reason).toMatch(/supervisor/i);
  });

  test('allows supervisor to call request_human_approval', () => {
    const result = authorizeToolCall('request_human_approval', 'supervisor', {});
    expect(result.authorized).toBe(true);
  });

  // ── Agent allowlist ───────────────────────────────────────────────────────────
  test('denies a completely unknown agent from calling any tool', () => {
    const result = authorizeToolCall('get_contract_sections', 'rogue-agent', {});
    expect(result.authorized).toBe(false);
    expect(result.reason).toMatch(/not permitted/i);
  });

});
