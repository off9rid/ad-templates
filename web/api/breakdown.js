// Watch an ad and write it up as a reusable template (beats, lines, shots, jobs, slots, hooks).
// Body: the ad as video/mp4 (under 4 MB), or JSON {"source": "<video.twimg.com url>"} for X posts.
import { ask } from "../lib/ai.js";
import { json, checkKey, limited, parseJSON, aiError } from "../lib/guard.js";
import { condensePrompt, breakdownPrompt } from "../lib/prompts.js";
import { normalizeTemplate } from "../js/normalize.js";

const MAX = 4.2 * 1024 * 1024;

export async function POST(request) {
  const who = await checkKey(request);
  if (who.error) return who.error;
  const slow = limited(who.id, "breakdown", 12);
  if (slow) return slow;

  const meta = Object.fromEntries(["width", "height", "seconds"].map((k) => [k, Number(request.headers.get("x-" + k)) || 0]));
  let video;
  if ((request.headers.get("content-type") || "").includes("json")) {
    const { source, text } = await request.json();
    let u;
    try { u = new URL(source); } catch { return json({ error: "Bad video link." }, 400); }
    if (u.protocol !== "https:" || u.hostname !== "video.twimg.com") return json({ error: "Bad video link." }, 400);
    const r = await fetch(u);
    if (!r.ok) return json({ error: "Couldn't download that video." }, 502);
    video = new Uint8Array(await r.arrayBuffer());
    meta.postText = text || "";
  } else {
    video = new Uint8Array(await request.arrayBuffer());
  }
  if (!video.length) return json({ error: "No video received." }, 400);
  if (video.length > MAX * 1.6) return json({ error: "That video is too big. Use an ad under 2 minutes." }, 413);

  try {
    const text = await ask([{ mediaType: "video/mp4", data: video }], breakdownPrompt(meta));
    let t = normalizeTemplate(parseJSON(text));
    // long ads cost a lot to remake: if the model didn't condense, ask once more with just the JSON (fast, no video)
    if (seconds(t) > 38) {
      try { t = normalizeTemplate(parseJSON(await ask([], condensePrompt(t)))); } catch (e) { console.error("condense failed:", e.message); }
    }
    if (seconds(t) > 38) { const f = 32 / seconds(t); t.scenes.forEach((s) => (s.duration = Math.max(2, Math.round(s.duration * f * 10) / 10))); }
    return json({ template: t });
  } catch (e) {
    return aiError(e);
  }
}

const seconds = (t) => t.scenes.reduce((a, s) => a + s.duration, 0);
