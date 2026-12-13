"""Voice Studio processor: one raw take in, a clean cut voiceover out.

    python3 studio/process.py --take take.webm --script script.json --out dir/

1. Master: high-pass, denoise, gentle compression, loudness to -16 LUFS.
2. Words: Whisper word timestamps (faster-whisper if installed, else openai-whisper).
3. Snap: every word start is moved onto the point where the audio actually gets
   loud. Whisper tends to start words ~0.1s early; a caption 3 frames late or
   early is felt.
4. Align to the script: each script line is matched against what was said. If
   a line was said more than once (a flub, then a retake), the LAST clean pass
   before the next line wins.
5. Cut: only the chosen passes are kept, pauses inside a line are tightened,
   lines are joined in script order with a short breath between them.

Writes: vo.wav (48 kHz mono, mastered, cut), voice.json (lines + words on the
cut timeline, script spelling) and prints a JSON report on stdout.

Stops rather than guesses: a line that can't be found is reported as missing,
never invented.
"""
import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import wave

import numpy as np

SR = 48000
ASR_SR = 16000
NUMS = {"0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine", "10": "ten", "11": "eleven", "12": "twelve", "20": "twenty", "24": "twenty-four", "100": "hundred"}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def norm(w: str) -> str:
    w = w.lower().replace("’", "'")
    w = re.sub(r"[^\w'/-]", "", w)
    return NUMS.get(w, w)


def tokens(text: str):
    """script words, split like speech: '24/7' -> ['24','7'], 'twenty-four' stays one"""
    out = []
    for raw in text.split():
        for part in re.split(r"/", raw):
            if re.sub(r"\W", "", part):
                out.append(part)
    return out


def ffmpeg_pcm(src: str, sr: int, filters: str | None = None) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-i", src, "-ac", "1", "-ar", str(sr)]
    if filters:
        cmd += ["-af", filters]
    cmd += ["-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def master(src: str) -> np.ndarray:
    chain = ",".join([
        "highpass=f=80",
        "afftdn=nf=-28:tn=1",
        "acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=2",
        "loudnorm=I=-16:TP=-1.5:LRA=9",
    ])
    a = ffmpeg_pcm(src, SR, chain)
    # loudnorm upsamples internally; resampled back by -ar. Guard against clipping.
    peak = float(np.max(np.abs(a))) if a.size else 0
    if peak > 0.89:
        a *= 0.89 / peak
    return a


def transcribe(src: str, language: str, model_name: str):
    audio = ffmpeg_pcm(src, ASR_SR)
    words = []
    try:
        from faster_whisper import WhisperModel  # type: ignore

        log(f"faster-whisper {model_name}")
        m = WhisperModel(model_name, device="cpu", compute_type="int8")
        # array, not a path; no initial prompt (a prompt can make it drop words)
        segs, _ = m.transcribe(audio, language=language, word_timestamps=True, vad_filter=False)
        for s in segs:
            for w in s.words or []:
                words.append({"w": w.word.strip(), "start": float(w.start), "end": float(w.end), "p": float(w.probability)})
        return words, len(audio) / ASR_SR
    except Exception as e:  # missing package or model download blocked
        log(f"faster-whisper unavailable ({type(e).__name__}: {str(e)[:120]}), trying openai-whisper")
    import whisper  # type: ignore

    m = whisper.load_model(model_name)
    r = m.transcribe(audio, language=language, word_timestamps=True, fp16=False)
    for s in r["segments"]:
        for w in s.get("words", []):
            words.append({"w": w["word"].strip(), "start": float(w["start"]), "end": float(w["end"]), "p": float(w.get("probability", 1))})
    return words, len(audio) / ASR_SR


def envelope(a: np.ndarray, hop=0.005):
    n = int(SR * hop)
    frames = len(a) // n
    e = np.sqrt(np.mean(a[: frames * n].reshape(frames, n) ** 2, axis=1) + 1e-12)
    return e, hop


def snap(words, a: np.ndarray):
    """move each start onto the first rise above the local speech threshold"""
    env, hop = envelope(a)
    floor = float(np.percentile(env, 15))
    moved = 0
    for i, w in enumerate(words):
        lo = max(0, int((w["start"] - 0.08) / hop))
        hi = min(len(env), int((w["start"] + 0.2) / hop))
        if hi <= lo:
            continue
        seg = env[lo:hi]
        thr = max(floor * 3, float(seg.max()) * 0.12)  # low: fricatives (f, s, h) are quiet
        idx = np.argmax(seg > thr) if np.any(seg > thr) else None
        if idx is None:
            continue
        t = (lo + int(idx)) * hop
        prev_end = words[i - 1]["end"] if i else 0
        t = max(t, prev_end)
        if t - w["start"] > 0.12:  # never push a start late by more than ~3.5 frames
            t = w["start"] + 0.12
        if abs(t - w["start"]) > 0.005:
            moved += 1
        w["start"] = min(t, w["end"] - 0.04)
    return moved


def find_passes(spoken, line_toks, start):
    """every window of the spoken words that reads like this line, from `start` on"""
    n = len(line_toks)
    out = []
    if n == 0:
        return out
    sn = [norm(w["w"]) for w in spoken]
    target = [norm(t) for t in line_toks]
    for i in range(start, len(spoken)):
        if sn[i] not in target[:3] and difflib.SequenceMatcher(None, [sn[i]], target[:1]).ratio() < 1:
            continue  # a pass starts on one of the first words of the line
        best = None
        for L in range(max(1, n - 3), n + 4):
            j = i + L
            if j > len(spoken):
                break
            r = difflib.SequenceMatcher(None, sn[i:j], target, autojunk=False).ratio()
            if best is None or r > best[0]:
                best = (r, i, j)
        if best and best[0] >= 0.6:
            out.append({"ratio": best[0], "i": best[1], "j": best[2]})
    # drop windows contained in a better overlapping one
    out.sort(key=lambda p: (-p["ratio"], p["i"]))
    kept = []
    for p in out:
        if all(p["j"] <= k["i"] or p["i"] >= k["j"] for k in kept):
            kept.append(p)
    return sorted(kept, key=lambda p: p["i"])


def align_words(spoken_slice, line_toks):
    """script spelling, spoken timing. A fixed word keeps the time of the word it replaces."""
    sn = [norm(w["w"]) for w in spoken_slice]
    tn = [norm(t) for t in line_toks]
    out = [None] * len(line_toks)
    sm = difflib.SequenceMatcher(None, sn, tn, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag in ("equal", "replace"):
            for k in range(j2 - j1):
                src = spoken_slice[min(i1 + k * max(1, (i2 - i1)) // max(1, (j2 - j1)), i2 - 1)] if i2 > i1 else None
                if src:
                    out[j1 + k] = {"w": line_toks[j1 + k], "start": src["start"], "end": src["end"], "heard": src["w"], "fixed": tag == "replace"}
    # interpolate script words that weren't heard
    for k, v in enumerate(out):
        if v is None:
            prev = next((out[x] for x in range(k - 1, -1, -1) if out[x]), None)
            nxt = next((out[x] for x in range(k + 1, len(out)) if out[x]), None)
            s = prev["end"] if prev else (nxt["start"] - 0.2 if nxt else spoken_slice[0]["start"])
            e = nxt["start"] if nxt else s + 0.2
            out[k] = {"w": line_toks[k], "start": s, "end": max(e, s + 0.05), "heard": None, "fixed": True}
    return out


def write_wav(path, a: np.ndarray):
    pcm = (np.clip(a, -1, 1) * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--take", required=True)
    ap.add_argument("--script", required=True, help="json: {language, lines:[{key,text}]}")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default=os.environ.get("REEL_WHISPER", "small"))
    ap.add_argument("--max-pause", type=float, default=0.32, help="pauses inside a line longer than this are tightened")
    ap.add_argument("--keep-pause", type=float, default=0.16)
    ap.add_argument("--gap", type=float, default=0.12, help="breath between lines")
    args = ap.parse_args()

    script = json.load(open(args.script))
    lines = script["lines"]
    os.makedirs(args.out, exist_ok=True)

    log("mastering…")
    a = master(args.take)
    log("transcribing…")
    spoken, _ = transcribe(args.take, script.get("language", "en"), args.model)
    if not spoken:
        print(json.dumps({"ok": False, "error": "no speech found in the take"}))
        return 2
    moved = snap(spoken, a)

    # choose the last clean pass of each line, before the next line's first pass
    passes = []
    pos = 0
    for li, line in enumerate(lines):
        toks = tokens(line["text"])
        cands = find_passes(spoken, toks, pos)
        nxt = None
        for later in lines[li + 1:]:
            nc = find_passes(spoken, tokens(later["text"]), pos)
            if nc:
                nxt = nc
                break
        limit = None
        if nxt:
            # the next line's first pass that starts after one of our candidates
            after = [p for p in nxt if not cands or p["i"] >= cands[0]["j"]]
            limit = after[0]["i"] if after else None
        usable = [c for c in cands if limit is None or c["j"] <= limit]
        if not usable:
            passes.append({"line": li, "missing": True, "takes": 0})
            continue
        best = usable[-1]
        passes.append({"line": li, "i": best["i"], "j": best["j"], "ratio": best["ratio"], "takes": len(usable)})
        pos = best["j"]

    # assemble the cut
    out_parts = []
    out_lines = []
    out_words = []
    t_out = 0.0
    fade = int(0.008 * SR)
    gap = np.zeros(int(args.gap * SR), dtype=np.float32)
    kept_sec = 0.0
    for p in passes:
        line = lines[p["line"]]
        if p.get("missing"):
            continue
        ws = align_words(spoken[p["i"]: p["j"]], tokens(line["text"]))
        # spans of speech inside the line, with long pauses tightened
        spans = []
        s0 = max(0.0, ws[0]["start"] - 0.2)
        cur = [s0, ws[0]["end"]]
        for w in ws[1:]:
            if w["start"] - cur[1] > args.max_pause:
                spans.append((cur[0], cur[1] + args.keep_pause / 2))
                cur = [w["start"] - args.keep_pause / 2, w["end"]]
            else:
                cur[1] = max(cur[1], w["end"])
        spans.append((cur[0], cur[1] + 0.1))
        line_start = t_out
        mapping = []  # (src_from, src_to, dst_from)
        for (f, e) in spans:
            seg = a[int(f * SR): int(e * SR)].copy()
            if len(seg) > 2 * fade:
                seg[:fade] *= np.linspace(0, 1, fade)
                seg[-fade:] *= np.linspace(1, 0, fade)
            mapping.append((f, e, t_out))
            out_parts.append(seg)
            t_out += len(seg) / SR
            kept_sec += e - f

        def remap(t):
            for f, e, d in mapping:
                if t <= e:
                    return d + max(0.0, t - f)
            f, e, d = mapping[-1]
            return d + (e - f)

        for w in ws:
            out_words.append({"w": w["w"], "start": round(remap(w["start"]), 3), "end": round(remap(w["end"]), 3), "line": line["key"], "fixed": w["fixed"], "heard": w["heard"]})
        out_lines.append({"key": line["key"], "text": line["text"], "start": round(line_start, 3), "end": round(t_out, 3), "takes": p["takes"], "match": round(p["ratio"], 2)})
        out_parts.append(gap)
        t_out += len(gap) / SR

    if not out_parts:
        print(json.dumps({"ok": False, "error": "none of the script lines were found in the take"}))
        return 2
    cut = np.concatenate(out_parts)
    write_wav(os.path.join(args.out, "vo.wav"), cut)
    voice = {"file": "vo.wav", "duration": round(len(cut) / SR, 3), "lines": out_lines, "words": out_words}
    json.dump(voice, open(os.path.join(args.out, "voice.json"), "w"), indent=1, ensure_ascii=False)

    raw_len = len(a) / SR
    report = {
        "ok": True,
        "raw_seconds": round(raw_len, 2),
        "cut_seconds": voice["duration"],
        "removed_seconds": round(raw_len - voice["duration"], 2),
        "words_heard": len(spoken),
        "starts_snapped": moved,
        "lines": [
            {"key": lines[p["line"]]["key"], "missing": bool(p.get("missing")), "takes": p.get("takes", 0), "match": round(p.get("ratio", 0), 2)}
            for p in passes
        ],
        "fixed_words": [w for w in out_words if w["fixed"]],
    }
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
