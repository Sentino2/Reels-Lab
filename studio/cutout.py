"""Cut the speaker out of a talking clip, for words that sit behind the head.

    python3 studio/cutout.py --in clip.mp4 --out matte.webm [--seconds 12]

rembg with the birefnet-portrait model (CPU, a few seconds a frame; the model,
~1 GB, downloads once). Keeps the soft alpha edge so hair doesn't look chopped.
Writes a VP9 webm with alpha (what Remotion's transparent OffthreadVideo reads)
and prints {"headTop": share of frame height} measured in the middle 40% of the
frame, so a raised hand doesn't count.
"""
import argparse, json, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument("--in", dest="src", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--seconds", type=float, default=12)
ap.add_argument("--fps", type=int, default=30)
ap.add_argument("--model", default="birefnet-portrait")
a = ap.parse_args()

from rembg import new_session, remove  # noqa: E402

tmp = tempfile.mkdtemp(prefix="cutout-")
subprocess.run(["ffmpeg", "-v", "error", "-i", a.src, "-t", str(a.seconds), "-vf", f"fps={a.fps}", os.path.join(tmp, "f%05d.png")], check=True)
frames = sorted(f for f in os.listdir(tmp) if f.startswith("f"))
print(f"{len(frames)} frames, model {a.model}", file=sys.stderr, flush=True)
session = new_session(a.model)
tops = []
for i, f in enumerate(frames):
    im = Image.open(os.path.join(tmp, f)).convert("RGB")
    mask = remove(im, session=session, only_mask=True, post_process_mask=False)
    rgba = im.copy()
    rgba.putalpha(mask)
    rgba.save(os.path.join(tmp, "a" + f[1:]))
    m = np.asarray(mask, dtype=np.float32) / 255
    w = m.shape[1]
    mid = m[:, int(w * 0.3): int(w * 0.7)]
    rows = np.where(mid.max(axis=1) > 0.5)[0]
    if rows.size:
        tops.append(rows[0] / m.shape[0])
    if i % 10 == 0:
        print(f"frame {i + 1}/{len(frames)}", file=sys.stderr, flush=True)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(a.fps), "-i", os.path.join(tmp, "a%05d.png"), "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "2M", "-auto-alt-ref", "0", a.out], check=True)
print(json.dumps({"headTop": float(np.median(tops)) if tops else None, "frames": len(frames)}))
