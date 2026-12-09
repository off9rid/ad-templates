import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";
const O = "/Users/amirali/MagicHour/ad-templates/out/tweet-header-ugc-every-man-jack/";
const b = await chromium.launch(); const p = await b.newPage();
await p.goto("https://adtemplates.vercel.app/studio", { waitUntil: "networkidle" });
const m = readFileSync(O + "music.mp3").toString("base64"), c = readFileSync(O + "02_clip.mp4").toString("base64");
const log = await p.evaluate(async ([m, c]) => {
  const blob = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
  const media = await import("/js/media.js");
  const ff = await media.ffmpeg();
  const lines = []; ff.on("log", ({ message }) => lines.push(message));
  await ff.writeFile("m.mp3", blob(m)); await ff.writeFile("c.mp4", blob(c));
  await ff.exec(["-y", "-i", "m.mp3", "-vn", "-ac", "2", "-ar", "44100", "-c:a", "flac", "m.flac"]);
  lines.push("=== mix");
  await ff.exec(["-y", "-i", "c.mp4", "-i", "m.flac", "-filter_complex", "[1:a]aresample=44100,volume=0.14,afade=t=out:st=2:d=1[m];[m]amix=inputs=1:normalize=0,atrim=0:3,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a]", "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-shortest", "o.mp4"]);
  return lines.filter((l) => !/^\s*(frame=|size=)/.test(l)).slice(-40).join("\n");
}, [m, c]);
console.log(log); await b.close();
