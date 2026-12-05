"""Studio: the whole tool on one local page, no terminal needed.

    ./adt studio            # opens http://127.0.0.1:8960

Pick a template, add your product photo and lines, check the script (free), make the stills
(cheap), redo any you don't like, then make the ad. You get the video, the breakdown page and
the side-by-side. Paste a link to a new ad to break it down. Runs only on this computer.
Briefs and product photos you add here are saved in studio/ (not committed).

    ./adt studio --port 8961 --no-open

Safety: it only answers on 127.0.0.1, checks the Host header (so other sites can't reach it
through DNS tricks), and every API call needs a token that only the page it serves knows,
so a web page you visit can't start jobs that spend your credits.
"""
import base64
import copy
import http.server
import json
import mimetypes
import os
import pathlib
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser

from .explain import STAGES, stage
from .generate import fill, slug

ROOT = pathlib.Path(__file__).resolve().parent.parent
STUDIO = ROOT / "studio"
PAGE = pathlib.Path(__file__).with_name("studio.html")
MINE = STUDIO / "templates"  # templates you edited on the page (local, not committed)
EDITABLE = ("role", "duration", "vo", "on_screen_text", "keyframe_prompt", "motion_prompt", "job")
PORT = 8960
TOKEN = secrets.token_urlsafe(24)
HOSTS = set()  # filled in main() once the port is known
KEY_FILE = pathlib.Path(os.getenv("MAGIC_HOUR_KEY_FILE", "~/.magichour_key")).expanduser()
TOOLS = ("ffmpeg", "ffprobe", "yt-dlp")
FIELDS = ("keyframe_prompt", "motion_prompt", "vo", "on_screen_text")
FRAME_CREDITS = 100   # one still, from past runs
AD_CREDITS = (3000, 4000)  # a full ad, from past runs (Every Man Jack: 3,579)

JOBS = {}
LOCK = threading.Lock()


# ---- reading templates and briefs ------------------------------------------
def rel(p):
    return str(pathlib.Path(p).resolve().relative_to(ROOT))


def url(p):
    return "/file?p=" + urllib.parse.quote(rel(p))


def needed(t):
    """Slots the scenes use that have no default: the ones a brief must fill."""
    used = {m for s in t["scenes"] for f in FIELDS for m in re.findall(r"\{([A-Z_]+)\}", s.get(f) or "")}
    return sorted(used - set(t.get("defaults", {})))


def template_info(path):
    t = json.loads(path.read_text())
    req = needed(t)
    scenes = []
    for s in t["scenes"]:
        name, color = stage(s.get("role", ""))
        ref = ROOT / s["ref_frame"] if s.get("ref_frame") else None
        scenes.append({"id": s["id"], "role": s.get("role", ""), "stage": name, "color": color,
                       "duration": s["duration"], "thumb": url(ref) if ref and ref.exists() else ""})
    order = [k for k in ["PRODUCT", *req] if k in t.get("slots", {})] + \
            [k for k in t.get("slots", {}) if k != "PRODUCT" and k not in req]
    slots = [{"key": k, "hint": t["slots"][k], "required": k in req or k == "PRODUCT",
              "default": t.get("defaults", {}).get(k, "")} for k in order]
    examples = []
    for b in sorted((ROOT / "examples").glob("*/brief.json")) + sorted(STUDIO.glob("*/brief.json")):
        brief = json.loads(b.read_text())
        if not set(req) - set(brief.get("slots", {})) and (b.parent / brief.get("product_image", "")).is_file():
            examples.append({"path": rel(b), "product": brief["slots"].get("PRODUCT", b.parent.name)})
    src = ROOT / pathlib.Path(t["scenes"][0].get("ref_frame", "x/x/x")).parent.parent / "ad.mp4"
    work = t.get("source", {}).get("work")
    fetchable = bool(work and t["source"].get("url") and not (ROOT / "work" / work / "frames").is_dir())
    return {"file": rel(path), "name": t["name"], "mine": MINE in path.parents, "based_on": t.get("based_on", ""), "source": t.get("source", {}), "formula": t.get("formula", ""),
            "why": t.get("why_it_works", ""), "aspect": t.get("aspect", "9:16"), "layout": t.get("layout", ""),
            "levers": t.get("levers", {}), "hooks": len(t.get("hooks", [])), "scenes": scenes, "slots": slots,
            "seconds": round(sum(s["duration"] for s in t["scenes"]), 1), "examples": examples,
            "original": url(src) if src.exists() else "", "fetchable": fetchable, "stills_credits": FRAME_CREDITS * len(t["scenes"]),
            "ad_credits": AD_CREDITS}


def script(t, brief):
    """The filled-in ad, beat by beat, as the generator will make it."""
    slots = {**t.get("defaults", {}), **brief["slots"]}
    out, clock = [], 0.0
    for s in t["scenes"]:
        name, color = stage(s.get("role", ""))
        out.append({"id": s["id"], "role": s.get("role", ""), "stage": name, "color": color, "start": round(clock, 1),
                    "duration": s["duration"], "job": s.get("job", ""), "talking": s.get("type") == "talking",
                    "says": fill(s.get("vo", ""), slots), "text": fill(s.get("on_screen_text", ""), slots),
                    "shows": fill(s.get("keyframe_prompt", ""), {**slots, "PRODUCT": brief.get("look") or "the product"})})
        clock += s["duration"]
    return out


def out_dir(t, brief):
    return ROOT / "out" / f"{t['name']}-{slug(brief['slots'].get('PRODUCT', 'product'))}"


def results(folder):
    """What has been made so far in an out/ folder."""
    f = ROOT / folder
    if not f.is_dir():
        return {"frames": [], "final": ""}
    stamp = lambda p: f"{url(p)}&t={int(p.stat().st_mtime)}"
    frames = [{"id": int(p.name[:2]), "url": stamp(p)} for p in sorted(f.glob("[0-9][0-9]_frame.png"))]
    run = json.loads((f / "run.json").read_text()) if (f / "run.json").exists() else {}
    have = lambda n: stamp(f / n) if (f / n).exists() else ""
    return {"frames": frames, "final": have("final.mp4"), "breakdown": have("breakdown.html"),
            "side_by_side": have("side_by_side.mp4"), "folder": str(f), "seconds": run.get("seconds"),
            "credits": sum(v or 0 for v in run.get("credits", {}).values()) if run else None}


def all_templates():
    return sorted((ROOT / "templates").glob("*.json")) + sorted(MINE.glob("*.json"))


def save_template(data):
    """Save an edited structure as your own template. Library templates are never overwritten."""
    base = json.loads((ROOT / data["base"]).read_text())
    name = slug(data.get("name", ""))
    if not name:
        raise ValueError("Give your template a name.")
    if (ROOT / "templates" / f"{name}.json").exists():
        raise ValueError(f"{name} is a library template. Pick another name.")
    beats = data.get("scenes") or []
    if not beats:
        raise ValueError("A template needs at least one beat.")
    old = {s["id"]: s for s in base["scenes"]}
    t = copy.deepcopy(base)
    t["name"], t["based_on"] = name, base.get("based_on") or base["name"]
    scenes, new_id = [], {}
    for i, b in enumerate(beats, 1):
        s = copy.deepcopy(old.get(b.get("from"), {"ref_frame": "", "use_ref": False, "uses_product": True,
                                                  "shot": "", "camera": ""}))
        if not s.get("ref_frame"):
            s.pop("ref_frame", None)
        for k in EDITABLE:
            if k in b:
                s[k] = b[k].strip() if isinstance(b[k], str) else b[k]
        s["duration"] = round(min(max(float(s.get("duration") or 3), 1.0), 15.0), 1)
        if b.get("talking"):
            s["type"] = "talking"
        else:
            s.pop("type", None)
        if b.get("from") in old:
            new_id[b["from"]] = i
            # which beat of the original template this is, so its stills can be reused after a reorder
            s["copied_from_beat"] = old[b["from"]].get("copied_from_beat", b["from"]) if base.get("based_on") else b["from"]
        else:
            s.pop("copied_from_beat", None)
        s["id"] = i
        scenes.append(s)
    for s in scenes:  # keep "same person as beat N" pointing at the right beat after a reorder
        if "same_person_as" in s:
            n = new_id.get(s["same_person_as"])
            if n and n != s["id"]:
                s["same_person_as"] = n
            else:
                s.pop("same_person_as")
    t["scenes"] = scenes
    used = {m for s in scenes for f in FIELDS for m in re.findall(r"\{([A-Z_]+)\}", s.get(f) or "")}
    for k in sorted(used - set(t.get("slots", {}))):  # a new {SLOT} typed on the page becomes a field
        t.setdefault("slots", {})[k] = "added on the page"
    MINE.mkdir(parents=True, exist_ok=True)
    path = MINE / f"{name}.json"
    path.write_text(json.dumps(t, indent=2))
    return template_info(path)


def seed(t, out):
    """First run of an edited template: reuse the pieces already made for the template it came
    from. Only pieces with a made_from record are copied, so anything that changed is remade."""
    out = ROOT / out
    if out.exists() or not t.get("based_on"):
        return
    parent = ROOT / "out" / (t["based_on"] + out.name[len(t["name"]):])
    made = parent / "made_from.json"
    if not made.exists():
        return
    rec = {n: k for n, k in json.loads(made.read_text()).items() if (parent / n).exists()}
    moved = {}  # beat pieces follow their beat to its new number; the rest (avatar, music) keep their name
    beat_of = {s["copied_from_beat"]: s["id"] for s in t["scenes"] if s.get("copied_from_beat")}
    for n, k in rec.items():
        m = re.match(r"(\d\d)_(.+)", n)
        if not m:
            moved[n] = (n, k)
        elif int(m[1]) in beat_of:
            moved[f"{beat_of[int(m[1])]:02d}_{m[2]}"] = (n, k)
    out.mkdir(parents=True)
    for new, (n, k) in moved.items():
        shutil.copy2(parent / n, out / new)
    (out / "made_from.json").write_text(json.dumps({new: k for new, (n, k) in moved.items()}, indent=1, sort_keys=True))


# ---- setup: API key and tools ----------------------------------------------
def key_status():
    k = os.getenv("MAGIC_HOUR_API_KEY") or (KEY_FILE.read_text().strip() if KEY_FILE.exists() else "")
    return {"set": bool(k), "hint": f"…{k[-4:]}" if k else "", "from": "environment" if os.getenv("MAGIC_HOUR_API_KEY") else str(KEY_FILE)}


def save_key(k):
    k = (k or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_\-]{16,200}", k):
        raise ValueError("That doesn't look like a Magic Hour API key.")
    # ask for a project that doesn't exist: a bad key gets 401, a good one gets 404. Costs nothing.
    req = urllib.request.Request("https://api.magichour.ai/v1/video-projects/studio-key-check",
                                 headers={"Authorization": f"Bearer {k}"})
    try:
        urllib.request.urlopen(req, timeout=15)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise ValueError("Magic Hour didn't accept that key. Copy it again from your developer page.")
    except urllib.error.URLError:
        raise ValueError("Couldn't reach Magic Hour to check the key. Are you online?")
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    KEY_FILE.write_text(k)
    KEY_FILE.chmod(0o600)  # only you can read it
    return key_status()


def health():
    missing = [t for t in TOOLS if not shutil.which(t)]
    return {"missing": missing, "key": key_status()}


# ---- jobs (one at a time) --------------------------------------------------
def busy():
    return any(j["status"] == "running" for j in JOBS.values())


def start(kind, steps, after=None):
    """Run shell steps in order in the background; the page polls /api/job/<id>."""
    jid = uuid.uuid4().hex[:8]
    job = {"id": jid, "kind": kind, "status": "running", "log": [], "result": {}}
    JOBS[jid] = job

    def work():
        try:
            for cmd in steps:
                p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                for line in p.stdout:
                    job["log"].append(line.rstrip())
                if p.wait() != 0:
                    raise RuntimeError(next((l for l in reversed(job["log"]) if l.strip()), "step failed"))
            job["result"] = after() if after else {}
            job["status"] = "done"
        except Exception as e:  # shown on the page
            job["log"].append(f"Stopped: {e}")
            job["status"] = "failed"

    threading.Thread(target=work, daemon=True).start()
    return job


# ---- saving a brief from the page ------------------------------------------
def save_brief(data):
    t = json.loads((ROOT / data["template"]).read_text())
    slots = {k: v.strip() for k, v in data.get("slots", {}).items() if v and v.strip()}
    if not slots.get("PRODUCT"):
        raise ValueError("Give the product a name first.")
    folder = STUDIO / slug(slots["PRODUCT"])
    folder.mkdir(parents=True, exist_ok=True)
    brief = {"look": data.get("look", "").strip(), "slots": slots}
    if data.get("photo_data"):  # a new upload, as a data URL
        head, b64 = data["photo_data"].split(",", 1)
        ext = (re.search(r"image/(\w+)", head) or [None, "jpg"])[1].replace("jpeg", "jpg")
        raw = folder / f"product_upload.{ext}"
        raw.write_bytes(base64.b64decode(b64))
        dst = folder / "product.jpg"
        if ext in ("jpg",):
            raw.replace(dst)
        else:  # heic/png/webp from a phone or browser: one format everywhere
            conv = (["sips", "-s", "format", "jpeg", str(raw), "--out", str(dst)] if shutil.which("sips")
                    else ["ffmpeg", "-y", "-v", "error", "-i", str(raw), str(dst)])
            done = subprocess.run(conv, capture_output=True)
            raw.unlink()
            if done.returncode != 0:
                raise ValueError("Couldn't read that photo. Try a JPG or PNG.")
        brief["product_image"] = dst.name
    elif data.get("photo_path"):  # reuse the photo of a saved brief
        src = ROOT / data["photo_path"]
        if src.parent != folder:
            shutil.copy(src, folder / src.name)
        brief["product_image"] = src.name
    else:
        raise ValueError("Add a product photo.")
    if not brief["look"]:
        raise ValueError("Describe what the product looks like (colors, shape, label). The image model needs it.")
    if data.get("tweet"):
        brief["tweet"] = data["tweet"]
    if data.get("offer"):
        brief["offer"] = data["offer"]
    brand = data.get("brand_owner", "").strip()
    brief["disclaimer"] = "AI-generated spec ad, made with Magic Hour." + \
        (f" Not affiliated with {brand}." if brand else "") if data.get("spec") else ""
    missing = [k for k in needed(t) if k not in slots]
    (folder / "brief.json").write_text(json.dumps(brief, indent=2))
    seed(t, str(out_dir(t, brief).relative_to(ROOT)))  # reuse stills from the template this one came from
    return {"brief": rel(folder / "brief.json"), "out": rel(out_dir(t, brief)), "missing": missing,
            "script": script(t, brief)}


def load_brief(path):
    b = ROOT / path
    brief = json.loads(b.read_text())
    photo = b.parent / brief["product_image"]
    return {**brief, "photo_path": rel(photo), "photo_url": url(photo)}


def redo(folder, scene):
    """Move one still (and the avatar made from it) to _old/ so the next run makes a new one."""
    f = ROOT / folder
    old = f / "_old"
    old.mkdir(exist_ok=True)
    names = [f"{scene:02d}_frame.png"] + (["avatar.png"] if scene == 1 else [])
    for n in names:
        if (f / n).exists():
            (f / n).rename(old / f"{(f / n).stem}.redo{int(time.time())}{(f / n).suffix}")


# ---- http ------------------------------------------------------------------
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        if not isinstance(body, (bytes, str)):
            body = json.dumps(body)
        body = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self, q):
        """Only this page may call the API: right Host (blocks DNS rebinding) and the session token."""
        if self.headers.get("Host", "") not in HOSTS:
            self.send(403, {"error": "wrong host"})
            return False
        if urllib.parse.urlparse(self.path).path.startswith("/api/") and \
                not secrets.compare_digest(self.headers.get("X-Studio-Token") or q.get("k", ""), TOKEN):
            self.send(403, {"error": "Reload the Studio page."})
            return False
        return True

    def file(self, rel_path):
        p = (ROOT / rel_path).resolve()
        ok = p.is_file() and ROOT in p.parents and not any(part.startswith(".") for part in p.relative_to(ROOT).parts)
        if not ok:
            return self.send(404, {"error": "not found"})
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        size = p.stat().st_size
        rng = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        with p.open("rb") as fh:
            if rng:  # video scrubbing
                a = int(rng[1] or 0)
                b = int(rng[2]) if rng[2] else size - 1
                fh.seek(a)
                chunk = fh.read(b - a + 1)
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {a}-{a + len(chunk) - 1}/{size}")
            else:
                chunk = fh.read()
                self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(chunk)))
        self.end_headers()
        self.wfile.write(chunk)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        if not self.allowed(q):
            return
        try:
            if u.path == "/":
                return self.send(200, PAGE.read_text().replace("__STUDIO_TOKEN__", TOKEN), "text/html; charset=utf-8")
            if u.path == "/api/health":
                return self.send(200, health())
            if u.path == "/file":
                return self.file(q.get("p", ""))
            if u.path == "/api/templates":
                return self.send(200, [template_info(p) for p in all_templates()])
            if u.path == "/api/template":
                t = json.loads((ROOT / q["file"]).read_text())
                roles = [{"stage": n, "color": c, "roles": sorted(r)} for n, c, r in STAGES]
                return self.send(200, {"template": t, "roles": roles})
            if u.path == "/api/brief":
                return self.send(200, load_brief(q["path"]))
            if u.path == "/api/results":
                return self.send(200, results(q["out"]))
            if u.path.startswith("/api/job/"):
                j = JOBS.get(u.path.rsplit("/", 1)[1])
                return self.send(200, j) if j else self.send(404, {"error": "no such job"})
            if u.path == "/api/explain":  # breakdown page for a template, made on demand
                t = ROOT / q["template"]
                subprocess.run([sys.executable, "-m", "adtemplates.explain", str(t)], cwd=ROOT, check=True,
                               capture_output=True)
                name = json.loads(t.read_text())["name"]
                return self.send(200, (ROOT / "work" / name / "breakdown.html").read_text(), "text/html; charset=utf-8")
            self.send(404, {"error": "not found"})
        except Exception as e:
            self.send(500, {"error": str(e)})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if not self.allowed({}):
            return
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            if u.path == "/api/key":
                return self.send(200, save_key(data.get("key")))
            if u.path == "/api/save":
                return self.send(200, save_brief(data))
            if u.path == "/api/template":
                return self.send(200, save_template(data))
            if u.path == "/api/redo":
                redo(data["out"], int(data["scene"]))
                return self.send(200, results(data["out"]))
            if busy():
                return self.send(409, {"error": "Something is already running. Wait for it to finish."})
            py = [sys.executable, "-m"]
            if u.path == "/api/run":
                tpl, brief, mode = data["template"], data["brief"], data["mode"]
                if mode != "script" and not data.get("confirm"):
                    return self.send(400, {"error": "Paid steps need confirm: true."})
                if not key_status()["set"]:
                    return self.send(400, {"error": "Add your Magic Hour API key first (top of the page)."})
                gen = [*py, "adtemplates.generate", tpl, brief]
                out = data["out"]
                seed(json.loads((ROOT / tpl).read_text()), out)
                if mode == "stills":
                    job = start("stills", [gen + ["--frames-only"]], lambda: results(out))
                elif mode == "ad":
                    steps = [gen, [*py, "adtemplates.explain", tpl, "--made", out]]
                    orig = data.get("original", "")
                    if orig:
                        src = urllib.parse.parse_qs(urllib.parse.urlparse(orig).query)["p"][0]
                        steps.append([*py, "adtemplates.compare", src, f"{out}/final.mp4"])
                    job = start("ad", steps, lambda: results(out))
                else:
                    return self.send(400, {"error": "unknown mode"})
                return self.send(200, job)
            if u.path == "/api/original":  # download the ad a template came from: framing guides + side-by-side
                t = json.loads((ROOT / data["template"]).read_text())
                src = t.get("source", {})
                if not (src.get("url") and src.get("work")):
                    return self.send(400, {"error": "This template has no source link."})
                return self.send(200, start("original", [[*py, "adtemplates.breakdown", src["url"], "--name", src["work"]]]))
            if u.path == "/api/breakdown":
                link = data["url"].strip()
                if not re.match(r"https?://\S+$", link):
                    return self.send(400, {"error": "Paste a full link that starts with https://"})
                name = slug(data.get("name") or re.sub(r"^https?://(www\.)?", "", link))[:30] or "new-ad"

                def after():
                    w = ROOT / "work" / name
                    sc = json.loads((w / "scenes.json").read_text())
                    return {"name": name, "sheet": url(w / "sheet.jpg"), "transcript": sc.get("transcript", ""),
                            "scenes": len(sc.get("scenes", [])), "seconds": sc.get("duration"),
                            "draft": rel(w / "template.draft.json")}
                return self.send(200, start("breakdown", [[*py, "adtemplates.breakdown", link, "--name", name]], after))
            self.send(404, {"error": "not found"})
        except ValueError as e:
            self.send(400, {"error": str(e)})
        except Exception as e:
            self.send(500, {"error": str(e)})


def main():
    STUDIO.mkdir(exist_ok=True)
    port = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else PORT
    for p in range(port, port + 20):  # next free port if this one is taken
        try:
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", p), Handler)
            break
        except OSError:
            continue
    else:
        sys.exit(f"Ports {port}-{port + 19} are all busy.")
    HOSTS.update({f"127.0.0.1:{p}", f"localhost:{p}"})
    link = f"http://127.0.0.1:{p}"
    h = health()
    if h["missing"]:
        print(f"Missing: {', '.join(h['missing'])}. Run ./setup, or install them yourself.", flush=True)
    if not h["key"]["set"]:
        print("No Magic Hour API key yet. The page will ask for one.", flush=True)
    print(f"Studio running at {link}  (Ctrl+C to stop)", flush=True)
    if "--no-open" not in sys.argv:
        threading.Timer(0.5, lambda: webbrowser.open(link)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
