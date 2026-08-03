'use strict';

/**
 * Governed Tool Executor
 *
 * ALL agent tool activity must pass through this module.
 * No agent may call business tools, repositories, or external services directly.
 *
 * Execution steps (mandatory, in order):
 *  1.  Confirm tool exists in registry
 *  2.  Confirm requesting agent is authorized
 *  3.  Validate workflow state is not terminal
 *  4.  Validate input schema (structural checks)
 *  5.  Check read/write classification
 *  6.  Check whether human approval is required
 *  7.  Enforce per-tool timeout
 *  8.  Execute the tool
 *  9.  Apply retry policy for retryable errors
 * 10.  Validate output structure
 * 11.  Sanitize output (remove sensitive fields)
 * 12.  Record audit event on workflow state
 * 13.  Record trace and metrics
 * 14.  Return normalized result
 */

const { getTool }          = require('./toolRegistry');
const { authorizeToolCall }= require('./toolAuthorization');
const { appendEvent }      = require('../storage/auditRepository');
const { validate }         = require('../validation/validator');
const log                  = require('../observability/logger');

// ── Error categories ──────────────────────────────────────────────────────────
const ERROR_CATEGORIES = Object.freeze({
  TOOL_NOT_FOUND:            'TOOL_NOT_FOUND',
  TOOL_AUTHORIZATION_FAILED: 'TOOL_AUTHORIZATION_FAILED',
  TOOL_INPUT_INVALID:        'TOOL_INPUT_VALIDATION_FAILED',
  TOOL_REQUIRES_APPROVAL:    'TOOL_REQUIRES_HUMAN_APPROVAL',
  TOOL_TIMEOUT:              'TOOL_TIMEOUT',
  TOOL_EXECUTION_ERROR:      'TOOL_EXECUTION_ERROR',
  TOOL_OUTPUT_INVALID:       'TOOL_OUTPUT_VALIDATION_FAILED',
  WORKFLOW_TERMINAL:         'WORKFLOW_TERMINAL_STATE',
});

// Fields that must never appear in output sent to the client or stored in traces
const REDACTED_FIELDS = new Set(['apikey', 'password', 'token', 'secret', 'credential', 'authorization']);

// ── Input validation (structural) ─────────────────────────────────────────────
// Full AJV validation is in Phase 4. This performs structural checks now.

function validateInputStructure(toolName, args, schema) {
  const errors = [];

  if (!args || typeof args !== 'object') {
    errors.push('Tool arguments must be a non-null object');
    return errors;
  }

  if (schema?.required) {
    for (const field of schema.required) {
      if (args[field] === undefined || args[field] === null) {
        errors.push(`Required field "${field}" is missing`);
      }
    }
  }

  // Type checks for declared schema properties
  if (schema?.properties) {
    for (const [field, def] of Object.entries(schema.properties)) {
      if (args[field] !== undefined && args[field] !== null) {
        if (def.type === 'string' && typeof args[field] !== 'string') {
          errors.push(`Field "${field}" must be a string`);
        }
        if (def.type === 'number' && typeof args[field] !== 'number') {
          errors.push(`Field "${field}" must be a number`);
        }
        if (def.type === 'integer' && !Number.isInteger(args[field])) {
          errors.push(`Field "${field}" must be an integer`);
        }
        if (def.type === 'boolean' && typeof args[field] !== 'boolean') {
          errors.push(`Field "${field}" must be a boolean`);
        }
        if (def.type === 'array' && !Array.isArray(args[field])) {
          errors.push(`Field "${field}" must be an array`);
        }
        if (def.enum && !def.enum.includes(args[field])) {
          errors.push(`Field "${field}" must be one of: ${def.enum.join(', ')}`);
        }
        if (def.minimum !== undefined && args[field] < def.minimum) {
          errors.push(`Field "${field}" must be >= ${def.minimum}`);
        }
        if (def.maximum !== undefined && args[field] > def.maximum) {
          errors.push(`Field "${field}" must be <= ${def.maximum}`);
        }
        if (def.maxLength !== undefined && typeof args[field] === 'string' && args[field].length > def.maxLength) {
          errors.push(`Field "${field}" must not exceed ${def.maxLength} characters`);
        }
      }
    }
  }

  return errors;
}

function sanitizeOutput(output) {
  if (!output || typeof output !== 'object') return output;

  function redact(obj, depth = 0) {
    if (depth > 5 || !obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(item => redact(item, depth + 1));
    const result = {};
    for (const [k, v] of Object.entries(obj)) {
      result[k] = REDACTED_FIELDS.has(k.toLowerCase()) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return result;
  }

  return redact(output);
}

function normalizeError(errorCode, message, details = [], traceId = null) {
  return {
    errorCode,
    message,
    details: details.map(d => (typeof d === 'string' ? { issue: d } : d)),
    ...(traceId ? { traceId } : {}),
  };
}

/**
 * Execute a tool through the governed pipeline.
 *
 * @param {object} opts
 * @param {string}   opts.requestingAgent   - Agent ID making the request
 * @param {string}   opts.toolName          - Registered tool name
 * @param {object}   opts.arguments         - Tool input arguments
 * @param {object}   opts.workflowContext   - Full workflow state (read-only reference)
 * @param {object}   [opts.traceContext]    - { traceId, stepNumber }
 * @param {Function} opts.toolImplementation - The actual tool function to call
 * @returns {Promise<ToolExecutionResult>}
 */
async function executeTool({
  requestingAgent,
  toolName,
  arguments: args = {},
  workflowContext,
  traceContext = {},
  toolImplementation,
}) {
  const traceId   = traceContext.traceId || `tool-${Date.now()}`;
  const startTime = Date.now();

  // ── Step 1: Tool exists ────────────────────────────────────────────────────
  let toolDef;
  try {
    toolDef = getTool(toolName);
  } catch {
    log.toolDenied(toolName, ERROR_CATEGORIES.TOOL_NOT_FOUND);
    return {
      success: false,
      toolName,
      error: normalizeError(ERROR_CATEGORIES.TOOL_NOT_FOUND, `Tool "${toolName}" is not registered.`, [], traceId),
    };
  }

  // ── Step 2: Agent authorization ────────────────────────────────────────────
  const auth = authorizeToolCall(toolName, requestingAgent, args);
  if (!auth.authorized) {
    log.toolDenied(toolName, auth.reason);
    recordAuditEvent(workflowContext, {
      eventType: 'TOOL_DENIED',
      toolName, requestingAgent, reason: auth.reason, traceId,
    });
    return {
      success: false,
      toolName,
      error: normalizeError(ERROR_CATEGORIES.TOOL_AUTHORIZATION_FAILED, auth.reason, [], traceId),
    };
  }

  // ── Step 3: Workflow state is not terminal ─────────────────────────────────
  const terminalStatuses = new Set(['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'FAILED']);
  if (workflowContext?.status && terminalStatuses.has(workflowContext.status)) {
    return {
      success: false,
      toolName,
      error: normalizeError(
        ERROR_CATEGORIES.WORKFLOW_TERMINAL,
        `Workflow is in terminal status "${workflowContext.status}" — tool calls are not permitted.`,
        [], traceId
      ),
    };
  }

  // ── Step 4: Input schema validation (AJV + structural fallback) ───────────
  const ajvSchemaName = `toolInput_${toolName}`;
  let inputErrors = [];
  const ajvResult = validate(ajvSchemaName, args);
  if (!ajvResult.valid && ajvResult.errors[0]?.field !== '_schema') {
    // AJV schema exists and validation failed
    inputErrors = ajvResult.errors.map(e => `${e.field}: ${e.issue}`);
  } else {
    // Fall back to structural check when no named AJV schema exists
    inputErrors = validateInputStructure(toolName, args, toolDef.inputSchema);
  }
  if (inputErrors.length > 0) {
    log.toolError(toolName, `Input validation failed: ${inputErrors.join('; ')}`);
    return {
      success: false,
      toolName,
      error: normalizeError(ERROR_CATEGORIES.TOOL_INPUT_INVALID,
        'Tool arguments did not match the approved schema.', inputErrors, traceId),
    };
  }

  // ── Step 5: Read/write classification check ────────────────────────────────
  // Write tools require the workflow to be in an active (non-waiting) state
  if (!toolDef.readOnly && workflowContext?.status === 'WAITING_FOR_HUMAN_REVIEW') {
    // Allow request_human_approval which is idempotent
    if (toolName !== 'request_human_approval') {
      log.warn(`Write tool "${toolName}" blocked — workflow is WAITING_FOR_HUMAN_REVIEW`);
      return {
        success: false,
        toolName,
        error: normalizeError(
          ERROR_CATEGORIES.TOOL_AUTHORIZATION_FAILED,
          `Write tool "${toolName}" is not permitted while waiting for human review.`,
          [], traceId
        ),
      };
    }
  }

  // ── Step 6: Human approval requirement ────────────────────────────────────
  if (toolDef.requiresHumanApproval && !workflowContext?._humanApprovalGranted) {
    // For request_human_approval itself, this flag is not applicable
    if (toolName !== 'request_human_approval') {
      log.warn(`Tool "${toolName}" requires human approval — not yet granted`);
      return {
        success: false,
        toolName,
        error: normalizeError(
          ERROR_CATEGORIES.TOOL_REQUIRES_APPROVAL,
          `Tool "${toolName}" requires explicit human approval before execution.`,
          [], traceId
        ),
      };
    }
  }

  // ── Steps 7-9: Timeout + Execution + Retry ────────────────────────────────
  const timeoutMs = toolDef.timeoutMs || 10_000;
  const maxRetries = toolDef.maxRetries !== undefined ? toolDef.maxRetries : 1;

  let lastError;
  let output;
  let attempt = 0;

  for (let i = 0; i <= maxRetries; i++) {
    attempt = i + 1;
    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Tool timeout after ${timeoutMs}ms`)), timeoutMs)
      );
      output = await Promise.race([
        toolImplementation({ ...args, workflowState: workflowContext }),
        timeoutPromise,
      ]);
      lastError = null;
      break; // success
    } catch (err) {
      lastError = err;
      const isTimeout = err.message.includes('timeout');
      if (isTimeout || i < maxRetries) {
        log.warn(`Tool "${toolName}" attempt ${attempt} failed: ${err.message}${i < maxRetries ? ' — retrying' : ''}`);
      }
      if (!isTimeout && i < maxRetries) {
        await sleep(500 * (i + 1));
      }
    }
  }

  if (lastError) {
    const isTimeout = lastError.message.includes('timeout');
    log.toolError(toolName, lastError.message);
    return {
      success: false,
      toolName,
      attempts: attempt,
      latencyMs: Date.now() - startTime,
      error: normalizeError(
        isTimeout ? ERROR_CATEGORIES.TOOL_TIMEOUT : ERROR_CATEGORIES.TOOL_EXECUTION_ERROR,
        lastError.message, [], traceId
      ),
    };
  }

  // ── Step 10: Output validation ────────────────────────────────────────────
  if (output === null || output === undefined) {
    return {
      success: false,
      toolName,
      error: normalizeError(ERROR_CATEGORIES.TOOL_OUTPUT_INVALID,
        `Tool "${toolName}" returned null or undefined.`, [], traceId),
    };
  }

  // ── Step 11: Sanitize output ──────────────────────────────────────────────
  const sanitized = sanitizeOutput(output);

  // ── Steps 12-13: Audit and trace ─────────────────────────────────────────
  const latencyMs = Date.now() - startTime;

  log.toolSuccess(toolName, `completed in ${latencyMs}ms (attempt ${attempt})`);

  recordAuditEvent(workflowContext, {
    eventType: 'TOOL_EXECUTED',
    toolName,
    requestingAgent,
    readOnly:  toolDef.readOnly,
    attempts:  attempt,
    latencyMs,
    traceId,
    timestamp: new Date().toISOString(),
  });

  // ── Step 14: Normalized result ────────────────────────────────────────────
  return {
    success:   true,
    toolName,
    output:    sanitized,
    readOnly:  toolDef.readOnly,
    attempts:  attempt,
    latencyMs,
    traceId,
  };
}

function recordAuditEvent(workflowContext, event) {
  if (!workflowContext) return;
  if (!workflowContext.auditTrail) workflowContext.auditTrail = [];
  if (event.eventType === 'TOOL_EXECUTED' || workflowContext?.toolResults) {
    // Non-blocking; only append audit-relevant tool events
    if (workflowContext.reviewId) {
      appendEvent(workflowContext.reviewId, event).catch(() => {});
    }
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * @typedef {Object} ToolExecutionResult
 * @property {boolean} success
 * @property {string}  toolName
 * @property {object}  [output]
 * @property {object}  [error]    - normalized error object
 * @property {number}  [latencyMs]
 * @property {number}  [attempts]
 * @property {string}  [traceId]
 */

module.exports = { executeTool, validateInputStructure, sanitizeOutput, normalizeError, ERROR_CATEGORIES };
