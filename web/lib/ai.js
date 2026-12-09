// One call to a video-capable model. Uses a Google Gemini key if GEMINI_API_KEY is set (free tier, no card),
// otherwise the Vercel AI Gateway (free monthly credit once a card is on the Vercel account).
import { generateText } from "ai";

const GATEWAY_MODEL = process.env.AI_GATEWAY_MODEL || "google/gemini-3.8-flash";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

// parts: [{ mediaType, data: Uint8Array | base64 string }, ..., "prompt text"]
export async function ask(files, prompt) {
  if (process.env.GEMINI_API_KEY) return gemini(files, prompt);
  const { text } = await generateText({
    model: GATEWAY_MODEL, maxRetries: 1,
    messages: [{ role: "user", content: [...files.map((f) => ({ type: "file", mediaType: f.mediaType, data: f.data })), { type: "text", text: prompt }] }],
  });
  return text;
}

async function gemini(files, prompt) {
  const b64 = (d) => (typeof d === "string" ? d : Buffer.from(d).toString("base64"));
  const body = {
    contents: [{ role: "user", parts: [...files.map((f) => ({ inline_data: { mime_type: f.mediaType, data: b64(f.data) } })), { text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.6 },
  };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`gemini ${r.status}: ${j.error?.message || "error"}${r.status === 429 ? " rate limit" : ""}`);
  return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
}
