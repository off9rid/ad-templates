"""Tiny Magic Hour API client. Stdlib only.

Key comes from MAGIC_HOUR_API_KEY, or ~/.magichour_key as a fallback.
Every create call returns a project id; wait() polls until it finishes and
download() saves the first output file.
"""
import json
import os
import pathlib
import time
import urllib.error
import urllib.request
import uuid

BASE = "https://api.magichour.ai/v1"


def _key():
    k = os.getenv("MAGIC_HOUR_API_KEY")
    if k:
        return k.strip()
    p = pathlib.Path(os.getenv("MAGIC_HOUR_KEY_FILE", "~/.magichour_key")).expanduser()
    if p.exists():
        return p.read_text().strip()
    raise SystemExit("No Magic Hour API key. Paste one in Studio (./adt studio), or set MAGIC_HOUR_API_KEY. "
                     "Get one at https://magichour.ai/developer")


def call(method, path, body=None, retries=3):
    headers = {"Authorization": f"Bearer {_key()}", "Content-Type": "application/json"}
    if method == "POST":
        # same key on retry = Magic Hour returns the original job instead of charging twice
        headers["Idempotency-Key"] = body.pop("_idem", None) or str(uuid.uuid4())
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        req = urllib.request.Request(BASE + path, method=method, headers=headers, data=data)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            if e.code >= 500 and attempt < retries - 1:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"HTTP {e.code} on {path}: {msg}") from None
        except urllib.error.URLError:
            if attempt < retries - 1:
                time.sleep(3 * (attempt + 1))
                continue
            raise


def upload(path):
    """Upload a local file to Magic Hour storage, return its file_path."""
    path = pathlib.Path(path)
    ext = path.suffix.lstrip(".").lower()
    kind = "image" if ext in {"png", "jpg", "jpeg", "webp", "heic", "avif"} else \
           "audio" if ext in {"mp3", "wav", "m4a", "aac"} else "video"
    item = call("POST", "/files/upload-urls", {"items": [{"type": kind, "extension": ext}]})["items"][0]
    req = urllib.request.Request(item["upload_url"], method="PUT", data=path.read_bytes())
    with urllib.request.urlopen(req, timeout=300):
        pass
    return item["file_path"]


POLL = {"video": "/video-projects", "image": "/image-projects", "audio": "/audio-projects"}


def wait(kind, job_id, every=4, timeout=1800):
    t0 = time.time()
    while True:
        p = call("GET", f"{POLL[kind]}/{job_id}")
        if p["status"] in ("complete", "error", "canceled"):
            break
        if time.time() - t0 > timeout:
            raise RuntimeError(f"{kind} job {job_id} timed out")
        time.sleep(every)
    if p["status"] != "complete":
        raise RuntimeError(f"{kind} job {job_id} {p['status']}: {p.get('error')}")
    return p


def download(project, out):
    out = pathlib.Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    urllib.request.urlretrieve(project["downloads"][0]["url"], out)
    return out


def run(kind, endpoint, body, out):
    """Create a job, wait for it, download the result. Returns (path, credits)."""
    job = call("POST", endpoint, body)
    done = wait(kind, job["id"])
    return download(done, out), done.get("credits_charged", job.get("credits_charged"))
