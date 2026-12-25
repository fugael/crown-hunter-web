"""Reproducible ear-comfort mastering & prime-length seamless loop builder.

Uses only imageio_ffmpeg + numpy on the existing CC0/Public Domain .ogg files
in public/assets/audio/. Zero synthetic oscillators are generated.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

import imageio_ffmpeg
import numpy as np

SR = 44100
ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "public" / "assets" / "audio"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()

AMBIENCE_LOOP_SPECS: dict[str, dict[str, float | str]] = {
    "ambience/wind_cliff_loop.ogg": {
        "target_sec": 23.0,
        "target_rms_db": -23.5,
        "max_peak_db": -3.0,
        "lp_hz": 3400,
        "filter": "highpass=f=45,lowpass=f=3400,equalizer=f=3200:t=q:w=1.1:g=-3.5",
        "stereo_shift_sec": 1.73,
        "crossfade_sec": 2.2,
    },
    "ambience/dark_drone_loop.ogg": {
        "target_sec": 19.0,
        "target_rms_db": -23.5,
        "max_peak_db": -3.0,
        "lp_hz": 2400,
        "filter": "highpass=f=40,lowpass=f=2400,equalizer=f=3200:t=q:w=1.1:g=-3.5",
        "stereo_shift_sec": 1.37,
        "crossfade_sec": 2.2,
    },
    "ambience/campfire_loop.ogg": {
        "target_sec": 17.0,
        "target_rms_db": -21.5,
        "max_peak_db": -2.5,
        "lp_hz": 4600,
        "filter": "highpass=f=45,lowpass=f=4600,equalizer=f=3200:t=q:w=1.1:g=-3.5,equalizer=f=4500:t=q:w=1.4:g=-3.5",
        "stereo_shift_sec": 1.19,
        "crossfade_sec": 1.8,
    },
}

EXTRA_SOFT_SET = {
    "sfx/sweet_spot_chime.ogg",
}

HARSH_2_5K_SET = {
    "sfx/arrow_hit_head.ogg",
    "sfx/arrow_ricochet.ogg",
    "sfx/parry_trigger.ogg",
    "sfx/twig_craft.ogg",
    "sfx/overdraw_strain.ogg",
    "sfx/armor_break.ogg",
    "sfx/disruptor_hit.ogg",
    "sfx/boss_bell_deafen.ogg",
    "ui/ui_click.ogg",
    "ui/relic_upgrade.ogg",
    "ui/ui_relic_upgrade.ogg",
    "ui/page_turn.ogg",
}

VOICE_SET = {
    "voices/raven_call_1.ogg",
    "voices/crow_call_2.ogg",
    "voices/crow_call_3.ogg",
    "voices/crow_call_4.ogg",
}


def decode_stereo(path: Path) -> np.ndarray:
    cmd = [
        FFMPEG,
        "-v",
        "error",
        "-i",
        str(path),
        "-f",
        "f32le",
        "-ac",
        "2",
        "-ar",
        str(SR),
        "-",
    ]
    raw = subprocess.check_output(cmd)
    pcm = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()
    return pcm


def get_channel_count(path: Path) -> int:
    data = path.read_bytes()
    return data[39] if len(data) > 40 and data[:4] == b"OggS" else 0


def decode_mono_raw_channels(path: Path) -> np.ndarray:
    cmd = [
        FFMPEG,
        "-v",
        "error",
        "-i",
        str(path),
        "-f",
        "f32le",
        "-ac",
        "1",
        "-ar",
        str(SR),
        "-",
    ]
    raw = subprocess.check_output(cmd)
    return np.frombuffer(raw, dtype=np.float32).copy()


def apply_ffmpeg_filter(pcm: np.ndarray, af_chain: str) -> np.ndarray:
    channels = pcm.shape[1]
    cmd = [
        FFMPEG,
        "-v",
        "error",
        "-f",
        "f32le",
        "-ar",
        str(SR),
        "-ac",
        str(channels),
        "-i",
        "-",
        "-af",
        af_chain,
        "-f",
        "f32le",
        "-ac",
        str(channels),
        "-ar",
        str(SR),
        "-",
    ]
    out = subprocess.check_output(cmd, input=pcm.astype(np.float32).tobytes())
    return np.frombuffer(out, dtype=np.float32).reshape(-1, channels).copy()


def encode_ogg(pcm: np.ndarray, out_path: Path, quality: str = "5") -> None:
    channels = pcm.shape[1]
    with tempfile.NamedTemporaryFile(
        dir=str(out_path.parent), suffix=".ogg", delete=False
    ) as tmp:
        tmp_path = Path(tmp.name)
    try:
        cmd = [
            FFMPEG,
            "-y",
            "-v",
            "error",
            "-f",
            "f32le",
            "-ar",
            str(SR),
            "-ac",
            str(channels),
            "-i",
            "-",
            "-c:a",
            "libvorbis",
            "-q:a",
            quality,
            "-ar",
            str(SR),
            str(tmp_path),
        ]
        subprocess.run(cmd, input=pcm.astype(np.float32).tobytes(), check=True)
        os.replace(tmp_path, out_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def extract_active_body(pcm: np.ndarray, rel_db: float = -34.0) -> np.ndarray:
    mono = np.sqrt(np.mean(pcm * pcm, axis=1))
    peak = float(np.max(mono))
    if peak < 1e-6:
        return pcm
    thresh = peak * (10 ** (rel_db / 20.0))
    win = int(0.05 * SR)
    kernel = np.ones(win, dtype=np.float32) / win
    env = np.convolve(mono, kernel, mode="same")
    idx = np.where(env >= thresh)[0]
    if len(idx) < int(1.0 * SR):
        return pcm
    start = int(idx[0])
    end = int(idx[-1]) + 1
    body = pcm[start:end].copy()
    return body if len(body) >= int(1.2 * SR) else pcm


def equal_power_crossfade_concat(chunks: list[np.ndarray], xf_samples: int) -> np.ndarray:
    if not chunks:
        return np.zeros((0, 2), dtype=np.float32)
    out = chunks[0].copy()
    for nxt in chunks[1:]:
        xf = min(xf_samples, len(out) // 3, len(nxt) // 3)
        if xf <= 0:
            out = np.concatenate([out, nxt], axis=0)
            continue
        t = np.linspace(0.0, np.pi * 0.5, xf, dtype=np.float32)[:, None]
        fade_out = np.cos(t)
        fade_in = np.sin(t)
        overlap = out[-xf:] * fade_out + nxt[:xf] * fade_in
        out = np.concatenate([out[:-xf], overlap, nxt[xf:]], axis=0)
    return out


def half_swap_seamless(pcm: np.ndarray, xf_samples: int) -> np.ndarray:
    n = len(pcm)
    if n < 8:
        return pcm
    mid = n // 2
    a = pcm[:mid]
    b = pcm[mid:]
    xf = min(xf_samples, len(a) // 3, len(b) // 3)
    t = np.linspace(0.0, np.pi * 0.5, xf, dtype=np.float32)[:, None]
    fade_out = np.cos(t)
    fade_in = np.sin(t)
    # Swapped order: tail of b crossfades into head of a
    overlap = b[-xf:] * fade_out + a[:xf] * fade_in
    return np.concatenate([b[:-xf], overlap, a[xf:]], axis=0)


def smooth_rms_level(
    pcm: np.ndarray,
    target_rms_db: float,
    max_gain_db: float = 16.0,
    min_gain_db: float = -8.0,
    window_sec: float = 1.6,
) -> np.ndarray:
    # Compute smooth mono RMS envelope using cumulative sum (fast O(N))
    power = np.mean(pcm * pcm, axis=1).astype(np.float64)
    # Use circular padding so leveling itself is seamless around the loop!
    win = max(64, int(window_sec * SR))
    half = win // 2
    padded = np.concatenate([power[-half:], power, power[:half]])
    csum = np.empty(len(padded) + 1, dtype=np.float64)
    csum[0] = 0.0
    np.cumsum(padded, out=csum[1:])
    mean_p = (csum[win:] - csum[:-win]) / win
    mean_p = mean_p[: len(pcm)]
    rms = np.sqrt(np.maximum(mean_p, 1e-10))
    target_lin = 10.0 ** (target_rms_db / 20.0)
    desired_gain = target_lin / rms
    max_g = 10.0 ** (max_gain_db / 20.0)
    min_g = 10.0 ** (min_gain_db / 20.0)
    gain = np.clip(desired_gain, min_g, max_g).astype(np.float32)[:, None]
    return pcm * gain


def soft_ceiling_normalize(
    pcm: np.ndarray,
    target_rms_db: float | None,
    max_peak_db: float,
) -> np.ndarray:
    out = pcm.copy()
    if target_rms_db is not None:
        rms = float(np.sqrt(np.mean(out * out) + 1e-12))
        target_rms = 10.0 ** (target_rms_db / 20.0)
        out *= target_rms / max(rms, 1e-6)
    peak_lin = 10.0 ** (max_peak_db / 20.0)
    cur_peak = float(np.max(np.abs(out)) + 1e-12)
    if cur_peak > peak_lin:
        # Gentle soft-knee tanh ceiling before hard peak clamp for warm transients
        if target_rms_db is not None:
            ratio = out / peak_lin
            out = (np.tanh(ratio * 0.92) / np.tanh(0.92 + 1e-6)) * peak_lin
            # Enforce exact peak ceiling
            p2 = float(np.max(np.abs(out)) + 1e-12)
            if p2 > peak_lin:
                out *= peak_lin / p2
        else:
            out *= peak_lin / cur_peak
    return out.astype(np.float32)


def make_wide_stereo(pcm: np.ndarray, is_mono_src: bool, shift_sec: float) -> np.ndarray:
    out = pcm.copy()
    diff = float(np.mean(np.abs(out[:, 0] - out[:, 1])))
    if is_mono_src or diff < 1e-4:
        shift = max(1, int(shift_sec * SR)) % len(out)
        left = out[:, 0]
        right = np.roll(left, shift)
        # Subtle complementary tilt via gentle mixing preserves mono compatibility
        out[:, 0] = left * 0.92 + right * 0.08
        out[:, 1] = right * 0.92 + left * 0.08
    return out


def build_seamless_loop(
    pcm: np.ndarray,
    is_mono_src: bool,
    target_sec: float,
    target_rms_db: float,
    max_peak_db: float,
    af_chain: str,
    stereo_shift_sec: float,
    crossfade_sec: float,
) -> np.ndarray:
    body = extract_active_body(pcm, rel_db=-26.0)
    # Keep only the steadier core if the source swells from silence into silence
    if len(body) > int(3.0 * SR):
        trim = int(0.2 * SR)
        body = body[trim:-trim]

    # Flatten major internal swells before tiling
    body = smooth_rms_level(body, target_rms_db=target_rms_db, max_gain_db=18.0, min_gain_db=-10.0, window_sec=1.2)
    body = make_wide_stereo(body, is_mono_src, stereo_shift_sec)

    xf_samples = min(int(crossfade_sec * SR), len(body) // 3)
    target_samples = int(target_sec * SR)
    # Overshoot by half-swap crossfade length so final length matches target_sec
    needed = target_samples + xf_samples + int(0.5 * SR)

    chunks: list[np.ndarray] = []
    total = 0
    idx = 0
    while total < needed:
        # Rotate each repeat deterministically so no internal swell lands periodically
        shift = int((idx * 0.37) * len(body)) % len(body)
        chunk = np.roll(body, shift, axis=0)
        # Subtle L/R swap on alternate repeats for organic width
        if idx % 2 == 1:
            chunk = chunk[:, [1, 0]].copy()
        chunks.append(chunk)
        total += len(chunk) - (xf_samples if idx > 0 else 0)
        idx += 1

    bed = equal_power_crossfade_concat(chunks, xf_samples)
    bed = bed[: target_samples + xf_samples]
    bed = half_swap_seamless(bed, xf_samples)
    bed = bed[:target_samples]

    # Smooth any micro-dips left from tiling, then EQ/LP filter
    bed = smooth_rms_level(bed, target_rms_db=target_rms_db, max_gain_db=10.0, min_gain_db=-8.0, window_sec=1.4)
    bed = apply_ffmpeg_filter(bed, af_chain)
    # Re-close the seam cleanly after IIR filtering (tiny 0.35s half-swap)
    bed = half_swap_seamless(bed, int(0.35 * SR))
    bed = soft_ceiling_normalize(bed, target_rms_db=target_rms_db, max_peak_db=max_peak_db)
    # Ensure exact zero-click wrap edge
    micro = min(128, len(bed) // 16)
    ramp = np.linspace(0.0, 1.0, micro, dtype=np.float32)[:, None]
    edge_avg = 0.5 * (bed[0:1] + bed[-1:])
    bed[:micro] = edge_avg * (1.0 - ramp) + bed[:micro] * ramp
    bed[-micro:] = bed[-micro:] * (1.0 - ramp) + edge_avg * ramp
    return bed


def apply_edge_fades(pcm: np.ndarray, fade_in_ms: float = 4.0, fade_out_ms: float = 10.0) -> np.ndarray:
    out = pcm.copy()
    fin = min(int(SR * fade_in_ms / 1000.0), len(out) // 6)
    fout = min(int(SR * fade_out_ms / 1000.0), len(out) // 4)
    if fin > 1:
        t = np.linspace(0.0, np.pi * 0.5, fin, dtype=np.float32)[:, None]
        out[:fin] *= np.sin(t)
    if fout > 1:
        t = np.linspace(0.0, np.pi * 0.5, fout, dtype=np.float32)[:, None]
        out[-fout:] *= np.cos(t)
    return out


def encode_with_peak_guard(pcm: np.ndarray, out_path: Path, max_decoded_peak_db: float = -1.2) -> float:
    headroom_db = -2.2
    for _ in range(4):
        scaled = soft_ceiling_normalize(pcm, target_rms_db=None, max_peak_db=headroom_db)
        encode_ogg(scaled, out_path, quality="5")
        check = decode_mono_raw_channels(out_path)
        pk_db = 20.0 * float(np.log10(np.max(np.abs(check)) + 1e-12))
        if pk_db <= max_decoded_peak_db:
            return pk_db
        headroom_db -= 1.5
    check = decode_mono_raw_channels(out_path)
    return 20.0 * float(np.log10(np.max(np.abs(check)) + 1e-12))


def measure_file(path: Path) -> tuple[float, int, float, float, float, float, float, float]:
    ch = get_channel_count(path)
    x = decode_mono_raw_channels(path)
    dur = len(x) / SR
    rms_db = 20.0 * float(np.log10(np.sqrt(np.mean(x * x) + 1e-12)))
    pk_db = 20.0 * float(np.log10(np.max(np.abs(x)) + 1e-12))
    jmp = float(abs(float(x[0] - x[-1])))
    edge_n = min(int(0.25 * SR), len(x) // 4)
    start_db = 20.0 * float(np.log10(np.sqrt(np.mean(x[:edge_n] ** 2) + 1e-12)))
    end_db = 20.0 * float(np.log10(np.sqrt(np.mean(x[-edge_n:] ** 2) + 1e-12)))
    win = int(0.5 * SR)
    if len(x) >= win * 4:
        blocks = [
            20.0 * float(np.log10(np.sqrt(np.mean(x[i : i + win] ** 2) + 1e-12)))
            for i in range(0, len(x) - win, win)
        ]
        dyn = max(blocks) - min(blocks)
    else:
        dyn = 0.0
    return dur, ch, rms_db, pk_db, jmp, start_db, end_db, dyn


def main() -> int:
    files = sorted(AUDIO_DIR.rglob("*.ogg"))
    print(f"Found {len(files)} .ogg files under {AUDIO_DIR}")
    if len(files) != 41:
        print(f"WARNING: expected 41 .ogg files, got {len(files)}")

    for path in files:
        rel = path.relative_to(AUDIO_DIR).as_posix()
        orig_ch = get_channel_count(path)
        pcm = decode_stereo(path)

        if rel in AMBIENCE_LOOP_SPECS:
            spec = AMBIENCE_LOOP_SPECS[rel]
            processed = build_seamless_loop(
                pcm=pcm,
                is_mono_src=(orig_ch == 1),
                target_sec=float(spec["target_sec"]),
                target_rms_db=float(spec["target_rms_db"]),
                max_peak_db=float(spec["max_peak_db"]),
                af_chain=str(spec["filter"]),
                stereo_shift_sec=float(spec["stereo_shift_sec"]),
                crossfade_sec=float(spec["crossfade_sec"]),
            )
            encode_with_peak_guard(processed, path, max_decoded_peak_db=-1.5)
        elif rel == "sfx/bow_draw_creak.ogg":
            processed = apply_ffmpeg_filter(
                pcm,
                "highpass=f=60,lowpass=f=4800,equalizer=f=3000:t=q:w=1.2:g=-3.5",
            )
            processed = half_swap_seamless(processed, int(0.45 * SR))
            processed = smooth_rms_level(
                processed, target_rms_db=-21.0, max_gain_db=8.0, min_gain_db=-6.0, window_sec=0.8
            )
            processed = soft_ceiling_normalize(processed, target_rms_db=-21.0, max_peak_db=-2.8)
            micro = min(128, len(processed) // 16)
            ramp = np.linspace(0.0, 1.0, micro, dtype=np.float32)[:, None]
            edge_avg = 0.5 * (processed[0:1] + processed[-1:])
            processed[:micro] = edge_avg * (1.0 - ramp) + processed[:micro] * ramp
            processed[-micro:] = processed[-micro:] * (1.0 - ramp) + edge_avg * ramp
            encode_with_peak_guard(processed, path, max_decoded_peak_db=-1.5)
        elif rel == "sfx/heartbeat_loop.ogg":
            processed = apply_ffmpeg_filter(
                pcm,
                "lowpass=f=650,equalizer=f=3000:t=q:w=1.2:g=-3.0",
            )
            processed = apply_edge_fades(processed, fade_in_ms=6.0, fade_out_ms=10.0)
            processed = soft_ceiling_normalize(processed, target_rms_db=None, max_peak_db=-2.8)
            encode_with_peak_guard(processed, path, max_decoded_peak_db=-1.5)
        else:
            if rel in EXTRA_SOFT_SET:
                af = "equalizer=f=3400:t=q:w=1.1:g=-6.5,highshelf=f=5000:g=-7.5,lowpass=f=7500"
            elif rel in HARSH_2_5K_SET:
                af = "equalizer=f=3200:t=q:w=1.2:g=-5.0,highshelf=f=5500:g=-5.5"
            elif rel in VOICE_SET:
                af = "highpass=f=110,equalizer=f=3200:t=q:w=1.2:g=-4.5,lowpass=f=6500"
            else:
                af = "equalizer=f=3200:t=q:w=1.3:g=-2.0"
            processed = apply_ffmpeg_filter(pcm, af)
            processed = apply_edge_fades(processed, fade_in_ms=4.0, fade_out_ms=10.0)
            encode_with_peak_guard(processed, path, max_decoded_peak_db=-1.4)

    # Final verification report
    clip_count = 0
    click_count = 0
    tiny_count = 0
    print("\nFILE                               |   DUR | CH |  RMSdB |  PKdB | EDGE_JMP | DYNdB | S/E_DIFF")
    for path in files:
        rel = path.relative_to(AUDIO_DIR).as_posix()
        dur, ch, rms_db, pk_db, jmp, s_db, e_db, dyn = measure_file(path)
        size = path.stat().st_size
        if pk_db > -0.8:
            clip_count += 1
        if jmp > 0.02:
            click_count += 1
        if size <= 1000:
            tiny_count += 1
        print(
            f"{rel:<34} | {dur:5.2f} | {ch:2d} | {rms_db:6.1f} | {pk_db:5.1f} | {jmp:8.4f} | {dyn:5.1f} | {abs(s_db - e_db):5.1f}dB"
        )

    print(
        f"\nSUMMARY: total={len(files)}, clip(>-0.8dB)={clip_count}, click(>0.02)={click_count}, tiny(<=1KB)={tiny_count}"
    )
    return 0 if (clip_count == 0 and click_count == 0 and tiny_count == 0) else 1


if __name__ == "__main__":
    sys.exit(main())
