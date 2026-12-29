// Activity photos: shrink on the phone, upload after the activity is saved, show and delete them.
// Uses $, api, safe, me and loadActivities from app.js.
const MAX_PHOTOS = 5;
let pendingPhotos = [];   // compressed photos waiting to be uploaded (data URLs)
let photoRoom = MAX_PHOTOS;

// Shrink a photo to 1280 px on its longest side and save it as JPEG at 70% quality (about 150 KB).
// Drawing it on a canvas also drops the EXIF data, including the GPS location.
function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not an image')); };
    img.src = url;
  });
}

function showPending() {
  $('photoPreview').innerHTML = pendingPhotos.map((src, i) => `
    <span class="photo"><img src="${src}" alt="صورة ${i + 1}"><button type="button" class="photo-x" data-pending="${i}" aria-label="إزالة الصورة">✕</button></span>`).join('');
  $('photoInput').disabled = pendingPhotos.length >= photoRoom;
}

// Called by resetForm (0 photos saved yet) and startEdit (the activity's saved photos)
function clearPendingPhotos(alreadySaved) {
  pendingPhotos = [];
  photoRoom = MAX_PHOTOS - (alreadySaved || 0);
  $('photoInput').value = '';
  showPending();
}

function takePendingPhotos() {
  const taken = pendingPhotos;
  pendingPhotos = [];
  return taken;
}

// Upload the waiting photos one by one; returns an error message, or '' when all went up
async function uploadPendingPhotos(activityId) {
  const photos = takePendingPhotos();
  for (const [i, image] of photos.entries()) {
    showMessage($('message'), `جارٍ رفع الصور (${i + 1} من ${photos.length})…`, 'success');
    try {
      await api('/api/activities/' + encodeURIComponent(activityId) + '/photos', { method: 'POST', body: JSON.stringify({ image }) });
    } catch (error) {
      return error.message;
    }
  }
  return '';
}

// The photos under an activity in the list
function photoStrip(a) {
  const photos = a.photos || [];
  if (!photos.length) return '';
  const canDelete = (me.role === 'staff' && (a.status === 'draft' || a.status === 'returned')) || me.role === 'manager';
  return `<div class="photo-grid">${photos.map((p) => {
    const url = '/api/photos/' + p.name.split('/').map(encodeURIComponent).join('/');
    return `<span class="photo"><a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="صورة النشاط" loading="lazy"></a>${canDelete ? `<button type="button" class="photo-x" data-photo="${safe(p.name)}" aria-label="حذف الصورة">✕</button>` : ''}</span>`;
  }).join('')}</div>`;
}

function setupPhotos() {
  $('photoInput').addEventListener('change', async (event) => {
    const files = [...event.target.files].slice(0, photoRoom - pendingPhotos.length);
    for (const file of files) {
      try {
        pendingPhotos.push(await compressPhoto(file));
      } catch {
        showMessage($('message'), 'تعذّر قراءة أحد الملفات. اختر صورة.', 'error');
      }
    }
    if (event.target.files.length > files.length) showMessage($('message'), `يمكن إرفاق ${MAX_PHOTOS} صور كحد أقصى لكل نشاط.`, 'error');
    event.target.value = '';
    showPending();
  });

  $('photoPreview').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-pending]');
    if (!button) return;
    pendingPhotos.splice(Number(button.dataset.pending), 1);
    showPending();
  });

  $('activityList').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-photo]');
    if (!button || !confirm('حذف هذه الصورة؟')) return;
    const [id, file] = button.dataset.photo.split('/');
    try {
      await api('/api/activities/' + encodeURIComponent(id) + '/photos/' + encodeURIComponent(file), { method: 'DELETE' });
      loadActivities();
    } catch (error) {
      alert('لم يتم الحذف: ' + error.message);
    }
  });
}

setupPhotos();
