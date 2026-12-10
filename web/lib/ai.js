// One call to a video-capable model. Uses a Google Gemini key if GEMINI_API_KEY is set (free tier, no card),
// otherwise the Vercel AI Gateway (free monthly credit once a card is on the Vercel account).
import { generateText } from "ai";

const GATEWAY_MODEL = process.env.AI_GATEWAY_MODEL || "google/gemini-3.8-flash";
// tried in order: when Google says a model is busy (503) or out of quota (429), the next one gets the job
const GEMINI_MODELS = (process.env.GEMINI_MODEL || "gemini-flash-latest,gemini-2.5-flash,gemini-flash-lite-latest").split(",");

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
  const payload = JSON.stringify(body);
  let last;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model.trim()}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: payload,
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      last = new Error(`gemini ${model} ${r.status}: ${j.error?.message || "error"}${r.status === 429 ? " rate limit" : ""}`);
      console.error(last.message);
      if (r.status === 503 && attempt === 0) { await new Promise((ok) => setTimeout(ok, 2500)); continue; }
      if (r.status !== 503 && r.status !== 429 && r.status !== 404) throw last;
      break;
    }
  }
  throw new Error(last.message.replace(/ rate limit$/, "") + " (busy)");
}
