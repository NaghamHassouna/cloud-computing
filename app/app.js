// Find the parts of the page we need
const form = document.getElementById('activityForm');
const list = document.getElementById('activityList');
const message = document.getElementById('message');
const saveBtn = document.getElementById('saveBtn');

// Arabic names for each status
const STATUS = { draft: 'مسودة', submitted: 'بانتظار المراجعة', approved: 'معتمد', returned: 'مُرجَع' };

// Make text safe before putting it in the page
function safe(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Show a short message under the form
function showMessage(text, type) {
  message.textContent = text;
  message.className = 'message ' + type;
  message.hidden = false;
}

// 1. Read the activities from the API and show them
async function loadActivities() {
  try {
    const response = await fetch('/api/activities');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const activities = await response.json();

    if (activities.length === 0) {
      list.innerHTML = '<li class="muted">لا توجد أنشطة بعد.</li>';
      return;
    }

    list.innerHTML = activities.map((a) => `
      <li class="activity">
        <div class="activity-title">${safe(a.title)}</div>
        <div class="activity-meta">${safe(a.date)} · ${safe(a.location)}</div>
        <span class="chip chip-${safe(a.status)}">${STATUS[a.status] || safe(a.status)}</span>
      </li>`).join('');
  } catch (error) {
    list.innerHTML = '<li class="error">تعذّر تحميل الأنشطة. تحقق من الاتصال.</li>';
  }
}

// 2. Send a new activity to the API when the form is submitted
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  saveBtn.disabled = true;

  const activity = {
    title: form.title.value.trim(),
    date: form.date.value,
    location: form.location.value.trim()
  };

  try {
    const response = await fetch('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(activity)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);

    showMessage('تم حفظ النشاط في السحابة ✓', 'success');
    form.reset();
    form.date.value = new Date().toISOString().slice(0, 10);
    loadActivities();
  } catch (error) {
    showMessage('لم يتم الحفظ. حاول مرة أخرى.', 'error');
  } finally {
    saveBtn.disabled = false;
  }
});

// 3. When the page opens: put today's date in the form and load the list
form.date.value = new Date().toISOString().slice(0, 10);
loadActivities();
