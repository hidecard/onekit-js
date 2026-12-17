import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const value = process.argv[index];
  if (value.startsWith('--')) args.set(value.slice(2), process.argv[index + 1] ?? true);
}

const inputDir = resolve(String(args.get('input') ?? 'test-results'));
const historyDir = resolve(String(args.get('history') ?? 'benchmark-results/browser-history'));
const budgetPath = resolve(String(args.get('budgets') ?? 'scripts/browser-performance-budgets.json'));
const browser = String(args.get('browser') ?? process.env.BROWSER ?? 'chromium');
// Optional durable trend storage: append each new record as one JSON line to
// an application-owned file (e.g. a checked-in or artifact-collected .jsonl),
// so history survives CI cache eviction. Append-only; same-run re-records
// append again and consumers dedupe by runId+workload+metric.
const appendTo = args.get('append-to') ? resolve(String(args.get('append-to'))) : null;
const configuredBudgets = JSON.parse(await readFile(budgetPath, 'utf8'));
const maxRegressionRatio = Number(args.get('max-regression-ratio') ?? configuredBudgets.history?.maxRegressionRatio ?? 0.25);
// Sub-100ms workloads on shared CI runners routinely swing tens of percent
// between runs (CI #282: 14 warnings, deltas 4-33ms, all far under budget).
// A ratio alone against a single previous sample is noise, so a trend
// warning also needs an absolute-delta floor and a median baseline built
// from several previous samples. Hard per-workload budgets are unchanged.
const minAbsoluteDeltaMs = Number(args.get('min-absolute-delta-ms') ?? configuredBudgets.history?.minAbsoluteDeltaMs ?? 25);
const minAbsoluteDeltaBytes = Number(args.get('min-absolute-delta-bytes') ?? configuredBudgets.history?.minAbsoluteDeltaBytes ?? 1048576);
const minBaselineSamples = Number(configuredBudgets.history?.minBaselineSamples ?? 3);
const baselineWindow = Number(configuredBudgets.history?.baselineWindow ?? 5);
const maxRecords = Number(configuredBudgets.history?.maxRecords ?? 1000);

function minAbsoluteDelta(unit) {
  return unit === 'bytes' ? minAbsoluteDeltaBytes : minAbsoluteDeltaMs;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
const historyPath = join(historyDir, 'browser-history.json');
const comparisonPath = join(historyDir, 'browser-history-comparison.json');
const percentilesPath = join(historyDir, 'browser-history-percentiles.json');

async function filesUnder(directory) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) files.push(...await filesUnder(path));
      else if (entry.isFile() && entry.name.endsWith('-performance.json')) files.push(path);
    }
    return files;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function metricFor(workload, result) {
  if (typeof result.durationMs === 'number') return { name: 'durationMs', value: result.durationMs, unit: 'ms' };
  if (typeof result.retainedHeapGrowthBytes === 'number') {
    return { name: 'retainedHeapGrowthBytes', value: result.retainedHeapGrowthBytes, unit: 'bytes' };
  }
  return null;
}

const files = await filesUnder(inputDir);
if (files.length === 0) throw new Error(`No browser performance reports found under ${inputDir}`);

let history = { schemaVersion: 1, records: [] };
try {
  history = JSON.parse(await readFile(historyPath, 'utf8'));
  if (!Array.isArray(history.records)) history.records = [];
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const ref = process.env.GITHUB_REF_NAME ?? 'local';
// A record belongs to a release only on a version tag (or explicit override);
// branch/PR records still feed the overall percentiles but never pollute
// release-to-release comparisons.
const release = process.env.ONEKIT_RELEASE ?? (/^v\d+\.\d+\.\d+/.test(ref) ? ref : null);
const run = {
  commit: process.env.GITHUB_SHA ?? 'local',
  runId: process.env.GITHUB_RUN_ID ?? 'local',
  ref,
  release,
  browser,
  recordedAt: new Date().toISOString(),
};

function percentile(sortedValues, ratio) {
  if (sortedValues.length === 0) return null;
  const index = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil(ratio * sortedValues.length) - 1));
  return sortedValues[index];
}

function summarize(records) {
  const values = records.map((record) => record.value).filter((value) => typeof value === 'number').sort((a, b) => a - b);
  if (values.length === 0) return null;
  return {
    count: values.length,
    min: values[0],
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    max: values[values.length - 1],
  };
}

function groupBy(records, keyOf) {
  const groups = new Map();
  for (const record of records) {
    const key = keyOf(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return groups;
}
const records = [];
for (const file of files) {
  const result = JSON.parse(await readFile(file, 'utf8'));
  const workload = basename(file, '-performance.json');
  const metric = metricFor(workload, result);
  if (!metric) continue;
  records.push({ ...run, workload, ...metric, source: relative(process.cwd(), file), result });
}
if (records.length === 0) throw new Error(`No supported timing or heap metrics found under ${inputDir}`);

await mkdir(historyDir, { recursive: true });
// Re-recording the same CI run replaces its records instead of duplicating them.
const priorRecords = run.runId === 'local'
  ? history.records
  : history.records.filter((item) => !(item.runId === run.runId && item.browser === browser));

const comparisons = records.map((record) => {
  const previousSamples = priorRecords
    .filter((item) => item.workload === record.workload && item.browser === record.browser && item.name === record.name && typeof item.value === 'number')
    .slice(-baselineWindow);
  const previous = previousSamples.at(-1);
  const baseline = previousSamples.length > 0 ? median(previousSamples.map((item) => item.value)) : null;
  const ratio = baseline !== null && baseline > 0 ? (record.value - baseline) / baseline : null;
  const absoluteDelta = baseline !== null ? record.value - baseline : null;
  const floor = minAbsoluteDelta(record.unit);
  const regressed = ratio !== null
    && previousSamples.length >= minBaselineSamples
    && ratio > maxRegressionRatio
    && absoluteDelta >= floor;
  return {
    workload: record.workload,
    browser: record.browser,
    metric: record.name,
    current: record.value,
    previous: previous?.value ?? null,
    baseline,
    baselineCount: previousSamples.length,
    absoluteDelta,
    minAbsoluteDelta: floor,
    changeRatio: ratio,
    maxRegressionRatio,
    regressed,
  };
});
const nextRecords = [...priorRecords, ...records].slice(-maxRecords);

// Overall percentiles per browser/workload/metric across all stored history,
// plus per-release percentiles and latest-vs-previous release comparisons.
const overall = [];
for (const group of groupBy(nextRecords, (r) => `${r.browser}\u0000${r.workload}\u0000${r.name}`).values()) {
  const { browser: groupBrowser, workload, name, unit } = group[0];
  overall.push({ browser: groupBrowser, workload, metric: name, unit, ...summarize(group) });
}
const releaseRecords = nextRecords.filter((record) => record.release);
const releases = [];
for (const group of groupBy(releaseRecords, (r) => `${r.browser}\u0000${r.workload}\u0000${r.name}\u0000${r.release}`).values()) {
  const { browser: groupBrowser, workload, name, unit, release: groupRelease } = group[0];
  const lastRecordedAt = group.map((record) => record.recordedAt ?? '').sort().at(-1);
  releases.push({ browser: groupBrowser, workload, metric: name, unit, release: groupRelease, lastRecordedAt, ...summarize(group) });
}
const releaseComparisons = [];
for (const group of groupBy(releases, (r) => `${r.browser}\u0000${r.workload}\u0000${r.metric}`).values()) {
  const ordered = [...group].sort((a, b) => String(a.lastRecordedAt).localeCompare(String(b.lastRecordedAt)));
  if (ordered.length < 2) continue;
  const previous = ordered[ordered.length - 2];
  const current = ordered[ordered.length - 1];
  const p50ChangeRatio = previous.p50 > 0 ? (current.p50 - previous.p50) / previous.p50 : null;
  const p95ChangeRatio = previous.p95 > 0 ? (current.p95 - previous.p95) / previous.p95 : null;
  releaseComparisons.push({
    browser: current.browser,
    workload: current.workload,
    metric: current.metric,
    unit: current.unit,
    previousRelease: previous.release,
    currentRelease: current.release,
    previous: { count: previous.count, p50: previous.p50, p95: previous.p95 },
    current: { count: current.count, p50: current.p50, p95: current.p95 },
    p50ChangeRatio,
    p95ChangeRatio,
    maxRegressionRatio,
    minAbsoluteDelta: minAbsoluteDelta(current.unit),
    regressed: p95ChangeRatio !== null
      && p95ChangeRatio > maxRegressionRatio
      && current.p95 - previous.p95 >= minAbsoluteDelta(current.unit),
  });
}
await writeFile(historyPath, `${JSON.stringify({ schemaVersion: 1, records: nextRecords }, null, 2)}\n`);
await writeFile(comparisonPath, `${JSON.stringify({ ...run, maxRegressionRatio, comparisons, releaseComparisons }, null, 2)}\n`);
if (appendTo && records.length) {
  await mkdir(join(appendTo, '..'), { recursive: true });
  await appendFile(appendTo, records.map((record) => JSON.stringify(record)).join('\n') + '\n');
}
await writeFile(percentilesPath, `${JSON.stringify({ generatedAt: run.recordedAt, maxRegressionRatio, overall, releases, releaseComparisons }, null, 2)}\n`);

for (const comparison of comparisons) {
  if (!comparison.regressed) continue;
  const message = `${comparison.workload}/${comparison.metric} increased ${(comparison.changeRatio * 100).toFixed(1)}% vs median baseline of ${comparison.baselineCount} (${comparison.baseline} -> ${comparison.current})`;
  console.warn(`[browser-performance-history-warning] ${message}`);
  process.stdout.write(`::warning title=OneKit browser trend regression::${message}\n`);
}
for (const comparison of releaseComparisons) {
  if (!comparison.regressed) continue;
  const message = `${comparison.browser}/${comparison.workload}/${comparison.metric} p95 increased ${(comparison.p95ChangeRatio * 100).toFixed(1)}% ${comparison.previousRelease} -> ${comparison.currentRelease} (${comparison.previous.p95} -> ${comparison.current.p95})`;
  console.warn(`[browser-performance-release-warning] ${message}`);
  process.stdout.write(`::warning title=OneKit browser release trend regression::${message}\n`);
}
console.log(`[browser-performance-history] ${JSON.stringify({ ...run, records: records.length, comparisons, releaseComparisons })}`);
