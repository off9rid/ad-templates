// Pass an X video through this site, for networks (schools, offices) that block video.twimg.com in the browser.
// Only X's video host is allowed, so this can't be used as an open proxy.
export async function GET(request) {
  let u;
  try { u = new URL(new URL(request.url).searchParams.get("u") || ""); } catch { return new Response("bad link", { status: 400 }); }
  if (u.protocol !== "https:" || u.hostname !== "video.twimg.com" || !/\.mp4$/i.test(u.pathname)) return new Response("not allowed", { status: 403 });
  const r = await fetch(u.href);
  if (!r.ok || !r.body) return new Response("upstream " + r.status, { status: 502 });
  return new Response(r.body, { headers: { "content-type": "video/mp4", "cache-control": "public, max-age=86400", ...(r.headers.get("content-length") ? { "content-length": r.headers.get("content-length") } : {}) } });
}
