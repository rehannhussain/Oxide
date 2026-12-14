-- The shops run on Pakistan time. Make current_date, now()::date and
-- date_trunc in the database follow Asia/Karachi instead of UTC, so
-- server-side date defaults (voice drafts, document dates left blank,
-- aging "as of" today, doc number years) match the app's "today".
-- Timestamps are still stored as timestamptz; only the session zone changes.
-- New database connections pick this up; pg_cron keeps its own zone, so the
-- low-stock email stays at 03:00 UTC = 08:00 Pakistan time.
do $$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'Asia/Karachi');
end
$$;
set timezone to 'Asia/Karachi';
