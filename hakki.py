#!/usr/bin/env python3
"""
hakki: a creature that lives inside this file.

Its DNA is the three lines below. When it breeds, you choose one of its
children, and this file rewrites its own DNA. Commit the change, and the
git history becomes a fossil record of every ancestor.

    python3 hakki.py            look at the creature
    python3 hakki.py breed      pick a child, the file evolves
    python3 hakki.py fossils    dig up every ancestor from git
    python3 hakki.py dna HEX    grow any 16-digit genome

No dependencies. Python 3.8+.
"""

# ---- DNA. hakki rewrites these three lines when it breeds. -------------
GENOME = "0102111073031221"
GENERATION = 0
PARENT = None
# -------------------------------------------------------------------------

import argparse
import os
import random
import re
import subprocess
import sys
import time

SELF = os.path.abspath(__file__)
HERE = os.path.dirname(SELF)
README = os.path.join(HERE, "README.md")

# ---------------------------------------------------------------- genes --
#
#  gene  meaning            gene  meaning
#  0     body shape         8     arms
#  1     body width         9     head ornament
#  2     body height        10    skin pattern
#  3     eye glyph          11    body color
#  4     eye count          12    limb color
#  5     mouth              13    tail
#  6     leg type           14    temperament
#  7     leg count          15    cheeks + name

SHAPES = [
    # tl,  tr,  bl,  br,  top, bottom, left, right
    ("╭", "╮", "╰", "╯", "─", "─", "│", "│"),  # round
    ("┌", "┐", "└", "┘", "─", "─", "│", "│"),  # box
    ("╔", "╗", "╚", "╝", "═", "═", "║", "║"),  # double
    (".", ".", "'", "'", "-", "-", "(", ")"),  # blob
    ("/", "\\", "\\", "/", "^", "v", "<", ">"),  # spiky
    ("╭", "╮", "╰", "╯", "─", "~", "│", "│"),  # ghost
    ("┏", "┓", "┗", "┛", "━", "━", "┃", "┃"),  # heavy
    ("╭", "╮", "╰", "╯", "┄", "┄", "┆", "┆"),  # dotted
]
SHAPE_NAMES = ["round", "boxy", "armored", "blobby", "spiky", "ghostly", "heavy", "fuzzy"]
EYES = ["o", "O", "●", "◉", "•", "^", "°", "×", "◕", "ʘ", "@", "⊙", "ö", "-", "*", "♦"]
MOUTHS = ["‿", "ω", "▽", "ᴥ", "o", "◡", "v", "д", "∀", "_", "ε", "w", "□", "~", "u", "◇"]
FILLS = [" ", " ", " ", " ", "·", "░", ".", "'", "∴", ":", "˚", "≈", " ", "▪", "+", "‧"]
LEGS = [None, ("|", "|"), ("╹", "╹"), ("/", "\\"), ("d", "b"), ("ʃ", "ʃ"), ("┘", "└"), ("⊥", "⊥")]
ARMS = [None, ("\\", "/"), ("/", "\\"), ("~", "~"), ("o", "o"), ("<", ">"), ("ɛ", "3"), ("ᕦ", "ᕤ")]
TAILS = [None, None, "~", "~>", "_/", "ϟ", "ɘ", "=>"]
PALETTE = [203, 209, 215, 221, 149, 114, 80, 75, 69, 141, 177, 213, 219, 159, 229, 250]
MOODS = ["sleepy", "curious", "brave", "grumpy", "shy", "chaotic", "serene", "hungry",
         "dramatic", "sneaky", "gentle", "restless", "proud", "giddy", "stoic", "weird"]
SYLLABLES = ["ha", "ki", "mo", "ru", "pi", "so", "ta", "ne",
             "ku", "yu", "ri", "po", "to", "mi", "za", "fu"]

WHITE, PINK, GOLD = 255, 211, 220


def genes(genome):
    return [int(c, 16) for c in genome]


def name_of(genome, generation=None):
    if generation == 0:
        return "Hakki"
    g = genes(genome)
    parts = [SYLLABLES[(g[0] + g[5] + g[10]) % 16],
             SYLLABLES[(g[1] + g[6] + g[11] + g[15]) % 16]]
    if g[14] % 2:
        parts.append(SYLLABLES[(g[2] + g[7] + g[12] + g[13]) % 16])
    return "".join(parts).capitalize()


def describe(genome):
    g = genes(genome)
    return "%s, %s" % (MOODS[g[14]], SHAPE_NAMES[g[0] % 8])


# --------------------------------------------------------------- render --

def grow(genome, blink=False, bob=0, step=0):
    """Turn a genome into rows of (char, color, bold) cells."""
    g = genes(genome)
    w = 5 + 2 * (g[1] % 4)          # interior width: 5, 7, 9, 11
    h = 2 + g[2] % 3                # interior height: 2, 3, 4
    tl, tr, bl, br, top, bot, left, right = SHAPES[g[0] % 8]
    c1, c2 = PALETTE[g[11]], PALETTE[g[12]]

    width, height = w + 7, h + 6
    cells = {}
    ox, oy = 2, 2 + bob             # where the body's top-left corner sits

    def put(bx, by, ch, color, bold=False):
        x, y = ox + bx, oy + by
        if 0 <= x < width and 0 <= y < height:
            cells[(x, y)] = (ch, color, bold)

    # body
    for bx in range(1, w + 1):
        put(bx, 0, top, c1)
        put(bx, h + 1, bot, c1)
    for by in range(1, h + 1):
        put(0, by, left, c1)
        put(w + 1, by, right, c1)
    put(0, 0, tl, c1)
    put(w + 1, 0, tr, c1)
    put(0, h + 1, bl, c1)
    put(w + 1, h + 1, br, c1)

    fill = FILLS[g[10]]
    if fill != " ":
        for by in range(1, h + 1):
            for bx in range(1, w + 1):
                if (bx + by) % 2 == 0:
                    put(bx, by, fill, c2)

    # face
    cx = w // 2 + 1
    off = max(1, (w - 1) // 4)
    eye = "-" if blink else EYES[g[3]]
    n_eyes = 1 + g[4] % 3
    eye_xs = {1: [cx], 2: [cx - off, cx + off], 3: [cx - off, cx, cx + off]}[n_eyes]
    for ex in eye_xs:
        put(ex, 1, eye, WHITE, True)
    put(cx, 2, MOUTHS[g[5]], WHITE)
    if g[15] % 2 and w >= 7:
        put(cx - 2, 2, "*", PINK)
        put(cx + 2, 2, "*", PINK)

    # head ornament
    orn = g[9] % 8
    a = off + 1
    if orn == 1:    # antennae
        put(cx - a, -2, "o", c2); put(cx + a, -2, "o", c2)
        put(cx - a + 1, -1, "\\", c2); put(cx + a - 1, -1, "/", c2)
    elif orn == 2:  # horns
        put(0, -2, "\\", c2); put(1, -1, "\\", c2)
        put(w + 1, -2, "/", c2); put(w, -1, "/", c2)
    elif orn == 3:  # sprout
        put(cx, -1, "ψ", 114)
    elif orn == 4:  # crown
        for dx in (-1, 0, 1):
            put(cx + dx, -1, "ʌ", GOLD)
    elif orn == 5:  # cat ears
        put(1, -1, "/", c1); put(2, -1, "\\", c1)
        put(w - 1, -1, "/", c1); put(w, -1, "\\", c1)
    elif orn == 6:  # halo
        for dx, ch in zip(range(-2, 3), "-===-"):
            put(cx + dx, -2, ch, GOLD)
    elif orn == 7:  # tuft
        for dx, ch in zip((-1, 0, 1), "\\|/"):
            put(cx + dx, -1, ch, c2)

    # arms
    arms = ARMS[g[8] % 8]
    if arms:
        row = 1 if g[8] % 8 == 1 else 2
        put(-1, row, arms[0], c2)
        put(w + 2, row, arms[1], c2)

    # tail
    tail = TAILS[g[13] % 8]
    if tail:
        for i, ch in enumerate(tail):
            put(w + 2 + i, h + 1, ch, c2)

    # legs
    legs = LEGS[g[6] % 8]
    if legs:
        n = 2 + g[7] % 3
        lo, hi = (1, w) if w < 7 else (2, w - 1)
        xs = sorted({lo + round(i * (hi - lo) / (n - 1)) for i in range(n)})
        la, lb = legs if step % 2 == 0 else (legs[1], legs[0])
        for x in xs:
            put(x, h + 2, la if x <= cx else lb, c2)

    return [[cells.get((x, y), (" ", None, False)) for x in range(width)]
            for y in range(height)]


def paint(row, color=True):
    if not color:
        return "".join(ch for ch, _, _ in row)
    out, last = [], None
    for ch, c, bold in row:
        style = (c, bold) if c is not None else None
        if style != last:
            out.append("\x1b[0m")
            if style:
                out.append("\x1b[%s38;5;%dm" % ("1;" if bold else "", c))
            last = style
        out.append(ch)
    out.append("\x1b[0m")
    return "".join(out)


def trim(rows):
    """Drop blank rows at the top and bottom, and blank columns at the right."""
    blank = lambda r: all(ch == " " for ch, _, _ in r)
    while rows and blank(rows[0]):
        rows = rows[1:]
    while rows and blank(rows[-1]):
        rows = rows[:-1]
    right = max((i for r in rows for i, (ch, _, _) in enumerate(r) if ch != " "), default=0)
    return [r[: right + 1] for r in rows]


def gallery(entries, color=True, per_row=3):
    """Lay creatures out side by side. entries: list of (genome, label lines)."""
    lines = []
    for start in range(0, len(entries), per_row):
        batch = entries[start:start + per_row]
        grown = [trim(grow(gen)) for gen, _ in batch]
        col_w = max(max(len(r) for r in rows) for rows in grown)
        col_w = max([col_w] + [len(l) for _, labels in batch for l in labels]) + 4
        tall = max(len(rows) for rows in grown)
        for y in range(tall):
            parts = []
            for rows in grown:
                pad = tall - len(rows)  # stand them all on the same floor
                if y >= pad:
                    r = rows[y - pad]
                    parts.append(paint(r, color) + " " * (col_w - len(r)))
                else:
                    parts.append(" " * col_w)
            lines.append("  " + "".join(parts).rstrip())
        n_labels = max(len(labels) for _, labels in batch)
        for i in range(n_labels):
            parts = []
            for _, labels in batch:
                text = labels[i] if i < len(labels) else ""
                parts.append(text + " " * (col_w - len(text)))
            lines.append("  " + "".join(parts).rstrip())
        lines.append("")
    return lines


def card(genome, generation, parent, color=True, blink=False, bob=0, step=0):
    rows = grow(genome, blink=blink, bob=bob, step=step)
    g = " ".join(genome[i:i + 4] for i in range(0, 16, 4))
    stats = [
        "",
        "name     " + name_of(genome, generation),
        "gen      " + ("-" if generation is None else str(generation)),
        "genome   " + g,
        "nature   " + describe(genome),
        "parent   " + (("%s (%s)" % (name_of(parent, (generation or 0) - 1), parent)) if parent
                           else "none, the first one" if generation == 0 else "-"),
    ]
    dim = (lambda s: "\x1b[2m%s\x1b[0m" % s) if color else (lambda s: s)
    out = []
    for i, r in enumerate(rows):
        s = stats[i] if i < len(stats) else ""
        if s:
            k, v = s[:9], s[9:]
            s = dim(k) + v
        out.append("  " + paint(r, color) + "   " + s)
    return out


# ------------------------------------------------------------- evolution --

def mutate(genome, rng):
    g = genes(genome)
    while True:
        child = list(g)
        for _ in range(rng.choice([1, 1, 2, 2, 3])):
            i = rng.randrange(16)
            if rng.random() < 0.5:
                child[i] = (child[i] + rng.choice([-1, 1])) % 16
            else:
                child[i] = rng.randrange(16)
        if child != g:
            return "".join("%x" % v for v in child)


def rewrite_self(genome, generation, parent):
    with open(SELF, encoding="utf-8") as f:
        src = f.read()
    src = re.sub(r'^GENOME = .*$', 'GENOME = "%s"' % genome, src, count=1, flags=re.M)
    src = re.sub(r'^GENERATION = .*$', "GENERATION = %d" % generation, src, count=1, flags=re.M)
    src = re.sub(r'^PARENT = .*$', 'PARENT = "%s"' % parent, src, count=1, flags=re.M)
    with open(SELF, "w", encoding="utf-8") as f:
        f.write(src)


def update_readme(genome, generation, parent):
    """Show the living creature between the hakki markers in README.md."""
    if not os.path.exists(README):
        return False
    with open(README, encoding="utf-8") as f:
        text = f.read()
    start, end = "<!-- hakki:alive -->", "<!-- /hakki:alive -->"
    if start not in text or end not in text:
        return False
    body = "\n".join(l.rstrip() for l in card(genome, generation, parent, color=False))
    block = "%s\n```text\n%s\n```\n%s" % (start, body.strip("\n"), end)
    new = re.sub(re.escape(start) + r".*?" + re.escape(end), lambda _: block, text, flags=re.S)
    with open(README, "w", encoding="utf-8") as f:
        f.write(new)
    return True


def git(*args):
    return subprocess.run(["git", "-C", HERE] + list(args), capture_output=True, text=True)


# -------------------------------------------------------------- commands --

def use_color(args):
    return not args.no_color and sys.stdout.isatty() and "NO_COLOR" not in os.environ


def cmd_look(args):
    color = use_color(args)
    if args.still or not color:
        print()
        print("\n".join(card(GENOME, GENERATION, PARENT, color)))
        return
    frames, height = 22, None
    sys.stdout.write("\x1b[?25l\n")
    try:
        for i in range(frames):
            lines = card(GENOME, GENERATION, PARENT, color,
                         blink=i % 11 == 7, bob=(i // 3) % 2, step=i // 2)
            if height:
                sys.stdout.write("\x1b[%dA" % height)
            sys.stdout.write("\n".join(l + "\x1b[K" for l in lines) + "\n")
            sys.stdout.flush()
            height = len(lines)
            time.sleep(0.14)
    except KeyboardInterrupt:
        pass
    finally:
        sys.stdout.write("\x1b[?25h")
        sys.stdout.flush()


def cmd_breed(args):
    color = use_color(args)
    rng = random.Random(args.seed)
    parent_name = name_of(GENOME, GENERATION)
    kids = [mutate(GENOME, rng) for _ in range(args.clutch)]
    gen = GENERATION + 1

    print()
    print("  %s (gen %d) laid %d eggs. They hatched:" % (parent_name, GENERATION, len(kids)))
    print()
    entries = [(k, ["%d  %s" % (i + 1, name_of(k)), "   " + MOODS[genes(k)[14]]])
               for i, k in enumerate(kids)]
    print("\n".join(gallery(entries, color)))

    if args.auto or not sys.stdin.isatty():
        pick = rng.randrange(len(kids))
        print("  Nature chose %d." % (pick + 1))
    else:
        while True:
            try:
                ans = input("  Who lives on? [1-%d, q to let them all go] " % len(kids)).strip()
            except (EOFError, KeyboardInterrupt):
                print()
                return
            if ans.lower() in ("q", "quit"):
                print("  The eggs are gone. %s lives on unchanged." % parent_name)
                return
            if ans.isdigit() and 1 <= int(ans) <= len(kids):
                pick = int(ans) - 1
                break

    child = kids[pick]
    rewrite_self(child, gen, GENOME)
    touched_readme = update_readme(child, gen, GENOME)
    print()
    print("\n".join(card(child, gen, GENOME, color)))
    print()
    print("  %s is now the living hakki. This file rewrote its own DNA." % name_of(child))

    if args.commit:
        files = ["hakki.py"] + (["README.md"] if touched_readme else [])
        git("add", *files)
        msg = "gen %d: %s hatches\n\nparent: %s (%s)\ngenome: %s\nnature: %s\n" % (
            gen, name_of(child), parent_name, GENOME, child, describe(child))
        r = git("commit", "-m", msg)
        print("  " + ("Fossilized in git." if r.returncode == 0 else "git commit failed: " + r.stderr.strip()))
    else:
        print("  Run `git commit -am \"gen %d\"` to turn it into a fossil." % gen)


def dig():
    """Return [(generation, genome, short_hash)] from every commit that touched this file."""
    rel = os.path.basename(SELF)
    log = git("log", "--reverse", "--format=%h", "--", rel)
    if log.returncode != 0:
        return []
    found, seen = [], None
    for h in log.stdout.split():
        src = git("show", "%s:%s" % (h, rel)).stdout
        m = re.search(r'^GENOME = "([0-9a-f]{16})"', src, re.M)
        n = re.search(r"^GENERATION = (\d+)", src, re.M)
        if m and m.group(1) != seen:
            seen = m.group(1)
            found.append((int(n.group(1)) if n else 0, seen, h))
    return found


def cmd_fossils(args):
    color = use_color(args)
    found = dig()
    if not found or found[-1][1] != GENOME:
        found.append((GENERATION, GENOME, "alive"))
    print()
    print("  The fossil record: %d generation%s." % (len(found), "" if len(found) == 1 else "s"))
    print()
    entries = [(gm, ["gen %d  %s" % (gn, name_of(gm, gn)), "   " + h]) for gn, gm, h in found]
    print("\n".join(gallery(entries, color, per_row=args.per_row)))


def cmd_dna(args):
    genome = args.genome.lower()
    if not re.fullmatch(r"[0-9a-f]{16}", genome):
        sys.exit("A genome is 16 hex digits, for example %s" % GENOME)
    print()
    print("\n".join(card(genome, None, None, use_color(args))))


def main():
    p = argparse.ArgumentParser(prog="hakki", description="A creature that lives in this file.")
    p.add_argument("--no-color", action="store_true", help="plain text output")
    sub = p.add_subparsers(dest="cmd")

    look = sub.add_parser("look", help="look at the living creature (default)")
    look.add_argument("--still", action="store_true", help="no animation")

    breed = sub.add_parser("breed", help="hatch children and choose one to live on")
    breed.add_argument("--auto", action="store_true", help="let nature choose at random")
    breed.add_argument("--commit", action="store_true", help="commit the new generation to git")
    breed.add_argument("--clutch", type=int, default=6, help="how many eggs (default 6)")
    breed.add_argument("--seed", type=int, default=None, help="seed for repeatable mutations")

    fossils = sub.add_parser("fossils", help="dig up every ancestor from git history")
    fossils.add_argument("--per-row", type=int, default=4)

    dna = sub.add_parser("dna", help="grow any 16-digit hex genome")
    dna.add_argument("genome")

    args = p.parse_args()
    if not hasattr(args, "still"):
        args.still = False
    {"breed": cmd_breed, "fossils": cmd_fossils, "dna": cmd_dna}.get(args.cmd, cmd_look)(args)


if __name__ == "__main__":
    main()
