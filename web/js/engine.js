// The ad recipe, ported from adtemplates/generate.py so it runs in the browser.
// Pure functions only: no network, no DOM. Tested in tests/engine.test.mjs.

export const SIZE = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080], "4:5": [1080, 1350] };
export const TEXT_Y = { top: 0.24, center: 0.5, bottom: 0.74 };
export const MODEL_SECONDS = { "kling-3.0": [3, 15], "kling-4.0": [3, 30], "seedance-2.0": [4, 15], "ltx-2.5": [1, 60] };

// fill {SLOTS} twice, so a default like "{OFFER}" can point at another slot
export function fill(text, slots) {
  let t = text || "";
  const had = /\{[A-Z_]+\}/.test(t);
  for (let i = 0; i < 2; i++) t = t.replace(/\{([A-Z_]+)\}/g, (m, k) => (slots[k] ?? m));
  // a slot value often repeats the word next to it ("It {BENEFIT}" + "it stays on" -> "It it stays on"): drop the echo
  return had ? t.replace(/\b([A-Za-z']+)(\s+)\1\b/gi, "$1") : t;
}

export function slotsIn(text) {
  return [...(text || "").matchAll(/\{([A-Z_]+)\}/g)].map((m) => m[1]);
}

// every slot the template needs, in the order they first appear
export function neededSlots(t) {
  const seen = new Set(Object.keys(t.slots || {}));
  const fields = ["keyframe_prompt", "motion_prompt", "vo", "on_screen_text", "sticker"];
  for (const s of [...t.scenes, ...(t.hooks || [])]) for (const f of fields) slotsIn(s[f]).forEach((k) => seen.add(k));
  slotsIn(t.header).forEach((k) => seen.add(k));
  return [...seen];
}

export function missingSlots(t, slots) {
  const have = { ...(t.defaults || {}), ...slots };
  const fields = ["keyframe_prompt", "motion_prompt", "vo", "on_screen_text"];
  const need = new Set();
  for (const s of t.scenes) for (const f of fields) slotsIn(s[f]).forEach((k) => need.add(k));
  slotsIn(t.header).forEach((k) => need.add(k));
  return [...need].filter((k) => !(have[k] || "").trim());
}

export function slug(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

// word wrap at `width` characters; balance=true keeps the same line count but evens the lines
// out and prefers breaks after punctuation, so a caption never ends on one lonely word
export function wrap(text, width, balance = false) {
  const plain = wrapPlain(text, width);
  if (!balance || plain.length < 2) return plain;
  const n = plain.length;
  let best = plain, bestScore = null;
  for (let w = 8; w <= width; w++) {
    const o = wrapPlain(text, w);
    if (o.length !== n) continue;
    const lens = o.map((l) => l.length);
    const score = [o[n - 1].includes(" ") ? 1 : 0, o.slice(0, -1).filter((l) => /[.,!?:]$/.test(l)).length,
      -(Math.max(...lens) - Math.min(...lens))];
    if (!bestScore || cmp(score, bestScore) > 0) { best = o; bestScore = score; }
  }
  return best;
}
function cmp(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }
function wrapPlain(text, width) {
  const words = (text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= width) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function keyframePrompt(scene, aspect) {
  let p = scene.keyframe.replace(/[. ]+$/, "") + ".";
  if (scene.uses_product !== false)
    p += " The product must look exactly like the product in the first image: same shape, colors, label and logo. Do not invent a different product.";
  if (scene._cast)
    p += ` The person must be exactly the same person as in the ${scene._cast} image: same face, hair, skin and build, same outfit unless the scene says otherwise.`;
  const shape = { "1:1": "square", "16:9": "horizontal" }[aspect] || "vertical";
  return p + ` Photorealistic ${shape} ad frame, ${aspect}. No captions, no added text.`;
}

// Turn a template + brief into the list of scenes to make. hook = 0 for the main ad, N for hook variant N.
export function prepare(t, brief, hook = 0) {
  const slots = { ...(t.defaults || {}), ...brief.slots };
  const hooks = t.hooks || [];
  if (hook && !(hook >= 1 && hook <= hooks.length)) throw new Error(`This template has ${hooks.length} hooks`);
  const look = { ...slots, PRODUCT: brief.look || "the product" }; // describe the product in image prompts, never name it
  const scenes = t.scenes.map((orig, i) => {
    const s = { ...orig };
    if (hook && i === 0) { Object.assign(s, hooks[hook - 1]); s._tag = `_h${hook}`; }
    s.keyframe = fill(s.keyframe_prompt, look);
    s.motion = fill(s.motion_prompt, look);
    s.text = fill(s.on_screen_text || "", slots);
    s.line = fill(s.vo || "", slots);
    s.sticker = fill(s.sticker || "", slots);
    s.final = s.duration;
    return s;
  });
  for (const s of scenes) {
    if (s.same_person_as) s._cast = s.uses_product === false ? "first" : "second";
  }
  return { slots, scenes, aspect: t.aspect || "9:16", mediaAspect: t.media_aspect || t.aspect || "9:16",
    voice: brief.voice_name || t.voice?.voice_name || "cv-0006", talkingPhoto: t.talking_engine === "talking-photo" };
}

// does this scene need a separate voiceover file?
export function needsVoiceover(s, talkingPhoto) {
  if (!s.line.trim()) return false;
  if (s.type === "talking" && !talkingPhoto) return false; // the UGC-ad engine speaks inside the clip
  return true;
}

export function clipSeconds(model, seconds) {
  const [lo, hi] = MODEL_SECONDS[model] || [3, 15];
  return Math.min(Math.max(Math.ceil(seconds), lo), hi);
}

// how long each scene plays, once voiceover lengths are known (vo seconds per scene id)
export function timeScenes(scenes, voSeconds, talkingPhoto) {
  for (const s of scenes) {
    if (s.type === "talking" && !talkingPhoto) s.final = Math.max(s.duration, s.line.split(/\s+/).filter(Boolean).length / 2.6 + 0.6);
    else s.final = voSeconds[s.id] ? Math.max(s.duration, voSeconds[s.id] + 0.25) : s.duration;
  }
  return scenes.reduce((a, s) => a + s.final, 0);
}

// rough credit estimate at 720p (Magic Hour /estimate: stills 100, kling-3.0 720p 60/s, UGC ad 84/s)
export function estimate(t, step = "all") {
  const n = t.scenes.length;
  const stills = n * 100 + (t.layout === "tweet" ? 100 : 0);
  if (step === "stills") return stills;
  let video = 0;
  for (const s of t.scenes) {
    if (s.type === "talking") video += Math.max(3, Math.ceil(s.duration + 1)) * (t.talking_engine === "talking-photo" ? 40 : 84);
    else video += clipSeconds("kling-3.0", s.duration) * 60;
  }
  const audio = n * 6 + 40;
  if (step === "video") return video + audio;
  return stills + video + audio;
}

// short stable fingerprint of what a piece was made from (FNV-1a). Blobs are fingerprinted by
// the caller (size + a hash of their bytes) before they get here.
export function digest(...parts) {
  const s = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// find where speech starts / ends from ffmpeg silencedetect log lines
export function speechBounds(log, total) {
  const starts = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, +m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  // stretches of sound between silences
  const sound = starts.length && starts[0] > 0 ? [[0, starts[0]]] : starts.length ? [] : [[0, total]];
  ends.forEach((e, i) => sound.push([e, i + 1 < starts.length ? starts[i + 1] : total]));
  const first = sound.find(([a, b]) => b - a >= 0.15);
  const start = first ? Math.max(0, first[0] - 0.12) : 0;
  const end = starts.length && ends.length < starts.length ? starts[starts.length - 1] : total;
  return { start, end: Math.max(end, start + 0.5) };
}

// the plain shot list, for an editor
export function shotList(t, prep) {
  const lines = [`# ${t.name} for ${prep.slots.PRODUCT || ""}`, "", `Formula: ${t.formula || ""}`, `Why it works: ${t.why_it_works || ""}`, ""];
  for (const s of prep.scenes)
    lines.push(`## Scene ${s.id} (${s.role || ""}, ${s.duration}s)`, `- Shot: ${s.shot || ""}, camera: ${s.camera || ""}`,
      `- Show: ${s.keyframe}`, `- Text on screen: ${s.text}`, `- Voiceover: ${s.line}`, "");
  return lines.join("\n");
}
