-- Read-only. Decides the lead-summary change-detection design (HOT share) and whether the
-- CallAttempt index must be built by hand (row count). Stats are cumulative since the last reset.
\timing on
SELECT relname,
       n_tup_upd,
       n_tup_hot_upd,
       round(100.0 * n_tup_hot_upd / NULLIF(n_tup_upd, 0), 1) AS hot_pct,
       n_live_tup,
       stats_reset
FROM pg_stat_user_tables
LEFT JOIN pg_stat_database ON datname = current_database()
WHERE relname IN ('CallAttempt', 'CampaignContact', 'Contact', 'CampaignInboundCall')
ORDER BY relname;
SELECT count(*) AS call_attempts FROM "CallAttempt";
