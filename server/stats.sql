-- Usage at a glance. Run with `npm run stats` from server/.

-- The last two weeks: times the app was opened, lessons finished, minutes practised.
SELECT day,
  SUM(CASE WHEN event = 'app_open' THEN count END) AS opens,
  SUM(CASE WHEN event = 'lesson_finished' THEN count END) AS lessons,
  ROUND(SUM(CASE WHEN event = 'lesson_finished' THEN total END) / 60.0, 1) AS minutes
FROM daily_counts WHERE day >= date('now', '-14 day') GROUP BY day ORDER BY day DESC;

-- Accounts, and how many were active in the last 7 and 30 days.
SELECT COUNT(*) AS accounts,
  SUM(CASE WHEN updated_at >= (strftime('%s', 'now') - 7 * 86400) * 1000 THEN 1 ELSE 0 END) AS active_7d,
  SUM(CASE WHEN updated_at >= (strftime('%s', 'now') - 30 * 86400) * 1000 THEN 1 ELSE 0 END) AS active_30d
FROM users;

-- Sign-ins and deleted accounts per day.
SELECT day, event, detail, count FROM daily_counts WHERE event IN ('sign_in', 'account_deleted') ORDER BY day DESC, event, detail LIMIT 30;

-- Opens by language.
SELECT detail AS language, SUM(count) AS opens FROM daily_counts WHERE event = 'app_open' GROUP BY detail ORDER BY opens DESC;

-- Lessons by kit or keyboard, by accuracy and by tempo.
SELECT event, detail, SUM(count) AS lessons FROM daily_counts WHERE event IN ('lesson_finished', 'lesson_accuracy', 'lesson_tempo') GROUP BY event, detail ORDER BY event, detail;

-- Skills mastered, most first.
SELECT detail AS skill, SUM(count) AS times FROM daily_counts WHERE event = 'skill_mastered' GROUP BY detail ORDER BY times DESC;
