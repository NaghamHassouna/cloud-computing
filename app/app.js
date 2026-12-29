// Arabic names shown on screen
const STATUS = { draft: 'مسودة', submitted: 'بانتظار مراجعة المنسق', reviewed: 'بانتظار اعتماد المديرة', approved: 'معتمد', returned: 'مُرجَع للتعديل' };
const ACTION = { created: 'أنشأ النشاط', edited: 'عدّل النشاط', submit: 'أرسله للمراجعة', review: 'راجعه', approve: 'اعتمده', return: 'أرجعه للتعديل', photo: 'أضاف صورة' };
const ROLE = { staff: 'ميسّر جلسات', coordinator: 'منسق المشروع', manager: 'مديرة المشروع' };
const TYPE = { session: 'Formal session', rapid: 'Rapid session', training: 'تدريب' };

const $ = (id) => document.getElementById(id);
let me = null;
let editingId = null; // id of the activity being edited, or null for a new one

// Make text safe before putting it in the page (stops XSS)
function safe(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function showMessage(element, text, type) {
  element.textContent = text;
  element.className = 'message ' + type;
  element.hidden = false;
}

// Call our API and turn the answer into data, or throw an error with a clear message
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : {}
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error((data && data.error) || 'HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  return data;
}

// ---------- 1. Who is signed in? ----------
async function start() {
  try {
    me = await api('/api/me');
    rememberMe(me); // kept on the phone so the app still opens without internet (offline.js)
  } catch (error) {
    me = !error.status ? cachedMe() : null;
    if (!me) {
      $('loading').hidden = true;
      if (error.status === 401) {
        $('loginView').hidden = false;
      } else {
        $('loading').hidden = false;
        $('loading').textContent = 'تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';
      }
      return;
    }
  }

  $('loading').hidden = true;
  $('userBox').hidden = false;
  $('userName').textContent = me.name;
  $('userRole').textContent = me.role ? ROLE[me.role] : 'بدون صلاحية';

  if (!me.role) {
    $('pendingEmail').textContent = me.email;
    $('pendingView').hidden = false;
    return;
  }

  // Show what this role may use
  $('appView').hidden = false;
  $('formCard').hidden = me.role !== 'staff';
  $('tabs').hidden = false;
  $('usersTabBtn').hidden = me.role === 'staff';
  $('reportTabBtn').hidden = me.role === 'staff';
  $('userFormCard').hidden = me.role !== 'manager';
  $('listTitle').textContent = me.role === 'staff' ? 'أنشطة الفرقة ' + me.team : 'كل الأنشطة';

  $('statusFilter').addEventListener('change', renderActivities);
  setupActivityForm();
  setupUserForm();
  setupTabs();
  loadActivities();
}

// ---------- 2. Activities ----------
let activities = [];

async function loadActivities() {
  const list = $('activityList');
  try {
    activities = await api('/api/activities');
    rememberActivities(activities);
    renderActivities();
  } catch (error) {
    // Without internet, show the last list this phone saw
    const saved = !error.status && cachedActivities();
    if (saved) {
      activities = saved;
      renderActivities();
    } else {
      list.innerHTML = '<li class="error">تعذّر تحميل الأنشطة.</li>';
    }
  }
}

// Buttons for the next step this person may take on this activity
function stepButtons(a) {
  const buttons = [];
  if (me.role === 'staff' && (a.status === 'draft' || a.status === 'returned')) {
    buttons.push(`<button type="button" class="btn-link" data-edit="${safe(a.id)}">تعديل</button>`);
    buttons.push(`<button type="button" class="btn-small" data-action="submit" data-id="${safe(a.id)}">إرسال للمراجعة</button>`);
    if (a.status === 'draft') buttons.push(`<button type="button" class="btn-link danger" data-delete="${safe(a.id)}">حذف</button>`);
  }
  if (me.role === 'coordinator' && a.status === 'submitted') {
    buttons.push(`<button type="button" class="btn-small" data-action="review" data-id="${safe(a.id)}">مراجعة ✓</button>`);
    buttons.push(`<button type="button" class="btn-link danger" data-action="return" data-id="${safe(a.id)}">إرجاع للتعديل</button>`);
  }
  if (me.role === 'manager') {
    if (a.status === 'reviewed') buttons.push(`<button type="button" class="btn-small" data-action="approve" data-id="${safe(a.id)}">اعتماد ✓</button>`);
    if (a.status === 'submitted' || a.status === 'reviewed') buttons.push(`<button type="button" class="btn-link danger" data-action="return" data-id="${safe(a.id)}">إرجاع للتعديل</button>`);
    buttons.push(`<button type="button" class="btn-link danger" data-delete="${safe(a.id)}">حذف</button>`);
  }
  return buttons.length ? `<div class="row-actions">${buttons.join('')}</div>` : '';
}

// Who did what, and when
function historyList(a) {
  const items = (a.history || []).map((h) => `
    <li>${safe(new Date(h.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))} · ${safe(h.by)}: ${ACTION[h.action] || safe(h.action)}${h.note ? ' («' + safe(h.note) + '»)' : ''}</li>`).join('');
  return items ? `<details class="history"><summary>السجل (${(a.history || []).length})</summary><ol>${items}</ol></details>` : '';
}

function renderActivities() {
  const list = $('activityList');
  const filter = $('statusFilter').value;
  const shown = filter ? activities.filter((a) => a.status === filter) : activities;

  // Show how many activities are in each status, so reviewers see what waits for them
  for (const option of $('statusFilter').options) {
    const count = option.value ? activities.filter((a) => a.status === option.value).length : activities.length;
    option.textContent = (option.value ? STATUS[option.value] : 'كل الحالات') + ' (' + count + ')';
  }

  if (shown.length === 0) {
    list.innerHTML = '<li class="muted">لا توجد أنشطة هنا.</li>';
    return;
  }
  list.innerHTML = shown.map((a) => {
    const total = (a.female || 0) + (a.male || 0);
    return `
    <li class="activity">
      <div class="activity-head">
        <span class="type-chip">${TYPE[a.type] || 'نشاط'}</span>
        <span class="chip chip-${safe(a.status)}">${STATUS[a.status] || safe(a.status)}</span>
      </div>
      <div class="activity-title">${safe(a.title)}</div>
      <div class="activity-meta">${safe(a.date)} · ${safe(a.location)}${a.place ? ' · ' + safe(a.place) : ''}${a.team ? ' · الفرقة ' + safe(a.team) : ''}${me.role !== 'staff' && a.createdByName ? ' · ' + safe(a.createdByName) : ''}</div>
      <div class="activity-meta">الحضور: ${total} (إناث ${a.female || 0}، ذكور ${a.male || 0}، أطفال ${a.children || 0})</div>
      ${a.status === 'returned' && a.reviewNote ? `<div class="review-note">ملاحظة المراجعة: ${safe(a.reviewNote)}</div>` : ''}
      ${photoStrip(a)}
      ${stepButtons(a)}
      ${historyList(a)}
    </li>`;
  }).join('');
}

// Read the form into one object
function readForm() {
  const form = $('activityForm');
  return {
    type: form.type.value,
    title: form.title.value.trim(),
    date: form.date.value,
    location: form.location.value.trim(),
    place: form.type.value === 'rapid' ? '' : form.place.value.trim(),
    female: Number(form.female.value || 0),
    male: Number(form.male.value || 0),
    children: Number(form.children.value || 0),
    notes: form.notes.value.trim()
  };
}

// Show the total and hide the place field for Rapid sessions
function refreshForm() {
  const form = $('activityForm');
  $('total').textContent = Number(form.female.value || 0) + Number(form.male.value || 0);
  $('placeField').hidden = form.type.value === 'rapid';
}

function resetForm() {
  const form = $('activityForm');
  form.reset();
  form.date.value = new Date().toISOString().slice(0, 10);
  editingId = null;
  $('formTitle').textContent = 'نشاط جديد';
  $('saveBtn').textContent = 'حفظ النشاط';
  $('cancelEdit').hidden = true;
  clearPendingPhotos(0);
  refreshForm();
}

// Put an activity into the form so it can be edited
function startEdit(activity) {
  const form = $('activityForm');
  editingId = activity.id;
  for (const key of ['type', 'title', 'date', 'location', 'place', 'female', 'male', 'children', 'notes']) {
    form[key].value = activity[key] == null ? '' : activity[key];
  }
  // Activities saved before types existed open as a formal session with zero counts
  if (!form.type.value) form.type.value = 'session';
  for (const key of ['female', 'male', 'children']) if (form[key].value === '') form[key].value = 0;
  $('formTitle').textContent = 'تعديل النشاط';
  $('saveBtn').textContent = 'حفظ التعديل';
  $('cancelEdit').hidden = false;
  clearPendingPhotos((activity.photos || []).length);
  refreshForm();
  $('formCard').scrollIntoView({ behavior: 'smooth' });
}

function setupActivityForm() {
  const form = $('activityForm');
  resetForm();
  form.addEventListener('input', refreshForm);
  $('cancelEdit').addEventListener('click', resetForm);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = readForm();
    if (data.children > data.female + data.male) {
      showMessage($('message'), 'عدد الأطفال لا يمكن أن يكون أكبر من المجموع.', 'error');
      return;
    }
    $('saveBtn').disabled = true;
    try {
      let saved;
      if (editingId) {
        saved = await api('/api/activities/' + encodeURIComponent(editingId), { method: 'PUT', body: JSON.stringify(data) });
      } else {
        saved = await api('/api/activities', { method: 'POST', body: JSON.stringify(data) });
      }
      const photoError = await uploadPendingPhotos(saved.id); // photos.js
      showMessage($('message'), photoError ? 'حُفظ النشاط، لكن لم تُرفع كل الصور: ' + photoError : (editingId ? 'تم حفظ التعديل ✓' : 'تم حفظ النشاط في السحابة ✓'), photoError ? 'error' : 'success');
      resetForm();
      loadActivities();
    } catch (error) {
      if (!error.status && !editingId) {
        // No internet: keep the new activity on the phone and send it later (offline.js)
        const kept = queueActivity(data, takePendingPhotos());
        showMessage($('message'), kept, 'warning');
        resetForm();
      } else {
        showMessage($('message'), 'لم يتم الحفظ: ' + error.message, 'error');
      }
    } finally {
      $('saveBtn').disabled = false;
    }
  });

  // One listener for the edit and delete buttons in the list
  $('activityList').addEventListener('click', async (event) => {
    const editButton = event.target.closest('button[data-edit]');
    const deleteButton = event.target.closest('button[data-delete]');
    if (editButton) {
      const activity = activities.find((a) => a.id === editButton.dataset.edit);
      if (activity) startEdit(activity);
    }
    const actionButton = event.target.closest('button[data-action]');
    if (actionButton) {
      const action = actionButton.dataset.action;
      let note = '';
      if (action === 'return') {
        note = prompt('اكتب سبب الإرجاع، ليعرف الميسّر ماذا يعدّل:');
        if (note === null) return;
        if (!note.trim()) { alert('سبب الإرجاع مطلوب.'); return; }
      }
      actionButton.disabled = true;
      try {
        await api('/api/activities/' + encodeURIComponent(actionButton.dataset.id) + '/action', { method: 'POST', body: JSON.stringify({ action, note }) });
        loadActivities();
      } catch (error) {
        alert('لم يتم: ' + error.message);
        actionButton.disabled = false;
      }
    }
    if (deleteButton) {
      if (!confirm('حذف هذا النشاط نهائياً؟')) return;
      try {
        await api('/api/activities/' + encodeURIComponent(deleteButton.dataset.delete), { method: 'DELETE' });
        loadActivities();
      } catch (error) {
        alert('لم يتم الحذف: ' + error.message);
      }
    }
  });
}

// ---------- 3. Staff list (manager adds and removes people) ----------
async function loadUsers() {
  const list = $('userList');
  try {
    const users = await api('/api/users');
    if (users.length === 0) {
      list.innerHTML = '<li class="muted">لم تتم إضافة موظفين بعد.</li>';
      return;
    }
    list.innerHTML = users.map((u) => `
      <li class="activity user-row">
        <div>
          <div class="activity-title">${safe(u.name)}</div>
          <div class="activity-meta" dir="ltr">${safe(u.id)}</div>
          <span class="chip chip-draft">${ROLE[u.role] || safe(u.role)}${u.team ? ' · الفرقة ' + safe(u.team) : ''}</span>
        </div>
        ${me.role === 'manager' ? `<button type="button" class="btn-link danger" data-email="${safe(u.id)}">حذف</button>` : ''}
      </li>`).join('');
  } catch (error) {
    list.innerHTML = '<li class="error">تعذّر تحميل الموظفين.</li>';
  }
}

function setupUserForm() {
  const teamSelect = $('uTeam');
  for (let i = 1; i <= 15; i++) teamSelect.add(new Option('الفرقة ' + i, i));
  $('uRole').addEventListener('change', () => { $('teamField').hidden = $('uRole').value !== 'staff'; });

  $('userForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('userSaveBtn').disabled = true;
    try {
      await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({ email: $('uEmail').value, name: $('uName').value, role: $('uRole').value, team: Number($('uTeam').value) })
      });
      showMessage($('userMessage'), 'تم الحفظ ✓ يستطيع الموظف الآن تسجيل الدخول.', 'success');
      $('userForm').reset();
      $('teamField').hidden = false;
      loadUsers();
    } catch (error) {
      showMessage($('userMessage'), 'لم يتم الحفظ: ' + error.message, 'error');
    } finally {
      $('userSaveBtn').disabled = false;
    }
  });

  // One listener for all delete buttons in the list
  $('userList').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-email]');
    if (!button) return;
    if (!confirm('حذف ' + button.dataset.email + '؟')) return;
    try {
      await api('/api/users/' + encodeURIComponent(button.dataset.email), { method: 'DELETE' });
      loadUsers();
    } catch (error) {
      alert('لم يتم الحذف: ' + error.message);
    }
  });
}

// ---------- 4. Tabs (coordinators and the manager) ----------
function setupTabs() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.id !== tab.dataset.tab; });
      if (tab.dataset.tab === 'usersTab') loadUsers();
    });
  });
}

// Start once every script (photos.js, offline.js...) has loaded
document.addEventListener('DOMContentLoaded', start);
