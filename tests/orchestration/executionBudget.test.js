'use strict';

const { ExecutionBudget } = require('../../server/orchestration/executionBudget');

describe('ExecutionBudget', () => {

  // ── Initial state ─────────────────────────────────────────────────────────────
  test('starts with full budget available', () => {
    const b = new ExecutionBudget({ maxSteps: 5, maxModelCalls: 5, maxToolCalls: 5, timeoutMs: 60000 });
    expect(b.stepsRemaining).toBe(5);
    expect(b.modelCallsRemaining).toBe(5);
    expect(b.toolCallsRemaining).toBe(5);
    expect(b.isExhausted()).toBe(false);
    expect(b.canProceed()).toBe(true);
  });

  // ── Step counting ─────────────────────────────────────────────────────────────
  test('increments steps and decrements remaining', () => {
    const b = new ExecutionBudget({ maxSteps: 3, maxModelCalls: 10, maxToolCalls: 10, timeoutMs: 60000 });
    b.incrementSteps();
    b.incrementSteps();
    expect(b.stepsRemaining).toBe(1);
    expect(b.isExhausted()).toBe(false);
  });

  test('exhausts when steps reach max', () => {
    const b = new ExecutionBudget({ maxSteps: 2, maxModelCalls: 10, maxToolCalls: 10, timeoutMs: 60000 });
    b.incrementSteps();
    b.incrementSteps();
    expect(b.isExhausted()).toBe(true);
    expect(b.canProceed()).toBe(false);
    expect(b.exhaustionReason()).toMatch(/Max steps/);
  });

  // ── Model call counting ───────────────────────────────────────────────────────
  test('exhausts when model calls reach max', () => {
    const b = new ExecutionBudget({ maxSteps: 100, maxModelCalls: 2, maxToolCalls: 100, timeoutMs: 60000 });
    b.incrementModelCalls();
    b.incrementModelCalls();
    expect(b.isExhausted()).toBe(true);
    expect(b.exhaustionReason()).toMatch(/Max model calls/);
  });

  // ── Tool call counting ────────────────────────────────────────────────────────
  test('exhausts when tool calls reach max', () => {
    const b = new ExecutionBudget({ maxSteps: 100, maxModelCalls: 100, maxToolCalls: 1, timeoutMs: 60000 });
    b.incrementToolCalls();
    expect(b.isExhausted()).toBe(true);
    expect(b.exhaustionReason()).toMatch(/Max tool calls/);
  });

  // ── Remaining never goes negative ─────────────────────────────────────────────
  test('remaining values floor at 0 after exhaustion', () => {
    const b = new ExecutionBudget({ maxSteps: 1, maxModelCalls: 10, maxToolCalls: 10, timeoutMs: 60000 });
    b.incrementSteps();
    b.incrementSteps(); // over budget
    expect(b.stepsRemaining).toBe(0);
  });

  // ── Serialization ─────────────────────────────────────────────────────────────
  test('toJSON returns a plain object snapshot', () => {
    const b = new ExecutionBudget({ maxSteps: 10, maxModelCalls: 10, maxToolCalls: 10, timeoutMs: 60000 });
    b.incrementSteps();
    b.incrementModelCalls();
    const json = b.toJSON();
    expect(json.steps).toBe(1);
    expect(json.modelCalls).toBe(1);
    expect(json.toolCalls).toBe(0);
    expect(typeof json.elapsedMs).toBe('number');
    expect(json.exhausted).toBe(false);
  });

  // ── Timeout ───────────────────────────────────────────────────────────────────
  test('exhaustionReason returns timeout message when timeoutMs is 0', () => {
    const b = new ExecutionBudget({ maxSteps: 100, maxModelCalls: 100, maxToolCalls: 100, timeoutMs: 0 });
    expect(b.isExhausted()).toBe(true);
    expect(b.exhaustionReason()).toMatch(/Timeout/);
  });

});
