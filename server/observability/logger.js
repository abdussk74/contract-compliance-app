'use strict';

// ANSI colour codes — no extra packages needed.
const C = {
  reset:  '\x1b[0m',
  bold:   '\x1b[1m',
  dim:    '\x1b[2m',
  cyan:   '\x1b[36m',
  green:  '\x1b[32m',
  yellow: '\x1b[33m',
  red:    '\x1b[31m',
  blue:   '\x1b[34m',
  magenta:'\x1b[35m',
  white:  '\x1b[37m',
  bgRed:  '\x1b[41m',
};

const W = 62; // box width

function pad(str, width) {
  const visible = strip(str).length;
  return str + ' '.repeat(Math.max(0, width - visible));
}

// Strip ANSI codes for length calculation.
function strip(s) { return String(s).replace(/\x1b\[[0-9;]*m/g, ''); }

function box(lines, colour = C.cyan) {
  const inner = W - 2;
  const top    = colour + '╔' + '═'.repeat(inner) + '╗' + C.reset;
  const bottom = colour + '╚' + '═'.repeat(inner) + '╝' + C.reset;
  const rows   = lines.map(l => colour + '║' + C.reset + ' ' + pad(l, inner - 2) + ' ' + colour + '║' + C.reset);
  console.log([top, ...rows, bottom].join('\n'));
}

function divider(label, colour = C.blue) {
  const inner = W - 4;
  const text  = label ? ` ${label} ` : '';
  const dashes = inner - text.length;
  const left  = Math.floor(dashes / 2);
  const right = dashes - left;
  console.log(colour + '┌─' + '─'.repeat(left) + text + '─'.repeat(right) + '─┐' + C.reset);
}

function dividerEnd(colour = C.blue) {
  console.log(colour + '└' + '─'.repeat(W - 2) + '┘' + C.reset);
}

function row(label, value, colour = C.white) {
  const lbl = C.dim + label.padEnd(12) + C.reset;
  console.log(C.blue + '│' + C.reset + ' ' + lbl + ' ' + colour + value + C.reset);
}

function line(text) { console.log(C.blue + '│' + C.reset + ' ' + text); }

// ── Public API ────────────────────────────────────────────────────────────────

function workflowStart({ reviewId, contractId, vendor, contractValue, submittedBy }) {
  console.log('');
  box([
    C.bold + C.cyan + '  ACME CONTRACT REVIEW — STARTING' + C.reset,
    '',
    `  Review ID  : ${C.bold}${reviewId}${C.reset}`,
    `  Contract   : ${contractId}`,
    `  Vendor     : ${C.yellow}${vendor}${C.reset}`,
    `  Value      : USD ${Number(contractValue || 0).toLocaleString()}`,
    `  Submitted  : ${submittedBy || '(not specified)'}`,
  ]);
  console.log('');
}

function workflowEnd({ reviewId, status, decision, steps, totalCostUSD, elapsedMs }) {
  console.log('');
  const statusColour = status === 'APPROVED'  ? C.green
    : status === 'REJECTED'                   ? C.red
    : status === 'APPROVED_WITH_EXCEPTION'    ? C.yellow
    : status === 'WAITING_FOR_HUMAN_REVIEW'   ? C.magenta
    : C.red;

  box([
    C.bold + '  REVIEW COMPLETE' + C.reset,
    '',
    `  Review ID  : ${C.bold}${reviewId}${C.reset}`,
    `  Status     : ${statusColour}${C.bold}${status}${C.reset}`,
    `  Decision   : ${statusColour}${decision || '—'}${C.reset}`,
    `  Steps      : ${steps}`,
    `  Cost       : $${(totalCostUSD || 0).toFixed(6)}`,
    `  Duration   : ${((elapsedMs || 0) / 1000).toFixed(1)}s`,
  ], statusColour);
  console.log('');
}

function stepStart({ stepNumber, action, targetAgent, toolName, reason }) {
  console.log('');
  divider(`STEP ${stepNumber}`, C.blue);
  row('Action', C.bold + action + C.reset);
  if (targetAgent) row('Agent',  C.cyan   + targetAgent + C.reset);
  if (toolName)    row('Tool',   C.magenta + toolName   + C.reset);
  if (reason)      row('Reason', C.dim + truncate(reason, 50) + C.reset);
  dividerEnd(C.blue);
}

function agentStart(agentId) {
  console.log(`  ${C.cyan}◆ [${agentId}]${C.reset} ${C.dim}running...${C.reset}`);
}

function agentSuccess(agentId, { riskScore, recommendation, findingCount, cost, latency, extra = '' }) {
  const recColour = recommendation === 'APPROVE' ? C.green
    : recommendation === 'REJECT'                ? C.red
    : C.yellow;
  console.log(
    `  ${C.green}✓${C.reset} ${C.bold}${agentId}${C.reset}` +
    ` | risk ${C.bold}${riskScore ?? '—'}${C.reset}/10` +
    ` | ${recColour}${recommendation || '—'}${C.reset}` +
    (findingCount != null ? ` | ${findingCount} finding(s)` : '') +
    (cost    ? ` | $${cost.toFixed(6)}`      : '') +
    (latency ? ` | ${latency}ms`             : '') +
    (extra   ? ` | ${extra}`                 : '')
  );
}

function agentError(agentId, message) {
  console.log(`  ${C.red}✗ [${agentId}]${C.reset} ${C.red}${message}${C.reset}`);
}

function toolStart(toolName, args) {
  const safeArgs = { ...args };
  delete safeArgs.workflowState; // too large to log
  const argsStr = Object.keys(safeArgs).length
    ? ' ' + C.dim + JSON.stringify(safeArgs).slice(0, 80) + C.reset
    : '';
  console.log(`  ${C.magenta}◆ [tool]${C.reset} ${C.bold}${toolName}${C.reset}${argsStr}`);
}

function toolSuccess(toolName, summary) {
  console.log(`  ${C.green}✓ [tool]${C.reset} ${toolName} → ${summary}`);
}

function toolError(toolName, message) {
  console.log(`  ${C.red}✗ [tool]${C.reset} ${C.red}${toolName}: ${message}${C.reset}`);
}

function toolDenied(toolName, reason) {
  console.log(`  ${C.yellow}⊘ [tool]${C.reset} ${toolName} ${C.yellow}DENIED${C.reset} — ${reason}`);
}

function modelCall(agentName, promptName, { tokens, cost, latency, attempt }) {
  const retryStr = attempt > 1 ? ` ${C.yellow}(attempt ${attempt})${C.reset}` : '';
  console.log(
    `  ${C.dim}[model]${C.reset} ${agentName}/${promptName}` +
    ` → ${tokens ?? '?'} tokens | $${(cost || 0).toFixed(6)} | ${latency}ms${retryStr}`
  );
}

function modelRetry(agentName, attempt, maxRetries, errorMsg) {
  console.log(
    `  ${C.yellow}⟳ [model]${C.reset} ${agentName} retry ${attempt}/${maxRetries}` +
    ` — ${C.dim}${truncate(errorMsg, 60)}${C.reset}`
  );
}

function supervisorDecision({ action, targetAgent, toolName, reason }) {
  const target = targetAgent || toolName || '';
  const arrow  = target ? ` → ${C.bold}${target}${C.reset}` : '';
  console.log(
    `  ${C.blue}► [supervisor]${C.reset} ${C.bold}${action}${C.reset}${arrow}` +
    `\n  ${C.dim}  reason: ${truncate(reason, 70)}${C.reset}`
  );
}

function policyEngineResult({ overallDecision, firedRuleCount, criticalRuleCount, summary, blocksApproval }) {
  const colour = overallDecision === 'REJECT' || blocksApproval ? C.red
    : overallDecision === 'MANDATORY_LEGAL_REVIEW'               ? C.red
    : overallDecision === 'MANDATORY_REVIEW'                     ? C.yellow
    : C.green;
  console.log('');
  divider('POLICY ENGINE', colour);
  row('Decision',  colour + C.bold + overallDecision + C.reset);
  row('Rules hit', `${firedRuleCount} (${criticalRuleCount} critical)`);
  row('Blocks',    blocksApproval ? C.red + 'YES' + C.reset : C.green + 'NO' + C.reset);
  if (summary) line(C.dim + truncate(summary, 58) + C.reset);
  dividerEnd(colour);
  console.log('');
}

function conflictResolution({ hadConflicts, resolved, explanation }) {
  const icon = hadConflicts ? C.yellow + '⚡' : C.green + '✓';
  console.log(`  ${icon}${C.reset} conflict resolver → ${C.bold}${resolved}${C.reset} — ${C.dim}${truncate(explanation, 60)}${C.reset}`);
}

function humanDecision({ reviewId, decision, reviewerId, reviewerRole, overrodeAI }) {
  const colour = decision === 'APPROVED' || decision === 'APPROVED_WITH_EXCEPTION' ? C.green
    : decision === 'REJECTED'                                                       ? C.red
    : C.yellow;
  console.log('');
  console.log(`  ${colour}${C.bold}▶ HUMAN DECISION${C.reset} — ${colour}${decision}${C.reset}`);
  console.log(`  ${C.dim}Reviewer  : ${reviewerId} (${reviewerRole})${C.reset}`);
  console.log(`  ${C.dim}Override  : ${overrodeAI ? C.yellow + 'YES — overrode AI recommendation' : C.green + 'NO'}${C.reset}`);
  console.log(`  ${C.dim}Review ID : ${reviewId}${C.reset}`);
}

function humanEscalation({ reviewId, reason, urgency }) {
  console.log('');
  console.log(`  ${C.bgRed}${C.white} HUMAN REVIEW REQUIRED ${C.reset}`);
  console.log(`  ${C.red}Review ID${C.reset} : ${reviewId}`);
  console.log(`  ${C.red}Urgency  ${C.reset} : ${urgency}`);
  console.log(`  ${C.red}Reason   ${C.reset} : ${truncate(reason, 70)}`);
}

function budgetStatus({ stepsRemaining, modelCallsRemaining, toolCallsRemaining, timeRemainingMs }) {
  console.log(
    `  ${C.dim}budget: ${stepsRemaining} steps | ${modelCallsRemaining} model calls | ` +
    `${toolCallsRemaining} tool calls | ${(timeRemainingMs / 1000).toFixed(0)}s remaining${C.reset}`
  );
}

function warn(message) {
  console.log(`  ${C.yellow}⚠${C.reset}  ${message}`);
}

function error(message) {
  console.log(`  ${C.red}✗${C.reset}  ${C.red}${message}${C.reset}`);
}

function truncate(s, max) {
  const str = String(s || '');
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

module.exports = {
  workflowStart, workflowEnd,
  stepStart,
  agentStart, agentSuccess, agentError,
  toolStart, toolSuccess, toolError, toolDenied,
  modelCall, modelRetry,
  supervisorDecision,
  policyEngineResult,
  conflictResolution,
  humanEscalation,
  humanDecision,
  budgetStatus,
  warn, error,
};
