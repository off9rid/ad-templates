"""Break an ad into raw parts: scenes, a frame per scene, and the voiceover.

    python -m adtemplates.breakdown <video file or URL> --name drsquatch

Writes work/<name>/:
  ad.mp4          the source ad
  frames/NN.jpg   one frame from each scene
  sheet.jpg       all frames in one grid
  scenes.json     cut times + the words spoken in each scene
  template.draft.json   a template with the timings filled in and the
                        creative fields left blank for you (or Claude) to fill

Nothing here costs Magic Hour credits.
"""
import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def sh(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def probe(path):
    out = sh(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)]).stdout
    info = json.loads(out)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    return {"duration": float(info["format"]["duration"]), "width": int(v["width"]), "height": int(v["height"]),
            "has_audio": any(s["codec_type"] == "audio" for s in info["streams"])}


def fetch(src, work):
    dst = work / "ad.mp4"
    if re.match(r"https?://", src):
        sh(["yt-dlp", "-q", "-f", "mp4/bestvideo*+bestaudio/best", "--merge-output-format", "mp4",
            "-o", str(dst), src])
    else:
        shutil.copy(src, dst)
    return dst


def cuts(video, duration, threshold, min_len):
    """Scene cut times from ffmpeg's scene-change score."""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(video), "-vf",
                          f"select='gt(scene,{threshold})',showinfo", "-an", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    times = [float(t) for t in re.findall(r"pts_time:([\d.]+)", err)]
    bounds = [0.0]
    for t in times:
        if t - bounds[-1] >= min_len and duration - t >= min_len:
            bounds.append(round(t, 3))
    bounds.append(round(duration, 3))
    return list(zip(bounds[:-1], bounds[1:]))


def transcribe(video, work):
    """Word-level transcript with whisper.cpp if it is installed, else []."""
    model = os.getenv("WHISPER_MODEL") or next(
        (str(p) for p in [pathlib.Path("~/tools/reel-kit/models/ggml-large-v3-turbo.bin").expanduser(),
                          ROOT / "models/ggml-base.en.bin"] if p.exists()), None)
    exe = shutil.which("whisper-cli")
    if not (model and exe):
        print("  (no whisper.cpp found, skipping transcript; set WHISPER_MODEL to enable)")
        return []
    wav = work / "audio.wav"
    sh(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-ar", "16000", "-ac", "1", str(wav)])
    sh([exe, "-m", model, "-f", str(wav), "-oj", "-ml", "1", "-sow", "-of", str(work / "words")])
    data = json.loads((work / "words.json").read_text())
    words = []
    for seg in data.get("transcription", []):
        w = seg["text"].strip()
        if w and not w.startswith("["):
            words.append({"w": w, "s": seg["offsets"]["from"] / 1000, "e": seg["offsets"]["to"] / 1000})
    wav.unlink(missing_ok=True)
    return words


def frames(video, scenes, work):
    fdir = work / "frames"
    fdir.mkdir(exist_ok=True)
    paths = []
    for i, (s, e) in enumerate(scenes, 1):
        t = s + (e - s) * 0.4  # a bit in, so we skip transition frames
        p = fdir / f"{i:02d}.jpg"
        sh(["ffmpeg", "-y", "-v", "error", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1",
            "-vf", "scale=720:-2", "-q:v", "3", str(p)])
        paths.append(p)
    cols = min(len(paths), 6)
    rows = -(-len(paths) // cols)
    sh(["ffmpeg", "-y", "-v", "error", "-framerate", "1", "-i", str(fdir / "%02d.jpg"),
        "-vf", f"scale=240:-2,drawtext=text='%{{frame_num}}':start_number=1:x=8:y=8:fontsize=28:"
               f"fontcolor=white:box=1:boxcolor=black@0.6,tile={cols}x{rows}:padding=4",
        "-frames:v", "1", str(work / "sheet.jpg")])
    return paths


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", help="ad video file or URL (X, TikTok, YouTube, Meta Ad Library video URL)")
    ap.add_argument("--name", required=True, help="short name, e.g. drsquatch")
    ap.add_argument("--threshold", type=float, default=0.3, help="cut sensitivity, lower = more cuts")
    ap.add_argument("--min-scene", type=float, default=0.5, help="shortest scene in seconds")
    a = ap.parse_args(argv)

    work = ROOT / "work" / a.name
    work.mkdir(parents=True, exist_ok=True)
    print(f"1/4 getting the ad -> {work}/ad.mp4")
    video = fetch(a.source, work)
    info = probe(video)
    print(f"2/4 finding cuts in {info['duration']:.1f}s of video")
    scenes = cuts(video, info["duration"], a.threshold, a.min_scene)
    print(f"    {len(scenes)} scenes")
    print("3/4 grabbing a frame per scene")
    paths = frames(video, scenes, work)
    print("4/4 transcribing the voiceover")
    words = transcribe(video, work) if info["has_audio"] else []

    out = []
    for i, ((s, e), p) in enumerate(zip(scenes, paths), 1):
        said = " ".join(w["w"] for w in words if s <= (w["s"] + w["e"]) / 2 < e)
        out.append({"id": i, "start": s, "end": e, "duration": round(e - s, 2),
                    "frame": str(p.relative_to(ROOT)), "said": said})
    (work / "scenes.json").write_text(json.dumps(
        {"source": a.source, **info, "aspect": "9:16" if info["height"] > info["width"] else "16:9",
         "transcript": " ".join(w["w"] for w in words), "scenes": out}, indent=2))

    draft = {
        "name": a.name,
        "source": {"url": a.source if a.source.startswith("http") else "", "brand": "", "duration": round(info["duration"], 1)},
        "formula": "",
        "why_it_works": "",
        "aspect": "9:16" if info["height"] > info["width"] else "16:9",
        "slots": {"PRODUCT": "product name", "BENEFIT": "the main thing it does for you",
                  "PAIN": "the problem it fixes", "OFFER": "the offer or call to action"},
        "voice": {"voice_name": "cv-0006", "style": ""},
        "captions": {"style": "bold", "position": "center"},
        "music": {"prompt": "", "volume": 0.18},
        "hooks": [],
        "scenes": [{"id": s["id"], "role": "", "duration": s["duration"], "ref_frame": s["frame"],
                    "original_vo": s["said"], "shot": "", "camera": "", "uses_product": True,
                    "keyframe_prompt": "", "motion_prompt": "", "on_screen_text": "", "vo": ""} for s in out],
    }
    (work / "template.draft.json").write_text(json.dumps(draft, indent=2))
    print(f"\nDone. Look at {work}/sheet.jpg, then fill {work}/template.draft.json"
          f"\nand save it to templates/{a.name}.json")


if __name__ == "__main__":
    sys.exit(main())
