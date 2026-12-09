// Look at a product photo and write that product's lines into a template's slots.
// Body JSON: {template, image: "data:image/jpeg;base64,...", name?, notes?, url?}
import { generateText } from "ai";
import { json, checkKey, limited, parseJSON, MODEL, aiError } from "../lib/guard.js";
import { fillPrompt } from "../lib/prompts.js";

export async function POST(request) {
  const who = await checkKey(request);
  if (who.error) return who.error;
  const slow = limited(who.id, "fill", 30);
  if (slow) return slow;
  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body.image || "");
  if (!m || m[2].length > 3_000_000) return json({ error: "Add a product photo (JPG or PNG)." }, 400);
  if (!body.template?.slots) return json({ error: "Pick an ad first." }, 400);
  try {
    const { text } = await generateText({
      model: MODEL,
      maxRetries: 1,
      messages: [{ role: "user", content: [
        { type: "file", mediaType: m[1], data: m[2] },
        { type: "text", text: fillPrompt({ template: body.template, name: body.name, notes: body.notes, url: body.url }) },
      ] }],
    });
    const out = parseJSON(text);
    const slots = {};
    for (const k of Object.keys(body.template.slots)) slots[k] = String(out.slots?.[k] ?? "").replace(/—/g, ", ").slice(0, 400);
    return json({ slots, look: String(out.look || "").slice(0, 500), disclaimer: String(out.disclaimer || "").slice(0, 200),
      tweet: out.tweet || {}, offer: out.offer || null });
  } catch (e) {
    return aiError(e);
  }
}
