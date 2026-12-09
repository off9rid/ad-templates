// Video work in the browser with ffmpeg.wasm: trim talking clips, lay the drawn layers over the
// footage, stitch the scenes, mix voice + music and bring the ad to -14 LUFS. Nothing leaves the browser.
import { FFmpeg } from "../vendor/ffmpeg/index.js";
import { toBlobURL } from "../vendor/util/index.js";
import { speechBounds } from "./engine.js";

const CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
let ffp = null;
let logSink = null;

export function ffmpeg(onStatus) {
  return (ffp ||= (async () => {
    onStatus?.("Loading the video engine (about 30 MB, once)…");
    const ff = new FFmpeg();
    ff.on("log", ({ message }) => logSink?.(message));
    await ff.load({
      coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, "application/wasm"),
    });
    return ff;
  })().catch((e) => { ffp = null; throw e; }));
}

const bytes = async (b) => new Uint8Array(await b.arrayBuffer());

// run ffmpeg and hand back everything it logged
async function exec(ff, args) {
  const lines = [];
  logSink = (m) => lines.push(m);
  try {
    const code = await ff.exec(args);
    if (code !== 0) throw new Error("ffmpeg failed: " + lines.slice(-4).join(" | "));
  } finally { logSink = null; }
  return lines.join("\n");
}

export function mediaSeconds(blob) {
  return new Promise((res, rej) => {
    const el = document.createElement(blob.type.startsWith("audio") ? "audio" : "video");
    el.preload = "metadata";
    el.src = URL.createObjectURL(blob);
    el.onloadedmetadata = () => { const d = el.duration; URL.revokeObjectURL(el.src); res(d); };
    el.onerror = () => rej(new Error("Couldn't read that file's length"));
  });
}

// where the words start and end in a talking clip, so the dead air gets cut
export async function speech(ff, clip) {
  await ff.writeFile("talk.mp4", await bytes(clip));
  const total = await mediaSeconds(clip);
  const log = await exec(ff, ["-hide_banner", "-i", "talk.mp4", "-af", "silencedetect=n=-35dB:d=0.3", "-vn", "-f", "null", "-"]);
  return speechBounds(log, total);
}

export async function extractAudio(ff, clip, ss, dur) {
  await ff.writeFile("talk.mp4", await bytes(clip));
  await exec(ff, ["-y", "-ss", ss.toFixed(3), "-i", "talk.mp4", "-t", dur.toFixed(3), "-vn", "-ac", "2", "-ar", "44100", "talk.wav"]);
  return new Blob([await ff.readFile("talk.wav")], { type: "audio/wav" });
}

const ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30"];

// one finished scene: footage cut to length and placed in its box, frame (card/panel) on top, then captions
export async function renderScene(ff, { i, clip, ss = 0, dur, w, h, box = [0, 0, w, h], frame, layer }) {
  await ff.writeFile("clip.mp4", await bytes(clip));
  await ff.writeFile("layer.png", await bytes(layer));
  const [x, y, bw, bh] = box;
  const inputs = ["-ss", ss.toFixed(3), "-i", "clip.mp4", "-loop", "1", "-i", "layer.png"];
  let fc = `[0:v]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=15[m];`;
  if (frame) {
    await ff.writeFile("frame.png", await bytes(frame));
    inputs.push("-loop", "1", "-i", "frame.png");
    fc += `color=white:s=${w}x${h}:r=30[bg];[bg][m]overlay=${x}:${y}:shortest=1[b];[b][2:v]overlay=0:0[c];[c][1:v]overlay=${x}:${y},format=yuv420p[v]`;
  } else {
    fc += `[m][1:v]overlay=0:0,format=yuv420p[v]`;
  }
  const out = `part${i}.mp4`;
  await exec(ff, ["-y", ...inputs, "-filter_complex", fc, "-map", "[v]", "-t", dur.toFixed(3), "-an", ...ENC, out]);
  return out;
}

// stitch scene files already in ffmpeg's memory, lay in the voices at their times, music under it, -14 LUFS
export async function assemble(ff, parts, voices, music, total, musicVolume = 0.14) {
  await ff.writeFile("list.txt", parts.map((p) => `file '${p}'`).join("\n"));
  await exec(ff, ["-y", "-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "video.mp4"]);
  const inputs = ["-i", "video.mp4"], filters = [], mix = [];
  // Magic Hour audio can arrive with no channel layout set, which the mixer rejects: normalise each file first
  const clean = async (blob, name) => {
    await ff.writeFile(name + ".src", await bytes(blob));
    await exec(ff, ["-y", "-i", name + ".src", "-vn", "-ac", "2", "-ar", "44100", "-c:a", "flac", name + ".flac"]); // flac keeps the stereo layout, wav doesn't
    await ff.deleteFile(name + ".src");
    return name + ".flac";
  };
  for (const [n, v] of voices.entries()) {
    const name = await clean(v.blob, `vo${n}`);
    inputs.push("-i", name);
    const k = inputs.length / 2 - 1, ms = Math.round(v.at * 1000);
    filters.push(`[${k}:a]aresample=44100,adelay=${ms}|${ms}[v${k}]`);
    mix.push(`[v${k}]`);
  }
  if (music) {
    inputs.push("-i", await clean(music, "music"));
    const k = inputs.length / 2 - 1;
    filters.push(`[${k}:a]aresample=44100,volume=${musicVolume},afade=t=out:st=${Math.max(0, total - 1.2).toFixed(2)}:d=1.2[m]`);
    mix.push("[m]");
  }
  if (!mix.length) return new Blob([await ff.readFile("video.mp4")], { type: "video/mp4" });
  filters.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0,atrim=0:${total.toFixed(3)},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a]`);
  await exec(ff, ["-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "0:v", "-map", "[a]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", "final.mp4"]);
  return new Blob([await ff.readFile("final.mp4")], { type: "video/mp4" });
}

// shrink an ad so it can be sent for the breakdown (under ~3.5 MB)
export async function shrink(ff, blob, seconds) {
  await ff.writeFile("src.mp4", await bytes(blob));
  const kbps = Math.max(150, Math.min(600, Math.floor((3.2 * 8 * 1024) / Math.max(seconds, 5)) - 40));
  await exec(ff, ["-y", "-i", "src.mp4", "-t", "120", "-vf", "scale=-2:360,fps=15", "-c:v", "libx264", "-preset", "veryfast",
    "-b:v", kbps + "k", "-maxrate", kbps + "k", "-bufsize", kbps * 2 + "k", "-c:a", "aac", "-ac", "1", "-b:a", "32k", "small.mp4"]);
  return new Blob([await ff.readFile("small.mp4")], { type: "video/mp4" });
}

// grab still frames at given times with a <video> and a canvas (fast, no ffmpeg needed)
export async function grabFrames(blob, times, width = 360) {
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Your browser can't play that video file. Try an MP4.")); });
  const c = document.createElement("canvas");
  c.width = width; c.height = Math.round((width * v.videoHeight) / v.videoWidth);
  const g = c.getContext("2d");
  const out = [];
  for (const t of times) {
    await new Promise((r) => { v.onseeked = r; v.currentTime = Math.min(Math.max(0, t), v.duration - 0.05); });
    g.drawImage(v, 0, 0, c.width, c.height);
    out.push(await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82)));
  }
  const size = { w: v.videoWidth, h: v.videoHeight, duration: v.duration };
  URL.revokeObjectURL(v.src);
  return { frames: out, size };
}
