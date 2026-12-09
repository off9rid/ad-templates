import { venom, liquid, tilt, xray, dither, onScroll, reduced, clamp } from "./fx.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (t) => `0:${String(Math.floor(t)).padStart(2, "0")}`;

document.querySelectorAll("[data-venom]").forEach(venom);
document.querySelectorAll("[data-tilt]").forEach((el) => tilt(el, 8));

/* ---- hero: the ad explodes into layers as you scroll ---- */
const stack = $("#stack"), cap = $("#stack-cap"), footage = stack.querySelector("video");
document.querySelectorAll(".wave").forEach((svg, n) => { // waveform bars
  let bars = "";
  for (let i = 0; i < 50; i++) {
    const h = 6 + Math.abs(Math.sin(i * (n ? 0.55 : 0.31)) * 22 + Math.sin(i * 1.7) * 8) * (n ? 1 : 0.7);
    bars += `<rect x="${i * 4}" y="${20 - h / 2}" width="2.4" height="${h}" rx="1.2" fill="currentColor"/>`;
  }
  svg.innerHTML = bars;
});
const wide = matchMedia("(min-width: 901px)");
if (reduced) { stack.style.setProperty("--p", 0.8); stack.parentElement.style.setProperty("--p", 0.8); }
else onScroll($("#hero"), (p, r) => {
  // desktop: the hero is pinned while it explodes (0 -> .55), holds, then folds back (.8 -> 1)
  // phone: the stack explodes as it scrolls into the middle of the screen
  let e;
  if (wide.matches) e = p < 0.08 ? 0 : p < 0.55 ? (p - 0.08) / 0.47 : p < 0.8 ? 1 : 1 - (p - 0.8) / 0.2;
  else { const s = stack.getBoundingClientRect(); e = clamp(1 - (s.top + s.height / 2 - innerHeight * 0.35) / (innerHeight * 0.5)); }
  e = clamp(e);
  const eased = e < 0.5 ? 4 * e * e * e : 1 - (-2 * e + 2) ** 3 / 2;
  stack.style.setProperty("--p", eased.toFixed(4));
  stack.parentElement.style.setProperty("--p", eased.toFixed(4));
  cap.style.opacity = e > 0.05 ? 0 : 1;
});
new IntersectionObserver(([en]) => { en.isIntersecting ? footage.play().catch(() => {}) : footage.pause(); }).observe(stack);
footage.preload = "auto";

/* ---- composer: the link + photo travel to the Studio ---- */
const photo = $("#ad-photo"), pick = $("#photo-pick");
photo.addEventListener("change", async () => {
  const f = photo.files[0];
  if (!f) return;
  try { // hand the photo to the Studio page through IndexedDB
    const { put } = await import("./store.js");
    await put("blobs", { blob: f, made: "pending" }, "pending/product");
    const url = URL.createObjectURL(f);
    pick.classList.add("has");
    $("#photo-label").textContent = "Photo added";
    pick.querySelector("svg").outerHTML = `<img src="${url}" alt="">`;
  } catch { $("#photo-label").textContent = "Add it in the Studio"; }
});
$("#composer").addEventListener("submit", (e) => {
  const link = $("#ad-link").value.trim();
  e.preventDefault();
  location.href = "/studio" + (link ? "?ad=" + encodeURIComponent(link) : "") + (pick.classList.contains("has") ? (link ? "&" : "?") + "photo=1" : "");
});

/* ---- beats: strip + image accordion ---- */
fetch("/media/emj-beats.json").then((r) => r.json()).then((beats) => {
  const strip = $("#emj-strip"), acc = $("#accordion");
  strip.innerHTML = beats.map((b) => `<i data-role="${esc(b.role)}" style="--d:${b.dur}" title="${esc(b.role)}"></i>`).join("");
  acc.innerHTML = beats.map((b, i) => `
    <button class="acc${i === 0 ? " open" : ""}" data-role="${esc(b.role)}" role="listitem" aria-expanded="${i === 0}" aria-label="Beat ${i + 1}: ${esc(b.role)}">
      <img src="/media/beat-${b.id}.jpg" alt="" width="560" height="560" loading="lazy">
      <span class="num">${fmt(b.start)}</span>
      <span class="body">
        <span class="chip" data-role="${esc(b.role)}">${esc(b.role)} · ${b.dur.toFixed(1)}s</span>
        <span class="says" style="display:block">“${esc(b.says)}”</span>
        <span class="job" style="display:block">${esc(b.job)}</span>
      </span>
    </button>`).join("");
  const items = [...acc.children], bars = [...strip.children];
  const open = (i) => {
    items.forEach((el, j) => { el.classList.toggle("open", i === j); el.setAttribute("aria-expanded", i === j); });
    bars.forEach((el, j) => el.classList.toggle("on", i === j));
  };
  open(0);
  items.forEach((el, i) => {
    el.addEventListener("click", () => open(i));
    el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") open(i); });
    el.addEventListener("focus", () => open(i));
  });
  bars.forEach((el, i) => el.addEventListener("click", () => open(i)));
});

/* ---- x-ray ---- */
xray($("#xray"), "/media/xray-still.jpg");

/* ---- comic: panels land one by one as you scroll ---- */
const panels = [...document.querySelectorAll(".panel")];
const typed = $(".typed");
let typedDone = false;
function typeIt() {
  if (typedDone) return; typedDone = true;
  const text = typed.dataset.text;
  if (reduced) { typed.textContent = text; return; }
  let i = 0;
  const t = setInterval(() => { typed.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(t); }, 45);
}
const comicWide = matchMedia("(min-width: 961px)");
if (reduced) panels.forEach((p) => p.classList.add("in")), typeIt();
else {
  onScroll($("#how"), (p) => {
    if (!comicWide.matches) return;
    panels.forEach((el, i) => el.classList.toggle("in", p > 0.04 + i * 0.17));
    if (p > 0.04) typeIt();
  });
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (comicWide.matches || !e.isIntersecting) return;
    e.target.classList.add("in"); if (e.target.classList.contains("p1")) typeIt();
  }), { threshold: 0.35 });
  panels.forEach((p) => io.observe(p));
}

/* ---- templates ---- */
const TPLS = ["tweet-header-ugc", "ugc-review-demo", "receipt-split"];
const NAMES = { "tweet-header-ugc": "Post card UGC", "ugc-review-demo": "Show-and-tell review", "receipt-split": "Receipt split" };
Promise.all(TPLS.map((n) => fetch(`/templates/${n}.json`).then((r) => r.json()))).then((ts) => {
  const grid = $("#tpl-grid");
  grid.innerHTML = ts.map((t) => {
    const tot = t.scenes.reduce((a, s) => a + s.duration, 0);
    const viz = t.scenes.map((s, i) => `<i data-role="${esc(s.role)}" style="--d:${s.duration};--h:${30 + ((i * 37) % 70)}%"></i>`).join("");
    return `<a class="tpl" href="/studio?template=${t.name}">
      <div class="viz" aria-hidden="true">${viz}</div>
      <h3>${esc(NAMES[t.name] || t.name)}</h3>
      <p class="from">Structure from a ${esc(t.source.brand)} ad · ${t.scenes.length} beats · ~${Math.round(tot)} s</p>
      <p class="formula">${esc(t.formula)}</p>
      <span class="go">Use this template →</span>
    </a>`;
  }).join("") + `<a class="tpl yours" href="/studio">
      <div class="viz" aria-hidden="true">your ad here</div>
      <h3>Any ad you paste</h3>
      <p class="from">X link or a video file</p>
      <p class="formula">It's watched, cut into beats and written up as a template you can edit, save and reuse for every product you sell.</p>
      <span class="go">Break one down →</span>
    </a>`;
  grid.querySelectorAll(".tpl").forEach((el) => el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") liquid(el.querySelector(".viz"), 40, 900); }));
});

/* ---- cost: dithered zero ---- */
dither($(".zero"), $("#zero-num"), $("#dither"));
