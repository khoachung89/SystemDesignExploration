"""ffmpeg / ffprobe wrappers. Each function does one step of the graph."""
import json
import subprocess
from pathlib import Path

from . import config


class MediaError(Exception):
    pass


def _run(cmd: list[str], timeout: int = 1800) -> str:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        tail = "\n".join(p.stderr.strip().splitlines()[-4:])
        raise MediaError(f"{Path(cmd[0]).name} failed: {tail}")
    return p.stdout


def probe(src: Path) -> dict:
    out = _run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(src)], 120)
    info = json.loads(out)
    video = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    if not video:
        raise MediaError("file has no video stream")
    audio = any(s.get("codec_type") == "audio" for s in info.get("streams", []))
    duration = float(info.get("format", {}).get("duration") or video.get("duration") or 0)
    if duration <= 0:
        raise MediaError("could not read the duration")
    w, h = int(video["width"]), int(video["height"])
    # Phone videos are often stored sideways with a rotation flag.
    rot = 0
    for sd in video.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = abs(int(sd["rotation"]))
    if rot in (90, 270):
        w, h = h, w
    return {"duration_s": round(duration, 3), "width": w, "height": h, "has_audio": audio,
            "codec": video.get("codec_name"), "format": info.get("format", {}).get("format_name")}


def ladder_for(height: int) -> list[tuple[int, int]]:
    """Never upscale: keep rungs at or below the source, but always keep the
    lowest one so even a tiny file plays."""
    rungs = [r for r in config.LADDER if r[0] <= height]
    return rungs or [config.LADDER[0]]


def transcode_hls(src: Path, out: Path, height: int, kbps: int, has_audio: bool) -> dict:
    """One rendition as HLS: H.264 + AAC in MPEG-TS segments.

    Key frames are forced every SEGMENT_SECONDS on every rendition, so all
    renditions cut at the same instants and the player can switch quality at
    any segment boundary without a glitch."""
    out.mkdir(parents=True, exist_ok=True)
    seg = config.SEGMENT_SECONDS
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(src),
           "-vf", f"scale=-2:{height}:flags=bicubic,format=yuv420p",
           "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main",
           "-b:v", f"{kbps}k", "-maxrate", f"{int(kbps * 1.07)}k", "-bufsize", f"{kbps * 2}k",
           "-force_key_frames", f"expr:gte(t,n_forced*{seg})", "-sc_threshold", "0",
           "-threads", "2"]
    if has_audio:
        cmd += ["-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "48000"]
    else:
        cmd += ["-an"]
    cmd += ["-f", "hls", "-hls_time", str(seg), "-hls_playlist_type", "vod",
            "-hls_segment_filename", str(out / "seg_%04d.ts"), str(out / "index.m3u8")]
    _run(cmd)
    segs = sorted(out.glob("seg_*.ts"))
    total = sum(p.stat().st_size for p in segs)
    dur = _playlist_duration(out / "index.m3u8")
    # Peak bitrate of any one segment is what HLS calls BANDWIDTH.
    peak = 0
    for p, d in zip(segs, _segment_durations(out / "index.m3u8")):
        if d > 0:
            peak = max(peak, p.stat().st_size * 8 / d)
    probe_out = probe(segs[0]) if segs else {"width": 0, "height": height}
    return {"height": height, "width": probe_out["width"], "kbps_target": kbps,
            "segments": len(segs), "bytes": total,
            "avg_bps": int(total * 8 / dur) if dur else 0, "peak_bps": int(peak)}


def _segment_durations(playlist: Path) -> list[float]:
    out = []
    for line in playlist.read_text().splitlines():
        if line.startswith("#EXTINF:"):
            out.append(float(line[8:].split(",")[0]))
    return out


def _playlist_duration(playlist: Path) -> float:
    return sum(_segment_durations(playlist))


def thumbnail(src: Path, dest: Path, duration: float) -> None:
    at = max(0.0, min(duration * 0.25, duration - 0.5))
    dest.parent.mkdir(parents=True, exist_ok=True)
    _run(["ffmpeg", "-v", "error", "-y", "-ss", f"{at:.2f}", "-i", str(src), "-frames:v", "1",
          "-vf", "scale=480:-2", "-q:v", "4", str(dest)], 120)


def storyboard(src: Path, dest: Path, duration: float, tiles: int = 10) -> dict:
    """A strip of small frames for the seek bar preview."""
    step = max(duration / tiles, 0.5)
    dest.parent.mkdir(parents=True, exist_ok=True)
    _run(["ffmpeg", "-v", "error", "-y", "-i", str(src),
          "-vf", f"fps=1/{step:.3f},scale=160:-2,tile={tiles}x1",
          "-frames:v", "1", "-q:v", "5", str(dest)], 300)
    return {"tiles": tiles, "step_s": round(step, 3)}


def master_playlist(renditions: list[dict], has_audio: bool) -> str:
    codecs = "avc1.4d401f,mp4a.40.2" if has_audio else "avc1.4d401f"
    lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"]
    for r in sorted(renditions, key=lambda r: r["height"]):
        bw = max(r["peak_bps"], r["avg_bps"]) * 11 // 10  # 10% headroom
        lines.append(f'#EXT-X-STREAM-INF:BANDWIDTH={bw},AVERAGE-BANDWIDTH={r["avg_bps"]},'
                     f'RESOLUTION={r["width"]}x{r["height"]},CODECS="{codecs}"')
        lines.append(f'{r["height"]}p/index.m3u8')
    return "\n".join(lines) + "\n"


def make_demo(dest: Path, seconds: int, size: str, pattern: str, freq: int) -> None:
    """A synthetic clip with picture and sound, so the demo needs no real video."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    _run(["ffmpeg", "-v", "error", "-y",
          "-f", "lavfi", "-t", str(seconds), "-i", f"{pattern}=size={size}:rate=30",
          "-f", "lavfi", "-t", str(seconds), "-i", f"sine=frequency={freq}:beep_factor=4",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", str(dest)], 300)
