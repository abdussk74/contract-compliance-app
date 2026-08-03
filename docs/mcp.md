# MCP Integration Guide

**Component:** Acme Contract Compliance — Agentic AI Platform  
**Status:** Stub implementation (feature-flagged off by default)

---

## What is MCP Here?

Model Context Protocol (MCP) is a standard interface for connecting AI agents to external data sources and tool servers. In this platform, MCP adapters would replace the internal ChromaDB retrieval and vendor risk lookup with calls to external MCP servers.

## Current State

MCP adapters are implemented as **stubs** in `server/mcp/mcpAdapters.js`. They:
- Are disabled by default (`MCP_ENABLED=false`)
- Return clearly labelled mock responses when enabled
- Do not connect to any external MCP server
- Are safe to enable in demo mode without side effects

## Enabling MCP Adapters

Set `MCP_ENABLED=true` in `.env`. This activates the stub responses. To connect real MCP servers, replace the `// [MOCK]` comment bodies in each adapter function.

## Planned MCP Servers

| Server | Replaces | Tool |
|--------|---------|------|
| `policy-server` | ChromaDB `retrievalService` | `retrieve_policy` |
| `vendor-server` | Local `vendorTools.getVendorRiskProfile` | `get_vendor_risk` |
| `workflow-server` | Local `workflowRepository.load` | `get_workflow_state` |

## Integration Pattern

```javascript
// Before (local):
const results = await retrievalService.searchPolicies(query, category, topK);

// After (MCP, when enabled):
const { isMcpEnabled, mcpRetrievePolicy } = require('../mcp/mcpAdapters');
const results = isMcpEnabled()
  ? await mcpRetrievePolicy({ query, category, topK })
  : await retrievalService.searchPolicies(query, category, topK);
```

This pattern keeps the fallback working when MCP is disabled, enabling zero-downtime switchover.

## Security Considerations

- MCP tool calls must be routed through `toolExecutor.js` (governed execution layer)
- MCP server responses are untrusted — apply the same AJV schema validation as local tool outputs
- Do not expose workflow state (including contract text) to MCP servers unless the server is in the same trust boundary
