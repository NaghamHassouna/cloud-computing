// Monthly report for coordinators and the project manager.
// Uses $, api, safe, STATUS and money / thisMonth from the other scripts.
async function loadReport() {
  const month = $('rMonth').value;
  const box = $('reportBody');
  $('reportExcel').href = '/api/reports/monthly/excel?month=' + encodeURIComponent(month);
  box.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  let r;
  try {
    r = await api('/api/reports/monthly?month=' + encodeURIComponent(month));
  } catch (error) {
    box.innerHTML = '<p class="message error">تعذّر تحميل التقرير.</p>';
    return;
  }

  const tile = (value, label) => `<div class="stat"><strong>${safe(value)}</strong><span>${label}</span></div>`;
  const most = Math.max(1, ...r.byType.map((t) => t.count));
  const bars = r.byType.map((t) => `
    <div class="bar-row">
      <span class="bar-label">${safe(t.label)}</span>
      <span class="bar"><span style="width:${(t.count / most) * 100}%"></span></span>
      <span class="bar-value">${t.count} نشاط · ${t.people} مستفيد</span>
    </div>`).join('');
  const statuses = r.byStatus.map((s) => `<span class="chip chip-${safe(s.status)}">${safe(s.label)}: ${s.count}</span>`).join(' ');
  const teamRows = r.teams.map((t) => `
    <tr class="${t.activities ? '' : 'muted-row'}">
      <td>${t.team}</td><td>${t.activities}</td><td>${t.approved}</td><td>${t.people}</td><td>${t.children}</td>
      <td>${money(t.transport)}</td><td>${t.transportStatus ? `<span class="chip chip-${safe(t.transportStatus)}">${STATUS[t.transportStatus]}</span>` : '—'}</td>
    </tr>`).join('');

  box.innerHTML = `
    <div class="stats">
      ${tile(r.activities, 'نشاط')}
      ${tile(r.approved, 'معتمد')}
      ${tile(r.attendance.total, 'مستفيد')}
      ${tile(r.attendance.children, 'طفل')}
      ${tile(money(r.transport.total), 'مواصلات')}
    </div>
    <p class="activity-meta">إناث ${r.attendance.female} · ذكور ${r.attendance.male} · الحضور في الأنشطة المعتمدة ${r.attendance.approvedTotal} · ${r.transport.trips} رحلة (المعتمد منها ${money(r.transport.approvedTotal)})</p>
    <h2>حسب نوع النشاط</h2>
    ${bars}
    <h2>حسب الحالة</h2>
    <div class="chips">${statuses}</div>
    <h2>حسب الفرقة</h2>
    <div class="table-wrap">
      <table class="trip-table">
        <thead><tr><th>الفرقة</th><th>أنشطة</th><th>معتمدة</th><th>حضور</th><th>أطفال</th><th>مواصلات</th><th>الكشف</th></tr></thead>
        <tbody>${teamRows}</tbody>
      </table>
    </div>`;
}

function setupReport() {
  $('rMonth').value = thisMonth();
  $('rMonth').addEventListener('change', loadReport);
  document.querySelector('[data-tab="reportTab"]').addEventListener('click', loadReport);
}

setupReport();
