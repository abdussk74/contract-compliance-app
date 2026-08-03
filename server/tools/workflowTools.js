'use strict';

const nodemailer = require('nodemailer');
const { config } = require('../config/config');

/**
 * calculate_financial_exposure
 * Computes Acme's worst-case financial exposure based on contract terms.
 * All calculations are deterministic — no LLM involved.
 */
async function calculateFinancialExposure({ workflowState }) {
  const contractValue = workflowState?.contractValue  || 0;
  const findings      = workflowState?.agentFindings?.['document-intelligence-agent'] || {};
  const commFindings  = workflowState?.agentFindings?.['commercial-risk-agent']?.findings || [];

  const liabilityCap   = extractLiabilityCap(findings, contractValue);
  const maxAutoRenewal = estimateAutoRenewalExposure(findings, contractValue);
  const latePayment    = estimateLatePaymentRisk(commFindings, contractValue);
  const priceIncrease  = estimatePriceIncreaseExposure(commFindings, contractValue);

  const totalMaxExposure = liabilityCap + maxAutoRenewal + latePayment + priceIncrease;

  return {
    contractValueUSD:     contractValue,
    liabilityCapUSD:      liabilityCap,
    autoRenewalExposureUSD: maxAutoRenewal,
    latePaymentRiskUSD:   latePayment,
    priceIncreaseRiskUSD: priceIncrease,
    totalMaxExposureUSD:  totalMaxExposure,
    thresholds: {
      cfoRequired:    contractValue > 500_000 || totalMaxExposure > 1_000_000,
      legalRequired:  totalMaxExposure > 500_000,
      boardRequired:  totalMaxExposure > 5_000_000,
    },
    calculatedAt: new Date().toISOString(),
  };
}

function extractLiabilityCap(docFindings, contractValue) {
  const liab = (docFindings.keyClauses || []).find(c => c.clauseType === 'LIABILITY');
  if (!liab || !liab.present) return contractValue; // uncapped = full contract value
  // Conservative: if cap text mentions "50,000" treat as low cap
  if (liab.evidence?.text?.includes('50,000')) return 50_000;
  // 100% of 12-month fees is the standard Acme position
  const annual = contractValue > 0 ? contractValue : 0;
  return annual;
}

function estimateAutoRenewalExposure(docFindings, contractValue) {
  const ar = (docFindings.keyClauses || []).find(c => c.clauseType === 'AUTO_RENEWAL');
  if (!ar || !ar.present) return 0;
  // One extra year if auto-renewal is present
  const termYears = docFindings.termMonths ? docFindings.termMonths / 12 : 1;
  return contractValue > 0 ? contractValue / termYears : 0;
}

function estimateLatePaymentRisk(commFindings, contractValue) {
  const paymentFinding = commFindings.find(f => f.area === 'PAYMENT_TERMS');
  if (!paymentFinding || paymentFinding.risk === 'LOW') return 0;
  // 3% of contract value as a rough late-payment penalty estimate
  return contractValue * 0.03;
}

function estimatePriceIncreaseRisk(commFindings, contractValue) {
  const priceFinding = commFindings.find(f => f.area === 'PRICE_ESCALATION');
  if (!priceFinding) return 0;
  if (priceFinding.risk === 'CRITICAL') return contractValue * 0.20;
  if (priceFinding.risk === 'HIGH')     return contractValue * 0.10;
  return 0;
}

function estimatePriceIncreaseExposure(commFindings, contractValue) {
  return estimatePriceIncreaseRisk(commFindings, contractValue);
}

// ── request_human_approval ──────────────────────────────────────────────────────

let _transport = null;
function getTransport() {
  if (!_transport && config.email.gmailUser && config.email.gmailPassword) {
    _transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: config.email.gmailUser, pass: config.email.gmailPassword },
    });
  }
  return _transport;
}

/**
 * request_human_approval
 * Sends an escalation email and marks the workflow as WAITING_FOR_HUMAN_REVIEW.
 * Does NOT change final approval status — that requires a human action.
 */
async function requestHumanApproval({ workflowState, reason, urgency = 'HIGH', findings = [] }) {
  if (!workflowState) return { error: 'workflowState is required', requested: false };

  const reviewId    = workflowState.reviewId   || 'UNKNOWN';
  const contractId  = workflowState.contractId || 'UNKNOWN';
  const vendor      = workflowState.vendor      || 'Unknown Vendor';
  const requestedAt = new Date().toISOString();

  const topFindings = findings.slice(0, 5).map(f =>
    `  • [${f.risk || 'UNKNOWN'}] ${f.area}: ${f.summary}`
  ).join('\n');

  const emailBody = `
Acme Corporation — Contract Review Escalation
─────────────────────────────────────────────
Review ID    : ${reviewId}
Contract ID  : ${contractId}
Vendor       : ${vendor}
Urgency      : ${urgency}
Requested at : ${requestedAt}

Escalation Reason:
${reason}

Key Findings Requiring Review:
${topFindings || '  (no structured findings provided)'}

Please log in to the Contract Review Platform to approve or reject this contract.

This is an automated notification from the Acme Contract Compliance Platform.
`.trim();

  const transport = getTransport();
  if (transport && config.email.defaultRecipient) {
    try {
      await transport.sendMail({
        from:    config.email.gmailUser,
        to:      config.email.defaultRecipient,
        subject: `[${urgency}] Contract Review Required: ${vendor} — ${contractId}`,
        text:    emailBody,
      });
      console.log(`[workflowTools] Human approval email sent for ${reviewId}`);
    } catch (err) {
      console.error('[workflowTools] Failed to send approval email:', err.message);
    }
  } else {
    console.log(`[workflowTools] No email transport configured — escalation logged only:\n${emailBody}`);
  }

  return {
    requested:   true,
    reviewId,
    contractId,
    reason,
    urgency,
    requestedAt,
    status:      'WAITING_FOR_HUMAN_REVIEW',
    emailSent:   !!(transport && config.email.defaultRecipient),
  };
}

/**
 * update_review_status
 * Records the AI recommendation and key findings.
 * Does NOT autonomously set APPROVED or REJECTED — only the supervisor can,
 * and only after the policy engine and all agents have completed.
 * Final APPROVED/REJECTED transitions are validated by toolAuthorization.
 */
async function updateReviewStatus({ workflowState, status, recommendation, summary, policyViolations = [], confidence }) {
  if (!workflowState) return { error: 'workflowState is required', updated: false };

  const allowedStatuses = [
    'ANALYZING', 'WAITING_FOR_INFORMATION', 'WAITING_FOR_HUMAN_REVIEW',
    'APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'FAILED',
  ];

  if (!allowedStatuses.includes(status)) {
    return { error: `Invalid status: "${status}". Must be one of: ${allowedStatuses.join(', ')}`, updated: false };
  }

  return {
    updated:         true,
    reviewId:        workflowState.reviewId,
    previousStatus:  workflowState.status,
    newStatus:       status,
    recommendation,
    summary,
    policyViolations,
    confidence,
    updatedAt:       new Date().toISOString(),
  };
}

module.exports = {
  calculateFinancialExposure,
  requestHumanApproval,
  updateReviewStatus,
};
