const DB_NAME = "formpilot_docs_v1";
const STORE = "docs";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function makeKey(applicantId, companyId, kind) {
  const a = applicantId || "default";
  const scope = companyId ? `company:${companyId}` : "default";
  return `${a}::${scope}::${kind}`;
}

async function withStore(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const result = fn(store);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function setDocument(file, kind, applicantId, companyId) {
  if (!file || !kind) return null;
  const buffer = await file.arrayBuffer();
  const key = makeKey(applicantId, companyId, kind);
  const record = {
    key,
    applicantId: applicantId || "default",
    companyId: companyId || "",
    kind,
    name: file.name || `${kind}.pdf`,
    type: file.type || "application/octet-stream",
    size: file.size || 0,
    lastModified: file.lastModified || Date.now(),
    buffer
  };
  await withStore("readwrite", (store) => store.put(record));
  return record;
}

export async function getDocument(kind, applicantId, companyId) {
  if (!kind) return null;
  const key = makeKey(applicantId, companyId, kind);
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const store = tx.objectStore(STORE);
  const req = store.get(key);
  const res = await reqToPromise(req);
  return res || null;
}

export async function removeDocument(kind, applicantId, companyId) {
  if (!kind) return;
  const key = makeKey(applicantId, companyId, kind);
  await withStore("readwrite", (store) => store.delete(key));
}

export async function getDocumentMeta(applicantId) {
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const store = tx.objectStore(STORE);
  const req = store.getAll();
  const docs = await reqToPromise(req);
  const meta = {};
  for (const d of docs || []) {
    if (applicantId && d.applicantId !== applicantId) continue;
    const key = d.companyId ? `company:${d.companyId}:${d.kind}` : `default:${d.kind}`;
    meta[key] = {
      name: d.name,
      type: d.type,
      size: d.size,
      lastModified: d.lastModified,
      applicantId: d.applicantId,
      companyId: d.companyId,
      kind: d.kind
    };
  }
  return meta;
}