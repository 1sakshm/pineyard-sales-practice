/**
 * The datasource URL for the reports pool.
 *
 * Same database, same credentials, a smaller pool. Prisma reads
 * `connection_limit` and `pool_timeout` off the URL and nowhere else, so this
 * is the one place the second pool's size is decided. Everything else on the
 * URL (sslmode, schema, …) is kept as the operator set it.
 *
 * It also carries a server-side `statement_timeout`, through the `options`
 * parameter Prisma passes to Postgres at connection start. Nothing in process
 * can end a statement that has stopped answering — a `Promise.race` leaves it
 * running on the connection it holds — so the bound has to be the server's.
 * Without it, one wedged statement holds a reports connection, and the
 * lead-bucket computation's single slot, until the process restarts. Any
 * `options` the operator set (a `search_path`, say) stay in front; only a
 * `statement_timeout` of theirs is replaced.
 */
export function reportsPoolUrl(
  databaseUrl: string,
  options: { connectionLimit: number; poolTimeoutSecs: number; statementTimeoutMs: number },
): string {
  if (!Number.isInteger(options.connectionLimit) || options.connectionLimit < 1) {
    throw new Error(`connectionLimit must be a whole number of at least 1; got ${options.connectionLimit}`);
  }
  if (!Number.isInteger(options.poolTimeoutSecs) || options.poolTimeoutSecs < 1) {
    throw new Error(`poolTimeoutSecs must be a whole number of at least 1; got ${options.poolTimeoutSecs}`);
  }
  if (!Number.isInteger(options.statementTimeoutMs) || options.statementTimeoutMs < 1) {
    throw new Error(`statementTimeoutMs must be a whole number of at least 1; got ${options.statementTimeoutMs}`);
  }
  const url = new URL(databaseUrl);
  url.searchParams.set('connection_limit', String(options.connectionLimit));
  url.searchParams.set('pool_timeout', String(options.poolTimeoutSecs));
  const theirs = (url.searchParams.get('options') ?? '')
    .split(/\s+/)
    .filter((word, i, words) => word !== '' && !/^statement_timeout=/.test(word) && !(word === '-c' && /^statement_timeout=/.test(words[i + 1] ?? '')));
  url.searchParams.set('options', [...theirs, '-c', `statement_timeout=${options.statementTimeoutMs}`].join(' '));
  return url.toString();
}
