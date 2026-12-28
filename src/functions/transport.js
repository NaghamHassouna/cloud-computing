const { app } = require('@azure/functions');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { getContainer, readItem } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { applyStep } = require('../lib/steps');
const { buildXlsx } = require('../lib/xlsx');

// One sheet per facilitator per month, like SYF's paper transport sheet.
const EDITABLE = ['draft', 'returned'];
const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
// The project this transport sheet belongs to, as printed on SYF's form
const PROJECT = 'EORE-CPP/UNMAS (توعية عن مخلفات الحرب)';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const STATUS = { draft: 'مسودة', submitted: 'بانتظار مراجعة المنسق', reviewed: 'بانتظار اعتماد المديرة', approved: 'معتمد', returned: 'مُرجَع للتعديل' };

const isMonth = (m) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const sheetId = (month, email) => `${month}_${email}`;
const dayName = (date) => DAYS[new Date(date + 'T00:00:00Z').getUTCDay()];
const roundMoney = (n) => Math.round(n * 100) / 100;

// Check every trip; return { error } or { trips }
function validateTrips(month, list) {
  if (!Array.isArray(list)) return { error: 'trips must be a list' };
  if (list.length > 62) return { error: 'A month can have at most 62 trips' };
  const trips = [];
  for (const [i, t] of list.entries()) {
    const n = i + 1;
    if (!t || typeof t !== 'object') return { error: `Trip ${n} is not valid` };
    if (typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !t.date.startsWith(month)) return { error: `Trip ${n}: the date must be in ${month}` };
    if (isNaN(new Date(t.date + 'T00:00:00Z'))) return { error: `Trip ${n}: the date is not valid` };
    const route = typeof t.route === 'string' ? t.route.trim() : '';
    const purpose = typeof t.purpose === 'string' ? t.purpose.trim() : '';
    if (!route || route.length > 120) return { error: `Trip ${n}: from–to is required (120 characters at most)` };
    if (!purpose || purpose.length > 200) return { error: `Trip ${n}: the purpose is required (200 characters at most)` };
    if (!isTime(t.departure) || !isTime(t.return)) return { error: `Trip ${n}: times must look like 08:30` };
    if (t.return <= t.departure) return { error: `Trip ${n}: the return time must be after the departure time` };
    const cost = Number(t.cost);
    if (!Number.isFinite(cost) || cost < 0 || cost > 500) return { error: `Trip ${n}: the cost must be between 0 and 500` };
    trips.push({ id: typeof t.id === 'string' && t.id.length <= 40 ? t.id : randomUUID(), date: t.date, route, purpose, departure: t.departure, return: t.return, cost: roundMoney(cost) });
  }
  trips.sort((a, b) => (a.date + a.departure).localeCompare(b.date + b.departure));
  return { trips };
}

// Who may open a sheet: its owner, the coordinators and the manager
const canSee = (user, sheet) => user.role === 'manager' || user.role === 'coordinator' || sheet.staffEmail === user.email;

async function signedIn(request) {
  const user = await getUser(request);
  if (!user) return { error: notSignedIn };
  if (!user.role) return { error: forbidden };
  return { user };
}

// GET /api/transport?month=2026-12 : a facilitator gets their own sheet, reviewers get every sheet of the month
app.http('listTransport', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/transport',
  handler: async (request) => {
    const { user, error } = await signedIn(request);
    if (error) return error;
    const month = request.query.get('month');
    if (!isMonth(month)) return { status: 400, jsonBody: { error: 'month must look like 2026-12' } };

    const container = await getContainer('transport');
    const query = user.role === 'staff'
      ? { query: 'SELECT * FROM c WHERE c.id = @id', parameters: [{ name: '@id', value: sheetId(month, user.email) }] }
      : { query: 'SELECT * FROM c WHERE c.month = @month ORDER BY c.team', parameters: [{ name: '@month', value: month }] };
    const { resources } = await container.items.query(query).fetchAll();
    return { status: 200, jsonBody: resources };
  }
});

// PUT /api/transport/{month} : a facilitator saves all trips of their own sheet
app.http('saveTransport', {
  methods: ['PUT'],
  authLevel: 'anonymous',
  route: 'api/transport/{month}',
  handler: async (request) => {
    const { user, error } = await signedIn(request);
    if (error) return error;
    if (user.role !== 'staff') return forbidden;
    const month = request.params.month;
    if (!isMonth(month)) return { status: 400, jsonBody: { error: 'month must look like 2026-12' } };

    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }
    const checked = validateTrips(month, body && body.trips);
    if (checked.error) return { status: 400, jsonBody: { error: checked.error } };

    const id = sheetId(month, user.email);
    const existing = await readItem('transport', id);
    if (existing && !EDITABLE.includes(existing.status)) {
      return { status: 409, jsonBody: { error: 'Only a draft or returned sheet can be edited' } };
    }

    const now = new Date().toISOString();
    const sheet = {
      ...(existing || { id, month, staffEmail: user.email, status: 'draft', createdAt: now, history: [{ at: now, by: user.name, role: user.role, action: 'created' }] }),
      staffName: user.name,
      team: user.team,
      trips: checked.trips,
      total: roundMoney(checked.trips.reduce((sum, t) => sum + t.cost, 0)),
      updatedAt: now
    };
    const container = await getContainer('transport');
    await container.items.upsert(sheet);
    return { status: 200, jsonBody: sheet };
  }
});

// POST /api/transport/{id}/action : submit, review, approve or return a sheet
app.http('transportAction', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/transport/{id}/action',
  handler: async (request) => {
    const { user, error } = await signedIn(request);
    if (error) return error;
    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }
    const sheet = await readItem('transport', request.params.id);
    if (!sheet) return { status: 404, jsonBody: { error: 'Sheet not found' } };
    if (body && body.action === 'submit' && !(sheet.trips || []).length) {
      return { status: 400, jsonBody: { error: 'Add at least one trip before sending' } };
    }

    const result = applyStep(user, sheet, body, sheet.staffEmail === user.email);
    if (result.error) return result.error;
    const container = await getContainer('transport');
    await container.item(sheet.id, sheet.id).replace(result.record);
    return { status: 200, jsonBody: result.record };
  }
});

// GET /api/transport/{id}/excel : download the sheet in SYF's layout
app.http('exportTransport', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/transport/{id}/excel',
  handler: async (request) => {
    const { user, error } = await signedIn(request);
    if (error) return error;
    const sheet = await readItem('transport', request.params.id);
    if (!sheet) return { status: 404, jsonBody: { error: 'Sheet not found' } };
    if (!canSee(user, sheet)) return forbidden;

    // SYF's required layout: logo, title, project bar, staff details, trips table, total and signatures
    const [year, month] = sheet.month.split('-');
    const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    const monthName = `${MONTHS[Number(month) - 1]} ${year}`;
    const trips = sheet.trips || [];
    const shortDate = (d) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;
    const signer = (action) => [...(sheet.history || [])].reverse().find((h) => h.action === action);
    const signed = (h) => (h ? `${h.by} – ${shortDate(h.at.slice(0, 10))}` : '');
    const box = (v, s, span) => [{ v, s }, ...Array(span - 1).fill({ s })];

    const rows = [[{ v: 'Save Youth Future Society\nجمعية إنقاذ المستقبل الشبابي', s: 15 }], [], [], [], [],
      box(`كشف مواصلات الموظف – ${monthName}`, 10, 9),
      box(`مشروع ${PROJECT}`, 11, 9),
      [...box('اسم الموظف', 12, 2), ...box(sheet.staffName, 13, 3), ...box('الشهر', 12, 2), ...box(monthName, 13, 2)],
      [...box('المسمى الوظيفي', 12, 2), ...box(`ميسّر جلسات – الفرقة ${sheet.team || ''}`, 13, 3), ...box('العملة', 12, 2), ...box('دولار أمريكي (USD)', 13, 2)],
      [...box('المشروع', 12, 2), ...box(PROJECT, 13, 3), ...box('الفترة', 12, 2), ...box(`1/${Number(month)}/${year} – ${lastDay}/${Number(month)}/${year}`, 13, 2)],
      [], [],
      ['#', 'التاريخ', 'اليوم', 'خط السير', 'ساعة البدء', 'ساعة الانتهاء', 'إجمالي المبلغ', 'التوقيع', 'ملاحظات'].map((v) => ({ v, s: 14 }))
    ];
    const first = rows.length + 1;
    trips.forEach((t, i) => rows.push([
      { v: i + 1, s: 5 }, { v: shortDate(t.date), s: 5 }, { v: dayName(t.date), s: 5 }, { v: t.route, s: 5 },
      { v: t.departure, s: 5 }, { v: t.return, s: 5 }, { v: t.cost, s: 6 }, { v: '', s: 5 }, { v: t.purpose, s: 5 }
    ]));
    if (!trips.length) rows.push([...box('لا توجد رحلات', 5, 6), { v: 0, s: 6 }, { s: 5 }, { s: 5 }]);
    const last = rows.length;
    rows.push([...box('الإجمالي', 7, 6), { f: `SUM(G${first}:G${last})`, v: sheet.total || 0, s: 8 }, { s: 7 }, { s: 7 }]);
    rows.push([], [
      ...box('توقيع الموظف', 12, 3), ...box('مراجعة منسق المشروع', 12, 3), ...box('اعتماد مديرة المشروع', 12, 3)
    ], [
      ...box(signed(signer('submit')), 13, 3), ...box(signed(signer('review')), 13, 3), ...box(signed(signer('approve')), 13, 3)
    ], [], [{ v: `صدر من نظام SYF Field Operations بتاريخ ${shortDate(new Date().toISOString().slice(0, 10))} · الحالة: ${STATUS[sheet.status] || sheet.status}`, s: 9 }]);

    const totalRow = last + 1;
    const span = (r, from, to) => `${from}${r}:${to}${r}`;
    const merges = ['A1:I5', 'A6:I6', 'A7:I7'];
    for (const r of [8, 9, 10]) merges.push(span(r, 'A', 'B'), span(r, 'C', 'E'), span(r, 'F', 'G'), span(r, 'H', 'I'));
    if (!trips.length) merges.push(span(first, 'A', 'F'));
    merges.push(span(totalRow, 'A', 'F'));
    for (const r of [totalRow + 2, totalRow + 3]) merges.push(span(r, 'A', 'C'), span(r, 'D', 'F'), span(r, 'G', 'I'));
    merges.push(span(totalRow + 5, 'A', 'I'));

    let png = null;
    try {
      png = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'logo.png'));
    } catch {
      png = null; // the sheet still works without the logo
    }
    const file = buildXlsx({
      name: `مواصلات ${sheet.month}`,
      rows,
      widths: [5, 12, 10, 34, 11, 11, 13, 14, 28],
      heights: { 1: 22, 2: 22, 3: 22, 4: 22, 5: 22, 6: 28, 7: 24, 8: 22, 9: 22, 10: 22, 13: 30, [totalRow + 3]: 30 },
      merges,
      image: png && { png, col: 3, row: 0, width: 96, height: 96, offsetX: 205, offsetY: 4 }
    });
    const fileName = `transport-${sheet.month}-team${sheet.team || ''}.xlsx`;
    return {
      status: 200,
      body: file,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`
      }
    };
  }
});
app.http('exportTransport', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/transport/{id}/excel',
  handler: async (request) => {
    const { user, error } = await signedIn(request);
    if (error) return error;
    const sheet = await readItem('transport', request.params.id);
    if (!sheet) return { status: 404, jsonBody: { error: 'Sheet not found' } };
    if (!canSee(user, sheet)) return forbidden;

    const [year, month] = sheet.month.split('-');
    const trips = sheet.trips || [];
    const first = 6; // first trip row in Excel
    const last = first + Math.max(trips.length, 1) - 1;
    const signer = (action) => [...(sheet.history || [])].reverse().find((h) => h.action === action);
    const signed = (h) => (h ? `${h.by} – ${h.at.slice(0, 10)}` : '');

    const rows = [
      [{ v: 'Save Youth Future Society', s: 1 }],
      [{ v: `كشف المواصلات الشهري – ${month}/${year}`, s: 2 }],
      [{ v: `اسم الميسّر: ${sheet.staffName}`, s: 3 }, null, null, null, { v: `الفرقة: ${sheet.team || ''}`, s: 3 }, null, { v: `الحالة: ${STATUS[sheet.status] || sheet.status}`, s: 3 }],
      [],
      ['#', 'التاريخ', 'اليوم', 'من – إلى', 'الغرض من الحركة', 'وقت الذهاب', 'وقت العودة', 'التكلفة ($)'].map((v) => ({ v, s: 4 })),
      ...(trips.length ? trips : [null]).map((t, i) => t
        ? [{ v: i + 1, s: 5 }, { v: t.date, s: 5 }, { v: dayName(t.date), s: 5 }, { v: t.route, s: 5 }, { v: t.purpose, s: 5 }, { v: t.departure, s: 5 }, { v: t.return, s: 5 }, { v: t.cost, s: 6 }]
        : [{ v: 'لا توجد رحلات', s: 5 }, null, null, null, null, null, null, { v: 0, s: 6 }]),
      [{ v: 'المجموع', s: 7 }, { s: 7 }, { s: 7 }, { s: 7 }, { s: 7 }, { s: 7 }, { s: 7 }, { f: `SUM(H${first}:H${last})`, v: sheet.total || 0, s: 8 }],
      [],
      [{ v: `توقيع الميسّر: ${signed(signer('submit'))}`, s: 3 }],
      [{ v: `مراجعة المنسق: ${signed(signer('review'))}`, s: 3 }],
      [{ v: `اعتماد المديرة: ${signed(signer('approve'))}`, s: 3 }],
      [],
      [{ v: `صدر من نظام SYF Field Operations بتاريخ ${new Date().toISOString().slice(0, 10)}`, s: 9 }]
    ];
    const totalRow = last + 1;
    const merges = ['A1:H1', 'A2:H2', 'A3:D3', 'E3:F3', 'G3:H3', `A${totalRow}:G${totalRow}`, `A${totalRow + 2}:E${totalRow + 2}`, `A${totalRow + 3}:E${totalRow + 3}`, `A${totalRow + 4}:E${totalRow + 4}`];
    if (!trips.length) merges.push(`A${first}:G${first}`);

    const file = buildXlsx({ name: `مواصلات ${sheet.month}`, rows, widths: [5, 12, 10, 26, 32, 11, 11, 12], merges });
    const fileName = `transport-${sheet.month}-team${sheet.team || ''}.xlsx`;
    return {
      status: 200,
      body: file,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`
      }
    };
  }
});
