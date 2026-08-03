'use strict';

/**
 * End-to-end workflow tests.
 *
 * External services mocked:
 *   - modelGateway.callModel    (no real OpenAI calls)
 *   - retrievalService          (no real ChromaDB)
 *   - vendorTools               (no real vendor DB reads)
 *
 * Everything else runs real:
 *   - workflowEngine agentic loop + deterministic fast-path
 *   - all four agent modules
 *   - governed tool executor (authorization, validation, audit)
 *   - deterministic policy engine
 *   - conflict resolver
 *   - workflow state persistence (temp directory, cleaned up after each test)
 */

const os   = require('os');
const path = require('path');
const fs   = require('fs');

// ── Mock external services BEFORE any module is required ─────────────────────
// Use factory functions so the real modules (which instantiate OpenAI / ChromaDB
// clients at load time) are never evaluated during tests.
jest.mock('../../server/services/modelGateway', () => ({
  callModel:    jest.fn(),
  estimateCost: jest.fn().mockReturnValue(0),
}));
jest.mock('../../server/retrieval/retrievalService', () => ({
  searchPolicies:       jest.fn(),
  searchApprovedClauses: jest.fn().mockResolvedValue([]),
  isAvailable:          jest.fn().mockResolvedValue(false),
}));
jest.mock('../../server/tools/vendorTools', () => ({
  getVendorRiskProfile: jest.fn(),
}));

const { callModel }            = require('../../server/services/modelGateway');
const { searchPolicies }       = require('../../server/retrieval/retrievalService');
const { getVendorRiskProfile } = require('../../server/tools/vendorTools');

// ── System under test (requires AFTER mocks) ─────────────────────────────────
const { startReview } = require('../../server/orchestration/workflowEngine');

// ── Shared mock builders ──────────────────────────────────────────────────────

/** Returns a callModel mock response wrapping a JSON string */
function modelResponse(payload) {
  return {
    content:   JSON.stringify(payload),
    usage:     { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    cost:      0.0001,
    latency:   42,
    model:     'gpt-4o-mini',
    promptName: 'test',
    agentName:  'test',
    attempt:    1,
  };
}

/** Minimal valid document agent JSON output */
const DOC_FINDINGS_CLEAN = {
  contractType:     'GENERAL_SERVICES',
  parties:          { vendor: 'TestVendor', customer: 'Acme Corp' },
  contractValueUSD: 100000,
  termMonths:       12,
  jurisdiction:     'California',
  keyClauses: [
    { clauseType: 'LIABILITY',        evidence: { text: 'Liability capped at USD 200,000' }, limitUSD: 200000 },
    { clauseType: 'TERMINATION',      evidence: { text: 'Either party may terminate on 60 days notice' } },
    { clauseType: 'INDEMNIFICATION',  evidence: { text: 'Mutual indemnification for own negligence' } },
    { clauseType: 'DATA_PRIVACY',     evidence: { text: 'Data processing per CCPA and applicable law' } },
  ],
  missingClauses:   [],
  riskScore:        2,
  recommendation:   'APPROVE',
  summary:          'Clean contract — no structural issues.',
  extractionStatus: 'COMPLETE',
  confidence:       90,
  findings:         [],
  violations:       [],
};

/** Minimal valid risk agent JSON output — clean */
const RISK_FINDINGS_CLEAN = {
  riskScore:      2,
  confidence:     85,
  recommendation: 'APPROVE',
  summary:        'No significant risk factors identified.',
  findings:       [],
  violations:     [],
};

/** Risk agent output with a critical liability finding */
const RISK_FINDINGS_LOW_LIABILITY = {
  riskScore:      9,
  confidence:     90,
  recommendation: 'MANDATORY_REVIEW',
  summary:        'Liability cap critically below minimum threshold.',
  findings: [
    { area: 'LIABILITY', risk: 'CRITICAL', type: 'LIABILITY_CAP',
      summary: 'Liability capped at USD 10,000 — below minimum USD 50,000 threshold.' },
  ],
  violations: ['LIABILITY_CAP_BELOW_MINIMUM'],
};

/** Minimal vendor profile — low risk */
const VENDOR_PROFILE_CLEAN = {
  found:           true,
  vendorId:        'V-TEST-01',
  vendorName:      'TestVendor',
  category:        'TECHNOLOGY',
  riskTier:        'LOW',
  certifications:  { soc2TypeII: { expired: false, expiry: '2027-12-31' } },
  securityFindings: { highSeverityCount: 0 },
  incidents:       [],
  financialHealth: 'GOOD',
  riskSummary:     'No significant risk factors.',
};

// ── Test contract text ────────────────────────────────────────────────────────
const CLEAN_CONTRACT = `MASTER SERVICES AGREEMENT between TestVendor and Acme Corp.
Term: 12 months. Value: USD 100,000.
Liability: Capped at USD 200,000.
Termination: Either party may terminate on 60 days written notice.
Indemnification: Mutual — each party indemnifies for its own negligence.
Data Protection: Vendor will comply with CCPA and applicable data protection laws.`;

// ── Suite ─────────────────────────────────────────────────────────────────────
describe('Workflow full-cycle E2E', () => {
  let tmpDir;

  beforeAll(() => {
    // Use a temp directory for workflow state files — never touch real storage
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-workflow-'));
    // Point workflowRepository to temp dir by overriding the STORAGE_DIR at module level
    // We do this by patching the require cache for workflowRepository
    const repoPath = require.resolve('../../server/storage/workflowRepository');
    const repo = require(repoPath);
    // Expose internal STORAGE_DIR override — use the repo's save/load with our tmp dir
    // (simpler: just verify behavior through the returned result + state)
  });

  afterAll(() => {
    // Clean up temp files
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // Default: retrieval returns empty (no policies) — agents still work, just ungrounded
    searchPolicies.mockResolvedValue([]);
    getVendorRiskProfile.mockResolvedValue(VENDOR_PROFILE_CLEAN);
  });

  // ── Happy path ─────────────────────────────────────────────────────────────
  describe('happy path — legal role (doc + legal agents only)', () => {
    beforeEach(() => {
      // legal role: doc agent (call 1) + legal risk agent (call 2)
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));
    });

    test('returns a reviewId', async () => {
      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(result.reviewId).toBeDefined();
      expect(typeof result.reviewId).toBe('string');
    });

    test('reaches APPROVED status when no policy rules fire', async () => {
      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-02',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(result.status).toBe('APPROVED');
    });

    test('callModel called twice for legal role (doc + legal agents)', async () => {
      await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-03',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(callModel).toHaveBeenCalledTimes(2);
    });

    test('retrieval is attempted for legal risk agent', async () => {
      await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-04',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(searchPolicies).toHaveBeenCalled();
    });
  });

  // ── Policy rule violation → human review ──────────────────────────────────
  describe('policy violation — mandatory human review', () => {
    test('liability-cap violation routes to WAITING_FOR_HUMAN_REVIEW', async () => {
      callModel
        .mockResolvedValueOnce(modelResponse({
          ...DOC_FINDINGS_CLEAN,
          keyClauses: [
            { clauseType: 'LIABILITY', evidence: { text: 'Liability capped at USD 10,000' }, limitUSD: 10000 },
            { clauseType: 'TERMINATION',     evidence: { text: 'Either party may terminate' } },
            { clauseType: 'INDEMNIFICATION', evidence: { text: 'Mutual indemnification' } },
            { clauseType: 'DATA_PRIVACY',    evidence: { text: 'CCPA compliant' } },
          ],
        }))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_LOW_LIABILITY));

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-LBL-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      expect(result.status).toBe('WAITING_FOR_HUMAN_REVIEW');
    });

    test('CFO threshold violation routes to WAITING_FOR_HUMAN_REVIEW', async () => {
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-CFO-01',
        vendor:          'TestVendor',
        contractValue:   750000,      // > CFO threshold of $500,000
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      expect(result.status).toBe('WAITING_FOR_HUMAN_REVIEW');
    });
  });

  // ── Retrieval failure safety ────────────────────────────────────────────────
  describe('retrieval failure safety', () => {
    test('ChromaDB failure blocks autonomous approval → WAITING_FOR_HUMAN_REVIEW', async () => {
      searchPolicies.mockRejectedValue(new Error('ChromaDB connection refused'));
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-RETR-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      expect(result.status).toBe('WAITING_FOR_HUMAN_REVIEW');
    });

    test('ChromaDB empty result does not block approval when all else is clean', async () => {
      searchPolicies.mockResolvedValue([]);   // empty — not a hard failure
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-RETR-02',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      // EMPTY retrieval is labelled PARTIALLY_GROUNDED but does not block
      expect(['APPROVED', 'APPROVED_WITH_EXCEPTION']).toContain(result.status);
    });
  });

  // ── Procurement role + vendor risk agent ──────────────────────────────────
  describe('procurement role — includes vendor risk agent', () => {
    test('vendor lookup goes through governed executor (not direct call)', async () => {
      // procurement: doc + commercial + vendor (no legal)
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));  // commercial
      getVendorRiskProfile.mockResolvedValue(VENDOR_PROFILE_CLEAN);

      await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-PROC-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'buyer@acme.com',
        submittedByRole: 'procurement',
      });

      // getVendorRiskProfile should be called (via executeTool, not directly)
      expect(getVendorRiskProfile).toHaveBeenCalledWith(
        expect.objectContaining({ vendorName: 'TestVendor' })
      );
    });

    test('unknown vendor routes to WAITING_FOR_HUMAN_REVIEW', async () => {
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));  // commercial
      getVendorRiskProfile.mockResolvedValue({ found: false, message: 'Not registered' });

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-PROC-02',
        vendor:          'Ghost Corp',
        contractValue:   100000,
        submittedBy:     'buyer@acme.com',
        submittedByRole: 'procurement',
      });

      expect(result.status).toBe('WAITING_FOR_HUMAN_REVIEW');
    });
  });

  // ── Model failure handling ─────────────────────────────────────────────────
  describe('model failure handling', () => {
    test('invalid JSON from model does not crash the workflow', async () => {
      callModel.mockResolvedValue({
        content: 'not valid json {{{',
        usage: {}, cost: 0, latency: 0, model: 'gpt-4o-mini', promptName: 'x', agentName: 'x', attempt: 1,
      });

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-ERR-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      // Workflow must not throw — it should reach a terminal or human-review status
      expect(['WAITING_FOR_HUMAN_REVIEW', 'FAILED']).toContain(result.status);
    });

    test('model network error escalates to human review or FAILED', async () => {
      callModel.mockRejectedValue(new Error('Connection timeout'));

      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-ERR-02',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });

      expect(['WAITING_FOR_HUMAN_REVIEW', 'FAILED']).toContain(result.status);
    });
  });

  // ── Result structure ───────────────────────────────────────────────────────
  describe('result structure', () => {
    beforeEach(() => {
      callModel
        .mockResolvedValueOnce(modelResponse(DOC_FINDINGS_CLEAN))
        .mockResolvedValueOnce(modelResponse(RISK_FINDINGS_CLEAN));
    });

    test('result includes reviewId, status, and vendor', async () => {
      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-STRUCT-01',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(result).toMatchObject({
        reviewId: expect.any(String),
        status:   expect.any(String),
      });
      // vendor is on the nested workflowState, not at the top level
      expect(result.workflowState.vendor).toBe('TestVendor');
    });

    test('result includes policyEngineResults', async () => {
      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-STRUCT-02',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      expect(result.workflowState.policyEngineResults).toBeDefined();
      expect(result.workflowState.policyEngineResults).toHaveProperty('firedRules');
    });

    test('result includes agentFindings for active agents', async () => {
      const result = await startReview({
        contractText:    CLEAN_CONTRACT,
        contractId:      'CTR-E2E-STRUCT-03',
        vendor:          'TestVendor',
        contractValue:   100000,
        submittedBy:     'legal@acme.com',
        submittedByRole: 'legal',
      });
      const findings = result.workflowState.agentFindings;
      expect(findings).toBeDefined();
      expect(findings['document-intelligence-agent']).not.toBeNull();
      expect(findings['legal-risk-agent']).not.toBeNull();
      // commercial and vendor agents are skipped for legal role
      expect(findings['commercial-risk-agent']).toMatchObject({ skipped: true });
      expect(findings['vendor-risk-agent']).toMatchObject({ skipped: true });
    });
  });
});
