// Ranks routes by the time they cost, from Render's JSON logs.
//
//   render logs --resources <service> --start <ISO> --end <ISO> --limit 1000 \
//     --direction forward -o json | node scripts/route-profile.mjs
//
// This is the before/after tool for the 2026-10-02 backend-load work: the
// route table in docs/plans/2026-10-02-backend-load-design.md was built by
// hand from the same input, and the proof that a change helped is the same
// table, from the same dialing hours, after it ships.
//
// Render caps `--limit` at 1000, so an hour is profiled in 15-minute windows
// whose output is concatenated: the input may be one JSON array, several
// arrays back to back, or one object per line, pretty-printed or not.
//
// Each Render entry carries the service's own line as a string in `message`;
// a pino request line is one with `req` and `responseTime`. Everything else —
// the gauge, a slow-query warning, a boot line — is skipped. Where a line
// carries `dbQueries`/`dbMs` (since the guardrails PR) their means are
// reported beside the times.
import { pathToFileURL } from 'node:url';

/** A path with ids folded, so one route is one row: cuids and uuids become `:id`. */
export function collapseRoute(url) {
  const path = String(url).split('?')[0];
  return path
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id')
    .replace(/\/[a-z0-9]{20,}(?=\/|$)/g, '/:id');
}

/**
 * Every top-level JSON value in `text`, arrays flattened. Scans for value
 * boundaries rather than splitting on newlines, because Render's array output
 * is pretty-printed and a line of it is not a value.
 */
export function parseInput(text) {
  const values = [];
  let skipped = 0;
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' || ch === ']') {
      // A closer outside any value is noise (a cut-off paste); ignoring it
      // keeps it from driving the depth negative and silently dropping every
      // value after it.
      if (depth === 0) continue;
      depth -= 1;
      if (depth === 0 && start >= 0) {
        // One mangled entry costs that entry, not the whole profile.
        try {
          const value = JSON.parse(text.slice(start, i + 1));
          if (Array.isArray(value)) values.push(...value);
          else values.push(value);
        } catch {
          skipped += 1;
        }
        start = -1;
      }
    }
  }
  if (skipped) console.error(`route-profile: skipped ${skipped} value(s) that were not valid JSON.`);
  return values;
}

/** The pino request line inside an entry, or null when the entry is not one. */
function requestLine(entry) {
  let line = entry;
  if (line && typeof line.message === 'string' && !line.req) {
    try {
      line = JSON.parse(line.message);
    } catch {
      return null;
    }
  }
  if (!line || typeof line !== 'object') return null;
  if (!line.req || typeof line.responseTime !== 'number') return null;
  return line;
}

/** Nearest-rank percentile of an ascending list. */
function percentile(sorted, p) {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function mean(values) {
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/**
 * Per `METHOD /route`: count, p50, p90, max and total response time in ms,
 * sorted by total — the route that cost the most wall time in the window
 * first, which is the one worth fixing first.
 */
export function profile(entries) {
  const byRoute = new Map();
  for (const entry of entries) {
    const line = requestLine(entry);
    if (!line) continue;
    const route = `${line.req.method} ${collapseRoute(line.req.url ?? '')}`;
    const bucket = byRoute.get(route) ?? { times: [], dbQueries: [], dbMs: [] };
    bucket.times.push(line.responseTime);
    if (typeof line.dbQueries === 'number') bucket.dbQueries.push(line.dbQueries);
    if (typeof line.dbMs === 'number') bucket.dbMs.push(line.dbMs);
    byRoute.set(route, bucket);
  }

  const rows = [];
  for (const [route, bucket] of byRoute) {
    const times = [...bucket.times].sort((a, b) => a - b);
    rows.push({
      route,
      n: times.length,
      p50: percentile(times, 0.5),
      p90: percentile(times, 0.9),
      max: times[times.length - 1],
      total: times.reduce((sum, t) => sum + t, 0),
      ...(bucket.dbQueries.length ? { dbQueries: mean(bucket.dbQueries) } : {}),
      ...(bucket.dbMs.length ? { dbMs: mean(bucket.dbMs) } : {}),
    });
  }
  return rows.sort((a, b) => b.total - a.total);
}

function ms(value) {
  if (value === undefined) return '—';
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${value} ms`;
}

function table(rows) {
  const out = [
    '| Route | n | p50 | p90 | max | total | dbQueries (mean) | dbMs (mean) |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const row of rows) {
    out.push(
      `| \`${row.route}\` | ${row.n} | ${ms(row.p50)} | ${ms(row.p90)} | ${ms(row.max)} | ${ms(row.total)} | ${row.dbQueries ?? '—'} | ${ms(row.dbMs)} |`,
    );
  }
  return out.join('\n');
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const entries = parseInput(Buffer.concat(chunks).toString('utf8'));
  const rows = profile(entries);
  console.log(`${entries.length} log entries, ${rows.reduce((sum, r) => sum + r.n, 0)} requests.\n`);
  console.log(table(rows));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
