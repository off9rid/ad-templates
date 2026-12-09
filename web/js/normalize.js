// Clean up a template (from the AI, or a JSON someone imports) so the engine can trust it.
import { slotsIn, slug } from "./engine.js";

const ROLES = new Set(["hook", "problem", "agitate", "villain", "reveal", "demo", "benefit", "nice-to-have", "proof", "social-proof", "testimonial", "offer", "cta"]);
const ASPECTS = new Set(["9:16", "4:5", "1:1", "16:9"]);
const str = (v, n = 600) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/—/g, ", ").slice(0, n);
const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);

export function normalizeTemplate(t) {
  if (!t || !Array.isArray(t.scenes) || !t.scenes.length) throw new Error("template has no scenes");
  const out = {
    name: slug(str(t.name, 60)) || "my-template",
    title: str(t.title, 60) || str(t.name, 60),
    source: { ...(t.source || {}) },
    formula: str(t.formula), why_it_works: str(t.why_it_works),
    levers: Object.fromEntries(Object.entries(t.levers || {}).map(([k, v]) => [k, str(v, 300)])),
    aspect: ASPECTS.has(t.aspect) ? t.aspect : "9:16",
    layout: ["tweet", "receipt", "plain"].includes(t.layout) ? t.layout : "plain",
    header: str(t.header, 300),
    tweet: { name: str(t.tweet?.name, 40), handle: str(t.tweet?.handle, 40) },
    slots: {}, defaults: {},
    voice: { voice_name: str(t.voice?.voice_name, 40) || "cv-0006", style: str(t.voice?.style, 200) },
    captions: { style: ["box", "highlight", "big"].includes(t.captions?.style) ? t.captions.style : "box",
      position: ["top", "center", "bottom"].includes(t.captions?.position) ? t.captions.position : "bottom",
      uppercase: !!t.captions?.uppercase, ...(t.captions?.color ? { color: str(t.captions.color, 12) } : {}) },
    music: { prompt: str(t.music?.prompt, 300), volume: Math.min(0.4, num(t.music?.volume, 0.14)) },
  };
  if (out.layout === "tweet") out.media_aspect = "1:1";
  else if (ASPECTS.has(t.media_aspect)) out.media_aspect = t.media_aspect;
  if (out.layout === "receipt") out.video_width = Math.min(0.7, Math.max(0.3, num(t.video_width, 0.48)));
  if (t.talking_engine === "talking-photo") out.talking_engine = "talking-photo";
  if (t.disclaimer) out.disclaimer = str(t.disclaimer, 200);
  if (t.example_slots) out.example_slots = Object.fromEntries(Object.entries(t.example_slots).map(([k, v]) => [k, str(v, 400)]));

  out.scenes = t.scenes.slice(0, 14).map((s, i) => {
    const start = num(s.start, 0), end = num(s.end, 0);
    const d = num(s.duration, end > start ? end - start : 3);
    const sc = {
      id: i + 1, role: ROLES.has(s.role) ? s.role : str(s.role, 20) || "beat",
      duration: Math.round(Math.min(15, Math.max(1, d)) * 10) / 10,
      shot: str(s.shot, 120), camera: str(s.camera, 120),
      uses_product: s.uses_product !== false,
      keyframe_prompt: str(s.keyframe_prompt, 900) || "A person holding {PRODUCT}, natural light, casual phone photo",
      motion_prompt: str(s.motion_prompt, 500), on_screen_text: str(s.on_screen_text, 200), vo: str(s.vo, 400),
      job: str(s.job, 400),
    };
    if (s.type === "talking") sc.type = "talking";
    if (s.sticker) sc.sticker = str(s.sticker, 40);
    const same = Number(s.same_person_as);
    if (Number.isInteger(same) && same >= 1 && same < i + 1) sc.same_person_as = same;
    if (Number.isFinite(+s.start)) { sc.start = +s.start; sc.end = Number.isFinite(+s.end) ? +s.end : +s.start + d; }
    if (s.original_vo) sc.original_vo = str(s.original_vo, 400);
    if (s.original_text) sc.original_text = str(s.original_text, 200);
    return sc;
  });
  out.hooks = (Array.isArray(t.hooks) ? t.hooks : []).slice(0, 5).map((h) => ({
    keyframe_prompt: str(h.keyframe_prompt, 900) || out.scenes[0].keyframe_prompt, motion_prompt: str(h.motion_prompt, 500),
    on_screen_text: str(h.on_screen_text, 200), vo: str(h.vo, 400),
  }));

  // every slot that's used gets a description; defaults only for known slots
  const used = new Set(["PRODUCT"]);
  for (const s of [...out.scenes, ...out.hooks]) for (const f of ["keyframe_prompt", "motion_prompt", "on_screen_text", "vo", "sticker"]) slotsIn(s[f]).forEach((k) => used.add(k));
  slotsIn(out.header).forEach((k) => used.add(k));
  for (const k of used) out.slots[k] = str(t.slots?.[k], 300) || k.toLowerCase().replace(/_/g, " ");
  for (const [k, v] of Object.entries(t.defaults || {})) if (used.has(k) && v) out.defaults[k] = str(v, 400);
  for (const [k, v] of Object.entries(t.slots || {})) if (!out.slots[k] && /^[A-Z_]+$/.test(k)) out.slots[k] = str(v, 300);
  return out;
}
