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

function toCents(value) {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function fromCents(cents) {
  return cents / 100;
}

function enumerateWeekDates(weekStart, weekEnd) {
  const start = new Date(`${String(weekStart).slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${String(weekEnd).slice(0, 10)}T00:00:00Z`);
  const dates = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push({
      date: d.toISOString().slice(0, 10),
      dayOfWeek: d.getUTCDay(), // 0 = Sun, 1 = Mon ... 6 = Sat
    });
  }
  return dates;
}

// Groups completed/temporarily visits for a pay period into:
//   technicians[] -> days[] -> visits[]
// - Monday–Friday are always present for each technician (with 0 visits / 0 total when empty).
// - Saturday and Sunday are included only when the technician has activity on that day.
// - Sums are computed in integer cents so sum(days) === tech.totalGross and sum(techs) === totalGross.
function buildPeriodBreakdown(weekStart, weekEnd, visitRows) {
  const weekDates = enumerateWeekDates(weekStart, weekEnd);
  const byTech = new Map();

  for (const row of visitRows ?? []) {
    if (!row.technician_id) continue;
    let tech = byTech.get(row.technician_id);
    if (!tech) {
      tech = {
        technicianId: row.technician_id,
        technicianName: row.technician_name ?? '',
        visitsByDate: new Map(),
      };
      byTech.set(row.technician_id, tech);
    }
    const dateKey = String(row.completed_date).slice(0, 10);
    let list = tech.visitsByDate.get(dateKey);
    if (!list) {
      list = [];
      tech.visitsByDate.set(dateKey, list);
    }
    const priceCents = toCents(row.total_price);
    list.push({
      id: row.id,
      address: row.street ?? '',
      workType: row.work_type ?? null,
      orderNumber: row.order_number ?? null,
      status: row.status,
      totalPrice: fromCents(priceCents),
      priceCents,
      completedAt: row.completed_at ?? null,
    });
  }

  let periodCents = 0;
  const technicians = Array.from(byTech.values())
    .sort((a, b) => a.technicianName.localeCompare(b.technicianName) || a.technicianId.localeCompare(b.technicianId))
    .map((tech) => {
      let techCents = 0;
      let techVisitCount = 0;
      const days = [];

      for (const { date, dayOfWeek } of weekDates) {
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
        const rawVisits = tech.visitsByDate.get(date) ?? [];
        if (isWeekend && rawVisits.length === 0) continue;

        const dayCents = rawVisits.reduce((sum, v) => sum + v.priceCents, 0);
        techCents += dayCents;
        techVisitCount += rawVisits.length;

        days.push({
          date,
          visitCount: rawVisits.length,
          totalGross: fromCents(dayCents),
          visits: rawVisits.map(({ priceCents: _cents, ...visit }) => visit),
        });
      }

      periodCents += techCents;
      return {
        technicianId: tech.technicianId,
        technicianName: tech.technicianName,
        visitCount: techVisitCount,
        totalGross: fromCents(techCents),
        days,
      };
    });

  return {
    totalGross: fromCents(periodCents),
    technicians,
  };
}

module.exports = { companyDateSql, completedInWeekSql, buildPeriodBreakdown };
