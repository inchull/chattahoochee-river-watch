"""Pixel-compare two PNG screenshots (8-bit RGB/RGBA, non-interlaced) without third-party libraries.
    /usr/bin/python3 -I tests/pngdiff.py a.png b.png   -> prints differing pixel count and rows"""
import sys, zlib, struct
def load(p):
    d = open(p, "rb").read(); i = 8; idat = b""
    while i < len(d):
        n, t = struct.unpack(">I4s", d[i:i+8]); c = d[i+8:i+8+n]; i += 12 + n
        if t == b"IHDR": w, h, bd, ct = struct.unpack(">IIBB", c[:10])
        elif t == b"IDAT": idat += c
    bpp = {2: 3, 6: 4}[ct]; raw = zlib.decompress(idat); stride = w * bpp; rows = []; prev = bytearray(stride)
    for y in range(h):
        f = raw[y*(stride+1)]; line = bytearray(raw[y*(stride+1)+1:(y+1)*(stride+1)])
        for x in range(stride):
            a = line[x-bpp] if x >= bpp else 0; b = prev[x]; c = prev[x-bpp] if x >= bpp else 0
            if f == 1: line[x] = (line[x] + a) & 255
            elif f == 2: line[x] = (line[x] + b) & 255
            elif f == 3: line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2*c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(bytes(line)); prev = line
    return w, h, bpp, rows
wa, ha, ba, A = load(sys.argv[1]); wb, hb, bb, B = load(sys.argv[2])
if (wa, ha) != (wb, hb): sys.exit(f"size differs {wa}x{ha} vs {wb}x{hb}")
bad = [y for y in range(ha) if A[y] != B[y]]
px = sum(1 for y in bad for x in range(wa) if A[y][x*ba:(x+1)*ba] != B[y][x*bb:(x+1)*bb])
print(f"{px} differing pixels in {len(bad)} rows" + (f" (rows {bad[0]}..{bad[-1]})" if bad else ""))
