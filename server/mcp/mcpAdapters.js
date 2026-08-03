'use strict';

/**
 * MCP (Model Context Protocol) Adapter Stubs.
 *
 * These adapters are DISABLED by default (MCP_ENABLED=false in .env).
 * Enable with MCP_ENABLED=true to expose the tools defined here via the
 * MCP server interface instead of the internal tool registry.
 *
 * All adapters are clearly marked MOCK — they do not connect to external MCP
 * servers in this demo build. Replace the stub bodies with real MCP client
 * calls when connecting to an external policy, vendor, or workflow MCP server.
 *
 * See docs/mcp.md for integration guidance.
 */

const { config } = require('../config/config');

// ── Feature flag ──────────────────────────────────────────────────────────────
const MCP_ENABLED = process.env.MCP_ENABLED === 'true';

function isMcpEnabled() { return MCP_ENABLED; }

// ── Policy MCP adapter ────────────────────────────────────────────────────────
// Replaces local ChromaDB retrieval with an external MCP policy server.
// MOCK — returns empty results with a clear label.
async function mcpRetrievePolicy({ query, category, topK = 5 }) {
  if (!MCP_ENABLED) throw new Error('MCP adapters are disabled. Set MCP_ENABLED=true to enable.');

  // [MOCK] Replace with: await mcpClient.callTool('policy-server', 'retrieve_policy', { query, category, topK })
  return {
    results:    [],
    source:     'MCP_POLICY_SERVER',
    isMock:     true,
    notice:     'MCP policy adapter is a stub. No real MCP server is connected.',
    query,
    category,
  };
}

// ── Vendor MCP adapter ────────────────────────────────────────────────────────
// Replaces local vendor risk lookup with an external MCP vendor server.
// MOCK — returns a placeholder profile.
async function mcpGetVendorRisk({ vendorName, vendorId }) {
  if (!MCP_ENABLED) throw new Error('MCP adapters are disabled. Set MCP_ENABLED=true to enable.');

  // [MOCK] Replace with: await mcpClient.callTool('vendor-server', 'get_vendor_risk', { vendorName, vendorId })
  return {
    vendor:     vendorName || vendorId || 'unknown',
    riskTier:   'UNKNOWN',
    source:     'MCP_VENDOR_SERVER',
    isMock:     true,
    notice:     'MCP vendor adapter is a stub. No real MCP server is connected.',
  };
}

// ── Workflow MCP adapter ──────────────────────────────────────────────────────
// Exposes workflow state queries to external agent-to-agent (A2A) calls.
// MOCK — returns null with a clear label.
async function mcpGetWorkflowState({ reviewId }) {
  if (!MCP_ENABLED) throw new Error('MCP adapters are disabled. Set MCP_ENABLED=true to enable.');

  // [MOCK] Replace with: await mcpClient.callTool('workflow-server', 'get_workflow_state', { reviewId })
  return {
    reviewId,
    state:   null,
    source:  'MCP_WORKFLOW_SERVER',
    isMock:  true,
    notice:  'MCP workflow adapter is a stub. No real MCP server is connected.',
  };
}

module.exports = {
  isMcpEnabled,
  mcpRetrievePolicy,
  mcpGetVendorRisk,
  mcpGetWorkflowState,
};
