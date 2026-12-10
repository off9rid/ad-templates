// Make an ad: stills -> voices -> clips + music -> stitched in the browser.
// Every piece is saved with a fingerprint of what it was made from, so changing one line remakes
// only that line's pieces, and a closed tab never pays twice.
import * as mh from "./mh.js";
import * as store from "./store.js";
import { prepare, keyframePrompt, needsVoiceover, clipSeconds, timeScenes, digest, fill, SIZE } from "./engine.js";
import { ffmpeg, speech, extractAudio, renderScene, assemble, mediaSeconds } from "./media.js";
import { sceneLayer, tweetCard, receiptPanel } from "./overlay.js";

export const SETTINGS = { image_model: "nano-banana-2", video_model: "kling-3.0", resolution: "720p", out_width: 720 };

async function hashBlob(b) {
  if (!b) return "none";
  const h = await crypto.subtle.digest("SHA-1", await b.arrayBuffer());
  return [...new Uint8Array(h)].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export class Maker {
  constructor(project, onEvent = () => {}) {
    this.p = project;
    this.emit = onEvent;
    this.credits = 0;
    this.ctl = new AbortController();
  }
  stop() { this.ctl.abort(); }
  get signal() { return this.ctl.signal; }
  check() { if (this.signal.aborted) throw new DOMException("Stopped", "AbortError"); }

  prep(hook = this.p.hook || 0) {
    return prepare(this.p.template, this.p.brief, hook);
  }

  async product() {
    this.productBlob ||= await store.get("blobs", `${this.p.id}/product`).then((r) => r?.blob);
    if (!this.productBlob) throw new Error("Add a product photo first.");
    this.productHash ||= await hashBlob(this.productBlob);
    return this.productBlob;
  }

  // one cached piece: return the saved blob if it was made from the same inputs, else make it
  async piece(name, inputs, make) {
    const made = digest(...inputs);
    const have = await store.piece(this.p.id, name, made);
    if (have) return have;
    this.check();
    // remember a job the moment Magic Hour accepts it, so a stopped or reloaded run collects it instead of paying twice
    const pk = `adt.pending.${this.p.id}/${name}`;
    let res = null;
    try {
      const pend = JSON.parse(localStorage.getItem(pk) || "null");
      if (pend?.made === made) res = await mh.resume(pend.kind, pend.id, { signal: this.signal });
    } catch (e) { if (e.name === "AbortError") throw e; }
    if (!res) res = await make((kind, job) => localStorage.setItem(pk, JSON.stringify({ made, kind, id: job.id })));
    localStorage.removeItem(pk);
    const { blob, credits } = res;
    this.credits += credits || 0;
    this.emit({ type: "spent", credits: credits || 0, total: this.credits });
    await store.savePiece(this.p.id, name, made, blob);
    return blob;
  }

  async job(kind, endpoint, body, track) {
    // /ai-ugc-ad rejects a "name" field; every other endpoint takes one
    const named = endpoint === "/ai-ugc-ad" ? body : { name: `ad-templates ${this.p.id.slice(0, 6)}`, ...body };
    return mh.run(kind, endpoint, named, { signal: this.signal, onJob: (j) => track?.(kind, j) });
  }

  // ---- stills ------------------------------------------------------------
  async still(s, prep, force = false) {
    const product = s.uses_product !== false ? await this.product() : null;
    const name = `frame-${s.id}${s._tag || ""}`;
    let cast = null;
    if (s.same_person_as) cast = await this.stillBlob(s.same_person_as);
    const prompt = keyframePrompt(s, prep.mediaAspect);
    const inputs = [prompt, SETTINGS.image_model, prep.mediaAspect, product ? this.productHash : null, cast ? await hashBlob(cast) : null, force ? Date.now() : 0];
    this.emit({ type: "scene", id: s.id, step: "still", status: "working" });
    const blob = await this.piece(name, inputs, async (track) => {
      const images = [];
      if (product) images.push(await mh.upload(product));
      if (cast) images.push(await mh.upload(cast));
      if (!images.length)
        return this.job("image", "/ai-image-generator", { image_count: 1, aspect_ratio: prep.mediaAspect, style: { prompt } }, track);
      return this.job("image", "/ai-image-editor", { model: SETTINGS.image_model, image_count: 1, aspect_ratio: prep.mediaAspect,
        resolution: "1k", style: { prompt }, assets: { image_file_paths: images } }, track);
    });
    this.emit({ type: "scene", id: s.id, step: "still", status: "done", blob });
    return blob;
  }

  async stillBlob(id, tag = "") {
    const rec = await store.get("blobs", `${this.p.id}/frame-${id}${tag}`);
    return rec?.blob || null;
  }

  async stills(hook) {
    const prep = this.prep(hook);
    await this.product();
    const first = prep.scenes.filter((s) => !s.same_person_as);
    const rest = prep.scenes.filter((s) => s.same_person_as);
    const out = {};
    await pool(first, 4, async (s) => { out[s.id] = await this.still(s, prep); });
    await pool(rest, 4, async (s) => { out[s.id] = await this.still(s, prep); });
    return prep.scenes.map((s) => out[s.id]);
  }

  // ---- voice, clips, music -----------------------------------------------
  async voice(s, prep) {
    if (!needsVoiceover(s, prep.talkingPhoto)) return null;
    this.emit({ type: "scene", id: s.id, step: "voice", status: "working" });
    const blob = await this.piece(`vo-${s.id}${s._tag || ""}`, [s.line, prep.voice], (track) =>
      this.job("audio", "/ai-voice-generator", { style: { prompt: s.line, voice_name: prep.voice } }, track));
    return blob;
  }

  async clip(s, prep, frame, vo) {
    const name = `clip-${s.id}${s._tag || ""}`;
    const fh = await hashBlob(frame);
    this.emit({ type: "scene", id: s.id, step: "clip", status: "working" });
    let blob;
    if (s.type === "talking" && prep.talkingPhoto) {
      const secs = Math.round((await mediaSeconds(vo)) * 100) / 100;
      blob = await this.piece(name, ["talking-photo", fh, await hashBlob(vo), s.motion], async (track) =>
        this.job("video", "/ai-talking-photo", { start_seconds: 0, end_seconds: secs, resolution: SETTINGS.resolution,
          assets: { image_file_path: await mh.upload(frame), audio_file_path: await mh.upload(vo) },
          style: { generation_mode: "realistic", prompt: s.motion || "speaking naturally and warmly to the camera, small hand gestures" } }, track));
    } else if (s.type === "talking") {
      const secs = Math.min(Math.max(Math.ceil(s.final), 3), 15);
      blob = await this.piece(name, ["ugc-ad", fh, s.line, SETTINGS.resolution], async (track) =>
        this.job("video", "/ai-ugc-ad", { model: "kling-3.0", resolution: SETTINGS.resolution, end_seconds: secs, script: s.line,
          assets: { image_file_path: await mh.upload(frame) } }, track));
    } else {
      const secs = clipSeconds(SETTINGS.video_model, s.final);
      blob = await this.piece(name, [fh, s.motion, SETTINGS.video_model, SETTINGS.resolution, secs], async (track) =>
        this.job("video", "/image-to-video", { model: SETTINGS.video_model, resolution: SETTINGS.resolution, end_seconds: secs, audio: false,
          style: { prompt: s.motion || "subtle natural handheld camera movement, the product stays still and unchanged" },
          assets: { image_file_path: await mh.upload(frame) } }, track));
    }
    this.emit({ type: "scene", id: s.id, step: "clip", status: "done", clip: blob });
    return blob;
  }

  async music(total) {
    const prompt = this.p.template.music?.prompt;
    if (!prompt) return null;
    const dur = Math.max(15, Math.ceil(total) + 4);
    // a longer ad needs a new track, a shorter one reuses it
    const rec = await store.get("blobs", `${this.p.id}/music`);
    if (rec?.blob && rec.made === digest(prompt) && rec.seconds >= total) return rec.blob;
    this.check();
    const { blob, credits } = await this.job("audio", "/ai-music-generator", { duration: dur, style: { prompt, instrumental: true } });
    this.credits += credits || 0;
    this.emit({ type: "spent", credits: credits || 0, total: this.credits });
    await store.put("blobs", { blob, made: digest(prompt), seconds: dur }, `${this.p.id}/music`);
    return blob;
  }

  // ---- the whole ad ------------------------------------------------------
  async make(hook = this.p.hook || 0) {
    const prep = this.prep(hook);
    const t = this.p.template, b = this.p.brief;
    this.emit({ type: "phase", phase: "Stills" });
    const frames = await this.stills(hook);
    this.emit({ type: "phase", phase: "Voices" });
    const vos = await pool(prep.scenes, 4, (s) => this.voice(s, prep));
    const voSecs = {};
    for (const [i, s] of prep.scenes.entries()) if (vos[i]) voSecs[s.id] = await mediaSeconds(vos[i]);
    const total0 = timeScenes(prep.scenes, voSecs, prep.talkingPhoto);
    this.emit({ type: "phase", phase: "Video" });
    const [clips, music] = await Promise.all([
      pool(prep.scenes, 3, (s, i) => this.clip(s, prep, frames[i], vos[i])),
      this.music(total0),
    ]);
    this.check();
    this.emit({ type: "phase", phase: "Editing" });
    const ff = await ffmpeg((m) => this.emit({ type: "status", text: m }));
    // talking clips keep their own audio: cut the dead air around the line
    const voices = [];
    for (const [i, s] of prep.scenes.entries()) {
      if (s.type === "talking" && !prep.talkingPhoto) {
        const { start, end } = await speech(ff, clips[i]);
        s._ss = start;
        s.final = Math.min(await mediaSeconds(clips[i]), end + 0.35) - start;
        vos[i] = await extractAudio(ff, clips[i], start, s.final);
      }
    }
    const total = prep.scenes.reduce((a, s) => a + s.final, 0);
    const [W0, H0] = SIZE[prep.aspect] || SIZE["9:16"];
    const k = SETTINGS.out_width / W0;
    const w = Math.round((W0 * k) / 2) * 2, h = Math.round((H0 * k) / 2) * 2;
    let frame = null, box = [0, 0, w, h];
    if (t.layout === "tweet") {
      const tw = { ...t.tweet, ...b.tweet };
      ({ blob: frame, box } = await tweetCard(w, h, { avatar: frames[0], name: tw.name, handle: tw.handle, header: fill(t.header, prep.slots) }));
    } else if (t.layout === "receipt") {
      ({ blob: frame, box } = await receiptPanel(w, h, b.offer, prep.slots, t.video_width));
    }
    const disclaimer = fill(b.disclaimer || t.disclaimer || "", prep.slots);
    const parts = [];
    let at = 0;
    const voiceAt = [];
    for (const [i, s] of prep.scenes.entries()) {
      this.emit({ type: "status", text: `Editing scene ${i + 1} of ${prep.scenes.length}` });
      const layer = await sceneLayer(s, box[2], box[3], { captions: { ...t.captions, ...b.captions }, disclaimer,
        header: t.layout === "plain" || !t.layout ? fill(t.header || "", prep.slots) : "" });
      parts.push(await renderScene(ff, { i, clip: clips[i], ss: s._ss || 0, dur: s.final, w, h, box, frame, layer }));
      if (vos[i]) voiceAt.push({ blob: vos[i], at: at + (s.type === "talking" ? 0 : 0.08) });
      at += s.final;
    }
    this.emit({ type: "status", text: "Mixing the sound" });
    const final = await assemble(ff, parts, voiceAt, music, total, t.music?.volume ?? 0.14);
    await store.put("blobs", { blob: final, made: "final", seconds: total, at: Date.now() }, `${this.p.id}/final${hook ? "-h" + hook : ""}`);
    this.emit({ type: "done", blob: final, seconds: total, credits: this.credits });
    return final;
  }
}

// run fn over items with at most n at once, keeping order
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
