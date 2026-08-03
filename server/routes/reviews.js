'use strict';

const express = require('express');
const router  = express.Router();
const { startReview, getReview, resumeReview } = require('../orchestration/workflowEngine');
const { listAll }           = require('../storage/workflowRepository');
const { loadEvents }        = require('../storage/auditRepository');
const {
  recordDecision,
  requestInformation,
  requestAnalysis,
  VALID_DECISIONS,
} = require('../services/humanReviewService');

// ── Input validation ──────────────────────────────────────────────────────────

const CONTRACT_ID_RE   = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_RE         = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REVIEW_ID_RE     = /^[A-Za-z0-9_-]+$/;
const MAX_CONTRACT_LEN = 200_000;

function validateStartBody(body) {
  const errors = [];

  if (!body.contractText || typeof body.contractText !== 'string') {
    errors.push('contractText is required and must be a string');
  } else if (body.contractText.trim().length < 50) {
    errors.push('contractText is too short (minimum 50 characters)');
  } else if (body.contractText.length > MAX_CONTRACT_LEN) {
    errors.push(`contractText exceeds maximum length of ${MAX_CONTRACT_LEN} characters`);
  }

  if (!body.contractId || !CONTRACT_ID_RE.test(body.contractId)) {
    errors.push('contractId is required and must be alphanumeric/hyphens/underscores (max 64 chars)');
  }

  if (!body.vendor || typeof body.vendor !== 'string' || body.vendor.trim().length === 0) {
    errors.push('vendor is required');
  }

  if (body.contractValue !== undefined && body.contractValue !== null) {
    const val = Number(body.contractValue);
    if (isNaN(val) || val < 0) errors.push('contractValue must be a non-negative number');
  }

  if (body.submittedBy && !EMAIL_RE.test(body.submittedBy)) {
    errors.push('submittedBy must be a valid email address');
  }

  return errors;
}

function validateDecisionBody(body) {
  const errors = [];

  if (!body.decision || !VALID_DECISIONS.has(body.decision)) {
    errors.push(`decision must be one of: ${[...VALID_DECISIONS].join(', ')}`);
  }

  if (!body.reviewerId || typeof body.reviewerId !== 'string' || body.reviewerId.trim().length === 0) {
    errors.push('reviewerId is required');
  }

  if (!body.reviewerRole || typeof body.reviewerRole !== 'string') {
    errors.push('reviewerRole is required');
  }

  if (body.reason !== undefined && typeof body.reason !== 'string') {
    errors.push('reason must be a string when provided');
  }

  if (body.reason && body.reason.length > 5000) {
    errors.push('reason must not exceed 5000 characters');
  }

  return errors;
}

function safeReviewId(param) {
  if (!REVIEW_ID_RE.test(param)) return null;
  return param;
}

// ── POST /api/reviews ─────────────────────────────────────────────────────────

router.post('/', async (req, res) => {
  const errors = validateStartBody(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  const { contractText, contractId, vendor, contractValue, submittedBy, submittedByRole } = req.body;
  console.log(`[ReviewsRoute] Starting review for contract "${contractId}" (vendor: ${vendor})`);

  let result;
  try {
    result = await startReview({
      contractText,
      contractId,
      vendor,
      contractValue: Number(contractValue || 0),
      submittedBy,
      submittedByRole,
    });
  } catch (err) {
    console.error('[ReviewsRoute] startReview error:', err.message);
    return res.status(500).json({ error: 'Review engine error', message: err.message });
  }

  const httpStatus = result.status === 'FAILED' ? 500 : 200;
  return res.status(httpStatus).json({
    reviewId:              result.reviewId,
    contractId:            result.contractId,
    vendor:                result.workflowState?.vendor,
    submittedBy:           result.workflowState?.submittedBy,
    submittedByRole:       result.workflowState?.submittedByRole,
    contractValue:         result.workflowState?.contractValue,
    status:                result.status,
    decision:              result.decision,
    aiRecommendation:      result.workflowState?.aiRecommendation,
    policyEngineResults:   result.workflowState?.policyEngineResults
      ? summarizePolicyResult(result.workflowState.policyEngineResults)
      : null,
    humanReviewRequest:    result.workflowState?.humanReviewRequest,
    groundingStatus:       result.workflowState?.groundingStatus,
    summary:               result.summary,
  });
});

// ── GET /api/reviews ──────────────────────────────────────────────────────────

router.get('/', async (_req, res) => {
  try {
    const reviews = await listAll();
    return res.json({ count: reviews.length, reviews });
  } catch (err) {
    return res.status(500).json({ error: 'Could not list reviews', message: err.message });
  }
});

// ── GET /api/reviews/:reviewId ────────────────────────────────────────────────

router.get('/:reviewId', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  let workflowState;
  try { workflowState = await getReview(reviewId); }
  catch (err) { return res.status(500).json({ error: 'Storage error', message: err.message }); }

  if (!workflowState) return res.status(404).json({ error: `Review not found: "${reviewId}"` });

  // Omit raw contract text from the response to keep it compact
  const { contractText: _omit, ...safeState } = workflowState;
  return res.json(safeState);
});

// ── POST /api/reviews/:reviewId/decision ─────────────────────────────────────
// Record a human reviewer decision (approve, approve with exception, reject, etc.)

router.post('/:reviewId/decision', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  const bodyErrors = validateDecisionBody(req.body);
  if (bodyErrors.length > 0) {
    return res.status(400).json({
      errorCode: 'DECISION_VALIDATION_FAILED',
      message:   'Decision payload did not pass validation.',
      details:   bodyErrors.map(e => ({ issue: e })),
    });
  }

  const result = await recordDecision(reviewId, req.body);

  if (!result.success) {
    return res.status(422).json({
      errorCode: 'DECISION_REJECTED',
      message:   'Decision could not be applied.',
      details:   (result.errors || []).map(e => ({ issue: e })),
    });
  }

  const { contractText: _omit, ...safeState } = result.workflowState;
  return res.json({
    success:        true,
    idempotent:     result.idempotent || false,
    reviewId,
    status:         result.workflowState.status,
    humanDecision:  result.workflowState.humanDecision,
    finalDecision:  result.workflowState.finalDecision,
  });
});

// ── POST /api/reviews/:reviewId/request-information ──────────────────────────

router.post('/:reviewId/request-information', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  const { reviewerId, reviewerRole, question, reason } = req.body;
  if (!reviewerId || !question) {
    return res.status(400).json({ error: 'reviewerId and question are required' });
  }

  const result = await requestInformation(reviewId, { reviewerId, reviewerRole, question, reason });
  if (!result.success) {
    return res.status(422).json({ errorCode: 'REQUEST_FAILED', details: result.errors });
  }
  return res.json({ success: true, reviewId, status: result.workflowState.status });
});

// ── POST /api/reviews/:reviewId/request-analysis ─────────────────────────────

router.post('/:reviewId/request-analysis', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  const { reviewerId, reviewerRole, instruction } = req.body;
  if (!reviewerId || !instruction) {
    return res.status(400).json({ error: 'reviewerId and instruction are required' });
  }

  const result = await requestAnalysis(reviewId, { reviewerId, reviewerRole, instruction });
  if (!result.success) {
    return res.status(422).json({ errorCode: 'REQUEST_FAILED', details: result.errors });
  }
  return res.json({ success: true, reviewId, status: result.workflowState.status });
});

// ── POST /api/reviews/:reviewId/resume ────────────────────────────────────────
// Resume a paused workflow (WAITING_FOR_INFORMATION → ANALYZING) after providing info.

router.post('/:reviewId/resume', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  const { resumedBy, resumedByRole, additionalContext } = req.body;
  if (!resumedBy) {
    return res.status(400).json({ error: 'resumedBy is required' });
  }

  let result;
  try {
    result = await resumeReview(reviewId, { resumedBy, resumedByRole, additionalContext });
  } catch (err) {
    return res.status(500).json({ error: 'Resume failed', message: err.message });
  }

  if (!result.success) {
    return res.status(422).json({ errorCode: 'RESUME_FAILED', details: result.errors });
  }

  return res.json({
    success:   true,
    reviewId,
    status:    result.workflowState.status,
    message:   'Workflow resumed and re-analysis started.',
  });
});

// ── GET /api/reviews/:reviewId/audit ─────────────────────────────────────────

router.get('/:reviewId/audit', async (req, res) => {
  const reviewId = safeReviewId(req.params.reviewId);
  if (!reviewId) return res.status(400).json({ error: 'Invalid reviewId format' });

  let events;
  try { events = await loadEvents(reviewId); }
  catch (err) { return res.status(500).json({ error: 'Could not load audit log', message: err.message }); }

  // Also include in-state audit trail
  let workflowState;
  try { workflowState = await getReview(reviewId); }
  catch { workflowState = null; }

  return res.json({
    reviewId,
    contractId:  workflowState?.contractId || null,
    vendor:      workflowState?.vendor     || null,
    status:      workflowState?.status     || null,
    auditEvents: events,
    auditTrail:  workflowState?.auditTrail || [],
    eventCount:  events.length,
  });
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function summarizePolicyResult(pr) {
  if (!pr) return null;
  return {
    overallDecision:       pr.overallDecision,
    blocksApproval:        pr.blocksApproval,
    requiresLegalReviewer: pr.requiresLegalReviewer,
    firedRuleCount:        pr.firedRuleCount,
    criticalRuleCount:     pr.criticalRuleCount,
    summary:               pr.summary,
    firedRules:            (pr.firedRules || []).map(r => ({
      ruleId:      r.ruleId,
      ruleVersion: r.ruleVersion,
      severity:    r.severity,
      outcome:     r.outcome,
      reason:      r.reason,
    })),
    evaluatedAt:       pr.evaluatedAt,
    ruleEngineVersion: pr.ruleEngineVersion,
  };
}

module.exports = router;
