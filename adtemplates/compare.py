"""Put the original ad and the new one side by side (for posting).

    python -m adtemplates.compare work/drsquatch/ad.mp4 out/drsquatch-hydra-bottle/final.mp4

Audio comes from the new ad. Output: <new ad folder>/side_by_side.mp4
"""
import argparse
import pathlib
import subprocess

FONT = "/System/Library/Fonts/Supplemental/Arial Black.ttf"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("original")
    ap.add_argument("new")
    ap.add_argument("--left", default="ORIGINAL")
    ap.add_argument("--right", default="REMADE FOR MY PRODUCT")
    a = ap.parse_args(argv)
    out = pathlib.Path(a.new).parent / "side_by_side.mp4"
    # size each half to the new ad's shape, with a strip on top for the label
    w, h = map(int, subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                    "stream=width,height", "-of", "csv=p=0", a.new],
                                   capture_output=True, text=True, check=True).stdout.strip().split(","))
    cw, ch = 720, int(720 * h / w) // 2 * 2
    label = (f"drawtext=fontfile='{FONT}':text='{{}}':fontsize=34:fontcolor=white:"
             f"x=(w-text_w)/2:y=(90-text_h)/2")
    half = (f"scale={cw}:{ch}:force_original_aspect_ratio=decrease,pad={cw}:{ch}:(ow-iw)/2:(oh-ih)/2,"
            f"pad={cw}:{ch + 90}:0:90,setsar=1,")
    fc = (f"[0:v]{half}{label.format(a.left)}[l];[1:v]{half}{label.format(a.right)}[r];"
          f"[l][r]hstack=inputs=2,fps=30[v]")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", a.original, "-i", a.new, "-filter_complex", fc,
                    "-map", "[v]", "-map", "1:a?", "-shortest", "-c:v", "libx264", "-crf", "19",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", str(out)], check=True)
    print(out)


if __name__ == "__main__":
    main()
