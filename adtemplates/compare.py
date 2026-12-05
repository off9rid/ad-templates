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
    label = (f"drawtext=fontfile='{FONT}':text='{{}}':fontsize=34:fontcolor=white:box=1:boxcolor=black@0.7:"
             f"boxborderw=14:x=(w-text_w)/2:y=40")
    fc = (f"[0:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1,"
          f"{label.format(a.left)}[l];"
          f"[1:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1,"
          f"{label.format(a.right)}[r];[l][r]hstack=inputs=2,fps=30[v]")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", a.original, "-i", a.new, "-filter_complex", fc,
                    "-map", "[v]", "-map", "1:a?", "-shortest", "-c:v", "libx264", "-crf", "19",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", str(out)], check=True)
    print(out)


if __name__ == "__main__":
    main()
