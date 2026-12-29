// Offline use: the app opens without internet (service worker), new activities wait in an outbox
// on the phone and are sent when the connection comes back. Uses $, api, me, showMessage, loadActivities.
const OUTBOX = 'syf-outbox';
const ME = 'syf-me';
const LIST = 'syf-activities';

const readStore = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

function rememberMe(user) { writeStore(ME, user); }
function cachedMe() { return readStore(ME); }
function rememberActivities(list) { writeStore(LIST, list); }
function cachedActivities() { return readStore(LIST); }

// Only this user's waiting activities, so a shared phone never sends them under someone else's name
const myOutbox = () => (readStore(OUTBOX) || []).filter((item) => me && item.owner === me.email);

// Keep a new activity on the phone; returns the message to show
function queueActivity(data, photos) {
  const all = readStore(OUTBOX) || [];
  const item = { key: Date.now() + '-' + Math.random().toString(36).slice(2), owner: me.email, data, photos, savedAt: new Date().toISOString() };
  let text = 'لا يوجد اتصال بالإنترنت. حُفظ النشاط على الجهاز، وسيُرسل تلقائياً عند عودة الاتصال.';
  if (!writeStore(OUTBOX, [...all, item])) {
    // The phone's storage is full: keep the activity, drop its photos
    item.photos = [];
    writeStore(OUTBOX, [...all, item]);
    text += ' لم تتسع ذاكرة الجهاز للصور، أضفها لاحقاً بالتعديل.';
  }
  showOutbox();
  return text;
}

function showOutbox() {
  const waiting = myOutbox();
  $('outbox').hidden = !waiting.length;
  $('outboxText').textContent = `${waiting.length} نشاط محفوظ على الجهاز بانتظار الإرسال`;
}

let syncing = false;
async function syncOutbox() {
  if (syncing || !navigator.onLine || !me) return;
  syncing = true;
  let sent = 0;
  try {
    for (const item of myOutbox()) {
      const saved = await api('/api/activities', { method: 'POST', body: JSON.stringify(item.data) });
      for (const image of item.photos || []) {
        await api('/api/activities/' + encodeURIComponent(saved.id) + '/photos', { method: 'POST', body: JSON.stringify({ image }) }).catch(() => {});
      }
      writeStore(OUTBOX, (readStore(OUTBOX) || []).filter((x) => x.key !== item.key)); // remove only after it is saved
      sent++;
    }
  } catch (error) {
    if (error.status === 401) showMessage($('message'), 'انتهت الجلسة. سجّل الدخول ليتم إرسال الأنشطة المحفوظة.', 'error');
    else if (error.status) showMessage($('message'), 'تعذّر إرسال نشاط محفوظ: ' + error.message, 'error');
  } finally {
    syncing = false;
  }
  showOutbox();
  if (sent) {
    showMessage($('message'), `تم إرسال ${sent} نشاط محفوظ إلى السحابة ✓`, 'success');
    loadActivities();
  }
}

function showConnection() {
  $('offlineBar').hidden = navigator.onLine;
  if (navigator.onLine) syncOutbox();
}

function setupOffline() {
  window.addEventListener('online', showConnection);
  window.addEventListener('offline', showConnection);
  $('syncBtn').addEventListener('click', syncOutbox);
  // Leaving clears what this phone remembers about the user (waiting activities stay for when they return)
  document.querySelector('.logout').addEventListener('click', (event) => {
    if (myOutbox().length && !confirm('لديك أنشطة لم تُرسل بعد، وستبقى على الجهاز حتى تدخل مرة أخرى. خروج؟')) {
      event.preventDefault();
      return;
    }
    localStorage.removeItem(ME);
    localStorage.removeItem(LIST);
  });
  // Wait until start() in app.js knows who is signed in
  const ready = setInterval(() => {
    if (me) {
      clearInterval(ready);
      showConnection();
      showOutbox();
    }
  }, 300);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

setupOffline();
