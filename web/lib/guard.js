// Shared checks for the API routes: only people with a working Magic Hour API key can use the AI steps
// (it costs us, and it's the whole point: every user is a Magic Hour developer), plus a small rate limit.
const hits = new Map();

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function checkKey(request) {
  const key = (request.headers.get("x-mh-key") || "").trim();
  if (!/^[\w-]{10,200}$/.test(key)) return { error: json({ error: "Connect your Magic Hour API key first." }, 401) };
  const r = await fetch("https://api.magichour.ai/v1/account", { headers: { Authorization: `Bearer ${key}` } });
  if (r.status === 401 || r.status === 403) return { error: json({ error: "Magic Hour didn't accept that API key." }, 401) };
  if (!r.ok) return { error: json({ error: "Couldn't check your key with Magic Hour. Try again in a minute." }, 502) };
  const acct = await r.json();
  return { id: acct.id || key.slice(-12) };
}

// at most `n` calls per hour per account on this server instance
export function limited(id, route, n) {
  const k = `${route}:${id}`, now = Date.now();
  const list = (hits.get(k) || []).filter((t) => now - t < 3600_000);
  if (list.length >= n) return json({ error: `That's ${n} in an hour. Take a breather and try again soon.` }, 429);
  list.push(now);
  hits.set(k, list);
  return null;
}

// pull the first {...} JSON object out of a model reply
export function parseJSON(text) {
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("no JSON in reply");
  return JSON.parse(text.slice(s, e + 1));
}

export function aiError(e) {
  const m = String(e?.message || e);
  console.error("ai step failed:", m.slice(0, 300));
  if (/\(busy\)|high demand|overloaded|rate limit| 503| 429/i.test(m)) return json({ error: "The AI is busy right now. Try again in a minute." }, 429);
  if (/credit card|api key not valid|permission|unauthenticated| 401| 403/i.test(m)) return json({ error: "The AI breakdown isn't switched on for this site yet. Pick a built-in template for now." }, 503);
  if (/credit|budget|quota|insufficient/i.test(m)) return json({ error: "The free AI budget for this month ran out. Run it locally from GitHub, or try again later." }, 503);
  if (/rate/i.test(m)) return json({ error: "The AI is busy. Try again in a minute." }, 429);
  return json({ error: "The AI step failed. Try again, or use a shorter ad." }, 502);
}
