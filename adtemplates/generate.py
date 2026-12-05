"""Make a new ad from a template and your product.

    python -m adtemplates.generate templates/drsquatch.json examples/bottle/brief.json

brief.json:
  {
    "product_image": "bottle.png",          # path relative to the brief
    "slots": {"PRODUCT": "Hydra Bottle", "BENEFIT": "...", "PAIN": "...", "OFFER": "..."},
    "look": "navy insulated water bottle",  # how the product looks, used in image prompts
    "voice_name": "cv-0006"                 # optional, overrides the template
  }

For each scene it:
  1. makes a first frame with your product in it (Magic Hour image editor),
     using the original ad's frame as a framing reference
  2. records the voiceover line (Magic Hour voice generator)
  3. animates the frame (Magic Hour image-to-video)
then adds music, stitches everything with ffmpeg and burns in the on-screen text.

Results go to out/<template>-<product>/. Finished pieces are reused if you
run it again, so a failed scene never costs credits twice. If you change a line,
a prompt or the product photo, only the pieces made from it are remade (the old
ones move to _old/). made_from.json records what each piece was made from.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import math
import pathlib
import re
import subprocess
import sys
import textwrap

from . import mh

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT = "/System/Library/Fonts/Supplemental/Arial Black.ttf"
FONT_BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
FONT_PLAIN = "/System/Library/Fonts/Supplemental/Arial.ttf"
SIZE = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080), "4:5": (1080, 1350)}
TEXT_Y = {"top": 0.24, "center": 0.5, "bottom": 0.74}


def fill(text, slots):
    for _ in range(2):  # twice, so a default like "{OFFER}" can point at another slot
        text = re.sub(r"\{([A-Z_]+)\}", lambda m: slots.get(m.group(1), m.group(0)), text or "")
    return text


def digest(*parts):
    """Short fingerprint of what a piece was made from. Paths count by their bytes."""
    h = hashlib.sha1()
    for part in parts:
        if isinstance(part, pathlib.Path):
            h.update(part.read_bytes() if part.exists() else b"missing")
        else:
            h.update(json.dumps(part, sort_keys=True, default=str).encode())
    return h.hexdigest()[:12]


def wrap(text, width, balance=False):
    lines = textwrap.wrap(text, width)
    if balance and len(lines) > 1:
        # same number of lines, but break after a sentence or comma when possible, then keep the
        # lines even, so a caption never ends on one lonely word
        n = len(lines)
        options = [textwrap.wrap(text, w) for w in range(8, width + 1)]
        options = [o for o in options if len(o) == n]
        lines = max(options, key=lambda o: (" " in o[-1], sum(l[-1] in ".,!?:" for l in o[:-1]),
                                            -(max(map(len, o)) - min(map(len, o)))))
    return "\n".join(lines)


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def length(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def speech_end(path):
    """Time the last sound ends in a clip (start of the final silence)."""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "silencedetect=n=-35dB:d=0.3",
                          "-f", "null", "-"], capture_output=True, text=True).stderr
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", err)]
    total = length(path)
    if starts and (len(ends) < len(starts)):  # clip ends in silence
        return starts[-1]
    return total


def speech_start(path):
    """Time the first real sound starts in a clip, skipping clicks shorter than 0.15 s."""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "silencedetect=n=-35dB:d=0.3",
                          "-f", "null", "-"], capture_output=True, text=True).stderr
    starts = [max(0.0, float(x)) for x in re.findall(r"silence_start: (-?[\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", err)]
    sound = [(0.0, starts[0])] if starts and starts[0] > 0 else []  # stretches of sound between silences
    sound += [(e, starts[i + 1] if i + 1 < len(starts) else length(path)) for i, e in enumerate(ends)]
    for a, b in sound:
        if b - a >= 0.15:
            return max(0.0, a - 0.12)
    return 0.0


def loudness_fix(path, target=-14.0):
    """Measure the ad's loudness, then raise it to -14 LUFS (what Reels/TikTok expect) with a limiter."""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "ebur128", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    measured = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", err)[-1])
    # the limiter eats some of the gain on peaky voiceovers, so push a little more each round
    src, gain = path, target - measured
    for _ in range(4):
        tmp = path.with_name("loud_" + path.name)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-af",
                        f"volume={gain:.2f}dB,alimiter=limit=0.79:attack=3:release=60:level=false",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", str(tmp)], check=True)
        err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(tmp), "-af", "ebur128", "-f", "null", "-"],
                             capture_output=True, text=True).stderr
        got = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", err)[-1])
        if abs(got - target) <= 0.5:
            break
        gain += target - got
    tmp.replace(path)


def keyframe_prompt(scene, aspect):
    p = scene["keyframe"].rstrip(". ") + "."
    if scene.get("uses_product", True):
        p += (" The product must look exactly like the product in the first image: same shape, colors, "
              "label and logo. Do not invent a different product.")
    if scene.get("_cast"):
        p += (f" The person must be exactly the same person as in the {scene['_cast']} image: same face, hair, "
              "skin and build, same outfit unless the scene says otherwise.")
    if scene.get("_ref"):
        p += (" Use the last image only as a guide for camera angle, framing and lighting. Do not copy "
              "its people, brand, logos or text.")
    shape = {"1:1": "square", "16:9": "horizontal"}.get(aspect, "vertical")
    return p + f" Photorealistic {shape} ad frame, {aspect}. No captions, no added text."


class Run:
    def __init__(self, template, brief, args):
        self.t, self.args = template, args
        self.slots = {**template.get("defaults", {}), **brief["slots"]}
        self.brief = brief
        self.product = (pathlib.Path(args.brief).parent / brief["product_image"]).resolve()
        self.voice = brief.get("voice_name") or template["voice"].get("voice_name", "cv-0006")
        self.aspect = template.get("aspect", "9:16")
        # the shape the AI makes; differs from the final ad when the video sits inside a tweet card
        self.media_aspect = template.get("media_aspect", self.aspect)
        self.out = ROOT / "out" / f"{template['name']}-{slug(self.slots.get('PRODUCT', 'product'))}"
        self.out.mkdir(parents=True, exist_ok=True)
        made = self.out / "made_from.json"
        self.made = json.loads(made.read_text()) if made.exists() else {}
        self.credits = {}
        self.hook = args.hook
        hooks = template.get("hooks", [])
        if self.hook and not 1 <= self.hook <= len(hooks):
            raise SystemExit(f"template has {len(hooks)} hook variants, asked for #{self.hook}")
        self.tag = f"_h{self.hook}" if self.hook else ""
        self.scenes = []
        for s in template["scenes"]:
            s = dict(s)
            if self.hook and s["id"] == template["scenes"][0]["id"]:
                s.update(hooks[self.hook - 1])  # swap only the opening scene
                s["_tag"] = self.tag
            # image/video prompts describe the product instead of naming it, so the
            # model doesn't paint the name on as a fake logo
            look = {**self.slots, "PRODUCT": brief.get("look", "the product")}
            s["keyframe"] = fill(s["keyframe_prompt"], look)
            s["motion"] = fill(s["motion_prompt"], look)
            s["text"] = fill(s.get("on_screen_text", ""), self.slots)
            s["line"] = fill(s.get("vo", ""), self.slots)
            s["sticker"] = fill(s.get("sticker", ""), self.slots)
            ref = ROOT / s["ref_frame"] if s.get("ref_frame") else None
            # only use the original frame as a guide when the template allows it: frames that
            # show the original product can leak its logo into the new one
            s["_ref"] = ref if (ref and ref.exists() and s.get("use_ref", True) and not args.no_ref) else None
            self.scenes.append(s)

    def log(self, msg):
        print(msg, flush=True)

    def cost(self, key, c):
        self.credits[key] = c

    def fresh(self, out, *inputs):
        """True if out exists and was made from these same inputs. If it was made from different
        ones (a line, prompt, frame or the product photo changed), move it to _old/ so it's remade.
        Pieces from before this check existed have no record and are kept."""
        key = digest(*inputs)
        was = self.made.get(out.name)
        self.made[out.name] = key
        if out.exists() and was and was != key:
            old = self.out / "_old"
            old.mkdir(exist_ok=True)
            out.rename(old / f"{out.stem}.{was}{out.suffix}")
            self.log(f"  {out.name}: made from something that changed, remaking")
        return out.exists()

    def save_made(self):
        (self.out / "made_from.json").write_text(json.dumps(self.made, indent=1, sort_keys=True))

    # ---- steps -------------------------------------------------------------
    def keyframe(self, s, product_fp):
        out = self.out / f"{s['id']:02d}_frame{s.get('_tag', '')}.png"
        product = s.get("uses_product", True)
        cast = self.out / f"{s['same_person_as']:02d}_frame.png" if s.get("same_person_as") else None
        if cast:  # keep one creator across the whole ad
            s["_cast"] = "second" if product else "first"
        if self.fresh(out, keyframe_prompt(s, self.media_aspect), self.args.image_model, self.media_aspect,
                      self.product if product else None, cast, s["_ref"]):
            return out
        images = [product_fp] if product else []
        if cast:
            images.append(mh.upload(cast))
        if s["_ref"]:
            images.append(mh.upload(s["_ref"]))
        if not images:  # nothing to edit from, generate from text
            body = {"name": f"{self.out.name} s{s['id']} frame", "image_count": 1,
                    "aspect_ratio": self.media_aspect, "style": {"prompt": keyframe_prompt(s, self.media_aspect)}}
            _, c = mh.run("image", "/ai-image-generator", body, out)
        else:
            body = {"name": f"{self.out.name} s{s['id']} frame", "model": self.args.image_model,
                    "aspect_ratio": self.media_aspect, "resolution": "1k",
                    "style": {"prompt": keyframe_prompt(s, self.media_aspect)},
                    "assets": {"image_file_paths": images}}
            _, c = mh.run("image", "/ai-image-editor", body, out)
        self.cost(f"s{s['id']} frame", c)
        self.log(f"  scene {s['id']}: frame done")
        return out

    def voiceover(self, s):
        photo = self.t.get("talking_engine") == "talking-photo"
        if (s.get("type") == "talking" and not photo) or not s["line"].strip():  # ugc-ad talks inside the clip
            return None
        out = self.out / f"{s['id']:02d}_vo{s.get('_tag', '')}.mp3"
        if not self.fresh(out, s["line"], self.voice):
            body = {"name": f"{self.out.name} s{s['id']} vo",
                    "style": {"prompt": s["line"], "voice_name": self.voice}}
            _, c = mh.run("audio", "/ai-voice-generator", body, out)
            self.cost(f"s{s['id']} vo", c)
            self.log(f"  scene {s['id']}: voiceover done")
        return out

    def clip(self, s, frame):
        out = self.out / f"{s['id']:02d}_clip{s.get('_tag', '')}.mp4"
        if s.get("type") == "talking" and self.t.get("talking_engine") == "talking-photo":
            # same voice as the rest of the ad: animate the still to speak the recorded line
            vo = self.out / f"{s['id']:02d}_vo{s.get('_tag', '')}.mp3"
            if self.fresh(out, "talking-photo", frame, vo, s["motion"]):
                return out
            body = {"name": f"{self.out.name} s{s['id']} talk", "start_seconds": 0, "end_seconds": round(length(vo), 2),
                    "resolution": "720p", "assets": {"image_file_path": mh.upload(frame), "audio_file_path": mh.upload(vo)},
                    "style": {"generation_mode": "realistic",
                              "prompt": s["motion"] or "speaking naturally and warmly to the camera, small hand gestures"}}
            _, c = mh.run("video", "/ai-talking-photo", body, out)
            self.cost(f"s{s['id']} talking", c)
            self.log(f"  scene {s['id']}: talking clip done")
            return out
        if s.get("type") == "talking":
            # a person on camera saying the line, lips synced (Magic Hour AI UGC ad)
            secs = min(max(math.ceil(s["final"]), 3), 15)
            if self.fresh(out, "ugc-ad", frame, s["line"], self.args.resolution):
                return out
            body = {"model": "kling-3.0",
                    "resolution": self.args.resolution, "end_seconds": secs, "script": s["line"],
                    "assets": {"image_file_path": mh.upload(frame)}}
            _, c = mh.run("video", "/ai-ugc-ad", body, out)
            self.cost(f"s{s['id']} talking", c)
            self.log(f"  scene {s['id']}: talking clip done")
            return out
        lo, hi = MODEL_SECONDS.get(self.args.video_model, (3, 15))
        secs = min(max(math.ceil(s["final"]), lo), hi)
        if self.fresh(out, frame, s["motion"], self.args.video_model, self.args.resolution, secs):
            return out
        body = {"name": f"{self.out.name} s{s['id']} clip", "model": self.args.video_model,
                "resolution": self.args.resolution, "end_seconds": secs, "audio": False,
                "style": {"prompt": s["motion"]}, "assets": {"image_file_path": mh.upload(frame)}}
        _, c = mh.run("video", "/image-to-video", body, out)
        self.cost(f"s{s['id']} clip", c)
        self.log(f"  scene {s['id']}: clip done")
        return out

    def music(self, total):
        prompt = self.t.get("music", {}).get("prompt")
        if not prompt:
            return None
        out = self.out / "music.mp3"
        if self.fresh(out, prompt) and length(out) < total:  # the ad got longer than the track
            (self.out / "_old").mkdir(exist_ok=True)
            out.rename(self.out / "_old" / "music.short.mp3")
        if not out.exists():
            body = {"name": f"{self.out.name} music", "duration": max(15, math.ceil(total) + 4),
                    "style": {"prompt": prompt, "instrumental": True}}
            _, c = mh.run("audio", "/ai-music-generator", body, out)
            self.cost("music", c)
            self.log("  music done")
        return out

    # ---- tweet card --------------------------------------------------------
    def avatar(self, first_frame):
        """Profile picture for the tweet card: the brief's own, or a headshot of the hook's person."""
        tw = self.t.get("tweet", {})
        if self.brief.get("avatar"):
            return (pathlib.Path(self.args.brief).parent / self.brief["avatar"]).resolve()
        out = self.out / "avatar.png"
        if not self.fresh(out, first_frame, tw.get("avatar_prompt", "")):
            body = {"name": f"{self.out.name} avatar", "model": self.args.image_model, "aspect_ratio": "1:1",
                    "resolution": "1k", "assets": {"image_file_paths": [mh.upload(first_frame)]},
                    "style": {"prompt": tw.get("avatar_prompt", "Tight square profile-picture headshot of the same "
                              "person from this image, friendly smile, simple background, casual phone photo. "
                              "No text.")}}
            _, c = mh.run("image", "/ai-image-editor", body, out)
            self.cost("avatar", c)
        return out

    def card(self, w, h, avatar):
        """White tweet card: avatar, name, handle, the tweet text, and a slot below it for the video.
        Returns the card image, a mask that rounds the video's corners, and where the video goes."""
        tw = {**self.t.get("tweet", {}), **self.brief.get("tweet", {})}
        m = int(w * 0.037)  # outer margin
        av = int(w * 0.104)
        lines = textwrap.wrap(fill(self.t.get("header", ""), self.slots), 38)
        fs, lh = int(w * 0.045), int(w * 0.045 * 1.3)
        ty = m + av + int(w * 0.03)
        my = ty + len(lines) * lh + int(w * 0.02)
        box = (m, my, w - 2 * m, (h - my - m) // 2 * 2)
        tf = self.out / "header.txt"
        tf.write_text("\n".join(lines))
        name = (tw.get("name") or "").replace("'", "’").replace(":", "\\:")
        handle = (tw.get("handle") or "").replace(":", "\\:")
        card = self.out / "card.png"
        r = av // 2
        fc = (f"[1:v]scale={av}:{av}:force_original_aspect_ratio=increase,crop={av}:{av},format=rgba,"
              f"geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(hypot(X-{r},Y-{r}),{r})'[av];"
              f"[0:v][av]overlay={m}:{m},"
              f"drawtext=fontfile='{FONT_BOLD}':text='{name}':fontsize={int(w * 0.037)}:fontcolor=0x0F1419:"
              f"x={m + av + m // 2}:y={m + int(av * 0.14)},"
              f"drawtext=fontfile='{FONT_PLAIN}':text='{handle}':fontsize={int(w * 0.032)}:fontcolor=0x536471:"
              f"x={m + av + m // 2}:y={m + int(av * 0.56)},"
              f"drawtext=fontfile='{FONT_PLAIN}':textfile='{tf}':fontsize={fs}:fontcolor=0x0F1419:"
              f"line_spacing={lh - fs}:x={m}:y={ty}")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=white:s={w}x{h}", "-i", str(avatar),
                        "-filter_complex", fc, "-frames:v", "1", str(card)], check=True)
        mask = self.out / "corners.png"
        R = int(w * 0.026)
        a = (f"255*gt(hypot(max(0,max({R}-X,X-(W-1-{R}))),max(0,max({R}-Y,Y-(H-1-{R})))),{R})")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=white:s={box[2]}x{box[3]}",
                        "-vf", f"format=rgba,geq=r=255:g=255:b=255:a='{a}'", "-frames:v", "1", str(mask)], check=True)
        return card, mask, box

    def receipt(self, w, h):
        """Offer panel down the right side: itemized prices crossed out, the deal total, a button.
        The video plays on the left. Returns the panel image and the video's box."""
        o = self.brief.get("offer", {})
        vw = int(w * self.t.get("video_width", 0.48)) // 2 * 2
        px, pw = vw, w - vw
        m = int(pw * 0.07)
        fs = int(w * 0.03)
        rh = int(fs * 2.1)
        def build(y0):
            draw, y = [], y0
            def text(t, x, yy, size, color="0x1F2D3A", font=FONT_BOLD):
                t = str(t).replace("\\", "").replace("'", "’").replace(":", "\\:").replace("%", "\\%")
                draw.append(f"drawtext=fontfile='{font}':text='{t}':fontsize={size}:fontcolor={color}:x={x}:y={yy}")
            def row(name, price, strike=True):
                draw.append(f"drawbox=x={px + m}:y={y}:w={pw - 2 * m}:h={rh}:color=white:t=fill,"
                            f"drawbox=x={px + m}:y={y}:w={pw - 2 * m}:h={rh}:color=0x1F2D3A:t=2")
                text(name, px + m + fs // 2, y + (rh - fs) // 2, fs, font=FONT_PLAIN)
                pxr = px + pw - m - fs // 2 - int(len(price) * fs * 0.56)
                text(price, pxr, y + (rh - fs) // 2, fs, "0x6B7780", FONT_PLAIN)
                if strike:
                    draw.append(f"drawbox=x={pxr}:y={y + rh // 2}:w={int(len(price) * fs * 0.56)}:h=2:color=0x6B7780:t=fill")
            text(o.get("brand", self.slots.get("PRODUCT", "")).upper(), px + m, y, int(fs * 1.9), "0x1F3B4D", FONT)
            y += int(fs * 3.4)
            for name, price in o.get("items", []):
                row(name, price); y += int(rh * 1.3)
            if o.get("free"):
                y += int(rh * 0.2)
                draw.append(f"drawbox=x={px + pw // 2 - fs * 2}:y={y}:w={fs * 4}:h={int(fs * 1.6)}:color=0x1F3B4D:t=fill")
                text("FREE", px + pw // 2 - int(fs * 1.25), y + int(fs * 0.3), fs, "white")
                y += int(fs * 2.4)
                for name, price in o["free"]:
                    row(name, price); y += int(rh * 1.3)
            y += int(rh * 0.5)
            for label, val, was in [("Subtotal", o.get("total", ""), o.get("was", "")),
                                    ("Shipping", o.get("shipping", ""), "")]:
                draw.append(f"drawbox=x={px + m}:y={y}:w={pw - 2 * m}:h={rh}:color=white:t=fill,"
                            f"drawbox=x={px + m}:y={y}:w={pw - 2 * m}:h={rh}:color=0x1F2D3A:t=2")
                text(label, px + m + fs // 2, y + (rh - fs) // 2, fs)
                val_s = f"{val}  {was}".strip()
                vx = px + pw - m - fs // 2 - int(len(val_s) * fs * 0.64)
                text(val, vx, y + (rh - fs) // 2, fs)
                if was:
                    wx = vx + int((len(val) + 2) * fs * 0.64)
                    text(was, wx, y + (rh - fs) // 2, fs, "0x6B7780", FONT_PLAIN)
                    draw.append(f"drawbox=x={wx}:y={y + rh // 2}:w={int(len(was) * fs * 0.56)}:h=2:color=0x6B7780:t=fill")
                y += rh
            y += int(rh * 0.9)
            bw, bh = int(pw * 0.62), int(rh * 1.05)
            draw.append(f"drawbox=x={px + (pw - bw) // 2}:y={y}:w={bw}:h={bh}:color={o.get('button_color', '0xC8432B')}:t=fill")
            btn = o.get("button", "SHOP NOW")
            text(btn, px + (pw - int(len(btn) * fs * 0.62)) // 2, y + (bh - fs) // 2, fs, "white")
            return draw, y + bh
        _, end = build(0)
        draw, _ = build(max(0, (h - end) // 2))  # center the receipt vertically
        panel = self.out / "panel.png"
        vf = f"drawbox=x={px}:y=0:w={pw}:h={h}:color={o.get('background', '0xDCE3E6')}:t=fill," + ",".join(draw)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=black:s={w}x{h}", "-vf", vf,
                        "-frames:v", "1", str(panel)], check=True)
        return panel, (0, 0, vw, h)

    def overlays(self, s, w, h):
        """Captions, sticker and disclaimer, drawn onto a w x h picture."""
        vf = []
        if s["text"]:
            tf = self.out / f"{s['id']:02d}_text.txt"
            cap = {**self.t["captions"], **self.brief.get("captions", {})}
            boxed = cap.get("style") in ("box", "highlight")
            txt = s["text"].upper() if cap.get("uppercase", True) else s["text"]
            base = max(w, h * 0.6)  # narrow video columns still get readable text
            fs = int(base * (0.075 if not boxed else 0.05 if cap.get("style") == "highlight" else 0.048))
            tf.write_text(wrap(txt, max(12, int(w * 0.86 / (fs * 0.56))), balance=True))
            y = TEXT_Y.get(cap.get("position", "center"), 0.42)
            if cap.get("style") == "highlight":  # brand-colored bold text on a white box
                vf.append(f"drawtext=fontfile='{FONT_BOLD}':textfile='{tf}':fontsize={fs}:"
                          f"fontcolor={cap.get('color', '0x8B1A4A')}:box=1:boxcolor=white@0.95:"
                          f"boxborderw={fs // 3}:line_spacing={fs // 3}:"
                          f"text_align=center:x=(w-text_w)/2:y=h*{y}-text_h/2")
            elif boxed:  # small white text on a dark see-through box
                vf.append(f"drawtext=fontfile='{FONT_BOLD}':textfile='{tf}':fontsize={fs}:fontcolor=white:"
                          f"box=1:boxcolor=black@0.55:boxborderw={fs // 2}:line_spacing={fs // 4}:"
                          f"text_align=center:x=(w-text_w)/2:y=h*{y}-text_h/2")
            else:  # big bold outlined text
                vf.append(f"drawtext=fontfile='{FONT}':textfile='{tf}':fontsize={fs}:fontcolor=white:"
                          f"borderw={max(4, fs // 10)}:bordercolor=black:line_spacing={fs // 5}:"
                          f"text_align=center:x=(w-text_w)/2:y=h*{y}-text_h/2")
        if s.get("sticker"):  # little orange call-to-action tag in the corner
            sf = self.out / f"{s['id']:02d}_sticker.txt"
            sf.write_text(s["sticker"])
            fs = int(w * 0.036)
            vf.append(f"drawtext=fontfile='{FONT_BOLD}':textfile='{sf}':fontsize={fs}:fontcolor=white:"
                      f"box=1:boxcolor=0xF26B1D:boxborderw={fs // 2}:x=w-text_w-{int(w * 0.05)}:"
                      f"y=h-text_h-{int(h * 0.075)}")
        disc = fill(self.brief.get("disclaimer") or self.t.get("disclaimer", ""), self.slots)
        if disc:  # small print, like the paid-actor line on real ads
            df = self.out / "disclaimer.txt"
            df.write_text(wrap(disc, 80))
            fs = int(w * 0.02)
            vf.append(f"drawtext=fontfile='{FONT_PLAIN}':textfile='{df}':fontsize={fs}:fontcolor=white@0.9:shadowcolor=black@0.7:shadowx=1:shadowy=1:"
                      f"text_align=center:x=(w-text_w)/2:y=h-text_h-{int(h * 0.02)}")
        return vf

    # ---- assembly ----------------------------------------------------------
    def render_scene(self, s, clip):
        if self.t.get("layout") == "receipt":
            return self.render_panel_scene(s, clip)
        if self.t.get("layout") == "tweet":
            return self.render_tweet_scene(s, clip)
        return self.render_plain_scene(s, clip)

    def render_tweet_scene(self, s, clip):
        w, h = SIZE.get(self.aspect, (1080, 1920))
        card, mask, (x, y, bw, bh) = self._card
        out = self.out / f"{s['id']:02d}_final{s.get('_tag', '')}.mp4"
        media = ",".join([f"scale={bw}:{bh}:force_original_aspect_ratio=increase", f"crop={bw}:{bh}", "fps=30",
                          "setsar=1", *self.overlays(s, bw, bh)])
        fc = (f"[1:v]{media}[m];[m][2:v]overlay=0:0[mm];[0:v][mm]overlay={x}:{y}:shortest=1,"
              f"fps=30,format=yuv420p[v]")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-i", str(card), "-ss", f"{s.get('_ss', 0):.3f}", "-i", str(clip),
                        "-loop", "1", "-i", str(mask), "-filter_complex", fc, "-map", "[v]",
                        "-t", f"{s['final']:.3f}", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
                        "-pix_fmt", "yuv420p", str(out)], check=True)
        return out

    def render_panel_scene(self, s, clip):
        panel, (x, y, bw, bh) = self._panel
        out = self.out / f"{s['id']:02d}_final{s.get('_tag', '')}.mp4"
        media = ",".join([f"scale={bw}:{bh}:force_original_aspect_ratio=increase", f"crop={bw}:{bh}", "fps=30",
                          "setsar=1", *self.overlays(s, bw, bh)])
        fc = f"[1:v]{media}[m];[0:v][m]overlay={x}:{y}:shortest=1,fps=30,format=yuv420p[v]"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-i", str(panel), "-ss", f"{s.get('_ss', 0):.3f}",
                        "-i", str(clip), "-filter_complex", fc, "-map", "[v]", "-t", f"{s['final']:.3f}", "-an",
                        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", str(out)], check=True)
        return out

    def render_plain_scene(self, s, clip):
        w, h = SIZE.get(self.aspect, (1080, 1920))
        out = self.out / f"{s['id']:02d}_final{s.get('_tag', '')}.mp4"
        vf = [f"scale={w}:{h}:force_original_aspect_ratio=increase", f"crop={w}:{h}", "fps=30", "setsar=1"]
        header = fill(self.t.get("header", ""), self.slots)
        if header:  # tweet-style text bar across the top, stays on the whole ad
            hf = self.out / "header.txt"
            hf.write_text("\n".join(textwrap.wrap(header, 34)))
            hs = int(w * 0.042)
            vf.append(f"drawbox=x=0:y=0:w=iw:h=ih*0.15:color=white:t=fill,"
                      f"drawtext=fontfile='{FONT_PLAIN}':textfile='{hf}':fontsize={hs}:fontcolor=black:"
                      f"line_spacing={hs // 4}:x=w*0.06:y=h*0.075-text_h/2")
        vf += self.overlays(s, w, h)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{s.get('_ss', 0):.3f}", "-i", str(clip),
                        "-t", f"{s['final']:.3f}",
                        "-vf", ",".join(vf), "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
                        "-pix_fmt", "yuv420p", str(out)], check=True)
        return out

    def assemble(self, parts, vos, music, total):
        lst = self.out / f"concat{self.tag}.txt"
        lst.write_text("".join(f"file '{p}'\n" for p in parts))
        video = self.out / f"video_only{self.tag}.mp4"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-c", "copy", str(video)], check=True)
        inputs, filters, mix = ["-i", str(video)], [], []
        t = 0.0
        for s, vo in zip(self.scenes, vos):
            if vo:
                inputs += ["-i", str(vo)]
                i = len(inputs) // 2 - 1
                ms = int(t * 1000) + (0 if s.get("type") == "talking" else 80)  # lips are synced from 0
                filters.append(f"[{i}:a]adelay={ms}|{ms},volume=1.0[v{i}]")
                mix.append(f"[v{i}]")
            t += s["final"]
        if music:
            inputs += ["-i", str(music)]
            i = len(inputs) // 2 - 1
            vol = self.t.get("music", {}).get("volume", 0.18)
            filters.append(f"[{i}:a]volume={vol},afade=t=out:st={max(0, total - 1.2):.2f}:d=1.2[m]")
            mix.append("[m]")
        final = self.out / f"final{self.tag}.mp4"
        if not mix:
            video.rename(final)
            return final
        filters.append(f"{''.join(mix)}amix=inputs={len(mix)}:normalize=0,"
                       f"atrim=0:{total:.3f}[a]")
        subprocess.run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", ";".join(filters),
                        "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                        "-shortest", str(final)], check=True)
        loudness_fix(final)
        return final

    # ---- main flow ---------------------------------------------------------
    def write_brief(self):
        """A plain creative brief, so an editor or another tool can shoot it without this code."""
        t = self.t
        lines = [f"# {t['name']} for {self.slots.get('PRODUCT', '')}", "",
                 f"Formula: {t.get('formula', '')}", f"Why it works: {t.get('why_it_works', '')}", ""]
        for s in self.scenes:
            lines += [f"## Scene {s['id']} ({s.get('role', '')}, {s['duration']}s)",
                      f"- Shot: {s.get('shot', '')}, camera: {s.get('camera', '')}",
                      f"- Show: {s['keyframe']}", f"- Text on screen: {s['text']}", f"- Voiceover: {s['line']}", ""]
        (self.out / f"brief{self.tag}.md").write_text("\n".join(lines))

    def go(self):
        try:
            self._go()
        finally:
            if not self.args.dry_run:
                self.save_made()

    def _go(self):
        self.write_brief()
        if self.args.dry_run:
            for s in self.scenes:
                print(f"\nscene {s['id']} [{s.get('role', '')}] {s['duration']}s"
                      f"\n  frame : {keyframe_prompt(s, self.media_aspect)}\n  motion: {s['motion']}"
                      f"\n  text  : {s['text']}\n  vo    : {s['line']}")
            return
        self.log(f"Making {len(self.scenes)} scenes -> {self.out}")
        product_fp = mh.upload(self.product)
        with cf.ThreadPoolExecutor(8) as ex:
            # scenes that reuse another scene's person wait for that frame first
            first = [sc for sc in self.scenes if not sc.get("same_person_as")]
            done = dict(zip([sc["id"] for sc in first], ex.map(lambda sc: self.keyframe(sc, product_fp), first)))
            rest = [sc for sc in self.scenes if sc.get("same_person_as")]
            done.update(zip([sc["id"] for sc in rest], ex.map(lambda sc: self.keyframe(sc, product_fp), rest)))
            frames = [done[sc["id"]] for sc in self.scenes]
            vos = list(ex.map(self.voiceover, self.scenes))
        if self.t.get("layout") == "tweet":
            w, h = SIZE.get(self.aspect, (1080, 1920))
            self._card = self.card(w, h, self.avatar(frames[0]))
        if self.t.get("layout") == "receipt":
            w, h = SIZE.get(self.aspect, (1080, 1920))
            self._panel = self.receipt(w, h)
        if self.args.frames_only:
            self.log(f"Frames and voiceovers are in {self.out}. Delete any frame you don't like and run again.")
            return
        # a scene stretches if its new voiceover line runs longer than the original shot
        photo = self.t.get("talking_engine") == "talking-photo"
        for s, vo in zip(self.scenes, vos):
            if s.get("type") == "talking" and not photo:  # rough speaking time, ~2.6 words a second
                s["final"] = max(s["duration"], len(s["line"].split()) / 2.6 + 0.6)
            else:
                s["final"] = max(s["duration"], length(vo) + 0.25) if vo else s["duration"]
        total = sum(s["final"] for s in self.scenes)
        with cf.ThreadPoolExecutor(8) as ex:
            fut_music = ex.submit(self.music, total)
            clips = list(ex.map(lambda sf: self.clip(*sf), zip(self.scenes, frames)))
            music = fut_music.result()
        for i, (s, c) in enumerate(zip(self.scenes, clips)):
            if s.get("type") == "talking" and not photo:  # keep the full spoken line, use the clip's own audio
                s["_ss"] = speech_start(c)  # cut the dead air before and after the line
                s["final"] = min(length(c), speech_end(c) + 0.35) - s["_ss"]
                wav = self.out / f"{s['id']:02d}_talk{s.get('_tag', '')}.wav"
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{s['_ss']:.3f}", "-i", str(c), "-vn",
                                "-t", f"{s['final']:.3f}",
                                str(wav)], check=True)
                vos[i] = wav
        total = sum(s["final"] for s in self.scenes)
        self.log("Stitching")
        parts = [self.render_scene(s, c) for s, c in zip(self.scenes, clips)]
        final = self.assemble(parts, vos, music, total)
        old = json.loads((self.out / "run.json").read_text()) if (self.out / "run.json").exists() else {}
        (self.out / "run.json").write_text(json.dumps({
            "template": self.t["name"], "hook": self.hook, "slots": self.slots, "seconds": round(total, 2),
            "credits": {**old.get("credits", {}), **self.credits}}, indent=2))
        self.log(f"\nDone: {final}")


MODEL_SECONDS = {"kling-3.0": (3, 15), "kling-4.0": (3, 30), "seedance-2.0": (4, 15),
                 "seedance-2.0-fast": (4, 15), "seedance-2.5": (4, 30), "ltx-2.5": (1, 60),
                 "minimax-h3": (1, 30), "wan-3.0": (2, 30), "gemini-omni-1.2": (3, 15)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("template")
    ap.add_argument("brief")
    ap.add_argument("--video-model", default="kling-3.0")
    ap.add_argument("--image-model", default="nano-banana-2")
    ap.add_argument("--resolution", default="720p", choices=["480p", "720p", "1080p"])
    ap.add_argument("--no-ref", action="store_true", help="don't use the original ad's frames as framing guides")
    ap.add_argument("--hook", type=int, default=0,
                    help="use hook variant N from the template; only the opening scene is remade")
    ap.add_argument("--all-hooks", action="store_true",
                    help="make the main ad plus every hook variant; the body is made once and reused")
    ap.add_argument("--dry-run", action="store_true", help="print the filled-in prompts, spend nothing")
    ap.add_argument("--frames-only", action="store_true",
                    help="stop after the still frames and voiceovers so you can check them before paying for video")
    a = ap.parse_args(argv)
    template = json.loads(pathlib.Path(a.template).read_text())
    brief = json.loads(pathlib.Path(a.brief).read_text())
    missing = {m for s in template["scenes"] for f in ("keyframe_prompt", "motion_prompt", "vo", "on_screen_text")
               for m in re.findall(r"\{([A-Z_]+)\}", s.get(f) or "")} - set(brief["slots"]) - set(template.get("defaults", {}))
    if missing:
        sys.exit(f"brief.json is missing slots: {', '.join(sorted(missing))}")
    for hook in ([0, *range(1, len(template.get("hooks", [])) + 1)] if a.all_hooks else [a.hook]):
        a.hook = hook
        Run(template, brief, a).go()


if __name__ == "__main__":
    main()
