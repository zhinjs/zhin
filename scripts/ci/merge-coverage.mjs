import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Recursively collect every `coverage-final.json` under `dir`.
 * @param {string} dir
 * @returns {string[]}
 */
export function findCoverageJsonFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...findCoverageJsonFiles(fullPath));
    } else if (entry === 'coverage-final.json') {
      results.push(fullPath);
    }
  }
  return results.sort();
}

/**
 * Merge multiple Istanbul `coverage-final.json` objects into one.
 * Pure Node, zero dependencies, so CI can merge shards without `pnpm install`.
 * @param {Array<Record<string, any>>} reports
 */
export function mergeCoverageReports(reports) {
  /** @type {Record<string, any>} */
  const merged = {};
  for (const report of reports) {
    for (const [filePath, entry] of Object.entries(report)) {
      const existing = merged[filePath];
      if (!existing) {
        merged[filePath] = {
          path: entry.path ?? filePath,
          statementMap: { ...entry.statementMap },
          fnMap: { ...entry.fnMap },
          branchMap: { ...entry.branchMap },
          s: { ...entry.s },
          f: { ...entry.f },
          b: Object.fromEntries(
            Object.entries(entry.b ?? {}).map(([k, counts]) => [k, Array.isArray(counts) ? [...counts] : counts]),
          ),
        };
        continue;
      }
      for (const [k, loc] of Object.entries(entry.statementMap ?? {})) {
        if (!(k in existing.statementMap)) existing.statementMap[k] = loc;
      }
      for (const [k, count] of Object.entries(entry.s ?? {})) {
        existing.s[k] = (existing.s[k] ?? 0) + Number(count ?? 0);
      }
      for (const [k, fn] of Object.entries(entry.fnMap ?? {})) {
        if (!(k in existing.fnMap)) existing.fnMap[k] = fn;
      }
      for (const [k, count] of Object.entries(entry.f ?? {})) {
        existing.f[k] = (existing.f[k] ?? 0) + Number(count ?? 0);
      }
      for (const [k, br] of Object.entries(entry.branchMap ?? {})) {
        if (!(k in existing.branchMap)) existing.branchMap[k] = br;
      }
      for (const [k, counts] of Object.entries(entry.b ?? {})) {
        if (!Array.isArray(counts)) continue;
        const prev = existing.b[k];
        if (!Array.isArray(prev)) {
          existing.b[k] = [...counts];
        } else {
          const len = Math.max(prev.length, counts.length);
          const next = new Array(len);
          for (let i = 0; i < len; i += 1) {
            next[i] = Number(prev[i] ?? 0) + Number(counts[i] ?? 0);
          }
          existing.b[k] = next;
        }
      }
    }
  }
  return merged;
}

/**
 * Compute per-line hit counts matching Istanbul's `getLineCoverage()` semantics.
 * @param {any} entry
 * @returns {Map<number, number>}
 */
function computeLineHits(entry) {
  /** @type {Map<number, number>} */
  const lines = new Map();
  for (const [id, loc] of Object.entries(entry.statementMap ?? {})) {
    const line = loc?.start?.line;
    if (typeof line !== 'number') continue;
    const hits = Number(entry.s?.[id] ?? 0);
    const prev = lines.get(line);
    if (prev === undefined || hits > prev) {
      lines.set(line, hits);
    }
  }
  return lines;
}

/**
 * Compute Istanbul-compatible totals and percentages.
 * @param {Record<string, any>} merged
 */
export function summarizeCoverage(merged) {
  let linesTotal = 0;
  let linesCovered = 0;
  let statementsTotal = 0;
  let statementsCovered = 0;
  let functionsTotal = 0;
  let functionsCovered = 0;
  let branchesTotal = 0;
  let branchesCovered = 0;

  for (const entry of Object.values(merged)) {
    const lineHits = computeLineHits(entry);
    for (const hits of lineHits.values()) {
      linesTotal += 1;
      if (hits > 0) linesCovered += 1;
    }
    for (const hits of Object.values(entry.s ?? {})) {
      statementsTotal += 1;
      if (Number(hits) > 0) statementsCovered += 1;
    }
    for (const hits of Object.values(entry.f ?? {})) {
      functionsTotal += 1;
      if (Number(hits) > 0) functionsCovered += 1;
    }
    for (const counts of Object.values(entry.b ?? {})) {
      if (!Array.isArray(counts)) continue;
      for (const hits of counts) {
        branchesTotal += 1;
        if (Number(hits) > 0) branchesCovered += 1;
      }
    }
  }

  const pct = (covered, total) => (total === 0 ? 100 : Math.round((covered / total) * 10000) / 100);
  return {
    total: {
      lines: { total: linesTotal, covered: linesCovered, skipped: 0, pct: pct(linesCovered, linesTotal) },
      statements: { total: statementsTotal, covered: statementsCovered, skipped: 0, pct: pct(statementsCovered, statementsTotal) },
      functions: { total: functionsTotal, covered: functionsCovered, skipped: 0, pct: pct(functionsCovered, functionsTotal) },
      branches: { total: branchesTotal, covered: branchesCovered, skipped: 0, pct: pct(branchesCovered, branchesTotal) },
    },
  };
}

/**
 * Format merged Istanbul coverage as LCOV (`lcov.info`).
 * @param {Record<string, any>} merged
 */
export function formatLcov(merged) {
  const chunks = [];
  for (const filePath of Object.keys(merged).sort()) {
    const entry = merged[filePath];
    const lines = ['TN:', `SF:${entry.path ?? filePath}`];

    let fnFound = 0;
    let fnHit = 0;
    for (const [id, fn] of Object.entries(entry.fnMap ?? {})) {
      const line = fn?.decl?.start?.line ?? fn?.loc?.start?.line ?? 0;
      const name = fn?.name || `(anonymous_${id})`;
      lines.push(`FN:${line},${name}`);
      fnFound += 1;
    }
    for (const [id, fn] of Object.entries(entry.fnMap ?? {})) {
      const name = fn?.name || `(anonymous_${id})`;
      const hits = Number(entry.f?.[id] ?? 0);
      lines.push(`FNDA:${hits},${name}`);
      if (hits > 0) fnHit += 1;
    }
    lines.push(`FNF:${fnFound}`, `FNH:${fnHit}`);

    const lineHits = computeLineHits(entry);
    const sortedLines = [...lineHits.keys()].sort((a, b) => a - b);
    let lf = 0;
    let lh = 0;
    for (const line of sortedLines) {
      const hits = lineHits.get(line) ?? 0;
      lines.push(`DA:${line},${hits}`);
      lf += 1;
      if (hits > 0) lh += 1;
    }
    lines.push(`LF:${lf}`, `LH:${lh}`);

    let brf = 0;
    let brh = 0;
    for (const [id, br] of Object.entries(entry.branchMap ?? {})) {
      const line = br?.line ?? br?.loc?.start?.line ?? 0;
      const counts = entry.b?.[id];
      if (!Array.isArray(counts)) continue;
      counts.forEach((hits, idx) => {
        const n = Number(hits ?? 0);
        lines.push(`BRDA:${line},${id},${idx},${n > 0 ? n : '-'}`);
        brf += 1;
        if (n > 0) brh += 1;
      });
    }
    lines.push(`BRF:${brf}`, `BRH:${brh}`, 'end_of_record');
    chunks.push(lines.join('\n'));
  }
  return chunks.join('\n') + (chunks.length ? '\n' : '');
}

function parseArgs(argv) {
  let inputDir = '';
  let outDir = 'coverage';
  let minLines = 0;
  let minBranches = 0;
  let expectedShards = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') outDir = argv[++i];
    else if (arg === '--lines') minLines = Number(argv[++i]);
    else if (arg === '--branches') minBranches = Number(argv[++i]);
    else if (arg === '--expected-shards') expectedShards = Number(argv[++i]);
    else if (!arg.startsWith('-') && !inputDir) inputDir = arg;
  }
  if (!inputDir) {
    throw new Error('Usage: node scripts/ci/merge-coverage.mjs <input-dir> [--out coverage] [--lines 45] [--branches 35] [--expected-shards 4]');
  }
  return { inputDir, outDir, minLines, minBranches, expectedShards };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { inputDir, outDir, minLines, minBranches, expectedShards } = parseArgs(process.argv.slice(2));
  const files = findCoverageJsonFiles(resolve(inputDir));
  if (files.length === 0) {
    throw new Error(`No coverage-final.json files found under ${inputDir}`);
  }
  if (expectedShards > 0 && files.length !== expectedShards) {
    throw new Error(`Expected ${expectedShards} coverage shards under ${inputDir}, found ${files.length}`);
  }
  const reports = files.map(file => JSON.parse(readFileSync(file, 'utf8')));
  const merged = mergeCoverageReports(reports);
  const summary = summarizeCoverage(merged);
  const absOut = resolve(outDir);
  mkdirSync(absOut, { recursive: true });
  writeFileSync(join(absOut, 'coverage-final.json'), JSON.stringify(merged));
  writeFileSync(join(absOut, 'coverage-summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(absOut, 'lcov.info'), formatLcov(merged));

  const { lines, statements, functions, branches } = summary.total;
  console.log(`Merged ${files.length} coverage shard(s):`);
  console.log(`  Lines     : ${lines.pct}% (${lines.covered}/${lines.total})`);
  console.log(`  Statements: ${statements.pct}% (${statements.covered}/${statements.total})`);
  console.log(`  Functions : ${functions.pct}% (${functions.covered}/${functions.total})`);
  console.log(`  Branches  : ${branches.pct}% (${branches.covered}/${branches.total})`);

  const failures = [];
  if (minLines > 0 && lines.pct < minLines) {
    failures.push(`Lines coverage ${lines.pct}% is below threshold ${minLines}%`);
  }
  if (minBranches > 0 && branches.pct < minBranches) {
    failures.push(`Branches coverage ${branches.pct}% is below threshold ${minBranches}%`);
  }
  if (failures.length > 0) {
    for (const msg of failures) console.error(`ERROR: ${msg}`);
    process.exit(1);
  }
}
