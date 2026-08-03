'use strict';

const { executeTool, validateInputStructure, sanitizeOutput, ERROR_CATEGORIES } = require('../../server/tools/toolExecutor');

// ── Helpers ───────────────────────────────────────────────────────────────────

function mockWorkflowState(overrides = {}) {
  return {
    reviewId: 'RVW-TEST',
    status:   'ANALYZING',
    vendor:   'Test Vendor',
    ...overrides,
  };
}

// Minimal valid tool implementation
const successImpl = async (args) => ({ result: 'ok', receivedArgs: args });
const failImpl    = async () => { throw new Error('Tool threw intentionally'); };

// ─────────────────────────────────────────────────────────────────────────────
// 1. validateInputStructure
// ─────────────────────────────────────────────────────────────────────────────

describe('validateInputStructure', () => {
  const schema = {
    properties: {
      query:    { type: 'string', maxLength: 100 },
      topK:     { type: 'integer', minimum: 1, maximum: 10 },
      category: { type: 'string', enum: ['legal', 'commercial'] },
    },
    required: ['query'],
  };

  test('passes with valid inputs', () => {
    const errors = validateInputStructure('test_tool', { query: 'hello' }, schema);
    expect(errors).toHaveLength(0);
  });

  test('fails when required field is missing', () => {
    const errors = validateInputStructure('test_tool', {}, schema);
    expect(errors.some(e => e.includes('query'))).toBe(true);
  });

  test('fails when string field receives number', () => {
    const errors = validateInputStructure('test_tool', { query: 42 }, schema);
    expect(errors.some(e => e.includes('string'))).toBe(true);
  });

  test('fails when integer is out of range (below minimum)', () => {
    const errors = validateInputStructure('test_tool', { query: 'x', topK: 0 }, schema);
    expect(errors.some(e => e.includes('topK'))).toBe(true);
  });

  test('fails when enum value is invalid', () => {
    const errors = validateInputStructure('test_tool', { query: 'x', category: 'invalid' }, schema);
    expect(errors.some(e => e.includes('category'))).toBe(true);
  });

  test('fails when string exceeds maxLength', () => {
    const errors = validateInputStructure('test_tool', { query: 'x'.repeat(101) }, schema);
    expect(errors.some(e => e.includes('query'))).toBe(true);
  });

  test('passes with all optional fields absent', () => {
    const errors = validateInputStructure('test_tool', { query: 'hello' }, schema);
    expect(errors).toHaveLength(0);
  });

  test('fails when args is null', () => {
    const errors = validateInputStructure('test_tool', null, schema);
    expect(errors.length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. sanitizeOutput
// ─────────────────────────────────────────────────────────────────────────────

describe('sanitizeOutput', () => {
  test('redacts apiKey field', () => {
    const output = { result: 'ok', apiKey: 'sk-1234' };
    const sanitized = sanitizeOutput(output);
    expect(sanitized.apiKey).toBe('[REDACTED]');
    expect(sanitized.result).toBe('ok');
  });

  test('redacts nested secret fields', () => {
    const output = { data: { secret: 'my-secret', visible: 'yes' } };
    const sanitized = sanitizeOutput(output);
    expect(sanitized.data.secret).toBe('[REDACTED]');
    expect(sanitized.data.visible).toBe('yes');
  });

  test('handles null output safely', () => {
    expect(sanitizeOutput(null)).toBeNull();
  });

  test('handles arrays without throwing', () => {
    const output = [{ token: 'abc' }, { value: 1 }];
    const sanitized = sanitizeOutput(output);
    expect(sanitized[0].token).toBe('[REDACTED]');
    expect(sanitized[1].value).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. executeTool — authorization checks
// ─────────────────────────────────────────────────────────────────────────────

describe('executeTool — tool not found', () => {
  test('returns error when tool is not registered', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'nonexistent_tool',
      arguments:         {},
      workflowContext:   mockWorkflowState(),
      toolImplementation: successImpl,
    });
    expect(result.success).toBe(false);
    expect(result.error.errorCode).toBe(ERROR_CATEGORIES.TOOL_NOT_FOUND);
  });
});

describe('executeTool — authorization', () => {
  test('rejects call from unauthorized agent', async () => {
    const result = await executeTool({
      requestingAgent:   'vendor-risk-agent',   // not in allowedAgents for request_human_approval
      toolName:          'request_human_approval',
      arguments:         { reason: 'test', escalationLevel: 'STANDARD' },
      workflowContext:   mockWorkflowState(),
      toolImplementation: successImpl,
    });
    expect(result.success).toBe(false);
    expect(result.error.errorCode).toBe(ERROR_CATEGORIES.TOOL_AUTHORIZATION_FAILED);
  });

  test('allows authorized agent to call tool', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'get_contract_sections',
      arguments:         {},
      workflowContext:   mockWorkflowState(),
      toolImplementation: successImpl,
    });
    // May fail for input validation or succeed — authorization should not be the blocker
    expect(result.error?.errorCode).not.toBe(ERROR_CATEGORIES.TOOL_AUTHORIZATION_FAILED);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. executeTool — terminal workflow state
// ─────────────────────────────────────────────────────────────────────────────

describe('executeTool — terminal state guard', () => {
  test('rejects tool call when workflow is in terminal APPROVED state', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'get_contract_sections',
      arguments:         {},
      workflowContext:   mockWorkflowState({ status: 'APPROVED' }),
      toolImplementation: successImpl,
    });
    expect(result.success).toBe(false);
    expect(result.error.errorCode).toBe(ERROR_CATEGORIES.WORKFLOW_TERMINAL);
  });

  test('rejects tool call when workflow is FAILED', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'get_contract_sections',
      arguments:         {},
      workflowContext:   mockWorkflowState({ status: 'FAILED' }),
      toolImplementation: successImpl,
    });
    expect(result.success).toBe(false);
    expect(result.error.errorCode).toBe(ERROR_CATEGORIES.WORKFLOW_TERMINAL);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. executeTool — execution error handling
// ─────────────────────────────────────────────────────────────────────────────

describe('executeTool — execution error handling', () => {
  test('captures tool implementation errors', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'get_vendor_risk_profile',
      arguments:         { vendorName: 'Test Vendor' },
      workflowContext:   mockWorkflowState(),
      toolImplementation: failImpl,
    });
    expect(result.success).toBe(false);
    expect(result.error.errorCode).toBe(ERROR_CATEGORIES.TOOL_EXECUTION_ERROR);
  });

  test('successful execution returns output', async () => {
    const result = await executeTool({
      requestingAgent:   'supervisor',
      toolName:          'get_vendor_risk_profile',
      arguments:         { vendorName: 'Test Vendor' },
      workflowContext:   mockWorkflowState(),
      toolImplementation: successImpl,
    });
    expect(result.success).toBe(true);
    expect(result.output).toBeDefined();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. ERROR_CATEGORIES completeness
// ─────────────────────────────────────────────────────────────────────────────

describe('ERROR_CATEGORIES', () => {
  test('has all required error types', () => {
    expect(ERROR_CATEGORIES.TOOL_NOT_FOUND).toBeDefined();
    expect(ERROR_CATEGORIES.TOOL_AUTHORIZATION_FAILED).toBeDefined();
    expect(ERROR_CATEGORIES.TOOL_INPUT_INVALID).toBeDefined();
    expect(ERROR_CATEGORIES.TOOL_TIMEOUT).toBeDefined();
    expect(ERROR_CATEGORIES.TOOL_EXECUTION_ERROR).toBeDefined();
    expect(ERROR_CATEGORIES.TOOL_OUTPUT_INVALID).toBeDefined();
    expect(ERROR_CATEGORIES.WORKFLOW_TERMINAL).toBeDefined();
  });
});
