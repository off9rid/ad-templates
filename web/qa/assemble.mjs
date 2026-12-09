// Free test of the in-browser edit: 3 EMJ scenes -> tweet card, captions, voices, music, -14 LUFS. No credits.
import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const O = "/Users/amirali/MagicHour/ad-templates/out/tweet-header-ugc-every-man-jack/";
const url = process.argv[2] || "https://adtemplates.vercel.app";
const b = await chromium.launch();
const p = await b.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await p.goto(url + "/studio", { waitUntil: "networkidle" });
const files = { c1: "01_clip.mp4", c2: "02_clip.mp4", c4: "04_clip.mp4", v2: "02_vo.mp3", v4: "04_vo.mp3", m: "music.mp3", f1: "01_frame.png" };
const b64 = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, readFileSync(O + f).toString("base64")]));
const t0 = Date.now();
const out = await p.evaluate(async (b64) => {
  const blob = (k, type) => new Blob([Uint8Array.from(atob(b64[k]), (c) => c.charCodeAt(0))], { type });
  const media = await import("/js/media.js"), ov = await import("/js/overlay.js");
  const ff = await media.ffmpeg();
  const w = 720, h = 900;
  const card = await ov.tweetCard(w, h, { avatar: blob("f1", "image/png"), name: "Maddie", handle: "@maddiesaysstuff", header: "If my man smells like coconut vanilla he is never getting rid of me" });
  const [x, y, bw, bh] = card.box;
  const scenes = [{ id: 1, text: "", c: "c1", dur: 3 }, { id: 2, text: "Most drugstore deodorants are garbage", c: "c2", dur: 4 }, { id: 4, text: "and try Every Man Jack", c: "c4", dur: 2.7, sticker: "Find your scent" }];
  const parts = [];
  for (const [i, s] of scenes.entries()) {
    const layer = await ov.sceneLayer(s, bw, bh, { captions: { style: "box", position: "bottom" }, disclaimer: "AI-generated spec ad, made with Magic Hour. Not affiliated with Every Man Jack." });
    parts.push(await media.renderScene(ff, { i, clip: blob(s.c, "video/mp4"), dur: s.dur, w, h, box: card.box, frame: card.blob, layer }));
  }
  const final = await media.assemble(ff, parts, [{ blob: blob("v2", "audio/mpeg"), at: 3.08 }, { blob: blob("v4", "audio/mpeg"), at: 7.08 }], blob("m", "audio/mpeg"), 9.7, 0.14);
  const buf = new Uint8Array(await final.arrayBuffer());
  let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}, b64);
writeFileSync("qa/out/assembled.mp4", Buffer.from(out, "base64"));
console.log("seconds", (Date.now() - t0) / 1000, "errors", JSON.stringify(errs));
await b.close();
