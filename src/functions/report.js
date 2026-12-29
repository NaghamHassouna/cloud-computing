const { app } = require('@azure/functions');
const { getContainer } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { buildXlsx } = require('../lib/xlsx');
const { monthName, shortDate, box, sheetHeader } = require('../lib/brand');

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
    query: 'SELECT c.type, c.date, c.female, c.male, c.children, c.status, c.team, ARRAY_LENGTH(c.photos) AS photos FROM c WHERE c.date >= @start AND c.date <= @end',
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
      photos: sum(list, (a) => a.photos || 0),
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
    photos: sum(activities, (a) => a.photos || 0),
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
    const lastDay = new Date(Date.UTC(Number(year), Number(mm), 0)).getUTCDate();
    const widths = [18, 13, 11, 11, 12, 14, 24];
    const header = sheetHeader(`التقرير الشهري للأنشطة الميدانية – ${monthName(month)}`, widths);
    // A summary line: label across A–C, value across D–E
    const line = (label, value, style = 13) => [...box(label, 12, 3), ...box(value, style === 6 ? 6 : 13, 2)];

    const rows = [...header.rows,
      [...box('الشهر', 12, 2), ...box(monthName(month), 13, 2), ...box('الفترة', 12, 1), ...box(`1/${Number(mm)}/${year} – ${lastDay}/${Number(mm)}/${year}`, 13, 2)],
      [...box('عدد الفرق', 12, 2), ...box('15 فرقة (ميسّران لكل فرقة)', 13, 2), ...box('تاريخ الإصدار', 12, 1), ...box(shortDate(new Date().toISOString().slice(0, 10)), 13, 2)],
      [],
      [...box('الملخص', 14, 3), ...box('القيمة', 14, 2)],
      line('عدد الأنشطة', r.activities),
      line('الأنشطة المعتمدة', r.approved),
      line('إجمالي الحضور', r.attendance.total),
      line('إناث', r.attendance.female),
      line('ذكور', r.attendance.male),
      line('منهم أطفال', r.attendance.children),
      line('الحضور في الأنشطة المعتمدة', r.attendance.approvedTotal),
      line('عدد الصور المرفقة', r.photos),
      ...r.byType.map((t) => line(`${t.label} (عدد / حضور)`, `${t.count} / ${t.people}`)),
      line('عدد كشوف المواصلات', r.transport.sheets),
      line('عدد رحلات المواصلات', r.transport.trips),
      line('تكلفة المواصلات ($)', r.transport.total, 6),
      line('تكلفة المواصلات المعتمدة ($)', r.transport.approvedTotal, 6),
      [],
      ['الفرقة', 'عدد الأنشطة', 'المعتمدة', 'الحضور', 'منهم أطفال', 'المواصلات ($)', 'حالة كشوف المواصلات'].map((v) => ({ v, s: 14 }))
    ];
    const summaryStart = 12;
    const summaryEnd = rows.length - 2;
    const first = rows.length + 1;
    for (const t of r.teams) {
      rows.push([{ v: `الفرقة ${t.team}`, s: 5 }, { v: t.activities, s: 5 }, { v: t.approved, s: 5 }, { v: t.people, s: 5 }, { v: t.children, s: 5 }, { v: t.transport, s: 6 }, { v: t.transportStatus ? STATUS[t.transportStatus] : 'لا يوجد', s: 5 }]);
    }
    const last = rows.length;
    rows.push([{ v: 'المجموع', s: 7 }, ...['B', 'C', 'D', 'E'].map((c) => ({ f: `SUM(${c}${first}:${c}${last})`, s: 7 })), { f: `SUM(F${first}:F${last})`, s: 8 }, { s: 7 }]);
    rows.push([], [{ v: `صدر من نظام SYF Field Operations · بيانات تجريبية (synthetic)`, s: 9 }]);

    const merges = [...header.merges, 'A8:B8', 'C8:D8', 'F8:G8', 'A9:B9', 'C9:D9', 'F9:G9'];
    for (let n = summaryStart - 1; n <= summaryEnd; n++) merges.push(`A${n}:C${n}`, `D${n}:E${n}`);
    merges.push(`A${rows.length}:G${rows.length}`);
    const file = buildXlsx({
      name: `تقرير ${month}`,
      rows,
      widths,
      heights: { ...header.heights, 8: 22, 9: 22, [first - 1]: 30 },
      merges,
      image: header.image
    });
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

// GET /api/reports/photos?month=2026-12&team=3 : the approved activities' photos as one ZIP, in folders
// by team and activity, ready to drag into the donors' Drive folder. Only approved activities are included.
const { zip } = require('../lib/xlsx');
const { getPhotoContainer } = require('../lib/photos');
const MAX_ZIP_BYTES = 150 * 1024 * 1024; // keeps the file well inside the app's 512 MB of memory

app.http('monthlyPhotos', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/reports/photos',
  handler: async (request) => {
    const { month, error } = await reviewer(request);
    if (error) return error;
    const teamText = request.query.get('team');
    const team = teamText ? Number(teamText) : null;
    if (teamText && !(Number.isInteger(team) && team >= 1 && team <= TEAMS)) return { status: 400, jsonBody: { error: 'team must be 1 to 15' } };

    const container = await getContainer('activities');
    const { resources } = await container.items.query({
      query: 'SELECT c.id, c.title, c.date, c.team, c.photos FROM c WHERE c.status = @status AND c.date >= @start AND c.date <= @end',
      parameters: [{ name: '@status', value: 'approved' }, { name: '@start', value: month + '-01' }, { name: '@end', value: month + '-31' }]
    }).fetchAll();
    const chosen = resources.filter((a) => a.date && a.date.startsWith(month) && (a.photos || []).length && (!team || a.team === team));
    if (!chosen.length) return { status: 404, jsonBody: { error: 'No approved activities with photos for this choice' } };

    const clean = (text) => String(text).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const root = `صور ${monthName(month)}`;
    const photos = await getPhotoContainer();
    const files = {};
    let total = 0;
    for (const a of chosen.sort((x, y) => x.team - y.team || x.date.localeCompare(y.date))) {
      const folder = `${root}/الفرقة ${a.team}/${a.date} - ${clean(a.title)}`;
      for (const [i, p] of a.photos.entries()) {
        const data = await photos.getBlockBlobClient(p.name).downloadToBuffer();
        total += data.length;
        if (total > MAX_ZIP_BYTES) return { status: 413, jsonBody: { error: 'Too many photos for one file; choose one team' } };
        files[`${folder}/${i + 1}.jpg`] = data;
      }
    }
    const name = `photos-${month}${team ? '-team' + team : ''}.zip`;
    return { status: 200, body: zip(files), headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"` } };
  }
});
