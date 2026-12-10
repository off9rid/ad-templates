#!/usr/bin/env python3
"""Builds the Retake-style launch demo from the screen recording, in 16:9 and 9:16.

  python3 demo/build.py            -> demo/out/demo-16x9.mp4 and demo-9x16.mp4

Drop your talking clips in demo/talk/ as talk1.mp4 and talk2.mp4 (any shape, phone is fine) and run it again:
they replace the dashed placeholders. Without them the placeholders stay in so the timing can be checked.
"""
import json, pathlib, subprocess

ROOT = pathlib.Path(__file__).resolve().parent
WEB = ROOT.parent / "web" / "qa"
REC, RUN = WEB / "rec", WEB / "run1"
CARDS, TMP, OUT, TALK = ROOT / "build" / "cards", ROOT / "build" / "tmp", ROOT / "out", ROOT / "talk"
for d in (TMP, OUT, TALK): d.mkdir(parents=True, exist_ok=True)
M = json.loads((REC / "marks.json").read_text())
FPS = 30
ENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(FPS)]
BG = "0x0d0c0b"


def ff(*a):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *map(str, a)], check=True)


def dur(f):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)]))


# (step card index, start mark, end mark, extra seconds after end, output seconds)
STEPS = [
    (1, "breakdown-start", "breakdown-done", 0.8, 4.0),
    (2, "breakdown-done", "product", 0.0, 4.5),
    (3, "product", "fill-start", 0.6, 2.6),
    (4, "fill-start", "stills-start", 0.0, 4.5),
    (5, "stills-start", "make-start", 0.0, 3.2),
    (5, "make-start", "make-done", 0.0, 2.4),
    (6, "make-done", "sbs", 0.0, 4.0),  # starts once the result is playing (see screen())
]


def screen(i, a, b, extra, secs, v):
    """One step: the recording sped to fit `secs`, framed on the ground colour under its step bar."""
    t0, t1 = M[a] + (1.8 if a == "make-done" else 0), M[b] + extra  # skip the blank frame before the result plays
    speed = (t1 - t0) / secs
    W, H = (1080, 1920) if v else (1920, 1080)
    # screen area: below the step bar
    if v:   # crop the app column out of the 1440-wide recording and fill the width
        vf = f"crop=960:900:370:0,scale=1080:-2,setpts=PTS/{speed:.4f}"
        y = 420
    else:
        vf = f"crop=1060:596:300:56,scale=1708:960,setpts=PTS/{speed:.4f}"  # zoom on the working column so it reads in a feed
        y = 120
    out = TMP / f"step{i}-{a}-{'v' if v else 'h'}.mp4"
    ff("-ss", f"{t0:.2f}", "-t", f"{t1 - t0:.2f}", "-i", REC / "flow.webm", "-i", CARDS / f"step{i}-{'v' if v else 'h'}.png",
       "-f", "lavfi", "-i", f"color={BG}:s={W}x{H}:r={FPS}",
       "-filter_complex", f"[0:v]{vf},fps={FPS}[s];[2:v][s]overlay=(W-w)/2:{y}:shortest=1[b];[b][1:v]overlay=0:0,trim=0:{secs},setpts=PTS-STARTPTS[v]",
       "-map", "[v]", "-an", *ENC, out)
    return out


def still(card, secs, v):
    out = TMP / f"{card}-{'v' if v else 'h'}.mp4"
    ff("-loop", "1", "-t", secs, "-i", CARDS / f"{card}-{'v' if v else 'h'}.png", "-vf", f"fps={FPS},format=yuv420p,fade=in:0:6", "-an", *ENC, out)
    return out


def talk(n, v):
    """Your clip if it's there, cropped to fill the frame; else the placeholder card."""
    W, H = (1080, 1920) if v else (1920, 1080)
    src = next((p for p in TALK.glob(f"talk{n}.*") if p.suffix.lower() in (".mp4", ".mov", ".m4v")), None)
    out = TMP / f"talk{n}-{'v' if v else 'h'}.mp4"
    if not src:
        return still(f"talk{n}", 4.0, v), False
    ff("-i", src, "-vf", f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},format=yuv420p",
       "-af", "loudnorm=I=-14:TP=-1.5,aresample=48000", "-c:a", "aac", "-b:a", "192k", *ENC, out)
    return out, True


def before_after(v, secs=8.0):
    """The original ad and the remake playing together, remake audio on."""
    W, H = (1080, 1920) if v else (1920, 1080)
    out = TMP / f"ba-{'v' if v else 'h'}.mp4"
    if v:
        lay = "[0:v]scale=-2:760[o];[1:v]scale=-2:760[n];[2:v][o]overlay=(W-w)/2:230[x];[x][n]overlay=(W-w)/2:1060[y]"
    else:
        lay = "[0:v]scale=-2:880[o];[1:v]scale=-2:880[n];[2:v][o]overlay=W/4-w/2:150[x];[x][n]overlay=3*W/4-w/2:150[y]"
    ff("-ss", "0.5", "-t", secs, "-i", RUN / "source.mp4", "-t", secs, "-i", RUN / "final.mp4",
       "-f", "lavfi", "-i", f"color={BG}:s={W}x{H}:r={FPS}", "-i", CARDS / f"labels-{'v' if v else 'h'}.png",
       "-filter_complex", f"{lay};[y][3:v]overlay=0:0,trim=0:{secs},setpts=PTS-STARTPTS,fps={FPS}[v];[1:a]atrim=0:{secs},asetpts=PTS-STARTPTS,afade=t=out:st={secs - 0.6}:d=0.6[a]",
       "-map", "[v]", "-map", "[a]", "-c:a", "aac", "-b:a", "192k", *ENC, out)
    return out


def build(v):
    tag = "9x16" if v else "16x9"
    t1, real1 = talk(1, v)
    t2, real2 = talk(2, v)
    parts = [(t1, real1), (still("title", 2.4, v), False)]
    parts += [(screen(*s, v), False) for s in STEPS]
    parts += [(before_after(v), True), (t2, real2), (still("end", 3.6, v), False)]
    # give every part an audio track (silence where it has none) so they join cleanly
    fixed = []
    for k, (p, has_audio) in enumerate(parts):
        q = TMP / f"part{k}-{tag}.mp4"
        if has_audio:
            ff("-i", p, "-c:v", "copy", "-af", "aresample=48000,aformat=channel_layouts=stereo", "-c:a", "aac", "-b:a", "192k", q)
        else:
            ff("-i", p, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-shortest", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", q)
        fixed.append((q, has_audio))
    lst = TMP / f"list-{tag}.txt"
    lst.write_text("".join(f"file '{q}'\n" for q, _ in fixed))
    joined = TMP / f"joined-{tag}.mp4"
    ff("-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined)
    # music bed under the screen parts, ducked out where there's speech or the ad's own audio
    total = dur(joined)
    starts, t = [], 0.0
    for q, has_audio in fixed:
        d = dur(q)
        if has_audio: starts.append((t, t + d))
        t += d
    duck = "+".join(f"between(t,{a - 0.25:.2f},{b + 0.25:.2f})" for a, b in starts) or "0"
    out = OUT / f"demo-{tag}.mp4"
    ff("-i", joined, "-stream_loop", "-1", "-i", RUN / "music.bin",
       "-filter_complex", f"[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{total:.2f},volume='if({duck},0.06,0.32)':eval=frame,afade=t=in:d=0.8,afade=t=out:st={total - 1.5:.2f}:d=1.5[m];"
                          f"[0:a][m]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]",
       "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out)
    print(out, f"{dur(out):.1f}s", "talking clips:", "yes" if real1 and real2 else "placeholders")


if __name__ == "__main__":
    build(False)
    build(True)
