'use strict';

const { TOOL_DEFINITIONS } = require('../schemas/toolSchemas');

const _registry = new Map(Object.values(TOOL_DEFINITIONS).map(t => [t.name, t]));

function getTool(name) {
  const tool = _registry.get(name);
  if (!tool) throw new Error(`Unknown tool: "${name}"`);
  return tool;
}

function listTools()            { return [..._registry.values()]; }
function hasToole(name)         { return _registry.has(name); }
function isReadOnly(name)       { return getTool(name).readOnly === true; }
function requiresApproval(name) { return getTool(name).requiresHumanApproval === true; }

module.exports = { getTool, listTools, isReadOnly, requiresApproval };
