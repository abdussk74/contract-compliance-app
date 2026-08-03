'use strict';

/**
 * Runtime Schema Validator
 *
 * Centralized AJV-based validation for all external and model-generated
 * structures. Every API request body, agent output, tool argument, tool
 * result, and workflow state transition is validated here.
 *
 * Returns normalized error objects — never throws.
 * Never returns secrets, stack traces, or full contract content to callers.
 */

const Ajv = require('ajv');

const ajv = new Ajv({
  allErrors:         true,   // collect all validation errors, not just the first
  useDefaults:       true,   // fill in default values from schema
  coerceTypes:       false,  // do not silently coerce types — strict mode
  removeAdditional:  false,  // do not silently strip extra properties
  strict:            false,  // allow unknown keywords (for compatibility with hand-written schemas)
});

// ── Shared types ──────────────────────────────────────────────────────────────

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const ID_REGEX       = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_REGEX    = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Schema library ────────────────────────────────────────────────────────────

const SCHEMAS = {

  // ── API: POST /api/reviews ─────────────────────────────────────────────────
  startReviewBody: {
    type: 'object',
    required: ['contractText', 'contractId', 'vendor'],
    additionalProperties: true,
    properties: {
      contractText:    { type: 'string', minLength: 50, maxLength: 200_000 },
      contractId:      { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_-]+$' },
      vendor:          { type: 'string', minLength: 1, maxLength: 200 },
      contractValue:   { type: 'number', minimum: 0 },
      submittedBy:     { type: 'string', maxLength: 320 },
      submittedByRole: { type: 'string', enum: ['procurement', 'legal', 'supervisor', 'compliance'] },
    },
  },

  // ── API: POST /api/reviews/:id/decision ───────────────────────────────────
  reviewDecisionBody: {
    type: 'object',
    required: ['decision', 'reviewerId', 'reviewerRole'],
    additionalProperties: true,
    properties: {
      decision:    { type: 'string', enum: ['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'NEEDS_MORE_INFORMATION', 'NEEDS_MORE_ANALYSIS'] },
      reviewerId:  { type: 'string', minLength: 1, maxLength: 128 },
      reviewerRole:{ type: 'string', enum: ['legal', 'compliance', 'procurement', 'cfo'] },
      reason:      { type: 'string', maxLength: 5000 },
      exceptionId: { type: 'string', maxLength: 64 },
      comments:    { type: 'string', maxLength: 10000 },
    },
  },

  // ── Supervisor action (LLM output) ─────────────────────────────────────────
  supervisorAction: {
    type: 'object',
    required: ['action', 'reason'],
    additionalProperties: true,
    properties: {
      action: {
        type: 'string',
        enum: ['DELEGATE_TO_AGENT', 'CALL_TOOL', 'REQUEST_MORE_INFORMATION',
               'REQUEST_HUMAN_REVIEW', 'COMPLETE_REVIEW', 'FAIL_SAFELY'],
      },
      targetAgent:   { type: 'string' },
      toolName:      { type: 'string' },
      toolArguments: { type: 'object' },
      reason:        { type: 'string', minLength: 1, maxLength: 2000 },
      workflowStatus:{ type: 'string' },
    },
  },

  // ── Document agent output (LLM output) ────────────────────────────────────
  documentAgentOutput: {
    type: 'object',
    required: ['extractionStatus'],
    additionalProperties: true,
    properties: {
      contractType:     { type: 'string' },
      parties:          { type: 'object' },
      contractDate:     { type: ['string', 'null'] },
      termMonths:       { type: ['integer', 'null'], minimum: 0 },
      contractValueUSD: { type: ['number', 'null'], minimum: 0 },
      jurisdiction:     { type: ['string', 'null'] },
      sections:         { type: 'array', items: { type: 'string' } },
      keyClauses:       { type: 'array' },
      missingClauses:   { type: 'array', items: { type: 'string' } },
      extractionStatus: { type: 'string', enum: ['COMPLETE', 'PARTIAL', 'FAILED'] },
    },
  },

  // ── Commercial / legal risk agent output (LLM output) ────────────────────
  riskAgentOutput: {
    type: 'object',
    required: ['riskScore', 'recommendation'],
    additionalProperties: true,
    properties: {
      riskScore:      { type: 'integer', minimum: 1, maximum: 10 },
      confidence:     { type: 'integer', minimum: 0, maximum: 100 },
      recommendation: { type: 'string', enum: ['APPROVE', 'APPROVE_WITH_REVIEW', 'MANDATORY_REVIEW', 'REJECT'] },
      findings:       { type: 'array' },
      violations:     { type: 'array', items: { type: 'string' } },
      summary:        { type: 'string', maxLength: 1000 },
    },
  },

  // ── Policy engine result ───────────────────────────────────────────────────
  policyEngineResult: {
    type: 'object',
    required: ['overallDecision', 'blocksApproval', 'requiresLegalReviewer', 'firedRules'],
    additionalProperties: true,
    properties: {
      overallDecision:       { type: 'string', enum: ['PASS', 'MANDATORY_REVIEW', 'MANDATORY_LEGAL_REVIEW', 'REJECT', 'WARNING'] },
      blocksApproval:        { type: 'boolean' },
      requiresLegalReviewer: { type: 'boolean' },
      firedRules:            { type: 'array' },
      firedRuleCount:        { type: 'integer', minimum: 0 },
      ruleEngineVersion:     { type: 'string' },
      evaluatedAt:           { type: 'string' },
    },
  },

  // ── Tool: retrieve_company_policy input ───────────────────────────────────
  toolInput_retrieve_company_policy: {
    type: 'object',
    required: ['query'],
    additionalProperties: false,
    properties: {
      query:    { type: 'string', minLength: 1, maxLength: 500 },
      category: { type: 'string', enum: ['liability', 'termination', 'payment', 'auto-renewal', 'privacy', 'indemnification', 'price-increases', 'information-security', 'approved-clauses'] },
      topK:     { type: 'integer', minimum: 1, maximum: 10 },
    },
  },

  // ── Tool: get_vendor_risk_profile input ───────────────────────────────────
  toolInput_get_vendor_risk_profile: {
    type: 'object',
    required: ['vendorName'],
    additionalProperties: false,
    properties: {
      vendorName: { type: 'string', minLength: 1, maxLength: 200 },
      vendorId:   { type: 'string', maxLength: 64 },
    },
  },

  // ── Tool: request_human_approval input ────────────────────────────────────
  toolInput_request_human_approval: {
    type: 'object',
    required: ['reason', 'escalationLevel'],
    additionalProperties: false,
    properties: {
      reason:               { type: 'string', minLength: 5, maxLength: 2000 },
      escalationLevel:      { type: 'string', enum: ['STANDARD', 'URGENT', 'CRITICAL'] },
      requiredReviewerRole: { type: 'string', maxLength: 64 },
    },
  },

  // ── Workflow state (key fields) ────────────────────────────────────────────
  workflowState: {
    type: 'object',
    required: ['reviewId', 'contractId', 'status', 'createdAt'],
    additionalProperties: true,
    properties: {
      reviewId:    { type: 'string', minLength: 1 },
      contractId:  { type: 'string', minLength: 1 },
      status:      { type: 'string', enum: ['RECEIVED', 'ANALYZING', 'WAITING_FOR_INFORMATION', 'WAITING_FOR_HUMAN_REVIEW', 'APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'FAILED'] },
      createdAt:   { type: 'string' },
      updatedAt:   { type: 'string' },
      vendor:      { type: ['string', 'null'] },
      contractValue: { type: 'number', minimum: 0 },
    },
  },

  // ── Audit event ───────────────────────────────────────────────────────────
  auditEvent: {
    type: 'object',
    required: ['eventType'],
    additionalProperties: true,
    properties: {
      eventType:  { type: 'string', minLength: 1, maxLength: 64 },
      reviewId:   { type: 'string' },
      reviewerId: { type: 'string' },
      auditedAt:  { type: 'string' },
    },
  },
};

// Compile all schemas upfront — fail fast if any schema is invalid
const _validators = {};
for (const [name, schema] of Object.entries(SCHEMAS)) {
  try {
    _validators[name] = ajv.compile(schema);
  } catch (err) {
    throw new Error(`Schema compilation failed for "${name}": ${err.message}`);
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Validate data against a named schema.
 *
 * @param {string} schemaName  - Key in SCHEMAS
 * @param {*}      data        - Data to validate
 * @returns {{ valid: boolean, errors: ValidationError[] }}
 */
function validate(schemaName, data) {
  const fn = _validators[schemaName];
  if (!fn) {
    return { valid: false, errors: [{ field: '_schema', issue: `Unknown schema: "${schemaName}"` }] };
  }

  const valid = fn(data);
  if (valid) return { valid: true, errors: [] };

  const errors = (fn.errors || []).map(err => ({
    field: err.instancePath ? err.instancePath.replace(/^\//, '') : (err.params?.missingProperty || '_root'),
    issue: formatError(err),
  }));

  return { valid: false, errors };
}

function formatError(err) {
  switch (err.keyword) {
    case 'required':   return `Required field "${err.params.missingProperty}" is missing`;
    case 'type':       return `Must be of type ${err.params.type}`;
    case 'enum':       return `Must be one of: ${err.params.allowedValues?.join(', ')}`;
    case 'minLength':  return `Must be at least ${err.params.limit} characters`;
    case 'maxLength':  return `Must not exceed ${err.params.limit} characters`;
    case 'minimum':    return `Must be >= ${err.params.limit}`;
    case 'maximum':    return `Must be <= ${err.params.limit}`;
    case 'pattern':    return `Does not match required pattern`;
    default:           return err.message || 'Validation error';
  }
}

/**
 * Build a normalized error response for validation failures.
 */
function validationErrorResponse(schemaName, errors, traceId = null) {
  return {
    errorCode: 'VALIDATION_FAILED',
    message:   `Input failed validation against schema "${schemaName}".`,
    details:   errors,
    ...(traceId ? { traceId } : {}),
  };
}

/**
 * Express middleware: validate req.body against a named schema.
 * Returns 400 with normalized errors if validation fails.
 */
function validateBody(schemaName) {
  return (req, res, next) => {
    const result = validate(schemaName, req.body);
    if (!result.valid) {
      return res.status(400).json(validationErrorResponse(schemaName, result.errors));
    }
    next();
  };
}

module.exports = { validate, validateBody, validationErrorResponse, SCHEMAS };
