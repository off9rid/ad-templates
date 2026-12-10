// Magic Hour API from the browser. The key lives only in this browser and only goes to api.magichour.ai.
const BASE = "https://api.magichour.ai/v1";
const POLL = { video: "/video-projects", image: "/image-projects", audio: "/audio-projects" };
const KEY = "adt.mhkey";

export const key = {
  get: () => localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || "",
  set(k, remember) {
    this.clear();
    (remember ? localStorage : sessionStorage).setItem(KEY, k.trim());
  },
  clear() { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); },
};

export class MHError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function friendly(status, body) {
  let m = body;
  try { const j = JSON.parse(body); m = j.message || j.error || body; } catch {}
  if (status === 401) return "Magic Hour didn't accept that API key.";
  if (status === 402 || /credit/i.test(m)) return "Not enough credits on your Magic Hour account. " + m;
  if (status === 429) return "Magic Hour is rate-limiting this key. Wait a minute and try again.";
  return `Magic Hour said: ${m}`;
}

export async function call(method, path, body, { idem, k = key.get(), tries = 3 } = {}) {
  const headers = { Authorization: `Bearer ${k}`, "Content-Type": "application/json", "X-MagicHour-Source": "ad-templates-web" };
  if (method === "POST") headers["Idempotency-Key"] = idem || crypto.randomUUID(); // a retry never charges twice
  for (let i = 0; i < tries; i++) {
    let r;
    try {
      r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      if (i < tries - 1) { await sleep(2000 * (i + 1)); continue; }
      throw new MHError(0, "Couldn't reach Magic Hour. Check your connection.");
    }
    if (r.ok) return r.status === 204 ? null : r.json();
    const text = await r.text();
    if (r.status >= 500 && i < tries - 1) { await sleep(3000 * (i + 1)); continue; }
    throw new MHError(r.status, friendly(r.status, text));
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function account(k) {
  return call("GET", "/account", null, { k });
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/mpeg": "mp3", "audio/wav": "wav", "video/mp4": "mp4" };

// upload a Blob to Magic Hour storage, return its file_path. Same blob uploaded twice is reused.
const uploaded = new WeakMap();
export async function upload(blob) {
  if (uploaded.has(blob)) return uploaded.get(blob);
  const ext = EXT[blob.type] || "png";
  const type = blob.type.startsWith("image") ? "image" : blob.type.startsWith("audio") ? "audio" : "video";
  const item = (await call("POST", "/files/upload-urls", { items: [{ type, extension: ext }] })).items[0];
  const r = await fetch(item.upload_url, { method: "PUT", body: blob });
  if (!r.ok) throw new MHError(r.status, "Upload to Magic Hour failed.");
  uploaded.set(blob, item.file_path);
  return item.file_path;
}

export async function wait(kind, id, { every = 4000, timeout = 30 * 60000, signal } = {}) {
  const t0 = Date.now();
  for (;;) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const p = await call("GET", `${POLL[kind]}/${id}`);
    if (["complete", "error", "canceled"].includes(p.status)) {
      if (p.status !== "complete") throw new MHError(0, `That ${kind} job ${p.status}: ${p.error?.message || p.error || "no reason given"}`);
      return p;
    }
    if (Date.now() - t0 > timeout) throw new MHError(0, `That ${kind} job took too long.`);
    await sleep(every);
  }
}

// create a job, wait for it, download the result. Returns { blob, credits }.
export async function run(kind, endpoint, body, opts = {}) {
  const job = await call("POST", endpoint, body, opts);
  opts.onJob?.(job);
  return collect(kind, job.id, opts, job.credits_charged);
}
// pick up a job started earlier (the page was closed or a run stopped part way): no new charge
export async function resume(kind, id, opts = {}) {
  return collect(kind, id, opts, 0);
}
async function collect(kind, id, opts, charged) {
  const done = await wait(kind, id, opts);
  const r = await fetch(done.downloads[0].url);
  if (!r.ok) throw new MHError(r.status, "Couldn't download the result from Magic Hour.");
  return { blob: await r.blob(), credits: done.credits_charged ?? charged ?? 0 };
}
