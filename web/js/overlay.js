// The parts of an ad that are drawn, not generated: tweet card, offer panel, captions, sticker, small print.
// Each comes out as a transparent PNG that ffmpeg lays over the footage.
import { wrap, fill, TEXT_Y } from "./engine.js";

const SANS = '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';
const BLACK = '"Arial Black", "Helvetica Neue", Arial, system-ui, sans-serif';

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}
const png = (c) => new Promise((r) => c.toBlob(r, "image/png"));
const hex = (s, d) => (s ? String(s).replace(/^0x/i, "#") : d);

function rounded(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// lines of text with a box behind each line, centered on (cx, cy)
function boxedText(g, lines, cx, cy, fs, { color, box, pad, gap }) {
  const lh = fs * 1.18 + gap;
  let y = cy - (lines.length * lh - gap) / 2;
  for (const l of lines) {
    const w = g.measureText(l).width;
    g.fillStyle = box;
    rounded(g, cx - w / 2 - pad, y - pad * 0.5, w + pad * 2, fs * 1.18 + pad, Math.min(pad, fs * 0.3));
    g.fill();
    g.fillStyle = color;
    g.fillText(l, cx, y + fs * 0.94);
    y += lh;
  }
}

// captions + sticker + small print for one scene, on a w x h transparent layer
export async function sceneLayer(scene, w, h, { captions = {}, disclaimer = "", header = "" } = {}) {
  const [c, g] = canvas(w, h);
  g.textAlign = "center";
  if (header) { // plain layout: white tweet-style text bar across the top
    const hs = Math.round(w * 0.042);
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h * 0.15);
    g.fillStyle = "#000"; g.textAlign = "left"; g.font = `400 ${hs}px ${SANS}`;
    const lines = wrap(header, 34);
    lines.forEach((l, i) => g.fillText(l, w * 0.06, h * 0.075 - (lines.length * hs * 1.25) / 2 + hs + i * hs * 1.25));
    g.textAlign = "center";
  }
  if (scene.text) {
    const style = captions.style || "big";
    const boxed = style === "box" || style === "highlight";
    const txt = captions.uppercase === false ? scene.text : scene.text.toUpperCase();
    const base = Math.max(w, h * 0.6);
    const fs = Math.round(base * (!boxed ? 0.075 : style === "highlight" ? 0.05 : 0.048));
    const lines = wrap(txt, Math.max(12, Math.floor((w * 0.86) / (fs * 0.56))), true);
    const cy = h * (TEXT_Y[captions.position || "center"] ?? 0.42);
    if (style === "highlight") {
      g.font = `700 ${fs}px ${SANS}`;
      boxedText(g, lines, w / 2, cy, fs, { color: hex(captions.color, "#8B1A4A"), box: "rgba(255,255,255,.95)", pad: fs / 3, gap: fs / 3 });
    } else if (boxed) {
      g.font = `700 ${fs}px ${SANS}`;
      boxedText(g, lines, w / 2, cy, fs, { color: "#fff", box: "rgba(0,0,0,.55)", pad: fs / 2, gap: fs / 4 });
    } else {
      g.font = `900 ${fs}px ${BLACK}`;
      g.lineJoin = "round"; g.lineWidth = Math.max(6, fs / 6); g.strokeStyle = "#000"; g.fillStyle = "#fff";
      const lh = fs * 1.2;
      lines.forEach((l, i) => {
        const y = cy - (lines.length * lh) / 2 + fs * 0.95 + i * lh;
        g.strokeText(l, w / 2, y); g.fillText(l, w / 2, y);
      });
    }
  }
  if (scene.sticker) { // orange call-to-action tag in the corner
    const fs = Math.round(w * 0.036), pad = fs / 2;
    g.font = `700 ${fs}px ${SANS}`;
    const tw = g.measureText(scene.sticker).width;
    const x = w - tw - w * 0.05 - pad, y = h - h * 0.075 - fs - pad;
    g.fillStyle = "#F26B1D"; g.fillRect(x - pad, y - pad, tw + pad * 2, fs * 1.2 + pad * 2);
    g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(scene.sticker, x, y + fs * 0.95);
    g.textAlign = "center";
  }
  if (disclaimer) { // small print, like the paid-actor line on real ads
    const fs = Math.max(10, Math.round(w * 0.02));
    g.font = `400 ${fs}px ${SANS}`;
    g.shadowColor = "rgba(0,0,0,.7)"; g.shadowOffsetX = g.shadowOffsetY = 1;
    g.fillStyle = "rgba(255,255,255,.9)";
    const lines = wrap(disclaimer, 80);
    lines.forEach((l, i) => g.fillText(l, w / 2, h - h * 0.02 - (lines.length - 1 - i) * fs * 1.25));
    g.shadowColor = "transparent";
  }
  return png(c);
}

// white tweet card with a transparent rounded hole where the video plays. Returns { blob, box }.
export async function tweetCard(w, h, { avatar, name, handle, header }) {
  const [c, g] = canvas(w, h);
  const m = Math.round(w * 0.037), av = Math.round(w * 0.104);
  const fs = Math.round(w * 0.045), lh = Math.round(fs * 1.3);
  g.font = `400 ${fs}px ${SANS}`;
  const lines = wrapPx(g, header, w - 2 * m);
  const ty = m + av + Math.round(w * 0.03);
  const my = ty + lines.length * lh + Math.round(w * 0.02);
  const box = [m, my, w - 2 * m, Math.floor((h - my - m) / 2) * 2];
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  if (avatar) {
    const img = await createImageBitmap(avatar);
    g.save(); g.beginPath(); g.arc(m + av / 2, m + av / 2, av / 2, 0, Math.PI * 2); g.clip();
    const s = Math.max(av / img.width, av / img.height);
    g.drawImage(img, m + av / 2 - (img.width * s) / 2, m + av / 2 - (img.height * s) / 2, img.width * s, img.height * s);
    g.restore();
  } else {
    g.fillStyle = "#CFD9DE"; g.beginPath(); g.arc(m + av / 2, m + av / 2, av / 2, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = "#0F1419"; g.font = `700 ${Math.round(w * 0.037)}px ${SANS}`;
  g.fillText(name || "", m + av + m / 2, m + av * 0.14 + w * 0.032);
  g.fillStyle = "#536471"; g.font = `400 ${Math.round(w * 0.032)}px ${SANS}`;
  g.fillText(handle || "", m + av + m / 2, m + av * 0.56 + w * 0.028);
  g.fillStyle = "#0F1419"; g.font = `400 ${fs}px ${SANS}`;
  lines.forEach((l, i) => g.fillText(l, m, ty + fs + i * lh));
  g.globalCompositeOperation = "destination-out"; // cut the hole
  rounded(g, box[0], box[1], box[2], box[3], Math.round(w * 0.026)); g.fill();
  return { blob: await png(c), box };
}

function wrapPx(g, text, max) {
  const out = [];
  let cur = "";
  for (const word of (text || "").split(/\s+/).filter(Boolean)) {
    const t = cur ? cur + " " + word : word;
    if (g.measureText(t).width > max && cur) { out.push(cur); cur = word; } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}

// offer panel down the right side: itemized prices crossed out, the deal, a button. Video on the left.
export async function receiptPanel(w, h, offer, slots, videoWidth = 0.48) {
  const o = offer || {};
  const vw = Math.floor((w * videoWidth) / 2) * 2, px = vw, pw = w - vw;
  const m = Math.round(pw * 0.07), fs = Math.round(w * 0.03), rh = Math.round(fs * 2.1);
  const [c, g] = canvas(w, h);
  const ink = "#1F2D3A", dim = "#6B7780";
  const ops = [];
  let y = 0;
  const text = (t, x, yy, size, color = ink, weight = 700, align = "left") => ops.push(() => {
    g.font = `${weight} ${size}px ${weight === 900 ? BLACK : SANS}`; g.fillStyle = color; g.textAlign = align; g.fillText(String(t), x, yy + size * 0.85);
  });
  const row = (name, price, strike = true, bold = false) => {
    const yy = y;
    ops.push(() => { g.fillStyle = "#fff"; g.fillRect(px + m, yy, pw - 2 * m, rh); g.strokeStyle = ink; g.lineWidth = 2; g.strokeRect(px + m + 1, yy + 1, pw - 2 * m - 2, rh - 2); });
    text(name, px + m + fs / 2, yy + (rh - fs) / 2, fs, ink, bold ? 700 : 400);
    text(price, px + pw - m - fs / 2, yy + (rh - fs) / 2, fs, strike ? dim : ink, bold ? 700 : 400, "right");
    if (strike) ops.push(() => { g.font = `400 ${fs}px ${SANS}`; const tw = g.measureText(price).width; g.fillStyle = dim; g.fillRect(px + pw - m - fs / 2 - tw, yy + rh / 2, tw, 2); });
  };
  text((o.brand || slots.PRODUCT || "").toUpperCase(), px + m, y, Math.round(fs * 1.9), "#1F3B4D", 900);
  y += Math.round(fs * 3.4);
  for (const [n, p] of o.items || []) { row(n, p); y += Math.round(rh * 1.3); }
  if ((o.free || []).length) {
    const yy = y + Math.round(rh * 0.2);
    ops.push(() => { g.fillStyle = "#1F3B4D"; g.fillRect(px + pw / 2 - fs * 2, yy, fs * 4, Math.round(fs * 1.6)); });
    text("FREE", px + pw / 2, yy + fs * 0.3, fs, "#fff", 700, "center");
    y = yy + Math.round(fs * 2.4);
    for (const [n, p] of o.free) { row(n, p); y += Math.round(rh * 1.3); }
  }
  y += Math.round(rh * 0.5);
  row("Subtotal", [o.total, o.was].filter(Boolean).join("  "), false, true); y += rh;
  row("Shipping", o.shipping || "", false, true); y += rh;
  y += Math.round(rh * 0.9);
  const bw = Math.round(pw * 0.62), bh = Math.round(rh * 1.05), by = y;
  ops.push(() => { g.fillStyle = hex(o.button_color, "#C8432B"); g.fillRect(px + (pw - bw) / 2, by, bw, bh); });
  text(o.button || "SHOP NOW", px + pw / 2, by + (bh - fs) / 2, fs, "#fff", 700, "center");
  const end = by + bh;
  g.fillStyle = hex(o.background, "#DCE3E6"); g.fillRect(px, 0, pw, h);
  g.translate(0, Math.max(0, (h - end) / 2)); // center the receipt vertically
  ops.forEach((f) => f());
  return { blob: await png(c), box: [0, 0, vw, h] };
}

export { fill };
