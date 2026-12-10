// Renders the demo's title, step, placeholder and end cards as PNGs (16:9 and 9:16), in the site's look.
import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
import { mkdirSync } from "node:fs";
const OUT = new URL("./build/cards/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const FONTS = `<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Instrument+Sans:wght@400;600&family=JetBrains+Mono:wght@500&display=block" rel="stylesheet">`;
const CSS = `<style>*{margin:0;box-sizing:border-box}body{width:var(--w);height:var(--h);background:#0d0c0b;color:#f2ede4;font-family:"Instrument Sans",sans-serif;overflow:hidden;position:relative}
.d{font-family:"Bricolage Grotesque",sans-serif;font-weight:800;letter-spacing:-.03em;line-height:.95}.m{font-family:"JetBrains Mono",monospace;font-weight:500}
.hot{color:#ff5b24}.mut{color:#a8a194}.bars{display:flex;gap:6px;align-items:flex-end}.bars i{display:block;width:12px;border-radius:3px}
.chip{display:inline-flex;gap:10px;align-items:center;border:1px solid #2c2925;border-radius:99px;padding:10px 20px}</style>`;
const bars = (s = 1) => `<div class="bars">${[["#ff5b4d", 28], ["#ffa63d", 40], ["#5b8cff", 22], ["#3dd68c", 46], ["#b07cff", 34]].map(([c, h]) => `<i style="background:${c};height:${h * s}px;width:${12 * s}px"></i>`).join("")}</div>`;

const cards = {
  title: (v) => `<div style="position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:${v ? 44 : 36}px;text-align:center;padding:0 80px">
    ${bars(v ? 2 : 1.6)}
    <div class="d" style="font-size:${v ? 120 : 128}px">Copy any<br>winning ad.</div>
    <div class="d hot" style="font-size:${v ? 120 : 128}px">For your product.</div>
    <div class="m mut" style="font-size:${v ? 30 : 26}px">AD TEMPLATES · BUILT ON THE MAGIC HOUR API</div></div>`,
  end: (v) => `<div style="position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:${v ? 40 : 30}px;text-align:center;padding:0 70px">
    ${bars(v ? 1.8 : 1.4)}
    <div class="d" style="font-size:${v ? 92 : 104}px">adtemplates<span class="hot">.vercel.app</span></div>
    <div style="font-size:${v ? 40 : 36}px;max-width:${v ? 900 : 1300}px" class="mut">Paste an ad. Add a photo. Get the remake.<br>Free to use, runs on your own Magic Hour key.</div>
    <div class="chip m" style="font-size:${v ? 28 : 24}px">github.com/off9rid/ad-templates</div></div>`,
  talk1: (v) => slot(v, 1, "Say the hook", "e.g. why ads that work get copied, and that you made this"),
  talk2: (v) => slot(v, 2, "Say why it matters", "e.g. who it's for, and that it runs on their own Magic Hour key"),
};
function slot(v, n, what, eg) {
  return `<div style="position:absolute;inset:${v ? 60 : 50}px;border:4px dashed #ff5b24;border-radius:28px;display:grid;place-content:center;justify-items:center;gap:28px;text-align:center;padding:40px">
    <div class="m hot" style="font-size:${v ? 34 : 28}px">YOUR TALKING CLIP ${n}</div>
    <div class="d" style="font-size:${v ? 110 : 96}px">${what}</div>
    <div class="mut" style="font-size:${v ? 36 : 30}px;max-width:900px">${eg}. 3 to 6 seconds, to camera.</div></div>`;
}
const steps = ["Paste any ad link", "AI breaks it into beats", "Add your product photo", "It writes your script", "Stills, then the ad", "Your ad, done"];
const stepBar = (i, v) => `<div style="position:absolute;left:0;right:0;top:0;height:${v ? 300 : 120}px;display:flex;${v ? "flex-direction:column;justify-content:center;align-items:center;gap:18px" : "align-items:center;gap:24px;padding:0 64px"}">
  <div class="m" style="font-size:${v ? 34 : 26}px;color:#0d0c0b;background:#ff5b24;border-radius:12px;padding:${v ? "10px 22px" : "8px 18px"}">${String(i + 1).padStart(2, "0")}</div>
  <div class="d" style="font-size:${v ? 80 : 56}px">${steps[i]}</div></div>`;

const b = await chromium.launch({ channel: "chrome" });
for (const [tag, w, h] of [["h", 1920, 1080], ["v", 1080, 1920]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const shot = async (name, body, transparent = false) => {
    await p.setContent(`<!doctype html>${FONTS}${CSS}<body style="--w:${w}px;--h:${h}px${transparent ? ";background:transparent" : ""}">${body}</body>`, { waitUntil: "networkidle" });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `${OUT}${name}-${tag}.png`, omitBackground: transparent });
  };
  for (const [k, f] of Object.entries(cards)) await shot(k, f(tag === "v"));
  for (let i = 0; i < steps.length; i++) await shot(`step${i + 1}`, stepBar(i, tag === "v"), true);
  await shot("labels", `<div style="position:absolute;left:0;right:0;top:${tag === "v" ? 150 : 50}px;display:flex;justify-content:space-around" class="m">
    <div class="chip" style="font-size:${tag === "v" ? 32 : 28}px">ORIGINAL AD</div><div class="chip" style="font-size:${tag === "v" ? 32 : 28}px;border-color:#ff5b24;color:#ff5b24">YOUR PRODUCT</div></div>`, true);
  await p.close();
}
await b.close();
console.log("cards in", OUT);
