'use strict';

const fs = require('fs');
const path = require('path');

const STATE_VERSION = 1;
const DEFAULT_STATE_FILE = path.join(__dirname, 'data', 'runtime-state.json');
const PATCHED_FLAG = Symbol('persist-patched');
const RUNTIME_SESSION_KEYS = new Set([
  'ws',
  'pendingJobsRequest',
  'followUpInterval',
  'weeklyInterval',
  'followUpScheduler'
]);

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn('[StateStore] Could not read state:', err.message);
    return null;
  }
}

function writeJsonAtomic(filePath, value) {
  ensureParentDir(filePath);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function sanitizeValue(value, options = {}, seen = new WeakSet()) {
  if (value === null) return null;

  const valueType = typeof value;
  if (valueType === 'string' || valueType === 'number' || valueType === 'boolean') {
    return value;
  }
  if (
    valueType === 'undefined' ||
    valueType === 'function' ||
    valueType === 'symbol' ||
    valueType === 'bigint'
  ) {
    return undefined;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value)) {
    return value.toString('base64');
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out = [];
    for (const item of value) {
      const next = sanitizeValue(item, options, seen);
      if (next !== undefined) out.push(next);
    }
    return out;
  }

  if (value && valueType === 'object') {
    if (seen.has(value)) return undefined;
    seen.add(value);

    if (typeof value.send === 'function' && typeof value.close === 'function') {
      return undefined;
    }

    const out = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (options.dropKeys?.has(key)) continue;
      const next = sanitizeValue(entryValue, options, seen);
      if (next !== undefined) out[key] = next;
    }
    return out;
  }

  return undefined;
}

function serializeSession(session) {
  const clean = sanitizeValue(session, { dropKeys: RUNTIME_SESSION_KEYS });
  return clean && typeof clean === 'object' ? clean : {};
}

function serializeMap(map, serializeValue) {
  const out = [];
  for (const [key, value] of map.entries()) {
    const next = serializeValue(value);
    if (next !== undefined) {
      out.push([String(key), next]);
    }
  }
  return out;
}

function restoreMap(map, entries = []) {
  map.clear();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    map.set(String(entry[0]), entry[1]);
  }
}

function createRuntimeStatePersistence({
  sessions,
  pairingCodes,
  chatToUser,
  pendingQuestions,
  searchCooldowns,
  googleTokens,
  authTokens,
  filePath = DEFAULT_STATE_FILE
}) {
  const mapConfigs = [
    { key: 'sessions', map: sessions, serializeValue: serializeSession },
    { key: 'pairingCodes', map: pairingCodes, serializeValue: (value) => sanitizeValue(value) },
    { key: 'chatToUser', map: chatToUser, serializeValue: (value) => sanitizeValue(value) },
    { key: 'pendingQuestions', map: pendingQuestions, serializeValue: (value) => sanitizeValue(value) },
    { key: 'searchCooldowns', map: searchCooldowns, serializeValue: (value) => sanitizeValue(value) },
    { key: 'googleTokens', map: googleTokens, serializeValue: (value) => sanitizeValue(value) },
    { key: 'authTokens', map: authTokens, serializeValue: (value) => sanitizeValue(value) }
  ];

  let isHydrating = false;
  let isDirty = false;
  let saveTimer = null;

  function buildSnapshot() {
    const snapshot = {
      version: STATE_VERSION,
      updatedAt: new Date().toISOString()
    };

    for (const config of mapConfigs) {
      snapshot[config.key] = serializeMap(config.map, config.serializeValue);
    }

    return snapshot;
  }

  function persistNow() {
    writeJsonAtomic(filePath, buildSnapshot());
    isDirty = false;
  }

  function schedulePersist() {
    if (isHydrating) return;
    isDirty = true;
    if (saveTimer) return;

    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!isDirty) return;
      try {
        persistNow();
      } catch (err) {
        console.warn('[StateStore] Persist failed:', err.message);
      }
    }, 150);

    saveTimer.unref?.();
  }

  function patchMap(map) {
    if (map[PATCHED_FLAG]) return;

    const originalSet = map.set;
    const originalDelete = map.delete;
    const originalClear = map.clear;

    map.set = function patchedSet(key, value) {
      const result = originalSet.call(this, key, value);
      schedulePersist();
      return result;
    };

    map.delete = function patchedDelete(key) {
      const result = originalDelete.call(this, key);
      if (result) schedulePersist();
      return result;
    };

    map.clear = function patchedClear() {
      if (this.size === 0) return undefined;
      const result = originalClear.call(this);
      schedulePersist();
      return result;
    };

    Object.defineProperty(map, PATCHED_FLAG, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  }

  function hydrate() {
    isHydrating = true;
    try {
      const snapshot = readJsonFile(filePath);
      if (!snapshot || typeof snapshot !== 'object') return;

      for (const config of mapConfigs) {
        restoreMap(config.map, snapshot[config.key]);
      }
    } finally {
      isHydrating = false;
      isDirty = false;
    }
  }

  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!isDirty) return;
    persistNow();
  }

  for (const config of mapConfigs) {
    patchMap(config.map);
  }

  return {
    filePath,
    hydrate,
    flush,
    schedulePersist
  };
}

module.exports = {
  createRuntimeStatePersistence
};
