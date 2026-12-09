// Everything a visitor makes stays in this browser (IndexedDB): templates, projects, and every
// frame, voice and clip, so a closed tab never costs credits twice.
const DB = "ad-templates", VER = 1;
let dbp;
function db() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("templates", { keyPath: "name" });
      d.createObjectStore("projects", { keyPath: "id" });
      d.createObjectStore("blobs");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const put = (store, val, k) => tx(store, "readwrite", (s) => s.put(val, k));
export const get = (store, k) => tx(store, "readonly", (s) => s.get(k));
export const del = (store, k) => tx(store, "readwrite", (s) => s.delete(k));
export const all = (store) => tx(store, "readonly", (s) => s.getAll());

// blobs are keyed per project + piece name, with a fingerprint of what they were made from
export async function piece(project, name, made) {
  const rec = await get("blobs", `${project}/${name}`);
  return rec && rec.made === made ? rec.blob : null;
}
export const savePiece = (project, name, made, blob) => put("blobs", { blob, made }, `${project}/${name}`);
