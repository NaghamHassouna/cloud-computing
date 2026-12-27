const { CosmosClient } = require('@azure/cosmos');

// One connection to Cosmos DB, shared by every function and reused between requests
let dbPromise = null;

function getDatabase() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const client = new CosmosClient(process.env.COSMOS_CONNECTION);
      // 400 RU/s shared by every container in the database (inside the free tier of 1000 RU/s)
      const { database } = await client.databases.createIfNotExists({ id: 'fieldops', throughput: 400 });
      return database;
    })();
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

// Containers are created once, the first time they are needed
const containers = {};
async function getContainer(name) {
  if (!containers[name]) {
    containers[name] = (async () => {
      const database = await getDatabase();
      const { container } = await database.containers.createIfNotExists({
        id: name,
        partitionKey: { paths: ['/id'] }
      });
      return container;
    })();
    containers[name].catch(() => { delete containers[name]; });
  }
  return containers[name];
}

// Read one document by id, or return null if it does not exist
async function readItem(containerName, id) {
  const container = await getContainer(containerName);
  try {
    const { resource } = await container.item(id, id).read();
    return resource || null;
  } catch (error) {
    if (error.code === 404) return null;
    throw error;
  }
}

module.exports = { getContainer, readItem };
