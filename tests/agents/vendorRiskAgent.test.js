'use strict';

jest.mock('../../server/tools/toolExecutor');

const { executeTool }   = require('../../server/tools/toolExecutor');
const { run, AGENT_ID } = require('../../server/agents/vendorRiskAgent');

// ── Helpers ───────────────────────────────────────────────────────────────────
const makeProfile = (overrides = {}) => ({
  found:          true,
  vendorId:       'V-001',
  vendorName:     'TestVendor',
  category:       'TECHNOLOGY',
  riskTier:       'LOW',
  certifications: { soc2TypeII: { expired: false, expiry: '2027-01-01' } },
  securityFindings: { highSeverityCount: 0 },
  incidents:      [],
  financialHealth: 'GOOD',
  riskSummary:    'No significant risk factors.',
  ...overrides,
});

const makeWorkflowState = (overrides = {}) => ({
  reviewId: 'TEST-WS-01',
  status:   'ANALYZING',
  vendor:   'TestVendor',
  ...overrides,
});

// ── Suite ─────────────────────────────────────────────────────────────────────
describe('vendorRiskAgent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ── Routing ────────────────────────────────────────────────────────────────
  describe('tool routing', () => {
    test('routes through executeTool — never calls vendorTools directly', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile() });
      await run(makeWorkflowState());
      expect(executeTool).toHaveBeenCalledTimes(1);
    });

    test('calls executeTool with correct toolName and requestingAgent', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile() });
      await run(makeWorkflowState({ vendor: 'Acme Supplier' }));
      expect(executeTool).toHaveBeenCalledWith(expect.objectContaining({
        toolName:       'get_vendor_risk_profile',
        requestingAgent: AGENT_ID,
        arguments:      expect.objectContaining({ vendorName: 'Acme Supplier' }),
      }));
    });

    test('passes workflowContext to executeTool', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile() });
      const ws = makeWorkflowState({ reviewId: 'WS-TRACE-99' });
      await run(ws);
      expect(executeTool).toHaveBeenCalledWith(expect.objectContaining({
        workflowContext: ws,
      }));
    });

    test('passes toolImplementation function (not null)', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile() });
      await run(makeWorkflowState());
      const call = executeTool.mock.calls[0][0];
      expect(typeof call.toolImplementation).toBe('function');
    });
  });

  // ── Failure handling ───────────────────────────────────────────────────────
  describe('failure handling', () => {
    test('returns failure when vendor name is missing', async () => {
      const result = await run({ reviewId: 'X', status: 'ANALYZING' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/vendor name is missing/i);
      expect(executeTool).not.toHaveBeenCalled();
    });

    test('returns failure when executeTool is denied (authorization or input error)', async () => {
      executeTool.mockResolvedValue({
        success: false,
        error:   { message: 'Agent "vendor-risk-agent" is not authorized', errorCode: 'TOOL_AUTHORIZATION_FAILED' },
      });
      const result = await run(makeWorkflowState());
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Vendor lookup failed/i);
    });

    test('returns failure when executeTool rejects (unexpected error)', async () => {
      executeTool.mockRejectedValue(new Error('network timeout'));
      const result = await run(makeWorkflowState());
      expect(result.success).toBe(false);
    });

    test('result has correct agentId on failure', async () => {
      executeTool.mockResolvedValue({ success: false, error: { message: 'denied' } });
      const result = await run(makeWorkflowState());
      expect(result.agentId).toBe(AGENT_ID);
    });
  });

  // ── Unknown vendor ─────────────────────────────────────────────────────────
  describe('unknown vendor', () => {
    test('returns MANDATORY_REVIEW recommendation', async () => {
      executeTool.mockResolvedValue({
        success: true,
        output:  { found: false, message: 'No record for "Ghost Corp"' },
      });
      const result = await run(makeWorkflowState({ vendor: 'Ghost Corp' }));
      expect(result.success).toBe(true);
      expect(result.findings.recommendation).toBe('MANDATORY_REVIEW');
    });

    test('sets riskTier to UNKNOWN', async () => {
      executeTool.mockResolvedValue({ success: true, output: { found: false, message: 'Not in DB' } });
      const result = await run(makeWorkflowState());
      expect(result.findings.riskTier).toBe('UNKNOWN');
    });

    test('riskScore is 7 for unknown tier', async () => {
      executeTool.mockResolvedValue({ success: true, output: { found: false, message: 'Not in DB' } });
      const result = await run(makeWorkflowState());
      expect(result.findings.riskScore).toBe(7);
    });
  });

  // ── Known vendor — LOW risk ────────────────────────────────────────────────
  describe('known vendor — LOW risk', () => {
    test('returns APPROVE for low-risk vendor', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile({ riskTier: 'LOW' }) });
      const result = await run(makeWorkflowState());
      expect(result.success).toBe(true);
      expect(result.findings.recommendation).toBe('APPROVE');
    });

    test('riskScore is 2 baseline for LOW tier', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile({ riskTier: 'LOW' }) });
      const result = await run(makeWorkflowState());
      expect(result.findings.riskScore).toBe(2);
    });

    test('includes vendorId in findings', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile({ vendorId: 'V-ABC-123' }) });
      const result = await run(makeWorkflowState());
      expect(result.findings.vendorId).toBe('V-ABC-123');
    });
  });

  // ── Known vendor — HIGH risk ────────────────────────────────────────────────
  describe('known vendor — HIGH risk', () => {
    test('returns REJECT for HIGH-tier vendor (score >= 8)', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile({ riskTier: 'HIGH' }) });
      const result = await run(makeWorkflowState());
      expect(result.findings.recommendation).toBe('REJECT');
    });

    test('riskScore is at least 8 for HIGH tier', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile({ riskTier: 'HIGH' }) });
      const result = await run(makeWorkflowState());
      expect(result.findings.riskScore).toBeGreaterThanOrEqual(8);
    });
  });

  // ── Risk score modifiers ───────────────────────────────────────────────────
  describe('risk score modifiers', () => {
    test('expired SOC2 cert adds +2 to score', async () => {
      const baseline = makeProfile({ riskTier: 'LOW' });
      executeTool.mockResolvedValue({ success: true, output: baseline });
      const r1 = await run(makeWorkflowState());
      const baseScore = r1.findings.riskScore;

      const expired = makeProfile({ riskTier: 'LOW', certifications: { soc2TypeII: { expired: true, expiry: '2020-01-01' } } });
      executeTool.mockResolvedValue({ success: true, output: expired });
      const r2 = await run(makeWorkflowState());
      expect(r2.findings.riskScore).toBe(baseScore + 2);
    });

    test('active data breach adds +2 to score', async () => {
      const baseline = makeProfile({ riskTier: 'LOW' });
      executeTool.mockResolvedValue({ success: true, output: baseline });
      const r1 = await run(makeWorkflowState());
      const baseScore = r1.findings.riskScore;

      const withBreach = makeProfile({ riskTier: 'LOW', incidents: [{ type: 'DATA_BREACH', date: '2024-01-01', severity: 'HIGH', description: 'Breach', resolution: 'Resolved' }] });
      executeTool.mockResolvedValue({ success: true, output: withBreach });
      const r2 = await run(makeWorkflowState());
      expect(r2.findings.riskScore).toBe(baseScore + 2);
    });

    test('score is capped at 10', async () => {
      const worst = makeProfile({
        riskTier:    'HIGH',
        certifications: { soc2TypeII: { expired: true, expiry: '2020-01-01' } },
        securityFindings: { highSeverityCount: 3 },
        incidents:   [{ type: 'DATA_BREACH', date: '2024-01-01', severity: 'HIGH', description: 'Breach', resolution: 'Ongoing' }],
        financialHealth: 'WATCH',
      });
      executeTool.mockResolvedValue({ success: true, output: worst });
      const result = await run(makeWorkflowState());
      expect(result.findings.riskScore).toBeLessThanOrEqual(10);
    });
  });

  // ── Output structure ───────────────────────────────────────────────────────
  describe('output structure', () => {
    test('success result has required fields', async () => {
      executeTool.mockResolvedValue({ success: true, output: makeProfile() });
      const result = await run(makeWorkflowState());
      expect(result).toMatchObject({
        agentId:     AGENT_ID,
        success:     true,
        completedAt: expect.any(String),
        findings:    expect.objectContaining({
          riskScore:      expect.any(Number),
          recommendation: expect.any(String),
          summary:        expect.any(String),
          findings:       expect.any(Array),
        }),
      });
    });

    test('failure result has agentId, success=false, error string', async () => {
      executeTool.mockResolvedValue({ success: false, error: { message: 'denied' } });
      const result = await run(makeWorkflowState());
      expect(result).toMatchObject({
        agentId:  AGENT_ID,
        success:  false,
        error:    expect.any(String),
        findings: null,
      });
    });
  });
});
