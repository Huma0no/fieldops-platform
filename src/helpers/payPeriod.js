// LEDGER-SPEC "Week assignment": a visit belongs to the week whose dates
// (week_start through week_end, both included) contain its completion date in
// the company time zone. Each argument is a SQL expression or a $n placeholder;
// the caller binds COMPANY_TIME_ZONE to the timeZone placeholder.
function completedInWeekSql(completedAt, weekStart, weekEnd, timeZone) {
  return `(${completedAt}::timestamptz AT TIME ZONE ${timeZone})::date BETWEEN ${weekStart}::date AND ${weekEnd}::date`;
}

module.exports = { completedInWeekSql };
