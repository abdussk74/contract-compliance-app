'use strict';

const { executeTool }          = require('../tools/toolExecutor');
const { getVendorRiskProfile } = require('../tools/vendorTools');
const log = require('../observability/logger');

const AGENT_ID = 'vendor-risk-agent';

// Maps riskTier + cert/incident data to a structured risk assessment.
const TIER_SCORE = { LOW: 2, MEDIUM: 5, HIGH: 8, UNKNOWN: 7 };

/**
 * Vendor Risk Agent
 *
 * Retrieves and interprets the vendor's risk profile from the enterprise vendor
 * database (mock JSON). Does NOT call the LLM — all scoring is deterministic.
 *
 * @param {object} workflowState
 * @returns {Promise<AgentResult>}
 */
async function run(workflowState) {
  const vendorName = workflowState.vendor;
  if (!vendorName) {
    return failure('vendor name is missing from workflowState');
  }

  let profile;
  let execResult;
  try {
    execResult = await executeTool({
      requestingAgent:    AGENT_ID,
      toolName:           'get_vendor_risk_profile',
      arguments:          { vendorName },
      workflowContext:    workflowState,
      traceContext:       { traceId: workflowState?.reviewId || 'vendor-agent-run' },
      toolImplementation: getVendorRiskProfile,
    });
  } catch (err) {
    return failure(`Vendor lookup failed: ${err.message}`);
  }

  if (!execResult.success) {
    return failure(`Vendor lookup failed: ${execResult.error?.message || 'tool executor denied call'}`);
  }
  profile = execResult.output;

  if (!profile.found) {
    log.warn(`${AGENT_ID}: vendor "${vendorName}" not in database — treating as UNKNOWN`);
    return {
      agentId:  AGENT_ID,
      success:  true,
      findings: {
        vendorName,
        riskTier:       'UNKNOWN',
        riskScore:      TIER_SCORE.UNKNOWN,
        recommendation: 'MANDATORY_REVIEW',
        summary:        `No vendor record for "${vendorName}". Treat as unvetted — mandatory due diligence required.`,
        findings:       [{ area: 'VENDOR_UNKNOWN', risk: 'HIGH', summary: profile.message }],
        certExpired:    null,
        incidents:      [],
      },
      completedAt: new Date().toISOString(),
    };
  }

  log.toolSuccess('vendor-db', `${vendorName} found | tier: ${profile.riskTier}`);
  const riskScore   = computeRiskScore(profile);
  const riskLevel   = riskScore >= 8 ? 'CRITICAL' : riskScore >= 6 ? 'HIGH' : riskScore >= 4 ? 'MEDIUM' : 'LOW';
  const recommendation = riskScore >= 8 ? 'REJECT' :
                         riskScore >= 6 ? 'MANDATORY_REVIEW' :
                         riskScore >= 4 ? 'APPROVE_WITH_REVIEW' : 'APPROVE';

  const detailedFindings = buildFindings(profile);

  return {
    agentId:  AGENT_ID,
    success:  true,
    findings: {
      vendorId:       profile.vendorId,
      vendorName:     profile.vendorName,
      category:       profile.category,
      riskTier:       profile.riskTier,
      riskScore,
      riskLevel,
      recommendation,
      certExpired:    profile.certifications?.soc2TypeII?.expired,
      certExpiry:     profile.certifications?.soc2TypeII?.expiry,
      highSeverityFindings: profile.securityFindings?.highSeverityCount,
      incidents:      profile.incidents,
      financialHealth: profile.financialHealth,
      findings:       detailedFindings,
      summary:        profile.riskSummary,
    },
    completedAt: new Date().toISOString(),
  };
}

function computeRiskScore(profile) {
  let score = TIER_SCORE[profile.riskTier] || TIER_SCORE.UNKNOWN;

  if (profile.certifications?.soc2TypeII?.expired)            score = Math.min(10, score + 2);
  if ((profile.securityFindings?.highSeverityCount || 0) > 0) score = Math.min(10, score + 1);
  if (profile.financialHealth === 'WATCH')                     score = Math.min(10, score + 1);

  const dataBreaches = (profile.incidents || []).filter(i => i.type === 'DATA_BREACH');
  if (dataBreaches.length > 0)                                 score = Math.min(10, score + 2);

  return score;
}

function buildFindings(profile) {
  const findings = [];

  const certStatus = profile.certifications?.soc2TypeII;
  if (certStatus) {
    findings.push({
      area:    'SOC2_CERTIFICATION',
      risk:    certStatus.expired ? 'HIGH' : 'LOW',
      summary: certStatus.expired
        ? `SOC 2 Type II certification expired on ${certStatus.expiry}. Expired certs are a HIGH risk per Acme InfoSec policy.`
        : `SOC 2 Type II current, expires ${certStatus.expiry}.`,
    });
  }

  if ((profile.securityFindings?.highSeverityCount || 0) > 0) {
    findings.push({
      area:    'SECURITY_FINDINGS',
      risk:    'HIGH',
      summary: `${profile.securityFindings.highSeverityCount} high-severity security finding(s) on record.`,
    });
  }

  for (const incident of (profile.incidents || [])) {
    const risk = incident.type === 'DATA_BREACH' ? 'CRITICAL' : 'HIGH';
    findings.push({
      area:    `INCIDENT_${incident.type}`,
      risk,
      summary: `${incident.description} (${incident.severity} — ${incident.resolution}).`,
    });
  }

  if (profile.financialHealth === 'WATCH') {
    findings.push({
      area:    'FINANCIAL_HEALTH',
      risk:    'MEDIUM',
      summary: 'Vendor is on FINANCIAL WATCH status — increased business continuity risk.',
    });
  }

  if (findings.length === 0) {
    findings.push({ area: 'OVERALL', risk: 'LOW', summary: 'No significant risk factors identified.' });
  }

  return findings;
}

function failure(message) {
  return {
    agentId:     AGENT_ID,
    success:     false,
    error:       message,
    findings:    null,
    completedAt: new Date().toISOString(),
  };
}

module.exports = { run, AGENT_ID };
