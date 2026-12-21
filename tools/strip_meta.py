"""Lossless removal of photo metadata (EXIF / XMP / IPTC / text chunks).

Same rules as stripMeta() in backstage/backstage.js: the image data is
copied byte for byte, never re-encoded. An EXIF orientation other than 1
(upright) survives as a one-tag EXIF block so the photo still displays the
right way up. Returns the input unchanged when the layout is unexpected.
"""
import struct


def _tiff_orientation(b, start):
    try:
        le = b[start:start + 2] == b"II"
        e = "<" if le else ">"
        ifd = start + struct.unpack(e + "I", b[start + 4:start + 8])[0]
        n = struct.unpack(e + "H", b[ifd:ifd + 2])[0]
        for i in range(n):
            p = ifd + 2 + i * 12
            if struct.unpack(e + "H", b[p:p + 2])[0] == 0x0112:
                return struct.unpack(e + "H", b[p + 8:p + 10])[0]
    except Exception:
        pass
    return 1


def _orientation_tiff(o):
    return b"MM\x00\x2a" + struct.pack(">IHHHIHHI", 8, 1, 0x0112, 3, 1, o, 0, 0)


def strip_jpeg(b):
    out, pos, orient = [b[:2]], 2, 1
    while pos + 4 <= len(b) and b[pos] == 0xFF:
        marker = b[pos + 1]
        if marker == 0xDA:
            out.append(b[pos:])
            break
        length = struct.unpack(">H", b[pos + 2:pos + 4])[0]
        if marker == 0xE1 and b[pos + 4:pos + 10] == b"Exif\x00\x00":
            orient = _tiff_orientation(b, pos + 10)
        if marker not in (0xE1, 0xED, 0xFE):
            out.append(b[pos:pos + 2 + length])
        pos += 2 + length
    else:
        return b
    if orient != 1:
        t = _orientation_tiff(orient)
        out.insert(1, b"\xff\xe1" + struct.pack(">H", 2 + 6 + len(t)) + b"Exif\x00\x00" + t)
    return b"".join(out)


def strip_png(b):
    out, pos = [b[:8]], 8
    while pos + 12 <= len(b):
        length = struct.unpack(">I", b[pos:pos + 4])[0]
        kind = b[pos + 4:pos + 8]
        if kind not in (b"eXIf", b"tEXt", b"zTXt", b"iTXt", b"tIME"):
            out.append(b[pos:pos + 12 + length])
        pos += 12 + length
        if kind == b"IEND":
            return b"".join(out)
    return b


def strip_webp(b):
    pos, orient, vp8x, chunks = 12, 1, -1, []
    while pos + 8 <= len(b):
        cid = b[pos:pos + 4]
        length = struct.unpack("<I", b[pos + 4:pos + 8])[0]
        end = pos + 8 + length + (length & 1)
        if end > len(b) + 1:
            return b
        if cid == b"EXIF":
            t = pos + 8
            if b[t:t + 6] == b"Exif\x00\x00":
                t += 6
            orient = _tiff_orientation(b, t)
        elif cid != b"XMP ":
            if cid == b"VP8X":
                vp8x = len(chunks)
            chunks.append(bytearray(b[pos:end]))
        pos = end
    if vp8x >= 0:
        chunks[vp8x][8] &= ~0x0C & 0xFF
        if orient != 1:
            chunks[vp8x][8] |= 0x08
            t = _orientation_tiff(orient)
            chunks.append(bytearray(b"EXIF" + struct.pack("<I", len(t)) + t))
    body = b"".join(bytes(c) for c in chunks)
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body


def strip(b):
    try:
        if b[:2] == b"\xff\xd8":
            return strip_jpeg(b)
        if b[:8] == b"\x89PNG\r\n\x1a\n":
            return strip_png(b)
        if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
            return strip_webp(b)
    except Exception:
        pass
    return b
