"""Build the Fantasy Item Icons pack: PNGs at 16/32/64/128, sheets, previews, zips."""
import os, shutil, zipfile
from PIL import Image, ImageDraw
from sprites import SPRITES, TIER_PRIMARY

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "dist")
OUTLINE = (24, 16, 32, 255)

def hx(s):
    s = s.lstrip("#"); return tuple(int(s[i:i+2], 16) for i in (0, 2, 4)) + (255,)

TIERS = {  # name: (primary 1..4, accent x..z)
    "common":    (["3b3f4a", "6b7282", "a3aab8", "e4e8ef"], ["7a1a24", "c8343e", "ff7a70"]),
    "uncommon":  (["5a3a1e", "8f5e2c", "c98d4a", "f2c98a"], ["1f6b3a", "3fae55", "9cf08a"]),
    "rare":      (["1f3a5c", "3a6ea8", "73a8e0", "c8e6ff"], ["1d3fa0", "3a7cf0", "9ad0ff"]),
    "epic":      (["2a1a3e", "4e3070", "8458b0", "c9a3f0"], ["6a1a8a", "b23ee0", "f09aff"]),
    "legendary": (["7a4a10", "c08a1e", "f0c040", "fff3a8"], ["a3400e", "f07a1a", "ffd070"]),
}
FIXED = {
    "a": "4a2a18", "b": "7a4a28", "c": "b07a48",   # wood / leather
    "p": "9a7a50", "q": "d8bc88", "r": "f4e4c0",   # parchment / stem
    "m": "6a8aa0", "n": "c8e4f0",                  # glass
    "w": "ffffff",
}
NEUTRAL_PRIMARY = TIERS["common"][0]

def palette(item, tier):
    prim, acc = TIERS[tier]
    if not TIER_PRIMARY[item]:
        prim = NEUTRAL_PRIMARY
    pal = {str(i + 1): hx(c) for i, c in enumerate(prim)}
    pal.update({k: hx(c) for k, c in zip("xyz", acc)})
    pal.update({k: hx(c) for k, c in FIXED.items()})
    return pal

def render(item, tier):
    grid = SPRITES[item]; pal = palette(item, tier)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0)); px = img.load()
    filled = set()
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch != ".":
                px[x, y] = pal[ch]; filled.add((x, y))
    for x, y in filled:  # 1px outline, 4-neighbour
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < 16 and 0 <= ny < 16 and (nx, ny) not in filled:
                px[nx, ny] = OUTLINE
    return img

def save_set(icons, dest, sizes=(16, 32, 64, 128)):
    for s in sizes:
        d = os.path.join(dest, f"{s}x{s}"); os.makedirs(d, exist_ok=True)
        for name, img in icons:
            img.resize((s, s), Image.NEAREST).save(os.path.join(d, name + ".png"))
    # spritesheet (16px, 8 columns) + json-free naming list
    cols = 8; rows = (len(icons) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * 16, rows * 16), (0, 0, 0, 0))
    for i, (name, img) in enumerate(icons):
        sheet.paste(img, ((i % cols) * 16, (i // cols) * 16))
    sheet.save(os.path.join(dest, "spritesheet_16px.png"))
    sheet.resize((sheet.width * 4, sheet.height * 4), Image.NEAREST).save(os.path.join(dest, "spritesheet_64px.png"))
    with open(os.path.join(dest, "spritesheet_index.txt"), "w") as f:
        f.write("Spritesheet: 8 columns, 16x16 cells, left-to-right, top-to-bottom\n")
        for i, (name, _) in enumerate(icons):
            f.write(f"{i:3d}  col {i % cols}  row {i // cols}  {name}\n")

def preview(icons, path, cols, cell=64, pad=16, bg=(30, 24, 40), title=None):
    rows = (len(icons) + cols - 1) // cols
    top = 0
    W = cols * (cell + pad) + pad; H = rows * (cell + pad) + pad
    img = Image.new("RGB", (W, H), bg); d = ImageDraw.Draw(img)
    for i, (_, ic) in enumerate(icons):
        x = pad + (i % cols) * (cell + pad); y = pad + (i // cols) * (cell + pad)
        d.rectangle([x - 4, y - 4, x + cell + 3, y + cell + 3], fill=(46, 38, 60))
        im = ic.resize((cell, cell), Image.NEAREST)
        img.paste(im, (x, y), im)
    img.save(path)
    return img

def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    items = list(SPRITES); tiers = list(TIERS)
    full = [(f"{it}_{t}", render(it, t)) for t in tiers for it in items]
    free_items = items[:20]
    free = [(f"{it}_common", render(it, "common")) for it in free_items]

    lic = open(os.path.join(ROOT, "LICENSE.txt")).read()
    for label, icons in (("FantasyIcons_Free", free), ("FantasyIcons_Full", full)):
        d = os.path.join(OUT, label); os.makedirs(d)
        save_set(icons, d)
        shutil.copy(os.path.join(ROOT, "LICENSE.txt"), d)
        shutil.copy(os.path.join(ROOT, "README.txt"), d)
        z = os.path.join(OUT, label + ".zip")
        with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
            for base, _, files in os.walk(d):
                for fn in files:
                    p = os.path.join(base, fn); zf.write(p, os.path.relpath(p, OUT))

    prev = os.path.join(OUT, "store_images"); os.makedirs(prev)
    # tier grid: each row = one tier
    preview(full, os.path.join(prev, "all_120_icons.png"), cols=len(items) // 2, cell=48, pad=12)
    preview(free, os.path.join(prev, "free_20_icons.png"), cols=10, cell=64)
    # cover 630x500 (itch.io cover size)
    cover = Image.new("RGB", (630, 500), (26, 20, 36)); d = ImageDraw.Draw(cover)
    pick = ["sword_legendary", "staff_epic", "potion_rare", "shield_uncommon", "crown_legendary",
            "gem_epic", "bow_rare", "chest_legendary", "amulet_epic", "helmet_rare",
            "axe_uncommon", "book_epic"]
    lookup = dict(full)
    for i, n in enumerate(pick):
        im = lookup[n].resize((96, 96), Image.NEAREST)
        x = 27 + (i % 4) * 150; y = 40 + (i // 4) * 150
        d.rectangle([x - 8, y - 8, x + 103, y + 103], fill=(44, 34, 60), outline=(90, 70, 120), width=2)
        cover.paste(im, (x, y), im)
    cover.save(os.path.join(prev, "cover_630x500.png"))
    print("full", len(full), "free", len(free))

if __name__ == "__main__":
    main()
