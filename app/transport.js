// Monthly transport sheet: facilitators add trips, coordinators review, the manager approves.
// Uses $, api, safe, showMessage, me, STATUS and ACTION from app.js.
const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const LIMIT = 40;      // each facilitator's monthly allowance in $, the server checks it too
let sheets = [];      // the sheets shown for the chosen month
let mySheet = null;   // a facilitator's own sheet

const dayName = (date) => DAYS[new Date(date + 'T00:00:00Z').getUTCDay()];
const money = (n) => '$' + Number(n || 0).toFixed(2);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const canEdit = () => !mySheet || mySheet.status === 'draft' || mySheet.status === 'returned';

async function loadTransport() {
  const month = $('tMonth').value;
  $('tMessage').hidden = true;
  try {
    sheets = await api('/api/transport?month=' + encodeURIComponent(month));
  } catch (error) {
    $('tSheet').innerHTML = '<p class="error message">تعذّر تحميل الكشوف.</p>';
    return;
  }
  if (me.role === 'staff') {
    mySheet = sheets[0] || null;
    $('tripForm').hidden = !canEdit();
    const date = $('tDate');
    date.min = month + '-01';
    date.max = month + '-31';
    if (!date.value.startsWith(month)) date.value = month === thisMonth() ? new Date().toISOString().slice(0, 10) : month + '-01';
  }
  renderTransport();
}

// The trips of one sheet as a table
function tripTable(sheet, editable) {
  const trips = sheet.trips || [];
  if (!trips.length) return '<p class="muted">لا توجد رحلات بعد.</p>';
  const rows = trips.map((t, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${safe(t.date)}<br><small>${dayName(t.date)}</small></td>
      <td>${safe(t.route)}<br><small>${safe(t.purpose)}</small></td>
      <td dir="ltr">${safe(t.departure)}–${safe(t.return)}</td>
      <td>${money(t.cost)}</td>
      ${editable ? `<td><button type="button" class="btn-link danger" data-trip="${safe(t.id)}" aria-label="حذف الرحلة">✕</button></td>` : ''}
    </tr>`).join('');
  return `
    <div class="table-wrap">
      <table class="trip-table">
        <thead><tr><th>#</th><th>التاريخ</th><th>من – إلى / الغرض</th><th>الوقت</th><th>التكلفة</th>${editable ? '<th></th>' : ''}</tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="4">المجموع</td><td>${money(sheet.total)}</td>${editable ? '<td></td>' : ''}</tr></tfoot>
      </table>
    </div>`;
}

// Buttons for the next step this person may take on a sheet
function sheetButtons(sheet) {
  const id = safe(sheet.id);
  const b = [];
  const s = sheet.status;
  if (me.role === 'staff' && (s === 'draft' || s === 'returned') && (sheet.trips || []).length) b.push(`<button type="button" class="btn-small" data-taction="submit" data-id="${id}">إرسال للمراجعة</button>`);
  if (me.role === 'coordinator' && s === 'submitted') {
    b.push(`<button type="button" class="btn-small" data-taction="review" data-id="${id}">مراجعة ✓</button>`);
    b.push(`<button type="button" class="btn-link danger" data-taction="return" data-id="${id}">إرجاع للتعديل</button>`);
  }
  if (me.role === 'manager' && s === 'reviewed') b.push(`<button type="button" class="btn-small" data-taction="approve" data-id="${id}">اعتماد ✓</button>`);
  if (me.role === 'manager' && (s === 'submitted' || s === 'reviewed')) b.push(`<button type="button" class="btn-link danger" data-taction="return" data-id="${id}">إرجاع للتعديل</button>`);
  b.push(`<a class="btn-link" href="/api/transport/${encodeURIComponent(sheet.id)}/excel">تنزيل Excel ⬇</a>`);
  return `<div class="row-actions">${b.join('')}</div>`;
}

function sheetHistory(sheet) {
  const items = (sheet.history || []).map((h) => `<li>${safe(new Date(h.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))} · ${safe(h.by)}: ${ACTION[h.action] || safe(h.action)}${h.note ? ' («' + safe(h.note) + '»)' : ''}</li>`).join('');
  return items ? `<details class="history"><summary>السجل (${sheet.history.length})</summary><ol>${items}</ol></details>` : '';
}

function renderTransport() {
  const box = $('tSheet');
  if (me.role === 'staff') {
    const sheet = mySheet || { trips: [], total: 0, status: 'draft' };
    box.innerHTML = `
      <div class="activity-head"><span class="chip chip-${safe(sheet.status)}">${STATUS[sheet.status]}</span><span class="activity-meta">الفرقة ${safe(me.team)} · ${(sheet.trips || []).length} رحلة</span></div>
      <div class="allowance ${sheet.total >= LIMIT ? 'full' : ''}"><span>المتبقي: <strong>${money(LIMIT - (sheet.total || 0))}</strong> من ${money(LIMIT)}</span><span class="bar"><span style="width:${Math.min(100, ((sheet.total || 0) / LIMIT) * 100)}%"></span></span></div>
      ${sheet.status === 'returned' && sheet.reviewNote ? `<div class="review-note">ملاحظة المراجعة: ${safe(sheet.reviewNote)}</div>` : ''}
      ${tripTable(sheet, canEdit())}
      ${mySheet ? sheetButtons(mySheet) + sheetHistory(mySheet) : ''}`;
    return;
  }

  // Coordinators and the manager see every sheet of the month
  if (!sheets.length) {
    box.innerHTML = '<p class="muted">لا توجد كشوف لهذا الشهر.</p>';
    return;
  }
  const grand = sheets.reduce((sum, s) => sum + (s.total || 0), 0);
  box.innerHTML = `
    <p class="total">${sheets.length} كشف · مجموع الشهر: <strong>${money(grand)}</strong></p>
    <ul class="activity-list">${sheets.map((s) => `
      <li class="activity">
        <div class="activity-head"><span class="type-chip">الفرقة ${safe(s.team)}</span><span class="chip chip-${safe(s.status)}">${STATUS[s.status] || safe(s.status)}</span></div>
        <div class="activity-title">${safe(s.staffName)}</div>
        <div class="activity-meta">${(s.trips || []).length} رحلة · المجموع ${money(s.total)} من ${money(LIMIT)}</div>
        ${s.status === 'returned' && s.reviewNote ? `<div class="review-note">ملاحظة المراجعة: ${safe(s.reviewNote)}</div>` : ''}
        <details class="history"><summary>عرض الرحلات</summary>${tripTable(s, false)}</details>
        ${sheetButtons(s)}
        ${sheetHistory(s)}
      </li>`).join('')}</ul>`;
}

// Save every trip of the sheet in one PUT
async function saveTrips(trips, successText) {
  try {
    mySheet = await api('/api/transport/' + encodeURIComponent($('tMonth').value), { method: 'PUT', body: JSON.stringify({ trips }) });
    showMessage($('tMessage'), successText, 'success');
    renderTransport();
    return true;
  } catch (error) {
    showMessage($('tMessage'), 'لم يتم الحفظ: ' + error.message, 'error');
    return false;
  }
}

function setupTransport() {
  $('tMonth').value = thisMonth();
  $('tMonth').addEventListener('change', loadTransport);
  document.querySelector('[data-tab="transportTab"]').addEventListener('click', loadTransport);

  $('tripForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const trip = {
      date: $('tDate').value,
      route: $('tRoute').value.trim(),
      purpose: $('tPurpose').value.trim(),
      departure: $('tDeparture').value,
      return: $('tReturn').value,
      cost: Number($('tCost').value)
    };
    if (trip.return <= trip.departure) {
      showMessage($('tMessage'), 'وقت العودة يجب أن يكون بعد وقت الذهاب.', 'error');
      return;
    }
    const spent = (mySheet && mySheet.total) || 0;
    if (spent + trip.cost > LIMIT) {
      showMessage($('tMessage'), `تجاوزت الحد الشهري ${money(LIMIT)}. المتبقي لك ${money(LIMIT - spent)} فقط.`, 'error');
      return;
    }
    $('tripSaveBtn').disabled = true;
    const trips = [...((mySheet && mySheet.trips) || []), trip];
    if (await saveTrips(trips, 'تمت إضافة الرحلة ✓')) {
      $('tRoute').value = '';
      $('tPurpose').value = '';
      $('tCost').value = '';
    }
    $('tripSaveBtn').disabled = false;
  });

  // One listener for deleting trips and for the review buttons
  $('tSheet').addEventListener('click', async (event) => {
    const del = event.target.closest('button[data-trip]');
    if (del) {
      if (!confirm('حذف هذه الرحلة؟')) return;
      saveTrips(mySheet.trips.filter((t) => t.id !== del.dataset.trip), 'تم حذف الرحلة ✓');
      return;
    }
    const button = event.target.closest('button[data-taction]');
    if (!button) return;
    const action = button.dataset.taction;
    let note = '';
    if (action === 'return') {
      note = prompt('اكتب سبب الإرجاع، ليعرف الميسّر ماذا يعدّل:');
      if (note === null) return;
      if (!note.trim()) { alert('سبب الإرجاع مطلوب.'); return; }
    }
    if (action === 'submit' && !confirm('بعد الإرسال لن تستطيع التعديل إلا إذا أُرجع الكشف. متابعة؟')) return;
    button.disabled = true;
    try {
      await api('/api/transport/' + encodeURIComponent(button.dataset.id) + '/action', { method: 'POST', body: JSON.stringify({ action, note }) });
      loadTransport();
    } catch (error) {
      alert('لم يتم: ' + error.message);
      button.disabled = false;
    }
  });
}

setupTransport();
