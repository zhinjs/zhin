import { describe, expect, it } from 'vitest';
import { formatLcov, mergeCoverageReports, summarizeCoverage } from './merge-coverage.mjs';

function sampleFile(filePath: string, s: Record<string, number>, f: Record<string, number>, b: Record<string, number[]>) {
  return {
    path: filePath,
    statementMap: {
      '0': { start: { line: 1, column: 0 }, end: { line: 1, column: 10 } },
      '1': { start: { line: 2, column: 0 }, end: { line: 2, column: 10 } },
    },
    fnMap: {
      '0': { name: 'fnA', decl: { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } }, loc: { start: { line: 1, column: 0 }, end: { line: 2, column: 1 } } },
    },
    branchMap: {
      '0': { line: 2, type: 'if', loc: { start: { line: 2, column: 0 }, end: { line: 2, column: 10 } }, locations: [] },
    },
    s,
    f,
    b,
  };
}

describe('merge-coverage', () => {
  it('sums statement, function, and branch counts across shards and produces LCOV', () => {
    const shard1 = { '/repo/a.ts': sampleFile('/repo/a.ts', { '0': 2, '1': 0 }, { '0': 1 }, { '0': [1, 0] }) };
    const shard2 = {
      '/repo/a.ts': sampleFile('/repo/a.ts', { '0': 1, '1': 3 }, { '0': 2 }, { '0': [0, 2] }),
      '/repo/b.ts': sampleFile('/repo/b.ts', { '0': 0, '1': 0 }, { '0': 0 }, { '0': [0, 0] }),
    };

    const merged = mergeCoverageReports([shard1, shard2]);
    expect(merged['/repo/a.ts'].s).toEqual({ '0': 3, '1': 3 });
    expect(merged['/repo/a.ts'].f).toEqual({ '0': 3 });
    expect(merged['/repo/a.ts'].b).toEqual({ '0': [1, 2] });

    const summary = summarizeCoverage(merged);
    expect(summary.total.lines).toEqual({ total: 4, covered: 2, skipped: 0, pct: 50 });
    expect(summary.total.branches).toEqual({ total: 4, covered: 2, skipped: 0, pct: 50 });
    expect(summary.total.functions).toEqual({ total: 2, covered: 1, skipped: 0, pct: 50 });

    const lcov = formatLcov(merged);
    expect(lcov).toContain('SF:/repo/a.ts');
    expect(lcov).toContain('DA:1,3');
    expect(lcov).toContain('DA:2,3');
    expect(lcov).toContain('BRDA:2,0,0,1');
    expect(lcov).toContain('BRDA:2,0,1,2');
    expect(lcov).toContain('SF:/repo/b.ts');
    expect(lcov).toContain('BRDA:2,0,0,-');
  });
});
