"""Turn a template into a one-page breakdown you can read, share, or edit from.

    python -m adtemplates.explain templates/tweet-header-ugc.json
    python -m adtemplates.explain templates/tweet-header-ugc.json --made out/tweet-header-ugc-every-man-jack

Shows every beat in order: when it happens, what it shows, what it says, and the job it does
in the sale. With --made, each beat also shows the frame from your version next to the original.
Output: breakdown.html next to the made ad (or in work/<name>/). Costs nothing.
"""
import argparse
import base64
import html
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent

# what kind of job each role does in the sale, and its color on the page
STAGES = [
    ("Stop the scroll", "#d1453b", {"hook"}),
    ("Problem", "#e0892b", {"problem", "pain", "agitate", "villain", "compare", "confession"}),
    ("Solution", "#2f6fdb", {"reveal", "solution", "detail", "function", "feature", "nice-to-have", "demo"}),
    ("Proof", "#2e9a5b", {"proof", "testimonial", "social-proof", "verdict", "objection"}),
    ("Ask", "#7b4bc4", {"offer", "cta"}),
]


def stage(role):
    for name, color, roles in STAGES:
        if role in roles:
            return name, color
    return "Other", "#777"


def thumb(path, width=300):
    """Small inline jpeg so the page is one file."""
    if not path or not pathlib.Path(path).exists():
        return ""
    out = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"scale={width}:-2", "-frames:v", "1",
                          "-f", "image2", "-c:v", "mjpeg", "-q:v", "4", "-"], capture_output=True, check=True).stdout
    return "data:image/jpeg;base64," + base64.b64encode(out).decode()


def slots_html(text):
    """Escape, then mark {SLOTS} so it's obvious what changes per product."""
    return re.sub(r"\{([A-Z_]+)\}", r'<span class="slot">\1</span>', html.escape(text or ""))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("template")
    ap.add_argument("--made", help="an out/<template>-<product> folder, to show your frames next to the original")
    a = ap.parse_args(argv)
    t = json.loads(pathlib.Path(a.template).read_text())
    made = pathlib.Path(a.made) if a.made else None
    run = json.loads((made / "run.json").read_text()) if made and (made / "run.json").exists() else {}
    slots = run.get("slots", {})

    total = sum(s["duration"] for s in t["scenes"])
    strip, cards, clock = [], [], 0.0
    for s in t["scenes"]:
        name, color = stage(s.get("role", ""))
        strip.append(f'<div class="seg" style="flex:{s["duration"]};background:{color}" '
                     f'title="{html.escape(s.get("role", ""))}">{html.escape(s.get("role", ""))}</div>')
        orig = thumb(ROOT / s["ref_frame"]) if s.get("ref_frame") else ""
        mine = thumb(made / f"{s['id']:02d}_frame.png") if made else ""
        filled = ""
        if slots:  # show the version actually used for this product
            fill = lambda x: re.sub(r"\{([A-Z_]+)\}", lambda m: slots.get(m.group(1), m.group(0)), x or "")
            filled = (f'<div class="filled"><b>For {html.escape(slots.get("PRODUCT", ""))}:</b> '
                      f'{html.escape(fill(fill(s.get("vo", ""))))}</div>')
        pics = "".join(f'<figure><img src="{src}"><figcaption>{cap}</figcaption></figure>'
                       for src, cap in [(orig, "original"), (mine, "remade")] if src)
        talk = " · on camera" if s.get("type") == "talking" else ""
        cards.append(f"""
<section class="beat" style="--c:{color}">
  <div class="meta"><span class="time">{clock:.1f}–{clock + s['duration']:.1f}s</span>
    <span class="stage">{name}</span><h3>{s['id']}. {html.escape(s.get('role', ''))}</h3>
    <p class="job">{html.escape(s.get('job', ''))}</p>
    <dl><dt>Shot</dt><dd>{html.escape(s.get('shot', ''))}, {html.escape(s.get('camera', ''))}{talk}</dd>
    <dt>Says</dt><dd>{slots_html(s.get('vo', '')) or '<i>music only</i>'}</dd>
    <dt>On screen</dt><dd>{slots_html(s.get('on_screen_text', '')) or '<i>none</i>'}</dd>
    <dt>Shows</dt><dd>{slots_html(s.get('keyframe_prompt', ''))}</dd></dl>{filled}
  </div>
  <div class="pics">{pics}</div>
</section>""")
        clock += s["duration"]

    levers = "".join(f"<tr><th>{html.escape(k)}</th><td>{html.escape(v)}</td></tr>"
                     for k, v in t.get("levers", {}).items())
    hooks = "".join(f"<li><b>--hook {i}</b> {slots_html(h.get('vo', ''))}</li>"
                    for i, h in enumerate(t.get("hooks", []), 1))
    slot_rows = "".join(f"<tr><th><span class='slot'>{k}</span></th><td>{html.escape(v)}</td></tr>"
                        for k, v in t.get("slots", {}).items())
    legend = "".join(f'<span><i style="background:{c}"></i>{n}</span>' for n, c, _ in STAGES)
    src = t.get("source", {})
    page = f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(t['name'])} breakdown</title><style>
body{{font:15px/1.5 -apple-system,Helvetica,Arial,sans-serif;max-width:980px;margin:32px auto;padding:0 18px;color:#1c1c1e}}
h1{{font-size:28px;margin:0}} .src{{color:#666;margin:4px 0 18px}} .formula{{font-size:16px;margin:10px 0}}
.strip{{display:flex;height:34px;border-radius:6px;overflow:hidden;margin:18px 0 6px}}
.seg{{color:#fff;font-size:11px;display:flex;align-items:center;justify-content:center;border-right:2px solid #fff;overflow:hidden;white-space:nowrap}}
.legend span{{margin-right:14px;font-size:12px;color:#555}} .legend i{{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}}
.beat{{display:flex;gap:18px;border-left:4px solid var(--c);padding:14px 16px;margin:14px 0;background:#fafafa;border-radius:0 8px 8px 0}}
.meta{{flex:1}} .time{{font:600 12px ui-monospace,monospace;color:#666}} .stage{{font-size:11px;font-weight:700;color:var(--c);text-transform:uppercase;margin-left:8px}}
h3{{margin:2px 0 6px;font-size:18px;text-transform:capitalize}} .job{{font-weight:600;margin:0 0 8px}}
dl{{display:grid;grid-template-columns:80px 1fr;gap:3px 10px;margin:0;font-size:13.5px}} dt{{color:#777}} dd{{margin:0}}
.slot{{background:#fff3c4;border:1px solid #e8d27a;border-radius:4px;padding:0 4px;font:600 12px ui-monospace,monospace}}
.filled{{margin-top:8px;font-size:13px;color:#333;background:#eef4ff;padding:6px 8px;border-radius:6px}}
.pics{{display:flex;gap:8px}} figure{{margin:0;width:150px}} img{{width:150px;border-radius:6px;display:block}}
figcaption{{font-size:11px;color:#777;text-align:center}} table{{border-collapse:collapse;width:100%;font-size:13.5px}}
th{{text-align:left;vertical-align:top;padding:5px 10px 5px 0;width:150px;text-transform:capitalize}} td{{padding:5px 0;border-bottom:1px solid #eee}}
h2{{margin-top:34px;font-size:19px}} @media(max-width:640px){{.beat{{flex-direction:column}}}}
</style></head><body>
<h1>{html.escape(t['name'])}</h1>
<div class="src">Built from: {html.escape(src.get('brand', ''))} · {src.get('duration', '')} s original · template runs ~{total:.0f} s
{(' · ' + html.escape(src.get('note', ''))) if src.get('note') else ''}</div>
<div class="formula"><b>Formula:</b> {html.escape(t.get('formula', ''))}</div>
<div><b>Why it works:</b> {html.escape(t.get('why_it_works', ''))}</div>
<div class="strip">{''.join(strip)}</div><div class="legend">{legend}</div>
<h2>Beat by beat</h2>{''.join(cards)}
<h2>What to test</h2><p>Change one of these per variant, so a winner tells you what worked.</p><table>{levers}</table>
<h2>Hook variants</h2><ul>{hooks}</ul><p>Each remakes only the opening shot; the rest of the ad is reused.</p>
<h2>Slots</h2><p>Everything highlighted above changes per product. Edit <code>{html.escape(a.template)}</code> to change the structure itself.</p>
<table>{slot_rows}</table>
</body></html>"""
    out = (made if made else ROOT / "work" / t["name"]) / "breakdown.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page)
    print(out)


if __name__ == "__main__":
    main()
