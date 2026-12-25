// Test-only in-memory Firestore stub.
//
// Playwright serves this module instead of the Firebase CDN module. It
// implements only the surface WEZTY imports, backed by fake documents seeded
// through window.__WEZTY_FAKE_SEED__. Nothing here can reach the network,
// the real Firestore project, notifications, or the daily quota.

function store() {
  if (!window.__WEZTY_FAKE_STORE__) {
    const seed = window.__WEZTY_FAKE_SEED__ || {};
    const docs = new Map();
    for (const [path, data] of Object.entries(seed.docs || {})) {
      docs.set(path, structuredClone(data));
    }
    for (const [collectionName, items] of Object.entries(seed.collections || {})) {
      for (const item of items) {
        docs.set(`${collectionName}/${item.id}`, structuredClone(item.data));
      }
    }
    window.__WEZTY_FAKE_STORE__ = { docs, listeners: new Set(), nextId: 1 };
  }
  return window.__WEZTY_FAKE_STORE__;
}

const clone = (value) => (value === undefined ? undefined : structuredClone(value));

function resolveValue(value, current) {
  if (value && typeof value === 'object') {
    if (value.__weztyIncrement !== undefined) {
      return (typeof current === 'number' ? current : 0) + value.__weztyIncrement;
    }
    if (value.__weztyServerTimestamp) return Date.now();
    if (Array.isArray(value)) return value.map((item, index) => resolveValue(item, current?.[index]));
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = resolveValue(item, current?.[key]);
    return out;
  }
  return value;
}

function docRef(path) {
  const parts = path.split('/');
  return { __weztyRef: 'doc', path, id: parts[parts.length - 1], parent: { id: parts[parts.length - 2] } };
}

function collectionRef(path) {
  const parts = path.split('/');
  return { __weztyRef: 'collection', path, id: parts[parts.length - 1] };
}

function docSnapshot(path) {
  const data = store().docs.get(path);
  return {
    id: path.split('/').pop(),
    ref: docRef(path),
    exists: () => data !== undefined,
    data: () => clone(data),
  };
}

function comparable(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return value;
}

function querySnapshot(queryObject) {
  const { collectionPath, constraints } = queryObject;
  let items = [...store().docs.entries()]
    .filter(([path]) => path.startsWith(`${collectionPath}/`) && !path.slice(collectionPath.length + 1).includes('/'))
    .map(([path, data]) => ({ path, id: path.split('/').pop(), data }));

  for (const constraint of constraints) {
    if (constraint.type === 'where') {
      items = items.filter(({ data }) => {
        const value = comparable(data?.[constraint.field]);
        const expected = comparable(constraint.value);
        if (constraint.op === '==') return value === expected;
        if (constraint.op === '!=') return value !== expected;
        if (constraint.op === '>') return value > expected;
        if (constraint.op === '>=') return value >= expected;
        if (constraint.op === '<') return value < expected;
        if (constraint.op === '<=') return value <= expected;
        return true;
      });
    }
  }

  const order = constraints.find((constraint) => constraint.type === 'orderBy');
  if (order) {
    const direction = order.direction === 'desc' ? -1 : 1;
    items.sort((a, b) => {
      const av = comparable(a.data?.[order.field]);
      const bv = comparable(b.data?.[order.field]);
      if (av === bv) return a.id.localeCompare(b.id) * direction;
      return (av < bv ? -1 : 1) * direction;
    });
  }

  const limitConstraint = constraints.find((constraint) => constraint.type === 'limit');
  if (limitConstraint) items = items.slice(0, limitConstraint.count);
  const limitToLastConstraint = constraints.find((constraint) => constraint.type === 'limitToLast');
  if (limitToLastConstraint) items = items.slice(-limitToLastConstraint.count);

  const docs = items.map((item) => docSnapshot(item.path));
  return {
    docs,
    empty: docs.length === 0,
    size: docs.length,
    forEach: (callback) => docs.forEach(callback),
  };
}

function notify(changedPath) {
  for (const listener of [...store().listeners]) {
    const target = listener.target;
    const matches = target.__weztyRef === 'doc'
      ? target.path === changedPath
      : changedPath.startsWith(`${target.collectionPath || target.path}/`);
    if (!matches) continue;
    queueMicrotask(() => {
      if (!store().listeners.has(listener)) return;
      try {
        listener.callback(target.__weztyRef === 'doc' ? docSnapshot(target.path) : querySnapshot(target));
      } catch (error) {
        listener.onError?.(error);
      }
    });
  }
}

function writeDoc(path, data, merge = false) {
  const current = store().docs.get(path);
  const resolved = resolveValue(data, current);
  store().docs.set(path, merge && current ? { ...clone(current), ...resolved } : resolved);
  notify(path);
}

export function getFirestore(app) {
  return { app, __weztyFake: true };
}

export function initializeFirestore(app) {
  return getFirestore(app);
}

export function persistentLocalCache(options) {
  return options;
}

export function persistentMultipleTabManager() {
  return {};
}

export function doc(dbOrCollection, ...parts) {
  if (dbOrCollection?.__weztyRef === 'collection') {
    const id = parts[0] || `fake-${store().nextId++}`;
    return docRef(`${dbOrCollection.path}/${id}`);
  }
  return docRef(parts.join('/'));
}

export function collection(db, ...parts) {
  return collectionRef(parts.join('/'));
}

export function query(collectionReference, ...constraints) {
  return {
    __weztyRef: 'query',
    collectionPath: collectionReference.path,
    path: collectionReference.path,
    constraints,
  };
}

export function where(field, op, value) {
  return { type: 'where', field, op, value };
}

export function orderBy(field, direction = 'asc') {
  return { type: 'orderBy', field, direction };
}

export function limit(count) {
  return { type: 'limit', count };
}

export function limitToLast(count) {
  return { type: 'limitToLast', count };
}

export function onSnapshot(target, callback, onError) {
  const normalized = target.__weztyRef === 'collection'
    ? { __weztyRef: 'query', collectionPath: target.path, path: target.path, constraints: [] }
    : target;
  const listener = { target: normalized, callback, onError };
  store().listeners.add(listener);
  queueMicrotask(() => {
    if (!store().listeners.has(listener)) return;
    try {
      callback(normalized.__weztyRef === 'doc' ? docSnapshot(normalized.path) : querySnapshot(normalized));
    } catch (error) {
      onError?.(error);
    }
  });
  return () => store().listeners.delete(listener);
}

export async function getDoc(reference) {
  return docSnapshot(reference.path);
}

export async function getDocs(queryObject) {
  const normalized = queryObject.__weztyRef === 'collection'
    ? { __weztyRef: 'query', collectionPath: queryObject.path, path: queryObject.path, constraints: [] }
    : queryObject;
  return querySnapshot(normalized);
}

export async function setDoc(reference, data, options = {}) {
  writeDoc(reference.path, data, Boolean(options.merge));
}

export async function updateDoc(reference, data) {
  writeDoc(reference.path, data, true);
}

export async function addDoc(collectionReference, data) {
  const reference = docRef(`${collectionReference.path}/fake-${store().nextId++}`);
  writeDoc(reference.path, data, false);
  return reference;
}

export async function deleteDoc(reference) {
  store().docs.delete(reference.path);
  notify(reference.path);
}

export async function runTransaction(db, updateFunction) {
  const transaction = {
    get: async (reference) => docSnapshot(reference.path),
    set: (reference, data, options = {}) => writeDoc(reference.path, data, Boolean(options.merge)),
    update: (reference, data) => writeDoc(reference.path, data, true),
    delete: (reference) => {
      store().docs.delete(reference.path);
      notify(reference.path);
    },
  };
  return updateFunction(transaction);
}

export function serverTimestamp() {
  return { __weztyServerTimestamp: true };
}

export function increment(amount) {
  return { __weztyIncrement: amount };
}
