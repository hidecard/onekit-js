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
  execFileSync(process.execPath, [script, '--input', input, '--history', join(root, 'history'), '--browser', 'firefox'], {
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

  it('replaces records when the same CI run is recorded twice', () => {
    const root = mkdtempSync(join(tmpdir(), 'onekit-history-'));
    record(root, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '7', GITHUB_SHA: 'a' }, 100);
    record(root, { GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '7', GITHUB_SHA: 'a' }, 110);
    const history = readJson(root, 'browser-history.json');
    expect(history.records).toHaveLength(1);
    expect(history.records[0].value).toBe(110);
    expect(history.records[0].release).toBeNull();
  });
});
