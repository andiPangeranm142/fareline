"""FareLine demo video: deterministic Pillow frame-by-frame motion.

1920x1080 at 30fps, piped to FFmpeg. One narration sentence per scene,
scene duration measured from the real cloned-voice audio file. Moving
route-line background from the first frame, eased product captures sliding
in, small bottom subtitles with word highlight following sentence progress.
Real product screenshots and real testnet transaction hashes only.
"""
import math
import os
import subprocess
import wave

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SHOTS = os.path.join(ROOT, "docs", "screenshots")
AUDIO = os.path.join(HERE, "audio")
W, H, FPS = 1920, 1080, 30
PAD = 0.45

COBALT = (18, 58, 158)
DEEP = (11, 37, 102)
SIGNAL = (255, 212, 0)
WHITE = (255, 255, 255)
LIGHT = (201, 214, 255)
INK = (16, 20, 31)
GREEN = (13, 122, 63)
BOLD = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
REGULAR = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"

# audio file, subtitle sentence, kicker, headline, screenshot, crop, station, stamp
SCENES = [
    ("seg1.wav", "The gate has no signal. The fare still clears. This is FareLine.",
     "FareLine", "The gate has no signal.\nThe fare still clears.", None, None, 1, None),
    ("seg2.wav", "A passenger locks funds in a Soroban vault on Stellar testnet, and registers a device key with hard spending caps.",
     "Passenger", "Lock funds.\nHard caps on chain.", "pass-locked-mobile.png", (0.55, 0.73), 0, None),
    ("seg3a.wav", "Then the network can die.",
     "Offline slip", "Then the network\ncan die.", "ticket-mobile.png", (0.66, 0.86), 0, None),
    ("seg3b.wav", "The phone signs a fare slip offline.",
     "Offline slip", "Signed on the phone.\nNo network needed.", "ticket-mobile.png", (0.66, 0.86), 0, None),
    ("seg3c1.wav", "It binds the route and the zone.",
     "Offline slip", "Route and zone\nbound in the slip.", "ticket-mobile.png", (0.70, 0.88), 0, None),
    ("seg3c2.wav", "The fare, the gate, and a nonce.",
     "Offline slip", "Fare, gate and nonce\nbound too.", "ticket-mobile.png", (0.70, 0.88), 0, None),
    ("seg4a.wav", "At the gate, offline mode cuts every network call.",
     "Gate validator", "Offline mode cuts\nevery network call.", "gate-accept-mobile.png", (0.42, 0.62), 1, None),
    ("seg4b.wav", "The validator still checks the signature, the fare table, the caps, and the expiry. Accept.",
     "Gate validator", "Every check named.\nStill ACCEPT.", "gate-accept-mobile.png", (0.48, 0.68), 1, "ACCEPT"),
    ("seg5a.wav", "Show the same slip twice, and the gate rejects it locally.",
     "Attack checks", "Replay rejected\nat the gate.", "limits-mobile.png", (0.32, 0.50), 3, "REJECT"),
    ("seg5b.wav", "Tamper with the fare, and the signature breaks.",
     "Attack checks", "Tamper breaks\nthe signature.", "limits-mobile.png", (0.40, 0.58), 3, "REJECT"),
    ("seg6a.wav", "When signal returns, queued slips settle in one batch.",
     "Settlement", "Queued slips settle\nin one batch.", "settled-mobile.png", (0.48, 0.84), 1, None),
    ("seg6b.wav", "The vault checks every signature again, and burns each nonce.",
     "Settlement", "Signatures checked again.\nNonces burned.", "settled-mobile.png", (0.54, 0.90), 1, None),
    ("seg6c1.wav", "It pays the gate",
     "Settlement", "Paid to the gate.", "operator-mobile.png", (0.26, 0.44), 2, None),
    ("seg6c2.wav", "through its muxed W address.",
     "Settlement", "Through its muxed\nW address.", "operator-mobile.png", (0.26, 0.44), 2, None),
    ("seg7a.wav", "The operator reads reconciliation per gate and per route.",
     "Operator", "Reconciliation per gate\nand per route.", "operator-mobile.png", (0.26, 0.44), 2, None),
    ("seg7b.wav", "Straight from the chain.",
     "Operator", "Straight\nfrom the chain.", "operator-mobile.png", (0.34, 0.52), 2, None),
    ("seg8a.wav", "No offline magic.",
     "Honest limits", "No offline magic.", None, None, 3, None),
    ("seg8b1.wav", "Locked funds and hard caps.",
     "FareLine", "Locked funds\nand hard caps.", None, None, 2, None),
    ("seg8b2.wav", "Honest limits. FareLine.",
     "FareLine", "Honest limits.\nFareLine.", None, None, 2, None),
]

PROOF_LINE = "Settle tx a29ebd0e...c354cb262 - vault CDT6L3P7...JUPYLE - Stellar testnet"


def font(path, size):
    return ImageFont.truetype(path, size)


def audio_duration(path):
    with wave.open(path) as handle:
        return handle.getnframes() / handle.getframerate()


def ease_out(t):
    return 1 - (1 - t) ** 3


def ease_stamp(t):
    # Overshoot settle for the verdict stamp.
    return 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2 if t < 1 else 1


def wrap(draw, text, fnt, width):
    lines, current = [], ""
    for word in text.split():
        trial = f"{current} {word}".strip()
        if draw.textlength(trial, font=fnt) <= width:
            current = trial
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def draw_background(draw, frame_index):
    draw.rectangle([0, 0, W, H], fill=DEEP)
    # Moving diagonal route tracks from the first frame.
    offset = (frame_index * 3) % 240
    for i in range(-6, 16):
        x = i * 240 + offset
        draw.line([x, H, x + 520, 0], fill=(16, 48, 128), width=26)
    # Drifting station dots.
    for i in range(14):
        x = (i * 173 + frame_index * 2) % (W + 80) - 40
        y = 120 + (i * 67) % 760
        r = 7 + (i % 3) * 3
        draw.ellipse([x - r, y - r, x + r, y + r], outline=(46, 84, 180), width=4)


def draw_route_line(draw, x, y, width, active, progress):
    draw.rounded_rectangle([x, y, x + width, y + 10], radius=5, fill=(46, 84, 180))
    filled = int(width * progress)
    if filled > 10:
        draw.rounded_rectangle([x, y, x + filled, y + 10], radius=5, fill=SIGNAL)
    labels = ["Passenger", "Gate", "Operator", "Limits"]
    for i in range(4):
        cx = x + int(width * i / 3)
        r = 24 if i == active else 17
        fill = SIGNAL if i == active else DEEP
        draw.ellipse([cx - r, y + 5 - r, cx + r, y + 5 + r], fill=fill, outline=WHITE, width=6)
        label_font = font(BOLD, 30)
        tw = draw.textlength(labels[i], font=label_font)
        draw.text((cx - tw / 2, y + 44), labels[i], font=label_font,
                  fill=WHITE if i == active else LIGHT)


def draw_subtitle(draw, sentence, progress):
    words = sentence.split()
    fnt = font(BOLD, 40)
    lines = wrap(draw, sentence, fnt, 1500)
    line_h = 52
    box_h = line_h * len(lines) + 36
    box_y = H - box_h - 28
    draw.rounded_rectangle([150, box_y, W - 150, H - 28], radius=18, fill=(8, 12, 24))
    highlighted = int(progress * len(words))
    word_index = 0
    y = box_y + 18
    for line in lines:
        line_words = line.split()
        total_w = sum(draw.textlength(w + " ", font=fnt) for w in line_words)
        x = (W - total_w) / 2
        for word in line_words:
            color = SIGNAL if word_index < highlighted else WHITE
            draw.text((x, y), word, font=fnt, fill=color)
            x += draw.textlength(word + " ", font=fnt)
            word_index += 1
        y += line_h


_CROP_CACHE = {}


def load_crop(shot, crop, zoom=1.0):
    key = (shot, crop, round(zoom, 3))
    if key in _CROP_CACHE:
        return _CROP_CACHE[key]
    source = Image.open(os.path.join(SHOTS, shot)).convert("RGB")
    w, h = source.size
    cropped = source.crop((0, int(h * crop[0]), w, int(h * crop[1])))
    target_h = 860
    target_w = int(cropped.width * target_h / cropped.height)
    resized = cropped.resize((int(target_w * zoom), int(target_h * zoom)), Image.LANCZOS)
    left = (resized.width - target_w) // 2
    top = int((resized.height - target_h) * 0.35)
    result = resized.crop((left, top, left + target_w, top + target_h))
    _CROP_CACHE[key] = result
    return result


ACTORS = ["Passenger", "Gate", "Operator", "Limits"]


def draw_actor_card(draw, station, enter):
    # Actor card sliding in from the left under the headline.
    x = 84 - int((1 - enter) * 420)
    y = 640
    draw.rounded_rectangle([x, y, x + 430, y + 92], radius=18, fill=WHITE)
    draw.ellipse([x + 22, y + 22, x + 70, y + 70], fill=SIGNAL, outline=COBALT, width=5)
    draw.text((x + 92, y + 16), ACTORS[station], font=font(BOLD, 36), fill=INK)
    roles = ["locks and signs", "verifies offline", "settles and reconciles", "attacks and bounds"]
    draw.text((x + 92, y + 54), roles[station], font=font(REGULAR, 26), fill=(91, 96, 112))


def draw_concept_diagram(draw, progress):
    # Animated concept flow for title and closing scenes. FareLine identity:
    # cobalt field, signal route line, station dots. No borrowed palette.
    boxes = ["Passenger\nlocks funds", "Gate\nverifies offline", "Vault\nburns nonce", "Merchant\nmuxed W payout"]
    x0, y, bw, bh, gap = 120, 650, 380, 120, 70
    for i, label in enumerate(boxes):
        reveal = min(max(progress * 4 - i, 0.0), 1.0)
        if reveal <= 0:
            continue
        x = x0 + i * (bw + gap)
        lift = int((1 - ease_out(reveal)) * 46)
        draw.rounded_rectangle([x, y + lift, x + bw, y + bh + lift], radius=20,
                               fill=WHITE if i % 2 == 0 else SIGNAL)
        lines = label.split("\n")
        draw.text((x + 28, y + lift + 22), lines[0], font=font(BOLD, 40), fill=INK)
        draw.text((x + 28, y + lift + 74), lines[1], font=font(REGULAR, 30), fill=(60, 66, 84))
        if i < 3 and reveal > 0.6:
            ax = x + bw + 8
            draw.line([ax, y + bh // 2 + lift, ax + gap - 16, y + bh // 2 + lift], fill=SIGNAL, width=9)
            draw.polygon([(ax + gap - 16, y + bh // 2 - 14 + lift),
                          (ax + gap - 16, y + bh // 2 + 14 + lift),
                          (ax + gap + 2, y + bh // 2 + lift)], fill=SIGNAL)


def draw_proof_card(draw, enter):
    x = 84 - int((1 - enter) * 520)
    y = 752
    draw.rounded_rectangle([x, y, x + 760, y + 84], radius=16, fill=(8, 12, 24))
    draw.text((x + 24, y + 12), "On-chain proof, Stellar testnet", font=font(BOLD, 26), fill=SIGNAL)
    draw.text((x + 24, y + 46), "settle a29ebd0e...c354cb262  vault CDT6L3P7...JUPYLE",
              font=font(REGULAR, 25), fill=WHITE)


def render_frame(scene, scene_t, frame_index, total_progress):
    _, sentence, kicker, headline, shot, crop, station, stamp = scene
    img = Image.new("RGB", (W, H), DEEP)
    draw = ImageDraw.Draw(img)
    draw_background(draw, frame_index)

    enter = ease_out(min(scene_t / 0.55, 1.0))
    # Brand mark.
    draw.rounded_rectangle([84, 64, 168, 148], radius=20, fill=SIGNAL)
    draw.rounded_rectangle([102, 98, 150, 114], radius=8, fill=COBALT)
    draw.ellipse([104, 92, 126, 120], fill=WHITE, outline=COBALT, width=5)
    draw.ellipse([128, 92, 150, 120], fill=SIGNAL, outline=COBALT, width=5)
    draw.text((192, 72), "FareLine", font=font(BOLD, 58), fill=WHITE)
    draw.text((194, 138), "Offline fares on Stellar", font=font(REGULAR, 30), fill=LIGHT)

    text_x = 84 - int((1 - enter) * 90)
    draw.text((text_x, 300), kicker.upper(), font=font(BOLD, 34), fill=SIGNAL)
    y = 362
    for line in headline.split("\n"):
        draw.text((text_x, y), line, font=font(BOLD, 76), fill=WHITE)
        y += 92
    if shot is None:
        draw.text((text_x, y + 26), "Try it live: fareline.andipangeranm142.workers.dev",
                  font=font(BOLD, 36), fill=SIGNAL)
        draw_concept_diagram(draw, min(scene_t / max(scene_duration, 0.1), 1.0))
    else:
        product = load_crop(shot, crop, zoom=1.0 + 0.01 * int(7 * min(scene_t / max(scene_duration, 0.1), 1.0)))
        slide = int((1 - enter) * 260)
        px = W - product.width - 110 + slide
        py = 96
        draw.rounded_rectangle([px - 14, py - 14, px + product.width + 14, py + product.height + 14],
                               radius=26, fill=SIGNAL)
        img.paste(product, (px, py))
        draw = ImageDraw.Draw(img)

    if stamp:
        stamp_t = min(max((scene_t - 0.45) / 0.4, 0.0), 1.0)
        if stamp_t > 0:
            scale = ease_stamp(stamp_t)
            stamp_font = font(BOLD, int(92 * scale))
            tw = draw.textlength(stamp, font=stamp_font)
            cx, cy = 900, 600
            pad_x, pad_y = 44, 22
            color = GREEN if stamp == "ACCEPT" else (200, 30, 30)
            draw.rounded_rectangle(
                [cx - tw / 2 - pad_x, cy - 58 * scale - pad_y,
                 cx + tw / 2 + pad_x, cy + 58 * scale + pad_y],
                radius=22, fill=color)
            draw.text((cx - tw / 2, cy - 52 * scale), stamp, font=stamp_font, fill=WHITE)

    if shot is not None:
        draw_actor_card(draw, station, enter)
        if station in (1, 2):
            draw_proof_card(draw, enter)
    draw_route_line(draw, 130, 872, 760, station, total_progress)
    draw_subtitle(draw, sentence, min(scene_t / max(scene_duration, 0.1), 1.0))
    return img


scene_duration = 1.0


def main():
    global scene_duration
    durations = []
    for scene in SCENES:
        path = os.path.join(AUDIO, scene[0])
        if not os.path.exists(path):
            raise SystemExit(f"missing narration audio {path}")
        durations.append(audio_duration(path) + PAD)
    total = sum(durations)
    print(f"scenes {len(SCENES)} total {total:.2f}s")

    # Concatenate narration with matching pads.
    audio_list = os.path.join(HERE, "clips", "audio-list.txt")
    os.makedirs(os.path.join(HERE, "clips"), exist_ok=True)
    padded = []
    for index, scene in enumerate(SCENES):
        out = os.path.join(HERE, "clips", f"audio{index}.wav")
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-i", os.path.join(AUDIO, scene[0]),
            "-af", f"apad=pad_dur={PAD},aresample=48000", "-t", f"{durations[index]:.3f}", out
        ], check=True)
        padded.append(out)
    with open(audio_list, "w") as handle:
        for path in padded:
            handle.write(f"file '{path}'\n")
    narration = os.path.join(HERE, "clips", "narration.wav")
    subprocess.run([
        "ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0",
        "-i", audio_list, "-c", "copy", narration
    ], check=True)

    final = os.path.join(HERE, "fareline-demo.mp4")
    proc = subprocess.Popen([
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
        "-i", "-", "-i", narration,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", "-preset", "medium",
        "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", final
    ], stdin=subprocess.PIPE)

    frame_index = 0
    elapsed = 0.0
    for scene, duration in zip(SCENES, durations):
        scene_duration = duration
        frames = int(round(duration * FPS))
        for f in range(frames):
            scene_t = f / FPS
            total_progress = (elapsed + scene_t) / total
            img = render_frame(scene, scene_t, frame_index, total_progress)
            proc.stdin.write(img.tobytes())
            frame_index += 1
        elapsed += duration
        print(scene[0], f"{duration:.2f}s")
    proc.stdin.close()
    proc.wait()
    if proc.returncode != 0:
        raise SystemExit(f"ffmpeg failed {proc.returncode}")
    print("final", final)


if __name__ == "__main__":
    main()
