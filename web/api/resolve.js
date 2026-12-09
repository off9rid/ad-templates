// Turn an ad link into a playable video URL. X/Twitter posts work without logging in; direct .mp4 links
// pass through. Other sites (TikTok, Instagram, Meta Ad Library) need the file dropped in instead.
import { json } from "../lib/guard.js";

function tweetId(u) {
  const m = u.match(/(?:x|twitter)\.com\/[^/]+\/status(?:es)?\/(\d{5,25})/i);
  return m?.[1];
}

export async function GET(request) {
  const url = new URL(request.url).searchParams.get("url") || "";
  let u;
  try { u = new URL(url.trim()); } catch { return json({ error: "That doesn't look like a link." }, 400); }
  if (!/^https?:$/.test(u.protocol)) return json({ error: "That doesn't look like a link." }, 400);

  const id = tweetId(u.href);
  if (id) {
    const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
    const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`);
    if (!r.ok) return json({ error: "Couldn't open that post. Is it public?" }, 404);
    const t = await r.json();
    const media = (t.mediaDetails || []).find((m) => m.video_info);
    if (!media) return json({ error: "That post has no video." }, 404);
    const mp4 = media.video_info.variants.filter((v) => v.content_type === "video/mp4").sort((a, b) => a.bitrate - b.bitrate);
    const best = mp4.filter((v) => v.bitrate <= 2_500_000).pop() || mp4[0];
    return json({
      source: "x", video: best.url, small: mp4[0].url,
      seconds: (media.video_info.duration_millis || 0) / 1000,
      author: t.user?.name || "", handle: t.user?.screen_name ? "@" + t.user.screen_name : "", text: t.text || "",
    });
  }
  if (/\.mp4($|\?)/i.test(u.pathname + u.search)) return json({ source: "mp4", video: u.href, small: u.href });
  const where = /tiktok/i.test(u.host) ? "TikTok" : /instagram/i.test(u.host) ? "Instagram" : /facebook|fb\./i.test(u.host) ? "Meta" :
    /youtu/i.test(u.host) ? "YouTube" : "that site";
  return json({ error: `Links from ${where} can't be fetched here. Save the video and drop the file in instead.`, needFile: true }, 422);
}
