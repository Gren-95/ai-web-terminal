#!/usr/bin/env python3
"""Draw the app icons (a terminal prompt: chevron and cursor) into src/web/.

Standard library only. Run from the repository root: python3 tools/make_icons.py
"""
import os
import struct
import zlib

SIZES = [32, 180, 192, 512]
BACKGROUND = (17, 17, 17)
FOREGROUND = (232, 163, 61)
SAMPLES = 3
# Shapes in a 0..1 square, kept inside the middle 60% so maskable crops are safe.
CHEVRON = [((0.27, 0.34), (0.45, 0.50)), ((0.45, 0.50), (0.27, 0.66))]
CURSOR = [((0.52, 0.66), (0.73, 0.66))]
STROKE = 0.035


def distance_to_segment(x, y, start, end):
    (ax, ay), (bx, by) = start, end
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
    return ((x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2) ** 0.5


def coverage(px, py, size):
    """Share of the pixel covered by the prompt shape, by supersampling."""
    hits = 0
    for sx in range(SAMPLES):
        for sy in range(SAMPLES):
            x = (px + (sx + 0.5) / SAMPLES) / size
            y = (py + (sy + 0.5) / SAMPLES) / size
            if any(distance_to_segment(x, y, a, b) <= STROKE for a, b in CHEVRON + CURSOR):
                hits += 1
    return hits / (SAMPLES * SAMPLES)


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def draw(size):
    rows = bytearray()
    for py in range(size):
        rows.append(0)
        for px in range(size):
            share = coverage(px, py, size)
            rows.extend(round(b + (f - b) * share) for b, f in zip(BACKGROUND, FOREGROUND))
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header)
            + png_chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + png_chunk(b"IEND", b""))


def main():
    for size in SIZES:
        path = os.path.join("src", "web", "icon-%d.png" % size)
        with open(path, "wb") as handle:
            handle.write(draw(size))
        print("wrote", path)


if __name__ == "__main__":
    main()
