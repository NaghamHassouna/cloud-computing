// Arabic names shown on screen
const STATUS = { draft: 'مسودة', submitted: 'بانتظار المراجعة', reviewed: 'راجعه المنسق', approved: 'معتمد', returned: 'مُرجَع' };
const ROLE = { staff: 'موظف ميداني', coordinator: 'منسق المشروع', manager: 'مديرة المشروع' };

const $ = (id) => document.getElementById(id);
let me = null;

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
  } catch (error) {
    $('loading').hidden = true;
    if (error.status === 401) {
      $('loginView').hidden = false;
    } else {
      $('loading').hidden = false;
      $('loading').textContent = 'تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';
    }
    return;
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
  $('tabs').hidden = me.role === 'staff';
  $('userFormCard').hidden = me.role !== 'manager';
  $('listTitle').textContent = me.role === 'staff' ? 'أنشطة الفرقة ' + me.team : 'كل الأنشطة';

  setupActivityForm();
  setupUserForm();
  setupTabs();
  loadActivities();
}

// ---------- 2. Activities ----------
async function loadActivities() {
  const list = $('activityList');
  try {
    const activities = await api('/api/activities');
    if (activities.length === 0) {
      list.innerHTML = '<li class="muted">لا توجد أنشطة بعد.</li>';
      return;
    }
    list.innerHTML = activities.map((a) => `
      <li class="activity">
        <div class="activity-title">${safe(a.title)}</div>
        <div class="activity-meta">${safe(a.date)} · ${safe(a.location)}${a.team ? ' · الفرقة ' + safe(a.team) : ''}${me.role !== 'staff' && a.createdByName ? ' · ' + safe(a.createdByName) : ''}</div>
        <span class="chip chip-${safe(a.status)}">${STATUS[a.status] || safe(a.status)}</span>
      </li>`).join('');
  } catch (error) {
    list.innerHTML = '<li class="error">تعذّر تحميل الأنشطة.</li>';
  }
}

function setupActivityForm() {
  const form = $('activityForm');
  form.date.value = new Date().toISOString().slice(0, 10);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    $('saveBtn').disabled = true;
    try {
      await api('/api/activities', {
        method: 'POST',
        body: JSON.stringify({ title: form.title.value.trim(), date: form.date.value, location: form.location.value.trim() })
      });
      showMessage($('message'), 'تم حفظ النشاط في السحابة ✓', 'success');
      form.reset();
      form.date.value = new Date().toISOString().slice(0, 10);
      loadActivities();
    } catch (error) {
      showMessage($('message'), 'لم يتم الحفظ: ' + error.message, 'error');
    } finally {
      $('saveBtn').disabled = false;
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

start();
