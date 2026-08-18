const DB_NAME = "printsDemoOplAssets";
const DB_VERSION = 1;
const STORE_NAME = "assets";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = operation(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function putAsset(asset) {
  await withStore("readwrite", (store) => store.put(asset));
  return { ok: true };
}

async function getAssets(ids) {
  const entries = await Promise.all((ids || []).map(async (id) => {
    const asset = await withStore("readonly", (store) => store.get(id));
    return [id, asset || null];
  }));
  return Object.fromEntries(entries);
}

async function deleteAssets(ids) {
  await Promise.all((ids || []).map((id) => withStore("readwrite", (store) => store.delete(id))));
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  let task = null;
  if (message?.type === "PRINTS_DEMO_ASSET_PUT") task = putAsset(message.asset);
  if (message?.type === "PRINTS_DEMO_ASSET_GET") task = getAssets(message.ids);
  if (message?.type === "PRINTS_DEMO_ASSET_DELETE") task = deleteAssets(message.ids);
  if (!task) return false;

  task.then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: error?.message || "Falha no armazenamento de criativos." });
  });
  return true;
});
