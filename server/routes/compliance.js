'use strict';

const express    = require('express');
const path       = require('path');
const fs         = require('fs');
const { config } = require('../config/config');
const { analyseContract }    = require('../services/openai.service');
const { parseAndValidate }   = require('../services/parser.service');
const { sendComplianceEmail } = require('../services/email.service');

const router = express.Router();

// ── Demo contract catalogue ───────────────────────────────────────────────────
const DEMO_CONTRACTS = [
  { id: 'contract-A', vendor: 'ClearPath Communications Inc.',  value: 3250000,  filename: 'contract-A-approved.txt',  expectedDecision: 'APPROVED'    },
  { id: 'contract-B', vendor: 'NationalNet Solutions Corp.',     value: 13800000, filename: 'contract-B-review.txt',    expectedDecision: 'NEEDS REVIEW' },
  { id: 'contract-C', vendor: 'PrimeLink Telecom LLC',           value: 13500000, filename: 'contract-C-rejected.txt',  expectedDecision: 'REJECTED'     },
];

// Whitelist of filenames the server will serve — prevents path traversal
// and enumeration of arbitrary files even if path.basename() is safe.
const ALLOWED_FILENAMES = new Set(DEMO_CONTRACTS.map(c => c.filename));

const CONTRACTS_DIR = path.join(__dirname, '../../demo-contracts');
const VALID_ROLES   = new Set(['compliance', 'legal']);

// Simple email pattern; full RFC 5322 parsing is not necessary here.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Input validation ──────────────────────────────────────────────────────────

function validateAnalyseBody(body) {
  const errors = [];
  const { contractText, contractId, vendor, submittedBy, complianceEmail, contractValue, role } = body;

  if (!contractText || typeof contractText !== 'string' || contractText.trim().length === 0) {
    errors.push('contractText is required and cannot be empty');
  } else if (contractText.length > 500_000) {
    errors.push('contractText exceeds the 500,000 character limit');
  }

  if (contractId !== undefined) {
    if (typeof contractId !== 'string' || !/^[\w\-]{1,64}$/.test(contractId)) {
      errors.push('contractId must be 1–64 characters using only letters, digits, hyphens, or underscores');
    }
  }

  if (vendor !== undefined) {
    if (typeof vendor !== 'string' || vendor.length > 200) {
      errors.push('vendor must be a string of at most 200 characters');
    }
  }

  if (submittedBy && !EMAIL_RE.test(submittedBy)) {
    errors.push('submittedBy must be a valid email address');
  }

  if (complianceEmail && !EMAIL_RE.test(complianceEmail)) {
    errors.push('complianceEmail must be a valid email address');
  }

  if (contractValue !== undefined && contractValue !== null) {
    const n = Number(contractValue);
    if (isNaN(n) || n < 0) {
      errors.push('contractValue must be a non-negative number');
    }
  }

  if (role !== undefined && !VALID_ROLES.has(role)) {
    errors.push(`role must be one of: ${[...VALID_ROLES].join(', ')}`);
  }

  return errors;
}

// ── GET /api/health ───────────────────────────────────────────────────────────
router.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), service: 'Contract Compliance API' });
});

// ── GET /api/contracts ────────────────────────────────────────────────────────
router.get('/contracts', (_req, res) => {
  res.json({ contracts: DEMO_CONTRACTS });
});

// ── GET /api/contracts/:filename ──────────────────────────────────────────────
router.get('/contracts/:filename', async (req, res) => {
  // Whitelist first — only known demo files are ever served.
  const safe = path.basename(req.params.filename);
  if (!ALLOWED_FILENAMES.has(safe)) {
    return res.status(404).json({ error: 'Contract file not found' });
  }

  const filePath = path.join(CONTRACTS_DIR, safe);
  try {
    const text = await fs.promises.readFile(filePath, 'utf8');
    res.json({ filename: safe, text });
  } catch {
    res.status(404).json({ error: 'Contract file not found' });
  }
});

// ── POST /api/analyse ─────────────────────────────────────────────────────────
router.post('/analyse', async (req, res) => {
  const start = Date.now();

  const errors = validateAnalyseBody(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ success: false, errors });
  }

  const { contractText, vendor, complianceEmail } = req.body;
  const contractId = (req.body.contractId || `CTR-${Date.now()}`).trim();
  const activeRole = VALID_ROLES.has(req.body.role) ? req.body.role : 'compliance';
  const recipient  = complianceEmail || config.email.defaultRecipient;

  // ── First model call ────────────────────────────────────────────────────────
  let rawJson;
  try {
    rawJson = await analyseContract(contractText, activeRole);
  } catch (err) {
    return res.status(502).json({ success: false, error: `AI request failed: ${err.message}` });
  }

  // ── Parse + one immediate retry on parse failure ────────────────────────────
  let analysis;
  try {
    analysis = parseAndValidate(rawJson);
  } catch {
    try {
      const retryRaw = await analyseContract(contractText, activeRole);
      analysis = parseAndValidate(retryRaw);
    } catch (retryErr) {
      return res.status(502).json({
        success: false,
        error:   `AI returned unparseable response after retry: ${retryErr.message}`,
      });
    }
  }

  // Allow the caller to supply a vendor name when the AI extraction misses it.
  if (vendor && (!analysis.vendor || analysis.vendor === 'Unknown')) {
    analysis.vendor = vendor;
  }

  const processingTimeMs = Date.now() - start;

  // ── Email report (non-fatal) ────────────────────────────────────────────────
  let emailSent  = false;
  let emailError = null;
  if (recipient) {
    try {
      await sendComplianceEmail(analysis, contractId, recipient);
      emailSent = true;
    } catch (emailErr) {
      emailError = emailErr.message;
    }
  }

  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`\n[${ts}] CONTRACT ANALYSED`);
  console.log(`ID:         ${contractId}`);
  console.log(`Vendor:     ${analysis.vendor}`);
  console.log(`Role:       ${activeRole}`);
  console.log(`Decision:   ${analysis.decision}`);
  console.log(`Risk:       ${analysis.riskScore}/10`);
  console.log(`Confidence: ${analysis.confidence}%`);
  console.log(`Time:       ${processingTimeMs}ms`);
  console.log(`Email:      ${emailSent ? `sent to ${recipient}` : `not sent${emailError ? ' — ' + emailError : ''}`}\n`);

  res.json({
    success:               true,
    contractId,
    vendor:                analysis.vendor,
    decision:              analysis.decision,
    riskScore:             analysis.riskScore,
    confidence:            analysis.confidence,
    paymentTermsDays:      analysis.paymentTermsDays,
    deliverySLADays:       analysis.deliverySLADays,
    penaltyClause:         analysis.penaltyClause,
    autoRenewal:           analysis.autoRenewal,
    autoRenewalNoticeDays: analysis.autoRenewalNoticeDays,
    expiryDate:            analysis.expiryDate,
    liabilityCap:          analysis.liabilityCap,
    violations:            analysis.violations,
    summary:               analysis.summary,
    role:                  activeRole,
    processingTimeMs,
    emailSent,
    ...(emailError && { emailError }),
  });
});

module.exports = router;
