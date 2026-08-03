'use strict';

const { callModel }    = require('../services/modelGateway');
const { getPrompt, buildUserMessage } = require('../services/promptRegistry');

const AGENT_ID = 'document-intelligence-agent';

/**
 * Document Intelligence Agent
 *
 * Extracts structured metadata and key clauses from the raw contract text.
 * Runs first in every workflow — its output is the foundation for all other agents.
 *
 * @param {object} workflowState
 * @returns {Promise<AgentResult>}
 */
async function run(workflowState) {
  const contractText = workflowState.contractText;
  if (!contractText) {
    return failure('contractText is missing from workflowState');
  }

  const prompt = getPrompt('document-intelligence-v1');

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user',   content: buildUserMessage(contractText, workflowState.submittedByRole) },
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
    return failure(`Model call failed: ${err.message}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(modelResponse.content);
  } catch {
    return failure('Model returned invalid JSON');
  }

  if (!parsed.extractionStatus) {
    return failure('Model response missing extractionStatus');
  }

  return {
    agentId:       AGENT_ID,
    success:       true,
    findings:      parsed,
    usage:         modelResponse.usage,
    cost:          modelResponse.cost,
    latency:       modelResponse.latency,
    promptName:    prompt.name,
    completedAt:   new Date().toISOString(),
  };
}

function failure(message) {
  return {
    agentId:     AGENT_ID,
    success:     false,
    error:       message,
    findings:    null,
    completedAt: new Date().toISOString(),
  };
}

module.exports = { run, AGENT_ID };
