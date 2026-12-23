#!/usr/bin/env python3
"""원본 폴더에서 필지 목록과 사진 목록을 모아 상위 폴더의 data.json을 만든다.

사용법: python3 build_data.py <원본 폴더>
  <원본 폴더> 안에 '*현장사진있는필지*.csv' 와 '고흥금산 줌 사진 (2026-12-23)' 폴더가 있어야 한다.
  사진은 사진 폴더 안의 <팜맵ID>/*.JPG 를 파일명 순으로 읽는다(파일은 열지 않고 이름만 쓴다).
"""
import csv
import glob
import json
import os
import re
import sys
import unicodedata

EXPECTED_PARCELS = 504
PHOTO_DIR_NAME = "고흥금산 줌 사진 (2026-12-23)"
DATE_RE = re.compile(r"DJI_(\d{4})(\d{2})(\d{2})\d{6}")


def nfc(s):
    return unicodedata.normalize("NFC", s)


def find_one(folder, pattern_fn, what):
    hits = [n for n in os.listdir(folder) if pattern_fn(nfc(n))]
    if len(hits) != 1:
        sys.exit(f"[중단] {what} 찾기 실패: {hits}")
    return os.path.join(folder, hits[0])


def main():
    if len(sys.argv) != 2:
        sys.exit("사용법: python3 build_data.py <원본 폴더>")
    src = os.path.abspath(sys.argv[1])

    csv_path = find_one(src, lambda n: "현장사진있는필지" in n and n.endswith(".csv"), "CSV")
    photo_root = find_one(src, lambda n: n == PHOTO_DIR_NAME, "사진 폴더")

    with open(csv_path, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == EXPECTED_PARCELS, f"필지 수 {len(rows)} != {EXPECTED_PARCELS}"

    ids = [r["팜맵ID"].strip() for r in rows]
    assert len(set(ids)) == len(ids), "CSV 팜맵ID 중복"

    # 폴더 이름(NFC 정규화) 과 CSV ID 가 1:1 인지 확인
    folders = {}
    for n in os.listdir(photo_root):
        p = os.path.join(photo_root, n)
        if os.path.isdir(p) and not n.startswith("."):
            folders[nfc(n)] = p
    if set(folders) != set(ids):
        only_csv = sorted(set(ids) - set(folders))
        only_dir = sorted(set(folders) - set(ids))
        sys.exit(f"[중단] CSV ID와 폴더가 1:1이 아님. CSV에만: {only_csv[:10]} 폴더에만: {only_dir[:10]}")

    parcels = []
    total_photos = 0
    for r, pid in zip(rows, ids):
        pdir = folders[pid]
        jpgs = sorted(n for n in os.listdir(pdir) if n.lower().endswith(".jpg") and not n.startswith("."))
        photos = []
        for i, name in enumerate(jpgs, 1):
            m = DATE_RE.search(name)
            if not m:
                sys.exit(f"[중단] 촬영일을 읽을 수 없는 파일명: {pid}/{name}")
            photos.append({"f": f"{i:03d}.webp", "d": f"{m[1]}-{m[2]}-{m[3]}"})
        total_photos += len(photos)
        parcels.append({
            "id": pid,
            "ri": r["리"],
            "jibun": r["지번"],
            "field": r["현장판정"],
            "drone": r["드론최종"],
            "photos": photos,
        })

    # 자체 확인: 열거한 JPG 수와 사진 합계 비교
    enumerated = 0
    for pid in ids:
        enumerated += sum(1 for n in os.listdir(folders[pid]) if n.lower().endswith(".jpg") and not n.startswith("."))
    assert total_photos == enumerated, f"사진 합계 {total_photos} != 열거 JPG {enumerated}"
    assert len(parcels) == EXPECTED_PARCELS

    out = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data.json"))
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"parcels": parcels}, fh, ensure_ascii=False, separators=(",", ":"))

    print(f"필지 {len(parcels)}, 사진 {total_photos} -> {out}")


if __name__ == "__main__":
    main()
