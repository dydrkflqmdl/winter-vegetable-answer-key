#!/usr/bin/env python3
"""원본 폴더와 build.py 가 만든 출력을 전부 검사한다. 하나라도 실패하면 비0으로 끝난다.

사용법: python3 tools/check.py <원본 폴더>
"""
import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as B  # noqa: E402

DJPEG = "/opt/homebrew/bin/djpeg"
ORIG_COUNT = 1269
ORIG_BYTES = 13583485361
EXPECTED_PARCELS = 459
EXPECTED_PHOTOS = 1170
R1_EXPECTED = 585
BUDGET = 150_000_000
SERIAL_TAGS = (0xA431, 0xA435)          # BodySerialNumber, LensSerialNumber
XMP_SERIAL_RE = re.compile(rb"SerialNumber\W{1,6}([A-Za-z0-9._-]{4,})")
CATEGORIES = ["원본 EXIF Orientation", "사본 존재", "사본 디코드 픽셀", "사본 마커",
              "사본 일련번호", "사본 EOI 뒤 데이터", "미리보기 존재", "미리보기 webp"]


def pix(path):
    out = subprocess.run([DJPEG, "-pnm", path], capture_output=True, check=True).stdout
    return hashlib.sha256(out).hexdigest()


def check_webp(data):
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return "webp 아님"
    pos, w, h, errs = 12, 0, 0, []
    while pos + 8 <= len(data):
        fourcc = data[pos:pos + 4]
        sz = struct.unpack("<I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + sz]
        if fourcc in (b"EXIF", b"XMP "):
            errs.append(f"{fourcc.decode()} 청크 있음")
        elif fourcc == b"VP8X":
            w = 1 + int.from_bytes(body[4:7], "little")
            h = 1 + int.from_bytes(body[7:10], "little")
        elif fourcc == b"VP8 ":
            w = struct.unpack("<H", body[6:8])[0] & 0x3FFF
            h = struct.unpack("<H", body[8:10])[0] & 0x3FFF
        elif fourcc == b"VP8L":
            bits = int.from_bytes(body[1:5], "little")
            w, h = (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        pos += 8 + sz + (sz & 1)
    if not (0 < max(w, h) <= B.THUMB_LONG):
        errs.append(f"긴 변 {max(w, h)} (허용 1~{B.THUMB_LONG})")
    return "; ".join(errs)


def check_item(it):
    """(카테고리, 메시지) 실패 목록을 돌려준다. 빈 목록이면 통과."""
    fails = []
    info = B.inspect(it["path"])
    if info["orientation"] != 1:
        fails.append(("원본 EXIF Orientation", f"{it['key']} = {info['orientation']}"))

    cp = os.path.join(B.RELEASE_DIR, it["key"] + ".jpg")
    if not os.path.exists(cp):
        fails.append(("사본 존재", f"{it['key']} 없음"))
    else:
        with open(it["path"], "rb") as fh:
            orig = fh.read()
        with open(cp, "rb") as fh:
            copy = fh.read()
        if pix(it["path"]) != pix(cp):
            fails.append(("사본 디코드 픽셀", it["key"]))
        for m, p in B.jpeg_header(io.BytesIO(copy)):
            if m == 0xFE:
                fails.append(("사본 마커", f"{it['key']} COM"))
            elif 0xE0 <= m <= 0xEF:
                ok = (m == 0xE0 and p.startswith(b"JFIF\0")) or (m == 0xE2 and p.startswith(b"ICC_PROFILE\0"))
                if not ok:
                    fails.append(("사본 마커", f"{it['key']} APP{m - 0xE0}"))
        if b"Exif\x00\x00" in copy or b"ns.adobe.com/xap" in copy:
            fails.append(("사본 마커", f"{it['key']} Exif/XMP 문자열"))
        serials = {v.strip() for tag in SERIAL_TAGS
                   for v in [info["tags"].get(tag)] if isinstance(v, str) and v.strip()}
        for m, p in info["segs"]:
            if m == 0xE1:
                serials.update(x.decode("ascii", "replace") for x in XMP_SERIAL_RE.findall(p))
        for s in serials:
            if s.encode() in copy:
                fails.append(("사본 일련번호", f"{it['key']} {s}"))
        eoi = copy.rfind(b"\xff\xd9")
        if eoi < 0 or eoi + 2 != len(copy):
            fails.append(("사본 EOI 뒤 데이터", it["key"]))
        del orig

    tp = os.path.join(B.THUMB_DIR, it["pid"], f"{it['seq']:03d}.webp")
    if not os.path.exists(tp):
        fails.append(("미리보기 존재", f"{it['key']} 없음"))
    else:
        with open(tp, "rb") as fh:
            msg = check_webp(fh.read())
        if msg:
            fails.append(("미리보기 webp", f"{it['key']} {msg}"))
    return fails


def main():
    if len(sys.argv) != 2:
        sys.exit("사용법: python3 tools/check.py <원본 폴더>")
    src = os.path.abspath(sys.argv[1])
    rows, items = B.load_source(src)
    fails = []

    # 원본 불변
    total = sum(os.path.getsize(it["path"]) for it in items)
    if len(items) != ORIG_COUNT or total != ORIG_BYTES:
        fails.append(("원본 불변", f"{len(items)}장 {total}바이트"))
    print(f"원본: {len(items)}장, {total}바이트 (기대 {ORIG_COUNT}장, {ORIG_BYTES}바이트)")

    # 공개 대상 (build.py 와 같은 규칙으로 다시 계산)
    valid = {it["key"] for it in items}
    excluded = B.load_exclude(valid)
    included = [it for it in items if it["keep"] and it["key"] not in excluded]
    expected_parcels = B.make_parcels(rows, items, excluded)
    if len(included) != EXPECTED_PHOTOS or len(expected_parcels) != EXPECTED_PARCELS:
        fails.append(("장수", f"사진 {len(included)}, 필지 {len(expected_parcels)}"))
    if sum(1 for it in included if it["r"] == 1) != R1_EXPECTED:
        fails.append(("r 분할", "r=1 이 585장이 아님"))

    # data.json 은 원본 기준 재생성 결과와 같아야 한다
    with open(B.DATA_PATH, encoding="utf-8") as fh:
        data = json.load(fh)
    if data != {"parcels": expected_parcels}:
        fails.append(("data.json", "재생성 결과와 다름"))
    if any("drone" in p for p in data["parcels"]):
        fails.append(("data.json", "drone 키 남음"))

    # 사본·미리보기 개별 검사
    with ThreadPoolExecutor(B.WORKERS) as ex:
        results = list(ex.map(check_item, included))
    by_cat = Counter()
    for res in results:
        for cat, msg in res:
            by_cat[cat] += 1
            fails.append((cat, msg))
    for cat in CATEGORIES:
        print(f"[{'실패' if by_cat[cat] else '통과'}] {cat}: {len(included) - by_cat[cat]}/{len(included)}")

    # 목록과 남는 파일
    keep_names = {it["key"] + ".jpg" for it in included}
    keep_rel = {os.path.join(it["pid"], f"{it['seq']:03d}.webp") for it in included}
    release_files = set(os.listdir(B.RELEASE_DIR))
    extra = release_files - keep_names - {"photos-1.txt", "photos-2.txt"}
    if extra:
        fails.append(("남는 파일", f"사본 폴더 {sorted(extra)[:5]}"))
    thumb_files = set()
    for pid in os.listdir(B.THUMB_DIR):
        for n in os.listdir(os.path.join(B.THUMB_DIR, pid)):
            thumb_files.add(os.path.join(pid, n))
    if thumb_files - keep_rel:
        fails.append(("남는 파일", f"미리보기 {sorted(thumb_files - keep_rel)[:5]}"))
    for tag in (1, 2):
        with open(os.path.join(B.RELEASE_DIR, f"photos-{tag}.txt"), encoding="utf-8") as fh:
            lines = fh.read().splitlines()
        want = [it["key"] + ".jpg" for it in included if it["r"] == tag]
        if lines != want or len(lines) > B.LIST_LIMIT:
            fails.append(("txt 목록", f"photos-{tag}.txt {len(lines)}줄"))

    # 용량
    copy_bytes = sum(os.path.getsize(os.path.join(B.RELEASE_DIR, it["key"] + ".jpg")) for it in included)
    thumb_bytes = sum(os.path.getsize(os.path.join(B.THUMB_DIR, it["pid"], f"{it['seq']:03d}.webp"))
                      for it in included)
    if thumb_bytes > BUDGET:
        fails.append(("미리보기 용량", f"{thumb_bytes} > {BUDGET}"))
    print(f"장수: 필지 {len(expected_parcels)}, 공개 {len(included)}장 "
          f"(r1 {sum(1 for it in included if it['r'] == 1)}, r2 {sum(1 for it in included if it['r'] == 2)})")
    print(f"용량: 공개 사본 {copy_bytes}바이트, 미리보기 {thumb_bytes}바이트 (한도 {BUDGET})")

    if fails:
        for cat, msg in fails[:50]:
            print(f"[실패] {cat}: {msg}")
        print(f"검사 실패 {len(fails)}건")
        sys.exit(1)
    print("전부 통과")


if __name__ == "__main__":
    main()
