import * as mh from "./mh.js";
import * as store from "./store.js";
import { prepare, neededSlots, missingSlots, slug, estimate, shotList, fill } from "./engine.js";
import { normalizeTemplate } from "./normalize.js";
import { Maker } from "./pipeline.js";
import { venom } from "./fx.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const n = (x) => Math.round(x).toLocaleString();
const BUILTIN = ["tweet-header-ugc", "ugc-review-demo", "receipt-split"];
const NAMES = { "tweet-header-ugc": "Post card UGC", "ugc-review-demo": "Show-and-tell review", "receipt-split": "Receipt split" };
const ROLES = ["hook", "problem", "agitate", "villain", "reveal", "demo", "benefit", "nice-to-have", "proof", "social-proof", "testimonial", "offer", "cta"];
const ICON = {
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/></svg>',
};

let P = null;          // the current project: { id, template, brief, hook, origin }
let maker = null;
const urls = new Map(); // object URLs we made, so they can be freed

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}
function blobURL(key, blob) {
  if (urls.has(key)) URL.revokeObjectURL(urls.get(key));
  const u = URL.createObjectURL(blob); urls.set(key, u); return u;
}

/* ---------------- project ---------------- */
async function save() { if (P) await store.put("projects", P); }
function newProject(template = null) {
  P = { id: crypto.randomUUID(), created: Date.now(), template, brief: { slots: {}, look: "", tweet: {}, disclaimer: "" }, hook: 0, origin: null };
  localStorage.setItem("adt.project", P.id);
  return P;
}
async function loadProject() {
  const id = localStorage.getItem("adt.project");
  P = (id && (await store.get("projects", id))) || newProject();
}

/* ---------------- key ---------------- */
async function connect(k, remember) {
  const acct = await mh.account(k);
  mh.key.set(k, remember);
  showKey(acct);
  return acct;
}
function showKey(acct) {
  $("#connect").hidden = true;
  const chip = $("#keychip");
  chip.hidden = false;
  chip.textContent = acct ? `${n(acct.credits)} credits` : "Key connected";
  chip.title = "Change or forget your Magic Hour key";
}
async function refreshCredits() {
  try { showKey(await mh.account()); } catch {}
}
function needKey() {
  if (mh.key.get()) return true;
  $("#connect").hidden = false;
  $("#connect").scrollIntoView({ behavior: "smooth", block: "center" });
  $("#key-input").focus({ preventScroll: true });
  toast("Connect your Magic Hour key first");
  return false;
}
$("#key-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#key-go"), err = $("#key-err");
  err.textContent = ""; btn.disabled = true; btn.textContent = "Checking…";
  try { await connect($("#key-input").value, $("#key-remember").checked); $("#key-input").value = ""; toast("Connected"); }
  catch (x) { err.textContent = x.message; }
  finally { btn.disabled = false; btn.textContent = "Connect"; }
});
$("#keychip").addEventListener("click", () => {
  if (!confirm("Forget your Magic Hour key on this device?")) return;
  mh.key.clear(); $("#keychip").hidden = true; $("#connect").hidden = false;
});

/* ---------------- step 1: the ad ---------------- */
$$(".tabs button").forEach((b) => b.addEventListener("click", () => {
  $$(".tabs button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $$(".tab").forEach((p) => (p.hidden = p.dataset.panel !== b.dataset.tab));
  if (b.dataset.tab === "library") renderLibrary();
}));

function working(on, text = "") {
  $("#ad-working").hidden = !on;
  $("#ad-status").textContent = text;
  $$("#s-ad button, #s-ad input").forEach((el) => (el.disabled = on));
}

async function api(path, opts) {
  const r = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), "x-mh-key": mh.key.get() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status}).`);
  return j;
}

$("#link-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!needKey()) return;
  const link = $("#link-input").value.trim();
  $("#ad-err").textContent = "";
  working(true, "Opening the link…");
  try {
    const res = await fetch("/api/resolve?url=" + encodeURIComponent(link)).then(async (r) => ({ ok: r.ok, ...(await r.json()) }));
    if (!res.ok) {
      if (res.needFile) $$(".tabs button")[1].click();
      throw new Error(res.error);
    }
    working(true, "Downloading the video…");
    // straight from X first; some networks block X's video host, so fall back to fetching it through this site
    const vr = await fetch(res.video).catch(() => null).then((r) => (r?.ok ? r : fetch("/api/video?u=" + encodeURIComponent(res.video))));
    if (!vr.ok) throw new Error("Couldn't download that video.");
    const video = new Blob([await vr.arrayBuffer()], { type: "video/mp4" });
    await breakdown(video, { source: res.source === "x" ? res.small : null, text: res.text, link });
  } catch (x) { $("#ad-err").textContent = x.message; }
  finally { working(false); }
});

const adFile = $("#ad-file");
adFile.addEventListener("change", () => adFile.files[0] && fileBreakdown(adFile.files[0]));
dropZone($("#ad-drop"), (f) => f.type.startsWith("video") && fileBreakdown(f));
async function fileBreakdown(file) {
  if (!needKey()) return;
  $("#ad-err").textContent = "";
  working(true, "Reading the video…");
  try { await breakdown(file, { link: file.name }); }
  catch (x) { $("#ad-err").textContent = x.message; }
  finally { working(false); adFile.value = ""; }
}

async function breakdown(video, { source, text, link }) {
  const { grabFrames, ffmpeg, shrink } = await import("./media.js");
  const { size } = await grabFrames(video, [0.1], 64);
  if (size.duration > 125) throw new Error("That ad is over 2 minutes. Trim it to the part that matters and try again.");
  const headers = { "x-width": size.w, "x-height": size.h, "x-seconds": size.duration.toFixed(2) };
  let body;
  if (source) { body = JSON.stringify({ source, text }); headers["content-type"] = "application/json"; }
  else {
    let small = video;
    if (video.size > 3.6 * 1024 * 1024) {
      working(true, "Shrinking it so it can be watched…");
      small = await shrink(await ffmpeg((m) => working(true, m)), video, size.duration);
    }
    body = small; headers["content-type"] = "video/mp4";
  }
  working(true, "Watching the ad and taking it apart (about a minute)…");
  const { template } = await api("/api/breakdown", { method: "POST", headers, body });
  newProject(template);
  P.origin = { link, seconds: size.duration };
  await store.put("blobs", { blob: video, made: "source" }, `${P.id}/source`);
  working(true, "Grabbing a frame from every beat…");
  const times = template.scenes.map((s) => (Number.isFinite(s.start) ? s.start + Math.min(0.6, (s.end - s.start) / 2) : 0));
  const { frames } = await grabFrames(video, times, 320);
  await Promise.all(frames.map((f, i) => store.put("blobs", { blob: f, made: "orig" }, `${P.id}/orig-${i + 1}`)));
  // bring over a photo picked on the home page
  await adoptPendingPhoto();
  await save();
  await renderAll();
  toast(`${template.scenes.length} beats. Check them, then add your product.`);
}

async function useTemplate(t, example = null) {
  newProject(normalizeTemplate(t));
  if (example) P.brief = { ...P.brief, ...structuredClone(example) };
  await adoptPendingPhoto();
  await save();
  await renderAll();
}
async function adoptPendingPhoto() {
  const rec = await store.get("blobs", "pending/product");
  if (rec?.blob) { await setPhoto(rec.blob, false); await store.del("blobs", "pending/product"); }
}

async function renderLibrary() {
  const lib = $("#library");
  const saved = await store.all("templates");
  const items = [];
  for (const name of BUILTIN) items.push({ name, title: NAMES[name], builtin: true });
  for (const t of saved) items.push({ name: t.name, title: t.title || t.name, t });
  lib.innerHTML = items.map((it) => `<button class="lib-item${P?.template?.name === it.name ? " on" : ""}" type="button" data-name="${esc(it.name)}" data-builtin="${it.builtin ? 1 : ""}">
      <b>${esc(it.title)}</b><span>${it.builtin ? "Built in" : "Saved by you"}</span></button>`).join("");
  $$(".lib-item", lib).forEach((b) => b.addEventListener("click", async () => {
    const t = b.dataset.builtin ? await fetch(`/templates/${b.dataset.name}.json`).then((r) => r.json()) : (await store.get("templates", b.dataset.name));
    await useTemplate(t);
    toast(`Using “${b.querySelector("b").textContent}”`);
  }));
}
$("#import-json").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { await useTemplate(JSON.parse(await f.text())); toast("Template imported"); }
  catch { $("#ad-err").textContent = "That file isn't a template this tool can read."; }
  e.target.value = "";
});

/* teardown view + structure editing */
async function renderTeardown() {
  const t = P.template, box = $("#teardown");
  box.hidden = !t;
  if (!t) return;
  $("#tpl-title").value = t.title || NAMES[t.name] || t.name;
  $("#tpl-formula").textContent = t.formula || "";
  $("#tpl-why").textContent = t.why_it_works || "";
  $("#tpl-strip").innerHTML = t.scenes.map((s) => `<i data-role="${esc(s.role)}" style="--d:${s.duration}"></i>`).join("");
  const src = await store.get("blobs", `${P.id}/source`);
  $("#orig-wrap").hidden = !src;
  if (src) $("#orig").src = blobURL("orig", src.blob);
  let at = 0;
  const thumbs = await Promise.all(t.scenes.map((s, i) => store.get("blobs", `${P.id}/orig-${i + 1}`)));
  $("#beats").innerHTML = t.scenes.map((s, i) => {
    const th = thumbs[i]?.blob ? `<img class="thumb" src="${blobURL("orig" + i, thumbs[i].blob)}" alt="" width="112" height="150">` : `<span class="thumb none">${String(i + 1).padStart(2, "0")}</span>`;
    const time = `${fmt(at)} · ${s.duration}s`; at += s.duration;
    const line = esc(s.vo || "(no voice)").replace(/\{([A-Z_]+)\}/g, '<span class="slot">{$1}</span>');
    return `<li class="beat" data-role="${esc(s.role)}" data-i="${i}">
      ${th}
      <div>
        <div class="beat-top"><span class="chip" data-role="${esc(s.role)}">${esc(s.role)}</span><span class="t">${time}${s.type === "talking" ? " · on camera" : ""}</span>
          <span class="beat-tools">
            <button class="icon-btn" type="button" data-act="edit" aria-label="Edit beat ${i + 1}" title="Edit">${ICON.edit}</button>
            <button class="icon-btn" type="button" data-act="up" aria-label="Move beat ${i + 1} up" title="Move up" ${i === 0 ? "disabled" : ""}>${ICON.up}</button>
            <button class="icon-btn" type="button" data-act="down" aria-label="Move beat ${i + 1} down" title="Move down" ${i === t.scenes.length - 1 ? "disabled" : ""}>${ICON.down}</button>
            <button class="icon-btn" type="button" data-act="copy" aria-label="Duplicate beat ${i + 1}" title="Duplicate">${ICON.copy}</button>
            <button class="icon-btn" type="button" data-act="del" aria-label="Delete beat ${i + 1}" title="Delete" ${t.scenes.length < 2 ? "disabled" : ""}>${ICON.del}</button>
          </span></div>
        <p class="line">“${line}”</p>
        ${s.on_screen_text ? `<p class="on">On screen: ${esc(s.on_screen_text)}</p>` : ""}
        <p class="job">${esc(s.job)}</p>
        ${s.original_vo ? `<p class="was">Original: “${esc(s.original_vo)}”</p>` : ""}
      </div>
    </li>`;
  }).join("");
}

function beatEditor(li, i) {
  const s = P.template.scenes[i];
  const opts = (list, v) => list.map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("");
  const same = ['<option value="">nobody earlier</option>', ...P.template.scenes.slice(0, i).map((x, j) => `<option value="${j + 1}" ${s.same_person_as === j + 1 ? "selected" : ""}>beat ${j + 1}</option>`)].join("");
  const ed = document.createElement("div");
  ed.className = "beat-edit";
  ed.innerHTML = `
    <label class="field wide"><span>What's said <small>{SLOTS} in capitals become fields for your product</small></span><textarea class="input" data-f="vo" rows="2">${esc(s.vo)}</textarea></label>
    <label class="field"><span>On screen</span><input class="input" data-f="on_screen_text" value="${esc(s.on_screen_text)}"></label>
    <label class="field"><span>Its job in the sale</span><input class="input" data-f="job" value="${esc(s.job)}"></label>
    <label class="field wide"><span>The shot (first frame)</span><textarea class="input" data-f="keyframe_prompt" rows="3">${esc(s.keyframe_prompt)}</textarea></label>
    <label class="field wide"><span>What moves</span><input class="input" data-f="motion_prompt" value="${esc(s.motion_prompt)}"></label>
    <label class="field"><span>Role</span><select class="input" data-f="role">${opts(ROLES.includes(s.role) ? ROLES : [s.role, ...ROLES], s.role)}</select></label>
    <label class="field"><span>Length (seconds)</span><input class="input" data-f="duration" type="number" min="1" max="15" step="0.1" value="${s.duration}"></label>
    <label class="field"><span>Same person as</span><select class="input" data-f="same_person_as">${same}</select></label>
    <div class="field"><span>Options</span><div class="inline">
      <label class="check"><input type="checkbox" data-f="type" ${s.type === "talking" ? "checked" : ""}> Speaks on camera</label>
      <label class="check"><input type="checkbox" data-f="uses_product" ${s.uses_product !== false ? "checked" : ""}> Product in shot</label></div></div>`;
  ed.addEventListener("change", async (e) => {
    const f = e.target.dataset.f; if (!f) return;
    const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (f === "duration") s.duration = Math.min(15, Math.max(1, +v || s.duration));
    else if (f === "type") v ? (s.type = "talking") : delete s.type;
    else if (f === "uses_product") s.uses_product = v;
    else if (f === "same_person_as") v ? (s.same_person_as = +v) : delete s.same_person_as;
    else s[f] = v;
    syncSlots();
    await save();
    renderScriptSoon();
  });
  li.append(ed);
}

$("#beats").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const li = b.closest(".beat"), i = +li.dataset.i, sc = P.template.scenes;
  const act = b.dataset.act;
  if (act === "edit") {
    const open = li.querySelector(".beat-edit");
    if (open) { open.remove(); await renderTeardown(); return; }
    beatEditor(li, i); return;
  }
  if (act === "up" && i > 0) [sc[i - 1], sc[i]] = [sc[i], sc[i - 1]];
  if (act === "down" && i < sc.length - 1) [sc[i + 1], sc[i]] = [sc[i], sc[i + 1]];
  if (act === "copy") sc.splice(i + 1, 0, { ...structuredClone(sc[i]), original_vo: undefined });
  if (act === "del" && sc.length > 1 && confirm(`Delete beat ${i + 1}?`)) sc.splice(i, 1);
  await reindex();
});
$("#add-beat").addEventListener("click", async () => {
  P.template.scenes.push({ id: 0, role: "proof", duration: 3, shot: "medium", camera: "handheld", uses_product: true,
    keyframe_prompt: "A person holding {PRODUCT} up to the camera in a bright room, casual phone photo", motion_prompt: "small natural movement, the product stays still",
    on_screen_text: "", vo: "", job: "" });
  await reindex();
  const last = $("#beats").lastElementChild; beatEditor(last, P.template.scenes.length - 1); last.scrollIntoView({ block: "center", behavior: "smooth" });
});
async function reindex() {
  // ids follow the order; casting points move with the beats they pointed at
  const sc = P.template.scenes;
  const oldIds = sc.map((s) => s.id);
  sc.forEach((s, i) => (s.id = i + 1));
  for (const s of sc) {
    if (s.same_person_as) { const j = oldIds.indexOf(s.same_person_as); s.same_person_as = j >= 0 && j < s.id - 1 ? j + 1 : undefined; if (!s.same_person_as) delete s.same_person_as; }
  }
  // original thumbnails travel too
  const thumbs = await Promise.all(oldIds.map((id) => store.get("blobs", `${P.id}/orig-${id}`)));
  await Promise.all(thumbs.map((t, i) => (t ? store.put("blobs", t, `${P.id}/orig-${i + 1}`) : store.del("blobs", `${P.id}/orig-${i + 1}`))));
  syncSlots();
  await save();
  await renderAll();
}
$("#tpl-title").addEventListener("change", async (e) => { P.template.title = e.target.value.trim() || P.template.title; await save(); });

$("#tpl-settings-btn").addEventListener("click", (e) => {
  const box = $("#tpl-settings"), open = box.hidden;
  box.hidden = !open; e.currentTarget.setAttribute("aria-expanded", open);
  if (!open) return;
  const t = P.template;
  box.innerHTML = `
    <label class="field"><span>Layout</span><select class="input" data-t="layout">${["plain", "tweet", "receipt"].map((x) => `<option value="${x}" ${t.layout === x || (!t.layout && x === "plain") ? "selected" : ""}>${{ plain: "Full-screen video", tweet: "Inside a social post", receipt: "Video + offer panel" }[x]}</option>`).join("")}</select></label>
    <label class="field"><span>Shape</span><select class="input" data-t="aspect">${["9:16", "4:5", "1:1", "16:9"].map((x) => `<option ${t.aspect === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
    <label class="field"><span>Captions</span><select class="input" data-t="captions.style">${[["box", "Small, dark boxes"], ["highlight", "Coloured on white"], ["big", "Big outlined words"]].map(([v, l]) => `<option value="${v}" ${t.captions?.style === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="field"><span>Caption position</span><select class="input" data-t="captions.position">${["top", "center", "bottom"].map((x) => `<option ${t.captions?.position === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
    <label class="field wide"><span>Post text on top <small>for the social-post layout</small></span><input class="input" data-t="header" value="${esc(t.header)}"></label>
    <label class="field wide"><span>Music</span><input class="input" data-t="music.prompt" value="${esc(t.music?.prompt)}"></label>
    <label class="field"><span>Voice tone</span><input class="input" data-t="voice.style" value="${esc(t.voice?.style)}"></label>
    <label class="field"><span>Voice <small>Magic Hour voice name</small></span><input class="input" data-t="voice.voice_name" value="${esc(t.voice?.voice_name)}"></label>`;
  box.onchange = async (ev) => {
    const path = ev.target.dataset.t; if (!path) return;
    const [a, b] = path.split(".");
    if (b) (t[a] ||= {})[b] = ev.target.value; else t[a] = ev.target.value;
    if (t.layout === "tweet") t.media_aspect = "1:1"; else delete t.media_aspect;
    if (t.layout === "receipt") { t.video_width ||= 0.48; t.talking_engine ||= "talking-photo"; }
    syncSlots(); await save(); renderScriptSoon(); renderSlots();
  };
});

$("#save-tpl").addEventListener("click", async () => {
  const t = structuredClone(P.template);
  t.name = slug(t.title || t.name) || t.name;
  P.template.name = t.name;
  await store.put("templates", t); await save();
  toast("Saved to your templates");
});
$("#dl-tpl").addEventListener("click", () => {
  const t = structuredClone(P.template);
  t.scenes.forEach((s) => { delete s.original_vo; delete s.original_text; });
  download(new Blob([JSON.stringify(t, null, 1)], { type: "application/json" }), `${slug(t.title || t.name)}.json`);
});

// keep the slots list in step with the lines: new {SLOTS} typed anywhere become fields
function syncSlots() {
  const t = P.template;
  for (const k of neededSlots(t)) if (!t.slots[k]) t.slots[k] = k.toLowerCase().replace(/_/g, " ");
}

/* ---------------- step 2: product ---------------- */
const photoFile = $("#photo-file");
photoFile.addEventListener("change", () => photoFile.files[0] && setPhoto(photoFile.files[0]));
dropZone($("#photo-drop"), (f) => f.type.startsWith("image") && setPhoto(f));
async function setPhoto(file, render = true) {
  $("#product-err").textContent = "";
  let bmp;
  try { bmp = await createImageBitmap(file); }
  catch { $("#product-err").textContent = "This browser can't open that photo. Use a JPG or PNG (on iPhone, share the photo and pick “Save as JPEG”)."; return; }
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9)); // re-encoding also drops location data
  await store.put("blobs", { blob, made: "product" }, `${P.id}/product`);
  if (render) { await renderPhoto(); renderRail(); }
}
async function renderPhoto() {
  const rec = await store.get("blobs", `${P.id}/product`);
  $("#photo-preview").hidden = !rec;
  $("#photo-empty").hidden = !!rec;
  if (rec) $("#photo-preview").src = blobURL("product", rec.blob);
}

$("#write-script").addEventListener("click", async () => {
  if (!P.template) { toast("Pick an ad first"); return; }
  if (!needKey()) return;
  const rec = await store.get("blobs", `${P.id}/product`);
  if (!rec) { $("#product-err").textContent = "Add a photo of your product first."; return; }
  $("#product-err").textContent = ""; $("#fill-working").hidden = false; $("#write-script").disabled = true;
  try {
    const image = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(rec.blob); });
    const t = P.template;
    const lite = { name: t.name, title: t.title, formula: t.formula, why_it_works: t.why_it_works, layout: t.layout, header: t.header, slots: t.slots,
      scenes: t.scenes.map((s) => ({ id: s.id, role: s.role, vo: s.vo, on_screen_text: s.on_screen_text })) };
    const out = await api("/api/fill", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ template: lite, image, name: $("#p-name").value.trim(), url: $("#p-url").value.trim(), notes: $("#p-notes").value.trim() }) });
    if ($("#p-name").value.trim()) out.slots.PRODUCT = $("#p-name").value.trim();
    P.brief = { ...P.brief, slots: { ...P.brief.slots, ...out.slots }, look: out.look || P.brief.look, disclaimer: out.disclaimer || P.brief.disclaimer,
      tweet: { ...out.tweet, ...pick(P.brief.tweet) } };
    if (t.layout === "receipt" && out.offer) P.brief.offer = out.offer;
    await save();
    renderSlots(); $("#slots-box").open = true; renderScript(); renderRail();
    toast("Script written. Change anything you like.");
  } catch (x) { $("#product-err").textContent = x.message; }
  finally { $("#fill-working").hidden = true; $("#write-script").disabled = false; }
});
const pick = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v));

$("#use-example").addEventListener("click", async () => {
  P.brief.slots = { ...P.template.example_slots, ...pick(P.brief.slots) };
  await save(); renderSlots(); $("#slots-box").open = true; renderScript();
});

function renderSlots() {
  const t = P.template, grid = $("#slot-grid");
  if (!t) { grid.innerHTML = ""; return; }
  $("#use-example").hidden = !t.example_slots;
  const keys = neededSlots(t);
  const missing = new Set(missingSlots(t, P.brief.slots));
  const field = (label, key, val, hint = "", wide = false, rows = 1) => `<label class="field${wide ? " wide" : ""}${missing.has(key) ? " missing" : ""}"><span>${esc(label)} ${key ? `<code>${esc(key)}</code>` : ""}</span>
    ${rows > 1 ? `<textarea class="input" rows="${rows}" data-k="${esc(key)}" placeholder="${esc(hint)}">${esc(val)}</textarea>` : `<input class="input" data-k="${esc(key)}" value="${esc(val)}" placeholder="${esc(hint)}">`}</label>`;
  const defaults = t.defaults || {};
  let html = keys.map((k) => field(t.slots[k] ? t.slots[k].split(",")[0].slice(0, 60) : k, k, P.brief.slots[k] || "",
    defaults[k] ? `optional, defaults to: ${fill(defaults[k], P.brief.slots).slice(0, 80)}` : t.slots[k] || "", (t.slots[k] || "").length > 70, (P.brief.slots[k] || "").length > 70 ? 2 : 1)).join("");
  html += `<label class="field wide"><span>How the product looks <small>keeps it the same in every shot</small></span><textarea class="input" rows="2" data-b="look" placeholder="e.g. a matte black stick with a white boxed logo and a light blue label">${esc(P.brief.look)}</textarea></label>`;
  if (t.layout === "tweet") html += `<label class="field"><span>Poster's name</span><input class="input" data-b="tweet.name" value="${esc(P.brief.tweet?.name)}"></label>
    <label class="field"><span>Poster's @handle</span><input class="input" data-b="tweet.handle" value="${esc(P.brief.tweet?.handle)}"></label>`;
  if (t.layout === "receipt") {
    const o = P.brief.offer || {};
    html += `<label class="field wide"><span>Offer items <small>one per line: name, price</small></span><textarea class="input" rows="3" data-b="offer.items">${esc((o.items || []).map((x) => x.join(", ")).join("\n"))}</textarea></label>
      <label class="field"><span>Deal price</span><input class="input" data-b="offer.total" value="${esc(o.total)}"></label>
      <label class="field"><span>Was</span><input class="input" data-b="offer.was" value="${esc(o.was)}"></label>
      <label class="field"><span>Button</span><input class="input" data-b="offer.button" value="${esc(o.button || "SHOP NOW")}"></label>
      <label class="field"><span>Shipping</span><input class="input" data-b="offer.shipping" value="${esc(o.shipping || "FREE")}"></label>`;
  }
  html += `<label class="field wide"><span>Small print</span><input class="input" data-b="disclaimer" value="${esc(P.brief.disclaimer)}" placeholder="AI-generated ad, made with Magic Hour."></label>`;
  grid.innerHTML = html;
  const filled = keys.filter((k) => !missing.has(k)).length;
  $("#slots-count").textContent = `${filled} of ${keys.length} filled`;
}
$("#slot-grid").addEventListener("input", async (e) => {
  const el = e.target;
  if (el.dataset.k) P.brief.slots[el.dataset.k] = el.value;
  else if (el.dataset.b) {
    const [a, b] = el.dataset.b.split(".");
    if (a === "offer") {
      P.brief.offer ||= {};
      P.brief.offer[b] = b === "items" ? el.value.split("\n").map((l) => { const i = l.lastIndexOf(","); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null; }).filter(Boolean) : el.value;
    } else if (b) (P.brief[a] ||= {})[b] = el.value;
    else P.brief[a] = el.value;
  }
  clearTimeout(save.t); save.t = setTimeout(save, 300);
  el.closest(".field")?.classList.toggle("missing", el.dataset.k && !el.value.trim() && !P.template.defaults?.[el.dataset.k]);
  renderScriptSoon();
});

/* ---------------- step 3: script ---------------- */
let scriptT = 0;
function renderScriptSoon() { clearTimeout(scriptT); scriptT = setTimeout(renderScript, 120); }
function renderScript() {
  const t = P.template;
  if (!t) { $("#script").innerHTML = ""; return; }
  const hooks = t.hooks || [];
  $("#hooks").innerHTML = [`<button type="button" role="radio" aria-checked="${!P.hook}" data-h="0">Main hook</button>`,
    ...hooks.map((h, i) => `<button type="button" role="radio" aria-checked="${P.hook === i + 1}" data-h="${i + 1}">Hook ${i + 1}: ${esc(fill(h.vo || h.on_screen_text, { ...t.defaults, ...P.brief.slots }).slice(0, 60))}</button>`)].join("");
  let prep;
  try { prep = prepare(t, P.brief, P.hook); } catch { P.hook = 0; prep = prepare(t, P.brief, 0); }
  let at = 0;
  const warn = (s) => esc(s).replace(/\{([A-Z_]+)\}/g, '<span class="warn">{$1}</span>');
  $("#script").innerHTML = prep.scenes.map((s) => {
    const row = `<li data-role="${esc(s.role)}"><span class="t">${fmt(at)}<br><span class="chip" data-role="${esc(s.role)}" style="margin-top:6px">${esc(s.role)}</span></span>
      <div><p class="says">${s.line ? "“" + warn(s.line) + "”" : '<span class="muted">(no voice)</span>'}</p>${s.text ? `<p class="shows">On screen: ${warn(s.text)}</p>` : ""}</div>
      <p class="job">${esc(s.job)}</p></li>`;
    at += s.duration; return row;
  }).join("");
  const miss = missingSlots(t, P.brief.slots);
  const stills = estimate(t, "stills"), all = estimate(t);
  $("#still-cost").textContent = miss.length ? `Fill in: ${miss.join(", ")}` : `About ${n(stills)} credits for ${t.scenes.length} stills${t.layout === "tweet" ? " and the profile picture" : ""}.`;
  $("#ad-cost").textContent = `About ${n(all - stills)} more credits for the video, voices and music (720p).`;
  renderRail();
}
$("#hooks").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-h]"); if (!b) return;
  P.hook = +b.dataset.h; await save(); renderScript(); renderStills();
});

// buttons that spend credits ask twice
function twoClick(btn, label, run) {
  btn.addEventListener("click", async () => {
    if (!needKey()) return;
    if (!btn.classList.contains("confirm")) {
      const msg = label();
      if (!msg) return;
      btn.dataset.label = btn.textContent;
      btn.classList.add("confirm"); btn.textContent = msg;
      clearTimeout(btn.t); btn.t = setTimeout(() => { btn.classList.remove("confirm"); btn.textContent = btn.dataset.label; }, 5000);
      return;
    }
    clearTimeout(btn.t); btn.classList.remove("confirm"); btn.textContent = btn.dataset.label;
    await run();
  });
}

/* ---------------- step 4: stills ---------------- */
twoClick($("#make-stills"), () => {
  if (!P.template) { toast("Pick an ad first"); return null; }
  const miss = missingSlots(P.template, P.brief.slots);
  if (miss.length) { toast("Fill in: " + miss.join(", ")); $("#slots-box").open = true; return null; }
  return `Spend ~${n(estimate(P.template, "stills"))} credits?`;
}, async () => {
  $("#stills-err").textContent = "";
  $("#s-stills").scrollIntoView({ behavior: "smooth", block: "start" });
  maker = new Maker(P, onStillEvent);
  try { await maker.stills(P.hook); toast("Stills ready. Check every one."); }
  catch (x) { if (x.name !== "AbortError") $("#stills-err").textContent = x.message; }
  finally { refreshCredits(); renderRail(); spent(); }
});

function onStillEvent(ev) {
  if (ev.type === "spent") spent(ev.total);
  if (ev.type !== "scene") return;
  const el = $(`.still[data-id="${ev.id}"] .img`);
  if (!el) return;
  if (ev.status === "working" && ev.step === "still") el.innerHTML = '<span class="spinner"></span>';
  if (ev.status === "done" && ev.blob) el.innerHTML = `<img src="${blobURL("still" + ev.id, ev.blob)}" alt="Still for beat ${ev.id}">`;
}

async function renderStills() {
  const t = P.template, box = $("#stills");
  if (!t) { box.innerHTML = ""; return; }
  const prep = prepare(t, P.brief, P.hook);
  const ar = { "1:1": "1", "4:5": "4/5", "9:16": "9/16", "16:9": "16/9" }[prep.mediaAspect] || "1";
  const recs = await Promise.all(prep.scenes.map((s) => store.get("blobs", `${P.id}/frame-${s.id}${s._tag || ""}`)));
  box.innerHTML = prep.scenes.map((s, i) => `<div class="still" data-id="${s.id}" data-role="${esc(s.role)}" style="--ar:${ar}">
      <div class="img">${recs[i]?.blob ? `<img src="${blobURL("still" + s.id, recs[i].blob)}" alt="Still for beat ${s.id}">` : `<span class="wait">${String(s.id).padStart(2, "0")}</span>`}</div>
      <div class="meta"><span class="chip" data-role="${esc(s.role)}">${s.id} · ${esc(s.role)}</span>
        <button class="icon-btn" type="button" data-act="prompt" aria-label="Edit the shot for beat ${s.id}" title="Edit the shot">${ICON.edit}</button>
        <button class="icon-btn" type="button" data-act="redo" aria-label="Redo still ${s.id}" title="Redo this still (~100 credits)">${ICON.redo}</button></div>
    </div>`).join("");
}
$("#stills").addEventListener("click", async (e) => {
  const img = e.target.closest(".img img");
  if (img) { $("#lightbox-img").src = img.src; $("#lightbox").showModal(); return; }
  const b = e.target.closest("[data-act]"); if (!b) return;
  const card = b.closest(".still"), id = +card.dataset.id;
  const i = P.template.scenes.findIndex((s) => s.id === id);
  if (b.dataset.act === "prompt") {
    const open = card.querySelector("textarea");
    if (open) { open.remove(); return; }
    const ta = document.createElement("textarea");
    ta.className = "input"; ta.rows = 4; ta.setAttribute("aria-label", `The shot for beat ${id}`);
    const isHook = P.hook && i === 0;
    ta.value = isHook ? P.template.hooks[P.hook - 1].keyframe_prompt : P.template.scenes[i].keyframe_prompt;
    ta.addEventListener("change", async () => { (isHook ? P.template.hooks[P.hook - 1] : P.template.scenes[i]).keyframe_prompt = ta.value; await save(); toast("Saved. Redo the still to use it."); });
    card.append(ta); ta.focus(); return;
  }
  if (b.dataset.act === "redo") {
    if (!needKey()) return;
    if (!b.classList.contains("armed")) { b.classList.add("armed"); b.style.color = "var(--problem)"; b.title = "Click again to spend ~100 credits"; toast("Click again to redo (~100 credits)"); setTimeout(() => { b.classList.remove("armed"); b.style.color = ""; }, 4000); return; }
    maker = new Maker(P, onStillEvent);
    const prep = prepare(P.template, P.brief, P.hook);
    try { await maker.still(prep.scenes[i], prep, true); }
    catch (x) { $("#stills-err").textContent = x.message; }
    finally { refreshCredits(); spent(); }
  }
});
$("#lightbox-close").addEventListener("click", () => $("#lightbox").close());
$("#lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") $("#lightbox").close(); });

/* ---------------- step 5: make the ad ---------------- */
twoClick($("#make-ad"), () => {
  if (!P.template) return null;
  const miss = missingSlots(P.template, P.brief.slots);
  if (miss.length) { toast("Fill in: " + miss.join(", ")); return null; }
  return `Spend ~${n(estimate(P.template) - estimate(P.template, "stills"))} more credits?`;
}, () => makeAd(P.hook));

async function makeAd(hook) {
  $("#make-err").textContent = "";
  $("#result").hidden = true;
  const prep = prepare(P.template, P.brief, hook);
  $("#lanes").innerHTML = prep.scenes.map((s) => `<li data-role="${esc(s.role)}" data-id="${s.id}"><span class="n">${String(s.id).padStart(2, "0")}</span><span>${esc(s.role)}</span>
    <span class="pips"><span class="pip" data-p="still">still</span><span class="pip" data-p="voice">voice</span><span class="pip" data-p="clip">clip</span></span></li>`).join("");
  $("#board").hidden = false;
  $("#s-make").scrollIntoView({ behavior: "smooth", block: "start" });
  maker = new Maker(P, (ev) => {
    if (ev.type === "phase") { $("#phase").textContent = ev.phase; $("#phase-note").textContent = { Stills: "", Voices: "", Video: "Clips take a few minutes each, they run side by side.", Editing: "Putting it together in your browser." }[ev.phase] || ""; }
    if (ev.type === "status") $("#phase-note").textContent = ev.text;
    if (ev.type === "spent") spent(ev.total);
    if (ev.type === "scene") {
      const pip = $(`#lanes li[data-id="${ev.id}"] [data-p="${ev.step}"]`);
      if (pip) pip.className = "pip " + ev.status;
      if (ev.step === "still") onStillEvent(ev);
    }
  });
  const pre = $$("#lanes .pip");
  pre.forEach((p) => p.classList.remove("working", "done"));
  try {
    const final = await maker.make(hook);
    await showResult(final, hook);
    toast("Your ad is ready");
  } catch (x) {
    if (x.name === "AbortError") $("#make-err").textContent = "Stopped. Everything finished so far is saved, so nothing is paid for twice.";
    else $("#make-err").textContent = x.message + " Everything finished so far is saved. Try again to pick up where it stopped.";
  } finally { $("#board").hidden = true; refreshCredits(); renderRail(); }
}
$("#stop").addEventListener("click", () => maker?.stop());

async function showResult(final, hook = P.hook) {
  const url = blobURL("final", final);
  const media = $("#result-media");
  media.className = "result-media";
  media.innerHTML = `<video src="${url}" controls playsinline></video>`;
  const name = `${slug(P.brief.slots.PRODUCT || "ad")}-${slug(P.template.title || P.template.name)}${hook ? "-hook" + hook : ""}.mp4`;
  $("#dl-ad").href = url; $("#dl-ad").download = name;
  $("#side-by-side").hidden = !(await store.get("blobs", `${P.id}/source`));
  const hooks = P.template.hooks || [];
  $("#hook-again").innerHTML = hooks.length ? `<p class="small muted" style="margin:8px 0 0">Test another opening. Only the first shot is remade.</p>` +
    [0, ...hooks.map((_, i) => i + 1)].filter((h) => h !== hook).map((h) => `<button class="btn btn-sm btn-ghost" type="button" data-hook="${h}">${h ? "Make it with hook " + h : "Make it with the main hook"}</button>`).join("") : "";
  $("#result-note").textContent = "Made on your Magic Hour account and edited in this browser. It's saved here until you start a new ad.";
  $("#result").hidden = false;
}
$("#hook-again").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-hook]"); if (!b) return;
  if (!b.classList.contains("confirm")) { b.dataset.l = b.textContent; b.classList.add("confirm"); b.textContent = "Click again (~1 clip of credits)"; setTimeout(() => { b.classList.remove("confirm"); b.textContent = b.dataset.l; }, 5000); return; }
  P.hook = +b.dataset.hook; await save(); renderScript(); makeAd(P.hook);
});
$("#side-by-side").addEventListener("click", async () => {
  const src = await store.get("blobs", `${P.id}/source`);
  const media = $("#result-media");
  if (media.classList.contains("split")) return;
  const mine = media.querySelector("video");
  media.classList.add("split");
  media.innerHTML = `<figure><video src="${blobURL("orig-sbs", src.blob)}" playsinline muted></video><figcaption>Original</figcaption></figure>
    <figure><video src="${mine.src}" playsinline controls></video><figcaption>Yours</figcaption></figure>`;
  const [a, b] = $$("video", media);
  b.addEventListener("play", () => { a.currentTime = b.currentTime; a.play(); });
  b.addEventListener("pause", () => a.pause());
  b.addEventListener("seeked", () => (a.currentTime = b.currentTime));
});
$("#dl-shots").addEventListener("click", () => {
  const prep = prepare(P.template, P.brief, P.hook);
  download(new Blob([shotList(P.template, prep)], { type: "text/markdown" }), `${slug(P.brief.slots.PRODUCT || "ad")}-shot-list.md`);
});

/* ---------------- shared ---------------- */
function download(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function dropZone(el, onFile) {
  ["dragenter", "dragover"].forEach((t) => el.addEventListener(t, (e) => { e.preventDefault(); el.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => el.addEventListener(t, () => el.classList.remove("over")));
  el.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) onFile(f); });
}
function spent(total) {
  const el = $("#spent");
  if (total == null) return;
  el.hidden = false;
  el.innerHTML = `Spent this session<br><b>${n(total)} credits</b>`;
}

async function renderRail() {
  const t = P?.template;
  const photo = t && (await store.get("blobs", `${P.id}/product`));
  const filled = t && !missingSlots(t, P.brief.slots).length;
  const prep = t && prepare(t, P.brief, P.hook);
  const stills = t && (await Promise.all(prep.scenes.map((s) => store.get("blobs", `${P.id}/frame-${s.id}${s._tag || ""}`)))).every(Boolean);
  const final = t && (await store.get("blobs", `${P.id}/final${P.hook ? "-h" + P.hook : ""}`));
  const state = { ad: !!t, product: !!(photo && filled), script: !!(t && filled), stills: !!stills, make: !!final };
  const order = ["ad", "product", "script", "stills", "make"];
  const now = order.find((k) => !state[k]) || "make";
  $$("#rail a").forEach((a) => { a.classList.toggle("done", state[a.dataset.step]); a.classList.toggle("now", a.dataset.step === now); });
  // later steps wait for the ad to be picked
  ["#s-product", "#s-script", "#s-stills", "#s-make"].forEach((s) => $(s).classList.toggle("locked", !t));
}

async function renderAll() {
  await renderTeardown();
  await renderPhoto();
  renderSlots();
  renderScript();
  await renderStills();
  const prep = P.template && prepare(P.template, P.brief, P.hook);
  const final = prep && (await store.get("blobs", `${P.id}/final${P.hook ? "-h" + P.hook : ""}`));
  if (final) await showResult(final.blob); else $("#result").hidden = true;
  await renderRail();
}

$("#new-project").addEventListener("click", async () => {
  if (P?.template && !confirm("Start a new ad? This one stays saved in your templates only if you saved it.")) return;
  newProject(); await save(); await renderAll();
  $$(".tabs button")[0].click(); window.scrollTo({ top: 0, behavior: "smooth" });
});

/* ---------------- start ---------------- */
(async () => {
  $$("[data-venom]").forEach(venom);
  await loadProject();
  const q = new URLSearchParams(location.search);
  if (mh.key.get()) { showKey(null); refreshCredits(); } else $("#connect").hidden = false;
  if (q.get("template") && BUILTIN.includes(q.get("template"))) {
    await useTemplate(await fetch(`/templates/${q.get("template")}.json`).then((r) => r.json()));
  } else if (q.get("photo")) {
    if (!q.get("ad")) await adoptPendingPhoto();
  }
  await renderAll();
  if (q.get("ad")) {
    $("#link-input").value = q.get("ad");
    if (mh.key.get()) $("#link-form").requestSubmit();
    else toast("Connect your key, then hit Break it down");
  } else if (q.get("photo") && !P.template) {
    $$(".tabs button")[2].click();
  }
  if (q.toString()) history.replaceState(null, "", "/studio");
})();
