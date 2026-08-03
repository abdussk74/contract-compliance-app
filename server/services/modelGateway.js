'use strict';

const OpenAI     = require('openai');
const { config } = require('../config/config');
const log        = require('../observability/logger');

const client = new OpenAI({ apiKey: config.openai.apiKey, timeout: config.openai.timeoutMs });

// Pricing per 1M tokens (USD) — update when OpenAI changes rates.
const PRICING = {
  'gpt-4o-mini':          { input: 0.15,  output: 0.60  },
  'gpt-4o':               { input: 2.50,  output: 10.00 },
  'gpt-4-turbo':          { input: 10.00, output: 30.00 },
  'text-embedding-3-small':{ input: 0.02,  output: 0     },
};

function estimateCost(usage, model) {
  const rates = PRICING[model] || PRICING['gpt-4o-mini'];
  const inputCost  = ((usage?.prompt_tokens     || 0) / 1_000_000) * rates.input;
  const outputCost = ((usage?.completion_tokens || 0) / 1_000_000) * rates.output;
  return Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000; // round to 6dp
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * Central model call with retry and observability.
 *
 * @param {object} opts
 * @param {string}   opts.agentName    - Caller label for tracing
 * @param {string}   opts.promptName   - Prompt version identifier
 * @param {object[]} opts.messages     - OpenAI messages array
 * @param {number}   [opts.temperature=0.1]
 * @param {object}   [opts.responseFormat={ type:'json_object' }]
 * @returns {Promise<ModelResponse>}
 */
async function callModel({ agentName, promptName, messages, temperature = 0.1, responseFormat }) {
  const model       = config.openai.model;
  const maxRetries  = config.openai.maxRetries;
  const retryDelay  = config.openai.retryDelayMs;
  const format      = responseFormat || { type: 'json_object' };

  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const callStart = Date.now();
    try {
      const response = await client.chat.completions.create({
        model,
        messages,
        temperature,
        response_format: format,
      });

      const latency = Date.now() - callStart;
      const usage   = response.usage || {};
      const cost    = estimateCost(usage, model);

      log.modelCall(agentName, promptName, { tokens: usage.total_tokens, cost, latency, attempt });

      return {
        content:    response.choices[0].message.content,
        usage,
        cost,
        latency,
        model,
        promptName,
        agentName,
        attempt,
      };
    } catch (err) {
      lastError = err;
      log.modelRetry(agentName, attempt, maxRetries, err.message);
      if (attempt < maxRetries) await sleep(retryDelay * attempt);
    }
  }

  throw Object.assign(lastError, { agentName, promptName });
}

/**
 * @typedef {Object} ModelResponse
 * @property {string} content
 * @property {object} usage
 * @property {number} cost
 * @property {number} latency
 * @property {string} model
 * @property {string} promptName
 * @property {string} agentName
 * @property {number} attempt
 */

module.exports = { callModel, estimateCost };
