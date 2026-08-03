'use strict';

/**
 * Evaluation report generator.
 * Reads the most recent JSON report from evaluation/reports/ and
 * produces a human-readable markdown summary.
 *
 * Usage: node evaluation/report.js [path-to-report.json]
 */

const fs   = require('fs');
const path = require('path');

const reportsDir = path.join(__dirname, 'reports');
const arg = process.argv[2];

let reportPath;
if (arg) {
  reportPath = path.isAbsolute(arg) ? arg : path.join(process.cwd(), arg);
} else {
  // Find most recent report
  if (!fs.existsSync(reportsDir)) {
    console.error('No reports directory found. Run "npm run eval" first.');
    process.exit(1);
  }
  const files = fs.readdirSync(reportsDir)
    .filter(f => f.startsWith('eval-') && f.endsWith('.json'))
    .sort()
    .reverse();
  if (files.length === 0) {
    console.error('No evaluation reports found. Run "npm run eval" first.');
    process.exit(1);
  }
  reportPath = path.join(reportsDir, files[0]);
}

const data = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
const { metrics, results, runAt, filter } = data;

const lines = [];

lines.push('# Contract Compliance Evaluation Report');
lines.push('');
lines.push(`**Run date:** ${runAt}`);
if (filter?.scenario) lines.push(`**Filter:** scenario = ${filter.scenario}`);
if (filter?.tag)      lines.push(`**Filter:** tag = ${filter.tag}`);
lines.push('');
lines.push('## Summary');
lines.push('');
lines.push(`| Metric | Value |`);
lines.push(`|--------|-------|`);
lines.push(`| Total scenarios | ${metrics.total} |`);
lines.push(`| Passed | ${metrics.passed} (${metrics.passRate}%) |`);
lines.push(`| Failed | ${metrics.failed} |`);
lines.push(`| Decision accuracy | ${metrics.decisionAccuracy}% |`);
lines.push(`| Rule precision | ${metrics.precision} |`);
lines.push(`| Rule recall | ${metrics.recall} |`);
lines.push(`| F1 score | ${metrics.f1Score} |`);
lines.push(`| True positive rules | ${metrics.truePositiveRules} |`);
lines.push(`| False positive rules | ${metrics.falsePositiveRules} |`);
lines.push(`| False negative rules | ${metrics.falseNegativeRules} |`);
lines.push(`| Avg latency | ${metrics.avgLatencyMs}ms |`);
lines.push('');
lines.push('## Results by Scenario');
lines.push('');
lines.push('| ID | Name | Tags | Expected | Actual | Rules | Status |');
lines.push('|----|------|------|----------|--------|-------|--------|');

for (const r of results) {
  const status  = r.passed ? '✓ PASS' : '✗ FAIL';
  const tags    = r.tags.join(', ');
  const rules   = r.firedRuleIds.length > 0 ? r.firedRuleIds.join(', ') : '—';
  lines.push(`| ${r.id} | ${r.name} | ${tags} | ${r.expectedDecision} | ${r.actualDecision} | ${rules} | ${status} |`);
}

lines.push('');

const failedResults = results.filter(r => !r.passed);
if (failedResults.length > 0) {
  lines.push('## Failures');
  lines.push('');
  for (const r of failedResults) {
    lines.push(`### ${r.id}: ${r.name}`);
    if (!r.decisionMatch) {
      lines.push(`- **Decision mismatch:** expected \`${r.expectedDecision}\`, got \`${r.actualDecision}\``);
    }
    if (!r.ruleRecall) {
      const missing = r.expectedPolicyRules.filter(x => !new Set(r.firedRuleIds).has(x));
      lines.push(`- **Missing rules:** ${missing.join(', ')}`);
      const unexpected = r.firedRuleIds.filter(x => !new Set(r.expectedPolicyRules).has(x));
      if (unexpected.length > 0) lines.push(`- **Unexpected rules fired:** ${unexpected.join(', ')}`);
    }
    if (r.error) lines.push(`- **Error:** ${r.error}`);
    lines.push('');
  }
}

lines.push('## Scenarios by Tag');
lines.push('');
const byTag = {};
for (const r of results) {
  for (const tag of r.tags) {
    if (!byTag[tag]) byTag[tag] = { passed: 0, total: 0 };
    byTag[tag].total++;
    if (r.passed) byTag[tag].passed++;
  }
}
lines.push('| Tag | Pass | Total | Pass Rate |');
lines.push('|-----|------|-------|-----------|');
for (const [tag, stats] of Object.entries(byTag).sort()) {
  const rate = (stats.passed / stats.total * 100).toFixed(0);
  lines.push(`| ${tag} | ${stats.passed} | ${stats.total} | ${rate}% |`);
}

lines.push('');
lines.push('---');
lines.push(`*Generated from: ${path.basename(reportPath)}*`);

const md = lines.join('\n');
console.log(md);

// Also save alongside the JSON report
const mdPath = reportPath.replace('.json', '.md');
fs.writeFileSync(mdPath, md);
console.error(`\nMarkdown report saved: ${mdPath}`);
