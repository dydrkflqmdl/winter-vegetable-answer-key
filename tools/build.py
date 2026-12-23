#!/usr/bin/env python3
"""원본 사진 폴더에서 공개용 사본, 미리보기, data.json, 업로드 목록을 만든다.

사용법: python3 tools/build.py <원본 폴더>
  <원본 폴더> 안에 '*현장사진있는필지*.csv' 와 '고흥금산 줌 사진 (2026-12-23)' 폴더가 있어야 한다.
  원본은 읽기만 한다. 제외 목록은 tools/exclude.txt (한 줄에 <팜맵ID>_<순번3자리>).
"""
import csv
import json
import os
import re
import struct
import subprocess
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor

EXPECTED_PARCELS = 504          # CSV 행 수
KEEP_FIELDS = ("양파", "마늘")      # 현장판정이 이 값인 필지만 공개한다
PHOTO_DIR_NAME = "고흥금산 줌 사진 (2026-12-23)"
DATE_RE = re.compile(r"DJI_(\d{4})(\d{2})(\d{2})\d{6}")
JPEGTRAN = "/opt/homebrew/bin/jpegtran"
CWEBP = "/opt/homebrew/bin/cwebp"
RELEASE_DIR = "/private/tmp/wv-release"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXCLUDE_PATH = os.path.join(REPO, "tools", "exclude.txt")
DATA_PATH = os.path.join(REPO, "data.json")
THUMB_DIR = os.path.join(REPO, "thumbs")
R1_COUNT = 585         # 펼친 전체 사진 중 앞 이만큼은 r=1, 나머지는 r=2
LIST_LIMIT = 1000
WORKERS = 14
THUMB_LONG = 480
EXCLUDE_HEADER = "# 제외할 사진 목록. 한 줄에 <팜맵ID>_<순번3자리> 하나. '#' 줄과 빈 줄은 무시.\n"
TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}


def nfc(s):
    return unicodedata.normalize("NFC", s)


def find_one(folder, pred, what):
    hits = [n for n in os.listdir(folder) if pred(nfc(n))]
    if len(hits) != 1:
        sys.exit(f"[중단] {what} 찾기 실패: {hits}")
    return os.path.join(folder, hits[0])


def jpeg_header(fh):
    """SOI 뒤 SOS 이전의 마커 세그먼트 (marker, payload) 목록. 이미지 데이터는 읽지 않는다."""
    if fh.read(2) != b"\xff\xd8":
        raise ValueError("JPEG 아님")
    segs = []
    while True:
        if fh.read(1) != b"\xff":
            raise ValueError("마커 오류")
        m = fh.read(1)
        while m == b"\xff":
            m = fh.read(1)
        m = m[0]
        if m == 0xDA:
            return segs
        if m == 0x01 or 0xD0 <= m <= 0xD9:
            raise ValueError("길이 없는 마커가 SOS 앞에 있음")
        ln = struct.unpack(">H", fh.read(2))[0]
        segs.append((m, fh.read(ln - 2)))


def exif_tags(payload):
    """APP1 Exif 페이로드에서 IFD0 과 ExifIFD 태그를 읽는다. ASCII 는 str, SHORT 는 int, 그 밖은 bytes."""
    t = payload[6:]
    bo = "<" if t[:2] == b"II" else ">"
    tags = {}
    todo = [struct.unpack(bo + "I", t[4:8])[0]]
    while todo:
        off = todo.pop()
        n = struct.unpack(bo + "H", t[off:off + 2])[0]
        for i in range(n):
            e = t[off + 2 + 12 * i: off + 14 + 12 * i]
            tag, typ, cnt = struct.unpack(bo + "HHI", e[:8])
            size = TYPE_SIZE.get(typ, 1) * cnt
            if size <= 4:
                val = e[8:8 + size]
            else:
                voff = struct.unpack(bo + "I", e[8:12])[0]
                val = t[voff:voff + size]
            if tag == 0x8769:
                todo.append(struct.unpack(bo + "I", val[:4])[0])
            if typ == 2:
                v = val.rstrip(b"\0").decode("ascii", "replace")
            elif typ == 3:
                v = struct.unpack(bo + "H", val[:2])[0]
            else:
                v = val
            tags.setdefault(tag, v)
    return tags


def header_info(segs):
    exif = next((p for m, p in segs if m == 0xE1 and p.startswith(b"Exif\0\0")), None)
    tags = exif_tags(exif) if exif else {}
    sof = next((p for m, p in segs if m in (0xC0, 0xC1, 0xC2)), None)
    h, w = struct.unpack(">HH", sof[1:5]) if sof else (0, 0)
    return {"segs": segs, "tags": tags, "orientation": tags.get(0x0112, 1), "w": w, "h": h}


def inspect(path):
    with open(path, "rb") as fh:
        return header_info(jpeg_header(fh))


def load_source(src):
    """(CSV 행 목록, 사진 항목 목록) 을 돌려준다. 사진 항목은 제외 적용 전 전체 목록이다."""
    csv_path = find_one(src, lambda n: "현장사진있는필지" in n and n.endswith(".csv"), "CSV")
    photo_root = find_one(src, lambda n: n == PHOTO_DIR_NAME, "사진 폴더")
    with open(csv_path, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    if len(rows) != EXPECTED_PARCELS:
        sys.exit(f"[중단] 필지 수 {len(rows)} != {EXPECTED_PARCELS}")
    ids = [r["팜맵ID"].strip() for r in rows]
    if len(set(ids)) != len(ids):
        sys.exit("[중단] CSV 팜맵ID 중복")
    folders = {}
    for n in os.listdir(photo_root):
        p = os.path.join(photo_root, n)
        if os.path.isdir(p) and not n.startswith("."):
            folders[nfc(n)] = p
    if set(folders) != set(ids):
        sys.exit(f"[중단] CSV ID와 폴더가 1:1이 아님. CSV에만: {sorted(set(ids) - set(folders))[:10]} "
                 f"폴더에만: {sorted(set(folders) - set(ids))[:10]}")
    fields = {r["팜맵ID"].strip(): r["현장판정"] for r in rows}
    items = []
    for pid in ids:
        pdir = folders[pid]
        names = sorted(n for n in os.listdir(pdir) if n.lower().endswith(".jpg") and not n.startswith("."))
        for seq, name in enumerate(names, 1):
            m = DATE_RE.search(name)
            if not m:
                sys.exit(f"[중단] 촬영일을 읽을 수 없는 파일명: {pid}/{name}")
            items.append({
                "pid": pid, "seq": seq, "key": f"{pid}_{seq:03d}", "path": os.path.join(pdir, name),
                "date": f"{m[1]}-{m[2]}-{m[3]}", "keep": fields[pid] in KEEP_FIELDS,
            })
    kept = 0
    for it in items:
        if it["keep"]:
            it["r"] = 1 if kept < R1_COUNT else 2
            kept += 1
    return rows, items


def load_exclude(valid):
    if not os.path.exists(EXCLUDE_PATH):
        return set()
    out, missing = set(), []
    with open(EXCLUDE_PATH, encoding="utf-8") as fh:
        for line in fh:
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            if s not in valid:
                missing.append(s)
            out.add(s)
    if missing:
        sys.exit(f"[중단] 존재하지 않는 제외 항목: {missing}")
    return out


def make_parcels(rows, items, excluded):
    by = {}
    for it in items:
        if not it["keep"] or it["key"] in excluded:
            continue
        by.setdefault(it["pid"], []).append({"f": f"{it['seq']:03d}", "d": it["date"], "r": it["r"]})
    return [{
        "id": r["팜맵ID"].strip(), "ri": r["리"], "jibun": r["지번"],
        "field": r["현장판정"], "photos": by.get(r["팜맵ID"].strip(), []),
    } for r in rows if r["현장판정"] in KEEP_FIELDS]


def write_if_changed(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            if fh.read() == text:
                return
    tmp = path + ".part"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.replace(tmp, path)


def strip_mpf(data):
    """jpegtran -copy icc 가 남기는 DJI MPF(APP2) 조각만 뺀다. 이미지 데이터는 그대로."""
    out, pos = bytearray(data[:2]), 2
    while data[pos + 1] != 0xDA:
        end = pos + 2 + struct.unpack(">H", data[pos + 2:pos + 4])[0]
        if not (data[pos + 1] == 0xE2 and data[pos + 4:pos + 8] == b"MPF\0"):
            out += data[pos:end]
        pos = end
    return bytes(out + data[pos:])


def make_copy(it):
    dst = os.path.join(RELEASE_DIR, it["key"] + ".jpg")
    if os.path.exists(dst):
        return
    tmp = dst + ".part"
    subprocess.run([JPEGTRAN, "-copy", "icc", "-outfile", tmp, it["path"]], check=True, capture_output=True)
    with open(tmp, "rb") as fh:
        data = strip_mpf(fh.read())
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, dst)


def make_thumb(it):
    dst = os.path.join(THUMB_DIR, it["pid"], f"{it['seq']:03d}.webp")
    if os.path.exists(dst):
        return
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    size = [str(THUMB_LONG), "0"] if it["w"] >= it["h"] else ["0", str(THUMB_LONG)]
    tmp = dst + ".part"
    subprocess.run([CWEBP, "-q", "60", "-metadata", "none", "-resize", *size, it["path"], "-o", tmp],
                   check=True, capture_output=True)
    os.replace(tmp, dst)


def run_parallel(fn, items):
    with ThreadPoolExecutor(WORKERS) as ex:
        for _ in ex.map(fn, items):
            pass


def clean_thumbs(keep_rel):
    if not os.path.isdir(THUMB_DIR):
        return
    for pid in os.listdir(THUMB_DIR):
        d = os.path.join(THUMB_DIR, pid)
        if not os.path.isdir(d):
            os.remove(d)
            continue
        for n in os.listdir(d):
            if os.path.join(pid, n) not in keep_rel:
                os.remove(os.path.join(d, n))
        if not os.listdir(d):
            os.rmdir(d)


def main():
    if len(sys.argv) != 2:
        sys.exit("사용법: python3 tools/build.py <원본 폴더>")
    src = os.path.abspath(sys.argv[1])
    rows, items = load_source(src)

    # 원본 EXIF Orientation 확인: 하나라도 1(없음)이 아니면 아무것도 만들지 않는다
    with ThreadPoolExecutor(WORKERS) as ex:
        infos = list(ex.map(lambda it: inspect(it["path"]), items))
    bad = []
    for it, info in zip(items, infos):
        it["w"], it["h"] = info["w"], info["h"]
        if info["orientation"] != 1:
            bad.append((it["key"], info["orientation"]))
    if bad:
        sys.exit(f"[중단] EXIF Orientation 이 1이 아닌 원본 {len(bad)}장 (예: {bad[:5]}). 아무것도 만들지 않았다.")
    print(f"Orientation 확인: 원본 {len(items)}장 모두 1(없음)")

    if not os.path.exists(EXCLUDE_PATH):
        write_if_changed(EXCLUDE_PATH, EXCLUDE_HEADER)
    excluded = load_exclude({it["key"] for it in items})
    included = [it for it in items if it["keep"] and it["key"] not in excluded]

    # 사본: 없는 것만 만든다. 이미 있는 사본과 photos-*.txt 는 건드리지 않는다.
    os.makedirs(RELEASE_DIR, exist_ok=True)
    run_parallel(make_copy, included)
    run_parallel(make_thumb, included)

    parcels = make_parcels(rows, items, excluded)
    write_if_changed(DATA_PATH, json.dumps({"parcels": parcels}, ensure_ascii=False, separators=(",", ":")))

    counts = {}
    for tag in (1, 2):
        names = [it["key"] + ".jpg" for it in included if it["r"] == tag]
        if len(names) > LIST_LIMIT:
            sys.exit(f"[중단] photos-{tag}.txt 가 {LIST_LIMIT}개를 넘는다: {len(names)}")
        counts[tag] = len(names)
        path = os.path.join(RELEASE_DIR, f"photos-{tag}.txt")
        if not os.path.exists(path):
            write_if_changed(path, "".join(n + "\n" for n in names))

    clean_thumbs({os.path.join(it["pid"], f"{it['seq']:03d}.webp") for it in included})

    copy_bytes = sum(os.path.getsize(os.path.join(RELEASE_DIR, it["key"] + ".jpg")) for it in included)
    thumb_bytes = sum(os.path.getsize(os.path.join(THUMB_DIR, it["pid"], f"{it['seq']:03d}.webp")) for it in included)
    print(f"필지 {len(parcels)}, 원본 {len(items)}장, 제외 {len(excluded)}장, 공개 {len(included)}장 "
          f"(r1 {counts[1]}, r2 {counts[2]})")
    print(f"공개 사본 {copy_bytes}바이트, 미리보기 {thumb_bytes}바이트 -> {RELEASE_DIR}, {THUMB_DIR}")


if __name__ == "__main__":
    main()
