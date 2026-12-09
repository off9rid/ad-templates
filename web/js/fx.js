// Decoration only. Content is readable without any of it, and reduced motion turns it off.
export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

// run fn(progress 0..1) while el scrolls through the viewport, only while it's on screen
export function onScroll(el, fn) {
  let on = false, raf = 0;
  const tick = () => {
    raf = 0;
    const r = el.getBoundingClientRect();
    const span = r.height - innerHeight;
    fn(span > 0 ? clamp(-r.top / span) : clamp(1 - (r.top + r.height) / (innerHeight + r.height)), r);
  };
  const kick = () => { if (on && !raf) raf = requestAnimationFrame(tick); };
  new IntersectionObserver(([e]) => { on = e.isIntersecting; kick(); }).observe(el);
  addEventListener("scroll", kick, { passive: true });
  addEventListener("resize", kick);
  kick();
}

/* venom button: gooey drops that reach for the cursor */
export function venom(btn) {
  if (reduced || !finePointer) return;
  const goo = document.createElement("span");
  goo.className = "goo";
  goo.setAttribute("aria-hidden", "true");
  goo.innerHTML = '<i class="gb"></i><i class="gd"></i><i class="gd"></i><i class="gd"></i>';
  btn.append(goo);
  btn.classList.add("venom");
  const drops = [...goo.querySelectorAll(".gd")].map((el) => ({ el, x: 0, y: 0, s: 0 }));
  const PAD = 24;
  let target = null, raf = 0, w = 0, h = 0, t0 = 0;
  const place = () => { w = btn.offsetWidth; h = btn.offsetHeight; };
  const home = () => ({ x: PAD + w / 2, y: PAD + h / 2 });
  place();
  drops.forEach((d) => Object.assign(d, home()));
  function frame(now) {
    const c = home(), size = Math.max(14, Math.min(26, h * 0.5));
    let moving = false;
    drops.forEach((d, i) => {
      let tx = c.x, ty = c.y, ts = 0.2;
      if (target) {
        const mx = clamp(target.x, -20, w + 20) + PAD, my = clamp(target.y, -20, h + 20) + PAD;
        if (i === 0) { tx = mx; ty = my; ts = 1; }
        else if (i === 1) { tx = lerp(c.x, mx, 0.55); ty = lerp(c.y, my, 0.55); ts = 0.85; }
        else { tx = clamp(target.x, 12, w - 12) + PAD; ty = PAD + h + 4 + 7 * Math.sin((now - t0) / 260); ts = 0.7; }
      }
      const k = i === 0 ? 0.32 : i === 1 ? 0.2 : 0.12;
      d.x += (tx - d.x) * k; d.y += (ty - d.y) * k; d.s += (ts - d.s) * 0.18;
      if (Math.abs(tx - d.x) + Math.abs(ty - d.y) + Math.abs(ts - d.s) > 0.3) moving = true;
      d.el.style.width = d.el.style.height = size + "px";
      d.el.style.transform = `translate(${(d.x - size / 2).toFixed(1)}px, ${(d.y - size / 2).toFixed(1)}px) scale(${d.s.toFixed(3)})`;
    });
    raf = moving || target ? requestAnimationFrame(frame) : 0;
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  btn.addEventListener("pointerenter", () => { place(); t0 = performance.now(); });
  btn.addEventListener("pointermove", (e) => { const r = btn.getBoundingClientRect(); target = { x: e.clientX - r.left, y: e.clientY - r.top }; kick(); });
  btn.addEventListener("pointerleave", () => { target = null; kick(); });
  addEventListener("resize", () => { place(); kick(); });
  kick();
}

/* liquid distortion: a ripple that settles, on an SVG displacement filter */
let liquidRun = null;
export function liquid(el, strength = 50, ms = 900) {
  if (reduced || !el) return;
  const disp = document.getElementById("liquid-d"), turb = document.getElementById("liquid-t");
  if (!disp) return;
  if (liquidRun) { cancelAnimationFrame(liquidRun.raf); liquidRun.el.style.filter = ""; }
  el.style.filter = "url(#liquid)";
  const t0 = performance.now(), seed = Math.random() * 100, run = { el, raf: 0 };
  liquidRun = run;
  const step = (now) => {
    const k = clamp((now - t0) / ms);
    disp.setAttribute("scale", (strength * Math.pow(1 - k, 2) * Math.sin(Math.min(k * 9, Math.PI / 2))).toFixed(2));
    turb.setAttribute("seed", String(Math.round(seed + k * 6)));
    if (k < 1) run.raf = requestAnimationFrame(step);
    else { el.style.filter = ""; disp.setAttribute("scale", "0"); liquidRun = null; }
  };
  run.raf = requestAnimationFrame(step);
}

/* 3D parallax tilt */
export function tilt(el, max = 10) {
  if (reduced || !finePointer) return;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    el.classList.add("tilting");
    el.style.setProperty("--rx", (-py * max * 0.8).toFixed(2) + "deg");
    el.style.setProperty("--ry", (px * max).toFixed(2) + "deg");
  });
  el.addEventListener("pointerleave", () => { el.classList.remove("tilting"); el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); });
}

/* x-ray cursor: a lens that cuts through the finished frame to the raw still under it */
export function xray(box, underSrc) {
  const cv = box.querySelector("canvas"), label = box.querySelector(".xr-label"), g = cv.getContext("2d");
  const under = new Image();
  under.src = underSrc;
  const lens = { x: 0.5, y: 0.5, r: 0, R: 0.2, tx: 0.5, ty: 0.5, on: false };
  let raf = 0, visible = false, idleT = performance.now();
  const size = () => { const d = Math.min(2, devicePixelRatio || 1); cv.width = box.clientWidth * d; cv.height = box.clientHeight * d; };
  function draw(now) {
    raf = 0;
    if (!visible) return;
    if (!lens.on) { // wander slowly so it explains itself before anyone touches it
      const t = (now - idleT) / 1000;
      lens.tx = 0.5 + Math.cos(t * 0.6) * 0.22; lens.ty = 0.48 + Math.sin(t * 0.9) * 0.16;
    }
    lens.x += (lens.tx - lens.x) * 0.18; lens.y += (lens.ty - lens.y) * 0.18;
    lens.r += ((reduced ? 0 : lens.R) - lens.r) * 0.12;
    const W = cv.width, H = cv.height, R = lens.r * Math.min(W, H);
    g.clearRect(0, 0, W, H);
    if (R > 1 && under.complete) {
      g.save(); g.beginPath(); g.arc(lens.x * W, lens.y * H, R, 0, Math.PI * 2); g.clip();
      g.drawImage(under, 0, 0, W, H); g.restore();
      g.lineWidth = 2 * (W / box.clientWidth); g.strokeStyle = "#f2ede4"; g.beginPath(); g.arc(lens.x * W, lens.y * H, R, 0, Math.PI * 2); g.stroke();
    }
    label.style.left = lens.x * 100 + "%";
    label.style.top = `calc(${lens.y * 100}% + ${R / (W / box.clientWidth) + 8}px)`;
    raf = requestAnimationFrame(draw);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const move = (e) => { const r = box.getBoundingClientRect(); lens.tx = (e.clientX - r.left) / r.width; lens.ty = (e.clientY - r.top) / r.height; lens.on = true; box.classList.add("on"); };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerdown", move);
  box.addEventListener("pointerleave", () => { lens.on = false; idleT = performance.now() - 2000; });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { size(); box.classList.add("on"); kick(); } }).observe(box);
  addEventListener("resize", size);
}

/* dither explosion: a glyph made of ordered-dither pixels that assembles as you arrive and blasts on hover */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
export function dither(host, numEl, canvas) {
  if (reduced) return;
  const g = canvas.getContext("2d");
  let pts = [], W = 0, H = 0, dpr = 1, ox = 0, oy = 0, k = 1, blast = 0;
  function rebuild() {
    const hr = canvas.getBoundingClientRect(), nr = numEl.getBoundingClientRect();
    W = hr.width; H = hr.height; dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ox = nr.left - hr.left; oy = nr.top - hr.top;
    const off = document.createElement("canvas"); off.width = Math.ceil(nr.width); off.height = Math.ceil(nr.height);
    const o = off.getContext("2d", { willReadFrequently: true });
    const cs = getComputedStyle(numEl);
    o.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; o.textBaseline = "top"; o.fillStyle = "#fff";
    o.fillText(numEl.textContent, 0, (nr.height - parseFloat(cs.fontSize)) / 2);
    const data = o.getImageData(0, 0, off.width, off.height).data;
    pts = [];
    const step = 4;
    for (let y = 0; y < off.height; y += step) for (let x = 0; x < off.width; x += step) {
      const a = data[(y * off.width + x) * 4 + 3] / 255;
      const tone = a * (0.55 + 0.45 * (1 - y / off.height));
      if (tone < BAYER[((y / step) % 4) * 4 + ((x / step) % 4)]) continue;
      const ang = Math.random() * Math.PI * 2, sp = 0.3 + Math.random();
      const roll = Math.random();
      pts.push({ x, y, dx: Math.cos(ang) * sp, dy: Math.sin(ang) * sp - 0.3, c: roll < 0.12 ? "#ff5b24" : roll < 0.2 ? "#5b8cff" : "#f2ede4" });
    }
    host.classList.add("dithered");
  }
  function draw() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const e = Math.max(k, blast) ** 2, D = Math.max(W, H) * 0.6;
    for (const p of pts) {
      g.globalAlpha = 1 - e * 0.85;
      g.fillStyle = p.c;
      g.fillRect(ox + p.x + p.dx * e * D, oy + p.y + p.dy * e * D, 3, 3);
    }
  }
  let raf = 0;
  const loop = () => { raf = 0; blast *= 0.94; draw(); if (blast > 0.002) raf = requestAnimationFrame(loop); };
  document.fonts.ready.then(() => { rebuild(); onScroll(host, (p, r) => { k = clamp(1 - (innerHeight - r.top) / (innerHeight * 0.7)); draw(); }); });
  host.addEventListener("pointerenter", () => { blast = 1; if (!raf) raf = requestAnimationFrame(loop); });
  addEventListener("resize", () => { rebuild(); draw(); });
}
