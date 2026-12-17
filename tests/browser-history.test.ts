import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.setTimeout(60_000);

const script = join(process.cwd(), 'scripts/record-browser-history.mjs');

function record(root: string, env: Record<string, string>, durationMs: number) {
  const input = join(root, 'input');
  mkdirSync(input, { recursive: true });
  writeFileSync(join(input, 'slot-heavy-performance.json'), JSON.stringify({ durationMs }));
  return execFileSync(process.execPath, [script, '--input', input, '--history', join(root, 'history'), '--browser', 'firefox'], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

function readJson(root: string, name: string) {
  return JSON.parse(readFileSync(join(root, 'history', name), 'utf8'));
}

describe('browser performance history recording', () => {
  it('computes overall and release percentiles and compares releases', () => {
    const root = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(root, { GITHUB_REF_NAME: 'v3.1.19', GITHUB_RUN_ID: '1', GITHUB_SHA: 'a' }, 100);
    record(root, { GITHUB_REF_NAME: 'v3.1.19', GITHUB_RUN_ID: '2', GITHUB_SHA: 'a' }, 120);
    record(root, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '3', GITHUB_SHA: 'b' }, 999);
    record(root, { GITHUB_REF_NAME: 'v3.2.0', GITHUB_RUN_ID: '4', GITHUB_SHA: 'c' }, 200);

    const percentiles = readJson(root, 'browser-history-percentiles.json');
    const overall = percentiles.overall.find((entry: any) => entry.browser === 'firefox' && entry.workload === 'slot-heavy');
    expect(overall).toMatchObject({ count: 4, min: 100, max: 999 });

    const releases = percentiles.releases.map((entry: any) => entry.release).sort();
    expect(releases).toEqual(['v3.1.19', 'v3.2.0']);

    expect(percentiles.releaseComparisons).toHaveLength(1);
    const comparison = percentiles.releaseComparisons[0];
    expect(comparison).toMatchObject({
      previousRelease: 'v3.1.19',
      currentRelease: 'v3.2.0',
      regressed: true,
    });
    expect(comparison.previous.p95).toBe(120);
    expect(comparison.current.p95).toBe(200);
  });

  it('does not warn on sub-floor noise or a single-sample baseline, but warns on a real jump', () => {
    // CI #282 shape: 12 -> 16ms is +33% yet only +4ms on a shared runner.
    const noise = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(noise, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '1', GITHUB_SHA: 'a' }, 12);
    record(noise, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '2', GITHUB_SHA: 'a' }, 13);
    record(noise, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '3', GITHUB_SHA: 'a' }, 12);
    const noiseOut = record(noise, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '4', GITHUB_SHA: 'b' }, 16);
    expect(noiseOut).not.toContain('::warning title=OneKit browser trend regression');
    const noiseComparison = readJson(noise, 'browser-history-comparison.json').comparisons[0];
    expect(noiseComparison).toMatchObject({ baseline: 12, baselineCount: 3, absoluteDelta: 4, regressed: false });

    // One previous sample is not a baseline, however large the jump.
    const single = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(single, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '1', GITHUB_SHA: 'a' }, 10);
    const singleOut = record(single, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '2', GITHUB_SHA: 'b' }, 100);
    expect(singleOut).not.toContain('::warning title=OneKit browser trend regression');
    expect(readJson(single, 'browser-history-comparison.json').comparisons[0])
      .toMatchObject({ baselineCount: 1, regressed: false });

    // A sustained-baseline jump past both ratio and absolute floor still warns.
    const real = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(real, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '1', GITHUB_SHA: 'a' }, 40);
    record(real, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '2', GITHUB_SHA: 'a' }, 42);
    record(real, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '3', GITHUB_SHA: 'a' }, 41);
    const realOut = record(real, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '4', GITHUB_SHA: 'b' }, 82);
    expect(realOut).toContain('::warning title=OneKit browser trend regression');
    expect(readJson(real, 'browser-history-comparison.json').comparisons[0])
      .toMatchObject({ baseline: 41, baselineCount: 3, absoluteDelta: 41, regressed: true });
  });

  it('replaces records when the same CI run is recorded twice', () => {
    const root = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(root, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '7', GITHUB_SHA: 'a' }, 100);
    record(root, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '7', GITHUB_SHA: 'a' }, 110);
    const history = readJson(root, 'browser-history.json');
    expect(history.records).toHaveLength(1);
    expect(history.records[0].value).toBe(110);
    expect(history.records[0].release).toBeNull();
  });

  it('appends durable JSONL trend records with --append-to', () => {
    const root = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    const input = join(root, 'input');
    mkdirSync(input, { recursive: true });
    writeFileSync(join(input, 'slot-heavy-performance.json'), JSON.stringify({ durationMs: 55 }));
    const appendTo = join(root, 'durable', 'trend.jsonl');
    execFileSync(process.execPath, [script, '--input', input, '--history', join(root, 'history'), '--browser', 'firefox', '--append-to', appendTo], {
      env: { ...process.env, GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '9', GITHUB_SHA: 'a' },
      encoding: 'utf8',
    });
    const lines = readFileSync(appendTo, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ browser: 'firefox', workload: 'slot-heavy', value: 55 });
  });
});
