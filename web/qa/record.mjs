// Screen-records the whole live flow for the demo video. The site is real (https://adtemplates.vercel.app);
// the AI and Magic Hour answers are replayed from run1 (a real paid run), so recording costs nothing.
// Usage: node qa/record.mjs   ->  qa/rec/*.webm + qa/rec/marks.json (seconds when each step starts)
import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync, readdirSync, renameSync, writeFileSync, statSync } from "node:fs";

const SITE = "https://adtemplates.vercel.app";
const R = new URL("./run1/", import.meta.url).pathname;
const OUT = new URL("./rec/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const proj = JSON.parse(readFileSync(R + "project.json", "utf8"));
const T = proj.template;
const file = (n) => readFileSync(R + n);
const W = 1440, H = 900;

// ---------- Magic Hour + AI replay ----------
const sizes = Object.fromEntries([1, 2, 3, 4, 5].map((i) => [statSync(R + `frame-${i}.png`).size, i]));
const assets = {}; // id -> {file, type}
const polls = {};
let up = 0;
const uploads = {}; // file_path -> frame index
const pick = (text, table) => table.find(([frag]) => text.includes(frag))?.[1];
const frag = (s) => (s || "").replace(/\{[A-Z_]+\}/g, "|").split("|").sort((a, b) => b.length - a.length)[0].trim().slice(0, 28);

async function mh(route) {
  const req = route.request(), u = new URL(req.url()), m = req.method();
  const json = (b) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(b) });
  if (m === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (u.pathname === "/v1/account") return json({ id: "demo", email: "", credits: 37432 });
  if (u.pathname === "/v1/files/upload-urls") { up++; return json({ items: [{ upload_url: `https://videos.magichour.ai/mock-up/${up}`, file_path: `api-assets/mock/${up}` }] }); }
  const proj = u.pathname.match(/^\/v1\/(video|image|audio)-projects\/(.+)$/);
  if (proj) {
    const id = proj[2]; polls[id] = (polls[id] || 0) + 1;
    const a = assets[id];
    const ready = polls[id] >= a.polls;
    return json({ id, status: ready ? "complete" : "rendering", credits_charged: a.credits, downloads: ready ? [{ url: `https://videos.magichour.ai/mock-dl/${id}` }] : [] });
  }
  if (m === "POST") {
    const b = JSON.parse(req.postData() || "{}");
    const ep = u.pathname.replace("/v1", "");
    let f, type, credits, pollsNeeded;
    if (ep === "/ai-image-editor" || ep === "/ai-image-generator") {
      const i = pick(b.style?.prompt || "", T.scenes.map((s) => [frag(s.keyframe_prompt), s.id])) || 1;
      [f, type, credits, pollsNeeded] = [`frame-${i}.png`, "image/png", 100, 2];
    } else if (ep === "/ai-voice-generator") {
      const i = pick(b.style?.prompt || "", T.scenes.map((s) => [frag(s.vo), s.id]));
      [f, type, credits, pollsNeeded] = [`vo-${i}.bin`, "audio/x-wav", 6, 1];
    } else if (ep === "/ai-ugc-ad") {
      const i = pick(b.script || "", T.scenes.map((s) => [frag(s.vo), s.id]));
      [f, type, credits, pollsNeeded] = [`clip-${i}.mp4`, "video/mp4", 420, 4];
    } else if (ep === "/image-to-video") {
      const i = uploads[b.assets?.image_file_path];
      [f, type, credits, pollsNeeded] = [`clip-${i}.mp4`, "video/mp4", 300, 3];
    } else if (ep === "/ai-music-generator") {
      [f, type, credits, pollsNeeded] = ["music.bin", "audio/x-wav", 40, 2];
    } else return route.fulfill({ status: 400, body: "unmocked " + ep });
    const id = `m${Object.keys(assets).length + 1}`;
    assets[id] = { file: f, type, credits, polls: pollsNeeded };
    return json({ id, credits_charged: credits });
  }
  return route.fulfill({ status: 404, body: "unmocked" });
}
async function bucket(route) {
  const req = route.request(), u = new URL(req.url());
  const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": "*" };
  if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  if (u.pathname.startsWith("/mock-up/")) {
    const n = u.pathname.split("/").pop();
    const size = req.postDataBuffer()?.length || 0;
    if (sizes[size]) uploads[`api-assets/mock/${n}`] = sizes[size];
    return route.fulfill({ status: 200, headers: cors, body: "" });
  }
  if (u.pathname.startsWith("/mock-dl/")) {
    const a = assets[u.pathname.split("/").pop()];
    return route.fulfill({ status: 200, headers: { ...cors, "content-type": a.type }, body: file(a.file) });
  }
  return route.continue();
}

// ---------- the recording ----------
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } });
await ctx.route("https://api.magichour.ai/**", mh);
await ctx.route("https://videos.magichour.ai/**", bucket);
await ctx.route("**/api/breakdown", async (r) => { await sleep(5000); r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ template: T }) }); });
await ctx.route("**/api/fill", async (r) => {
  await sleep(3500);
  const b = proj.brief;
  r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ slots: b.slots, look: b.look, disclaimer: b.disclaimer, tweet: b.tweet }) });
});
// a visible cursor (headless recordings have none)
await ctx.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.id = "__cur";
    c.style.cssText = "position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transition:transform .05s linear;background:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='22' viewBox='0 0 24 24'%3E%3Cpath d='M4 2l15 11-7 1 4 8-3 1-4-8-5 5z' fill='white' stroke='black' stroke-width='1.5' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat";
    document.body.append(c);
    addEventListener("mousemove", (e) => (c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`), true);
    addEventListener("mousedown", () => (c.style.scale = "0.85"), true);
    addEventListener("mouseup", () => (c.style.scale = "1"), true);
  });
  localStorage.setItem("adt.mhkey", "demo-recording-key");
});

const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 200)));
page.on("requestfailed", (r) => console.log("failed:", r.url().slice(0, 100), r.failure()?.errorText));
const t0 = Date.now();
const marks = {};
const mark = (k) => { marks[k] = (Date.now() - t0) / 1000; console.log(k, marks[k].toFixed(1)); };
let mx = W / 2, my = H / 2;
async function moveTo(x, y, steps = 28) { await page.mouse.move(x, y, { steps }); mx = x; my = y; }
async function clickEl(sel, { pause = 350 } = {}) {
  const el = page.locator(sel).first();
  await el.evaluate((e) => { const r = e.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 20) e.scrollIntoView({ block: "center", behavior: "smooth" }); });
  await sleep(700);
  const b = await el.boundingBox();
  await moveTo(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(pause);
  await page.mouse.down(); await page.mouse.up();
}
async function glide(dy, ms = 1600) { // smooth scroll by dy px
  const n = Math.round(ms / 16);
  for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy / n); await sleep(16); }
}
async function scrollToEl(sel, ms = 1400, offset = 110) {
  const y = await page.locator(sel).first().evaluate((e, o) => e.getBoundingClientRect().top - o, offset);
  await glide(y, ms);
}

// 1. landing
await page.goto(SITE, { waitUntil: "networkidle" });
await moveTo(W * 0.62, H * 0.55, 10);
mark("landing");
await sleep(2200);
await glide(1100, 4200); // the exploded hero
await sleep(600);
await glide(-1100, 1200);
await sleep(400);

// 2. studio: paste the link
await page.goto(SITE + "/studio", { waitUntil: "networkidle" });
await sleep(700);
mark("studio");
await clickEl("#link-input");
await page.keyboard.type("https://x.com/sourfraser/status/1582484261122080768", { delay: 22 });
await sleep(400);
mark("breakdown-start");
await clickEl("#link-form button[type=submit]");
await page.waitForFunction(() => !document.querySelector("#teardown").hidden || document.querySelector("#ad-err").textContent, null, { timeout: 120000 });
const err = await page.locator("#ad-err").textContent();
if (err) throw new Error("breakdown: " + err);
await page.waitForFunction(() => document.querySelector("#ad-working")?.hidden, null, { timeout: 120000 });
mark("breakdown-done");
await sleep(800);
await scrollToEl("#teardown", 1200, 80);
await sleep(1500);
await glide(900, 3800); // read the beats
await sleep(800);

// 3. product photo + script
mark("product");
await scrollToEl("#s-product", 1200);
await page.setInputFiles("#photo-file", R + "product.jpg");
await sleep(1400);
mark("fill-start");
await clickEl("#write-script");
await page.waitForFunction(() => document.querySelector("#fill-working")?.hidden !== false, null, { timeout: 60000 });
await sleep(400);
await page.waitForFunction(() => document.querySelector("#fill-working")?.hidden, null, { timeout: 60000 });
mark("fill-done");
await sleep(1200);
await glide(500, 1800);
await sleep(600);
await scrollToEl("#s-script", 1400);
await sleep(1200);
await glide(700, 3000);
await sleep(600);

// 4. stills
mark("stills-start");
await clickEl("#make-stills");
await sleep(700);
await page.mouse.down(); await page.mouse.up();
await page.waitForFunction(() => document.querySelectorAll("#s-stills img[src^='blob:']").length >= 5, null, { timeout: 180000 });
mark("stills-done");
await sleep(600);
await scrollToEl("#s-stills", 1200, 60);
await sleep(2600);

// 5. make the ad
mark("make-start");
await clickEl("#make-ad");
await sleep(700);
await page.mouse.down(); await page.mouse.up();
await sleep(1500);
await scrollToEl("#s-make", 1000, 60);
await page.locator("#result").waitFor({ state: "visible", timeout: 600000 });
mark("make-done");
await sleep(600);
await scrollToEl("#result", 1000, 60);
await page.evaluate(() => { const v = document.querySelector("#result-media video"); if (v) { v.muted = true; v.currentTime = 0; v.play(); } });
await sleep(9000);

// 6. side by side
mark("sbs");
await clickEl("#side-by-side");
await sleep(1200);
await page.evaluate(() => document.querySelectorAll("#result-media video").forEach((v) => { v.muted = true; v.currentTime = 0; v.play(); }));
await sleep(9000);
mark("end");

await ctx.close();
await browser.close();
const vid = readdirSync(OUT).filter((f) => f.endsWith(".webm")).map((f) => [f, statSync(OUT + f).mtimeMs]).sort((a, b) => b[1] - a[1])[0][0];
renameSync(OUT + vid, OUT + "flow.webm");
writeFileSync(OUT + "marks.json", JSON.stringify(marks, null, 1));
console.log("saved", OUT + "flow.webm");

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
