'use strict';

const { callModel }      = require('../services/modelGateway');
const { getPrompt }      = require('../services/promptRegistry');
const { validateSupervisorAction, SUPERVISOR_ACTIONS, AGENT_IDS } = require('../schemas/agentSchemas');

const AGENT_ID = 'supervisor';

/**
 * Supervisor Agent
 *
 * Decides the next action in the workflow given current state.
 * Calls the LLM once per step — the result is validated before any action is taken.
 * Application code (workflowEngine) executes the decided action; the LLM only proposes.
 *
 * @param {object} workflowState
 * @param {object} executionBudget  - current budget tracker (read-only here)
 * @returns {Promise<SupervisorDecision>}
 */
async function decide(workflowState, executionBudget) {
  const prompt = getPrompt('supervisor-v1');

  const stateDigest = buildStateDigest(workflowState, executionBudget);

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user',   content: stateDigest },
  ];

  let modelResponse;
  try {
    modelResponse = await callModel({
      agentName:  AGENT_ID,
      promptName: prompt.name,
      messages,
      temperature: 0.05,
    });
  } catch (err) {
    return {
      action:  SUPERVISOR_ACTIONS.FAIL_SAFELY,
      reason:  `Model call failed: ${err.message}`,
      workflowStatus: 'FAILED',
      valid:   true,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(modelResponse.content);
  } catch {
    return {
      action:  SUPERVISOR_ACTIONS.FAIL_SAFELY,
      reason:  'Supervisor returned invalid JSON — cannot parse decision',
      workflowStatus: 'FAILED',
      valid:   true,
    };
  }

  try {
    validateSupervisorAction(parsed);
  } catch (err) {
    return {
      action:         SUPERVISOR_ACTIONS.FAIL_SAFELY,
      reason:         `Supervisor action failed validation: ${err.message}`,
      workflowStatus: 'FAILED',
      valid:          true,
    };
  }

  return {
    ...parsed,
    usage:   modelResponse.usage,
    cost:    modelResponse.cost,
    latency: modelResponse.latency,
    valid:   true,
  };
}

function buildStateDigest(workflowState, executionBudget) {
  const completedAgents = Object.keys(workflowState.agentFindings || {});
  const pendingAgents   = Object.values(AGENT_IDS).filter(id => !completedAgents.includes(id));

  const findingsSummary = Object.entries(workflowState.agentFindings || {}).map(([agentId, f]) => {
    if (!f) return `${agentId}: no findings`;
    return `${agentId}: riskScore=${f.riskScore ?? 'N/A'} recommendation=${f.recommendation ?? 'N/A'} ` +
      `findings=${(f.findings || []).map(x => `[${x.risk}]${x.area}`).join(', ')}`;
  });

  const policyEngine = workflowState.policyEngineResults || null;
  const violations   = policyEngine?.violations || [];

  const budget = executionBudget || {};

  return [
    '=== CURRENT WORKFLOW STATE ===',
    `Review ID      : ${workflowState.reviewId}`,
    `Contract ID    : ${workflowState.contractId}`,
    `Vendor         : ${workflowState.vendor}`,
    `Contract Value : USD ${(workflowState.contractValue || 0).toLocaleString()}`,
    `Status         : ${workflowState.status}`,
    `Submitted By   : ${workflowState.submittedBy} (${workflowState.submittedByRole || 'unknown role'})`,
    '',
    '=== EXECUTION BUDGET ===',
    `Steps remaining      : ${budget.stepsRemaining ?? '?'}`,
    `Model calls remaining: ${budget.modelCallsRemaining ?? '?'}`,
    `Tool calls remaining : ${budget.toolCallsRemaining ?? '?'}`,
    `Time remaining (ms)  : ${budget.timeRemainingMs ?? '?'}`,
    '',
    '=== AGENTS COMPLETED ===',
    completedAgents.length > 0 ? completedAgents.join(', ') : '(none)',
    '',
    '=== AGENTS PENDING ===',
    pendingAgents.length > 0 ? pendingAgents.join(', ') : '(all complete)',
    '',
    '=== AGENT FINDINGS SUMMARY ===',
    findingsSummary.length > 0 ? findingsSummary.join('\n') : '(none yet)',
    '',
    '=== POLICY ENGINE RESULTS ===',
    policyEngine
      ? `Decision: ${policyEngine.decision} | Auto-reject: ${policyEngine.autoReject} | ` +
        `Violations: ${violations.map(v => v.ruleId).join(', ') || 'none'}`
      : '(not yet run)',
    '',
    '=== WORKFLOW STEPS TAKEN ===',
    (workflowState.steps || []).slice(-5).map(s =>
      `[${s.stepNumber}] ${s.action} → ${s.targetAgent || s.toolName || 'N/A'} (${s.outcome || 'pending'})`
    ).join('\n') || '(none)',
    '',
    '=== INSTRUCTION ===',
    'Based on the state above, decide the single best next action. ' +
    'Return a JSON object matching the schema in your system prompt.',
  ].join('\n');
}

module.exports = { decide, AGENT_ID };
