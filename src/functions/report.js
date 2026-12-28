const { app } = require('@azure/functions');
const { getContainer } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { buildXlsx } = require('../lib/xlsx');

// The monthly report for the project manager: what was done, how many people were reached, and what transport cost.
const TYPES = { session: 'Formal session', rapid: 'Rapid session', training: 'تدريب' };
const STATUS = { draft: 'مسودة', submitted: 'بانتظار مراجعة المنسق', reviewed: 'بانتظار اعتماد المديرة', approved: 'معتمد', returned: 'مُرجَع للتعديل' };
const TEAMS = 15;
const isMonth = (m) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const round = (n) => Math.round(n * 100) / 100;

async function buildReport(month) {
  const range = [{ name: '@start', value: month + '-01' }, { name: '@end', value: month + '-31' }];
  const activitiesContainer = await getContainer('activities');
  const { resources: found } = await activitiesContainer.items.query({
    query: 'SELECT c.type, c.date, c.female, c.male, c.children, c.status, c.team FROM c WHERE c.date >= @start AND c.date <= @end',
    parameters: range
  }).fetchAll();
  const activities = found.filter((a) => typeof a.date === 'string' && a.date.startsWith(month));

  const transportContainer = await getContainer('transport');
  const { resources: sheets } = await transportContainer.items.query({
    query: 'SELECT c.team, c.status, c.total, ARRAY_LENGTH(c.trips) AS trips FROM c WHERE c.month = @month',
    parameters: [{ name: '@month', value: month }]
  }).fetchAll();

  const people = (a) => (a.female || 0) + (a.male || 0);
  const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
  const approved = activities.filter((a) => a.status === 'approved');

  const byType = Object.keys(TYPES).map((type) => {
    const list = activities.filter((a) => a.type === type);
    return { type, label: TYPES[type], count: list.length, people: sum(list, people) };
  });
  const byStatus = Object.keys(STATUS).map((status) => ({ status, label: STATUS[status], count: activities.filter((a) => a.status === status).length }));

  const teams = Array.from({ length: TEAMS }, (_, i) => {
    const team = i + 1;
    const list = activities.filter((a) => a.team === team);
    // A team has two facilitators, so it can have more than one sheet; show the one furthest behind
    const teamSheets = sheets.filter((s) => s.team === team);
    const behind = ['returned', 'draft', 'submitted', 'reviewed', 'approved'].find((st) => teamSheets.some((s) => s.status === st));
    return {
      team,
      activities: list.length,
      approved: list.filter((a) => a.status === 'approved').length,
      people: sum(list, people),
      children: sum(list, (a) => a.children || 0),
      transport: round(sum(teamSheets, (s) => s.total || 0)),
      transportStatus: behind || null
    };
  });

  return {
    month,
    activities: activities.length,
    approved: approved.length,
    attendance: {
      female: sum(activities, (a) => a.female || 0),
      male: sum(activities, (a) => a.male || 0),
      children: sum(activities, (a) => a.children || 0),
      total: sum(activities, people),
      approvedTotal: sum(approved, people)
    },
    byType,
    byStatus,
    transport: {
      sheets: sheets.length,
      trips: sum(sheets, (s) => s.trips || 0), // ARRAY_LENGTH in the query counts the trips
      total: round(sum(sheets, (s) => s.total || 0)),
      approvedTotal: round(sum(sheets.filter((s) => s.status === 'approved'), (s) => s.total || 0))
    },
    teams
  };
}

// Only the coordinators and the manager may see the whole project
async function reviewer(request) {
  const user = await getUser(request);
  if (!user) return { error: notSignedIn };
  if (user.role !== 'manager' && user.role !== 'coordinator') return { error: forbidden };
  const month = request.query.get('month');
  if (!isMonth(month)) return { error: { status: 400, jsonBody: { error: 'month must look like 2026-12' } } };
  return { month };
}

// GET /api/reports/monthly?month=2026-12
app.http('monthlyReport', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/reports/monthly',
  handler: async (request) => {
    const { month, error } = await reviewer(request);
    if (error) return error;
    return { status: 200, jsonBody: await buildReport(month) };
  }
});

// GET /api/reports/monthly/excel?month=2026-12
app.http('monthlyReportExcel', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/reports/monthly/excel',
  handler: async (request) => {
    const { month, error } = await reviewer(request);
    if (error) return error;
    const r = await buildReport(month);
    const [year, mm] = month.split('-');
    const line = (label, value, style = 5) => [{ v: label, s: 5 }, { s: 5 }, { s: 5 }, { v: value, s: style }];

    const rows = [
      [{ v: 'Save Youth Future Society', s: 1 }],
      [{ v: `التقرير الشهري للأنشطة الميدانية – ${mm}/${year}`, s: 2 }],
      [],
      [{ v: 'الملخص', s: 4 }, { s: 4 }, { s: 4 }, { v: 'القيمة', s: 4 }],
      line('عدد الأنشطة', r.activities),
      line('الأنشطة المعتمدة', r.approved),
      line('إجمالي الحضور', r.attendance.total),
      line('إناث', r.attendance.female),
      line('ذكور', r.attendance.male),
      line('منهم أطفال', r.attendance.children),
      line('الحضور في الأنشطة المعتمدة', r.attendance.approvedTotal),
      ...r.byType.map((t) => line(`${t.label} (عدد / حضور)`, `${t.count} / ${t.people}`)),
      line('عدد رحلات المواصلات', r.transport.trips),
      line('تكلفة المواصلات ($)', r.transport.total, 6),
      line('تكلفة المواصلات المعتمدة ($)', r.transport.approvedTotal, 6),
      [],
      ['الفرقة', 'عدد الأنشطة', 'المعتمدة', 'الحضور', 'منهم أطفال', 'المواصلات ($)', 'حالة كشف المواصلات'].map((v) => ({ v, s: 4 }))
    ];
    const first = rows.length + 1;
    for (const t of r.teams) {
      rows.push([{ v: `الفرقة ${t.team}`, s: 5 }, { v: t.activities, s: 5 }, { v: t.approved, s: 5 }, { v: t.people, s: 5 }, { v: t.children, s: 5 }, { v: t.transport, s: 6 }, { v: t.transportStatus ? STATUS[t.transportStatus] : 'لا يوجد', s: 5 }]);
    }
    const last = rows.length;
    rows.push([{ v: 'المجموع', s: 7 }, ...['B', 'C', 'D', 'E'].map((c) => ({ f: `SUM(${c}${first}:${c}${last})`, s: 7 })), { f: `SUM(F${first}:F${last})`, s: 8 }, { s: 7 }]);
    rows.push([], [{ v: `صدر من نظام SYF Field Operations بتاريخ ${new Date().toISOString().slice(0, 10)} · بيانات تجريبية`, s: 9 }]);

    const summaryRows = Array.from({ length: rows.length }, (_, i) => i + 1).filter((n) => n >= 5 && n < first - 2);
    const merges = ['A1:G1', 'A2:G2', 'A4:C4', ...summaryRows.map((n) => `A${n}:C${n}`)];
    const file = buildXlsx({ name: `تقرير ${month}`, rows, widths: [16, 13, 11, 11, 12, 14, 24], merges });
    return {
      status: 200,
      body: file,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="monthly-report-${month}.xlsx"`
      }
    };
  }
});
