'use strict';

const { config } = require('../config/config');

/**
 * Tracks and enforces execution budget for a single workflow run.
 * Immutable after exhaustion — callers must check canProceed() before each step.
 */
class ExecutionBudget {
  constructor(opts = {}) {
    this._maxSteps      = opts.maxSteps      != null ? opts.maxSteps      : config.workflow.maxSteps;
    this._maxModelCalls = opts.maxModelCalls != null ? opts.maxModelCalls : config.workflow.maxModelCalls;
    this._maxToolCalls  = opts.maxToolCalls  != null ? opts.maxToolCalls  : config.workflow.maxToolCalls;
    this._timeoutMs     = opts.timeoutMs     != null ? opts.timeoutMs     : config.workflow.timeoutMs;

    this._steps      = 0;
    this._modelCalls = 0;
    this._toolCalls  = 0;
    this._startTime  = Date.now();
  }

  // ── Counters ──────────────────────────────────────────────────────────────

  incrementSteps()      { this._steps++;      }
  incrementModelCalls() { this._modelCalls++; }
  incrementToolCalls()  { this._toolCalls++;  }

  // ── Checks ────────────────────────────────────────────────────────────────

  get stepsRemaining()      { return Math.max(0, this._maxSteps      - this._steps);      }
  get modelCallsRemaining() { return Math.max(0, this._maxModelCalls - this._modelCalls); }
  get toolCallsRemaining()  { return Math.max(0, this._maxToolCalls  - this._toolCalls);  }
  get elapsedMs()           { return Date.now() - this._startTime;                        }
  get timeRemainingMs()     { return Math.max(0, this._timeoutMs - this.elapsedMs);        }

  isExhausted() {
    return (
      this._steps      >= this._maxSteps      ||
      this._modelCalls >= this._maxModelCalls ||
      this._toolCalls  >= this._maxToolCalls  ||
      this.elapsedMs   >= this._timeoutMs
    );
  }

  canProceed() { return !this.isExhausted(); }

  exhaustionReason() {
    if (this._steps      >= this._maxSteps)      return `Max steps reached (${this._maxSteps})`;
    if (this._modelCalls >= this._maxModelCalls) return `Max model calls reached (${this._maxModelCalls})`;
    if (this._toolCalls  >= this._maxToolCalls)  return `Max tool calls reached (${this._maxToolCalls})`;
    if (this.elapsedMs   >= this._timeoutMs)     return `Timeout reached (${this._timeoutMs}ms)`;
    return null;
  }

  // ── Serializable snapshot ─────────────────────────────────────────────────

  toJSON() {
    return {
      steps:               this._steps,
      modelCalls:          this._modelCalls,
      toolCalls:           this._toolCalls,
      elapsedMs:           this.elapsedMs,
      stepsRemaining:      this.stepsRemaining,
      modelCallsRemaining: this.modelCallsRemaining,
      toolCallsRemaining:  this.toolCallsRemaining,
      timeRemainingMs:     this.timeRemainingMs,
      exhausted:           this.isExhausted(),
    };
  }
}

module.exports = { ExecutionBudget };
