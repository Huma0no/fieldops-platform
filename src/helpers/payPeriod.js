// A day runs 00:00–23:59:59 in the company time zone (LEDGER-SPEC "Week
// assignment"). Each argument is a SQL expression or a $n placeholder; the
// caller binds COMPANY_TIME_ZONE to the timeZone placeholder.

// The company date of a UTC timestamp (text or timestamptz).
function companyDateSql(timestamp, timeZone) {
  return `(${timestamp}::timestamptz AT TIME ZONE ${timeZone})::date`;
}

// A visit belongs to the week whose dates (week_start through week_end, both
// included) contain its completion date in the company time zone.
function completedInWeekSql(completedAt, weekStart, weekEnd, timeZone) {
  return `${companyDateSql(completedAt, timeZone)} BETWEEN ${weekStart}::date AND ${weekEnd}::date`;
}

module.exports = { companyDateSql, completedInWeekSql };
