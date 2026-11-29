"""Renders the README hero: a laptop and a phone showing real FindMyDeal screens (docs/screenshots).
Run:  python docs/brand/make_mockup.py   ->  docs/brand/fmd-hero.png"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "docs" / "screenshots"
OUT = Path(__file__).resolve().parent / "fmd-hero.png"
FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT = "C:/Windows/Fonts/segoeui.ttf"
# Screens shown on the devices (files in docs/screenshots).
LAPTOP_SHOT = "signin.png"
PHONE_SHOT = "phone-home.png"

W, H = 2400, 1400
SKY = (0, 186, 242)
NAVY = (0, 41, 112)


def perspective_coeffs(dst, src):
    """Coefficients for Image.transform(PERSPECTIVE): maps output points (dst) back to input points (src)."""
    m = []
    for (x, y), (u, v) in zip(dst, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    return np.linalg.solve(np.array(m, float), np.array(src, float).reshape(8)).tolist()


def warp(img, quad, size):
    """Places img into quad (TL, TR, BR, BL) on a transparent canvas of `size`."""
    w, h = img.size
    c = perspective_coeffs(quad, [(0, 0), (w, 0), (w, h), (0, h)])
    out = img.convert("RGBA").transform(size, Image.PERSPECTIVE, c, Image.BICUBIC)
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon(quad, fill=255)
    out.putalpha(mask)
    return out


def background():
    y = np.linspace(0, 1, H)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    top, bottom = np.array([24, 28, 38]), np.array([10, 12, 18])
    base = top * (1 - y[..., None]) + bottom * y[..., None]
    base = np.broadcast_to(base, (H, W, 3)).copy()
    # Soft brand glow behind the devices.
    d = np.sqrt(((x - 0.55) / 0.55) ** 2 + ((y - 0.55) / 0.6) ** 2)
    glow = np.clip(1 - d, 0, 1)[..., None] ** 2
    base = base + glow * (np.array([0, 90, 150]) * 0.55)
    return Image.fromarray(np.clip(base, 0, 255).astype("uint8"), "RGB").convert("RGBA")


def shadow(canvas, poly, blur, alpha, offset=(0, 0)):
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).polygon([(px + offset[0], py + offset[1]) for px, py in poly], fill=(0, 0, 0, alpha))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))


def lerp(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def laptop(canvas):
    # Lid (outer bezel) and display, slightly turned to the right.
    lid = [(300, 330), (1610, 372), (1610, 1110), (300, 1160)]
    disp = [lerp(lerp(lid[0], lid[1], 0.022), lerp(lid[3], lid[2], 0.022), 0.035),
            lerp(lerp(lid[0], lid[1], 0.978), lerp(lid[3], lid[2], 0.978), 0.035),
            lerp(lerp(lid[0], lid[1], 0.978), lerp(lid[3], lid[2], 0.978), 0.955),
            lerp(lerp(lid[0], lid[1], 0.022), lerp(lid[3], lid[2], 0.022), 0.955)]
    deck = [(300, 1160), (1610, 1110), (1745, 1190), (170, 1262)]
    shadow(canvas, deck + [(1745, 1215), (170, 1290)], 40, 160, (0, 30))
    shadow(canvas, lid, 50, 120, (20, 30))
    d = ImageDraw.Draw(canvas)
    d.polygon(lid, fill=(28, 30, 36))
    d.line(lid + [lid[0]], fill=(120, 126, 138), width=4)
    screen = Image.open(SHOTS / LAPTOP_SHOT).convert("RGB").crop((0, 0, 1440, 900))
    canvas.alpha_composite(warp(screen, disp, canvas.size))
    # Glass reflection on the display.
    glare = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(glare).polygon([disp[0], lerp(disp[0], disp[1], 0.42), lerp(disp[3], disp[2], 0.12), disp[3]], fill=(255, 255, 255, 22))
    canvas.alpha_composite(glare)
    # Deck (keyboard base): aluminium gradient, keyboard well and trackpad.
    deck_img = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    dd = ImageDraw.Draw(deck_img)
    for i in range(40):
        t = i / 39
        a = lerp(deck[0], deck[3], t)
        b = lerp(deck[1], deck[2], t)
        g = int(198 - 60 * t)
        dd.line([a, b], fill=(g, g + 3, g + 10), width=4)
    dd.polygon(deck, outline=(150, 156, 168))
    kb = [lerp(lerp(deck[0], deck[1], 0.08), lerp(deck[3], deck[2], 0.08), 0.12), lerp(lerp(deck[0], deck[1], 0.92), lerp(deck[3], deck[2], 0.92), 0.12),
          lerp(lerp(deck[0], deck[1], 0.92), lerp(deck[3], deck[2], 0.92), 0.5), lerp(lerp(deck[0], deck[1], 0.08), lerp(deck[3], deck[2], 0.08), 0.5)]
    dd.polygon(kb, fill=(70, 74, 84))
    tp = [lerp(lerp(deck[0], deck[1], 0.4), lerp(deck[3], deck[2], 0.4), 0.6), lerp(lerp(deck[0], deck[1], 0.6), lerp(deck[3], deck[2], 0.6), 0.6),
          lerp(lerp(deck[0], deck[1], 0.6), lerp(deck[3], deck[2], 0.6), 0.92), lerp(lerp(deck[0], deck[1], 0.4), lerp(deck[3], deck[2], 0.4), 0.92)]
    dd.polygon(tp, fill=(160, 165, 176), outline=(130, 136, 148))
    dd.line([deck[3], deck[2]], fill=(90, 94, 104), width=6)
    canvas.alpha_composite(deck_img)


def phone(canvas):
    pw, ph = 470, 980
    body = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    bd = ImageDraw.Draw(body)
    bd.rounded_rectangle((0, 0, pw - 1, ph - 1), radius=70, fill=(26, 28, 34), outline=(150, 156, 168), width=5)
    inset = 16
    sw, sh = pw - 2 * inset, ph - 2 * inset
    raw = Image.open(SHOTS / PHONE_SHOT).convert("RGB")
    status = 64  # status-bar strip so the notch does not cover the app header
    app = raw.resize((sw, int(raw.height * sw / raw.width)), Image.LANCZOS).crop((0, 0, sw, sh - status))
    shot = Image.new("RGB", (sw, sh), raw.getpixel((5, 5)))
    shot.paste(app, (0, status))
    sd = ImageDraw.Draw(shot)
    sd.text((40, 20), "10:00", font=ImageFont.truetype(FONT_BOLD, 24), fill=(16, 16, 16))
    for i, hgt in enumerate((8, 12, 16, 20)):
        sd.rectangle((sw - 104 + i * 9, 40 - hgt, sw - 98 + i * 9, 40), fill=(16, 16, 16))
    sd.rounded_rectangle((sw - 62, 22, sw - 26, 40), radius=4, outline=(16, 16, 16), width=2)
    sd.rectangle((sw - 59, 25, sw - 34, 37), fill=(16, 16, 16))
    mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, sw - 1, sh - 1), radius=56, fill=255)
    body.paste(shot, (inset, inset), mask)
    bd.rounded_rectangle((pw // 2 - 62, inset + 14, pw // 2 + 62, inset + 46), radius=16, fill=(10, 10, 12))
    turned = body.rotate(-4, resample=Image.BICUBIC, expand=True)
    x, y = 1745, 360
    sh_layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sh_layer.paste((0, 0, 0, 170), (x + 30, y + 40), turned.split()[3])
    canvas.alpha_composite(sh_layer.filter(ImageFilter.GaussianBlur(35)))
    canvas.alpha_composite(turned, (x, y))


def headline(canvas):
    d = ImageDraw.Draw(canvas)
    d.text((150, 105), "Speak once. FindMyDeal finds your deal.", font=ImageFont.truetype(FONT_BOLD, 74), fill=(255, 255, 255))
    d.text((154, 205), "AI buying agent for Indian small businesses  ·  Hindi · मराठी · English · Hinglish",
           font=ImageFont.truetype("C:/Windows/Fonts/Nirmala.ttc", 38), fill=SKY)


img = background()
laptop(img)
phone(img)
headline(img)
img.convert("RGB").save(OUT, optimize=True)
print(f"saved {OUT} {img.size}")
