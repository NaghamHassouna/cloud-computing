const { BlobServiceClient } = require('@azure/storage-blob');

// Activity photos live in a private Blob Storage container; nobody can open them without going through our API
let containerPromise = null;

function getPhotoContainer() {
  if (!containerPromise) {
    containerPromise = (async () => {
      const connection = process.env.PHOTOS_CONNECTION;
      if (!connection) throw new Error('PHOTOS_CONNECTION is not set');
      const container = BlobServiceClient.fromConnectionString(connection).getContainerClient('photos');
      await container.createIfNotExists(); // no public access: private by default
      return container;
    })();
    containerPromise.catch(() => { containerPromise = null; });
  }
  return containerPromise;
}

// Remove every photo of an activity (used when the activity is deleted)
async function deletePhotos(names) {
  if (!names || !names.length) return;
  const container = await getPhotoContainer();
  await Promise.all(names.map((name) => container.getBlockBlobClient(name).deleteIfExists()));
}

module.exports = { getPhotoContainer, deletePhotos };
