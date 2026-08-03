'use strict';

const { getTool } = require('./toolRegistry');

/**
 * Authorizes a tool call before execution.
 * Application code — not the LLM — owns this gate.
 *
 * @param {string} toolName
 * @param {string} agentId   - ID of the agent requesting the tool
 * @param {object} args      - Tool input arguments
 * @returns {{ authorized: boolean, reason: string }}
 */
function authorizeToolCall(toolName, agentId, args = {}) {
  let tool;
  try {
    tool = getTool(toolName);
  } catch {
    return { authorized: false, reason: `Tool not registered: "${toolName}"` };
  }

  // ── Per-agent allowlist ────────────────────────────────────────────────────
  if (tool.allowedAgents && !tool.allowedAgents.includes(agentId)) {
    return {
      authorized: false,
      reason: `Agent "${agentId}" is not permitted to call tool "${toolName}". Allowed: ${tool.allowedAgents.join(', ')}.`,
    };
  }

  // ── update_review_status: only supervisor may set APPROVED/REJECTED ─────────
  if (toolName === 'update_review_status') {
    const status = (args.status || '').toUpperCase();
    const finalStatuses = ['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED'];
    if (finalStatuses.includes(status) && agentId !== 'supervisor') {
      return {
        authorized: false,
        reason: `Only the supervisor may set terminal status "${status}". Denied for "${agentId}".`,
      };
    }
  }

  // ── request_human_approval: supervisor only ────────────────────────────────
  if (toolName === 'request_human_approval' && agentId !== 'supervisor') {
    return {
      authorized: false,
      reason: `Human approval requests must come from the supervisor, not "${agentId}".`,
    };
  }

  return { authorized: true, reason: 'OK' };
}

module.exports = { authorizeToolCall };
