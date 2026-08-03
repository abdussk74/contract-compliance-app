'use strict';

const { detectConflicts, resolveConflicts } = require('../../server/orchestration/conflictResolver');

// Matches the actual runtime shape: workflowState.agentFindings[id] = result.findings
// where result.findings = { recommendation, riskScore, findings: [...], violations, summary }
function makeFindings(agentId, recommendation, riskScore = 5) {
  return { recommendation, riskScore, findings: [], violations: [], summary: '' };
}

describe('detectConflicts', () => {

  test('detects no conflict when all agents agree', () => {
    const findings = {
      'document-intelligence-agent': makeFindings('document-intelligence-agent', 'APPROVE'),
      'commercial-risk-agent':       makeFindings('commercial-risk-agent',       'APPROVE'),
      'legal-risk-agent':            makeFindings('legal-risk-agent',            'APPROVE'),
      'vendor-risk-agent':           makeFindings('vendor-risk-agent',           'APPROVE'),
    };
    const report = detectConflicts(findings);
    expect(report.hasConflicts).toBe(false);
    expect(report.conflicts).toHaveLength(0);
  });

  test('detects conflict when agents disagree', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'APPROVE'),
      'legal-risk-agent':      makeFindings('legal-risk-agent',      'REJECT'),
    };
    const report = detectConflicts(findings);
    expect(report.hasConflicts).toBe(true);
    expect(report.conflicts.length).toBeGreaterThan(0);
  });

  test('returns empty when no agents have findings', () => {
    const report = detectConflicts({});
    expect(report.hasConflicts).toBe(false);
    expect(report.recommendations).toHaveLength(0);
  });

  test('ignores agents with null findings', () => {
    const findings = {
      'document-intelligence-agent': null,
      'commercial-risk-agent':       makeFindings('commercial-risk-agent', 'APPROVE'),
    };
    const report = detectConflicts(findings);
    expect(report.hasConflicts).toBe(false);
    expect(report.recommendations).toHaveLength(1);
  });

});

describe('resolveConflicts', () => {

  test('consensus case returns APPROVE when all agents approve', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'APPROVE'),
      'legal-risk-agent':      makeFindings('legal-risk-agent',      'APPROVE'),
      'vendor-risk-agent':     makeFindings('vendor-risk-agent',     'APPROVE'),
    };
    const report     = detectConflicts(findings);
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('APPROVE');
    expect(resolution.hadConflicts).toBe(false);
  });

  test('REJECT wins over APPROVE', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'APPROVE'),
      'legal-risk-agent':      makeFindings('legal-risk-agent',      'REJECT'),
    };
    const report     = detectConflicts(findings);
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('REJECT');
    expect(resolution.hadConflicts).toBe(true);
  });

  test('MANDATORY_REVIEW wins over APPROVE_WITH_REVIEW', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'APPROVE_WITH_REVIEW'),
      'vendor-risk-agent':     makeFindings('vendor-risk-agent',     'MANDATORY_REVIEW'),
    };
    const report     = detectConflicts(findings);
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('MANDATORY_REVIEW');
  });

  test('REJECT beats MANDATORY_REVIEW', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'MANDATORY_REVIEW'),
      'legal-risk-agent':      makeFindings('legal-risk-agent',      'REJECT'),
      'vendor-risk-agent':     makeFindings('vendor-risk-agent',     'APPROVE'),
    };
    const report     = detectConflicts(findings);
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('REJECT');
  });

  test('returns APPROVE_WITH_REVIEW when no recommendations exist', () => {
    const report = { hasConflicts: false, conflicts: [], recommendations: [] };
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('APPROVE_WITH_REVIEW');
    expect(resolution.rule).toBe('NO_DATA');
  });

  test('legal-risk-agent breaks tie when same rank as commercial', () => {
    const findings = {
      'commercial-risk-agent': makeFindings('commercial-risk-agent', 'MANDATORY_REVIEW', 5),
      'legal-risk-agent':      makeFindings('legal-risk-agent',      'MANDATORY_REVIEW', 5),
    };
    const report     = detectConflicts(findings);
    const resolution = resolveConflicts(report);
    expect(resolution.resolved).toBe('MANDATORY_REVIEW');
    // Legal should win the tie-break
    expect(resolution.winningAgent).toBe('legal-risk-agent');
  });

});
