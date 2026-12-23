#!/usr/bin/env python3
"""큰 화면에서 먼저 보여 줄 1600px WebP 를 저장소 밖 폴더의 <팜맵ID>/<순번>.webp 에 만든다.

사용법: python3 tools/mid.py <원본 폴더> <출력 폴더> [장수]
  <원본 폴더> 는 build.py 와 같다. 원본은 읽기만 한다. 장수를 주면 앞에서 그만큼만 만든다.
"""
import os
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__ 를 남기지 않는다
import build  # noqa: E402

MID_LONG = 1600


def main():
    if len(sys.argv) not in (3, 4):
        sys.exit("사용법: python3 tools/mid.py <원본 폴더> <출력 폴더> [장수]")
    src, out = os.path.abspath(sys.argv[1]), os.path.realpath(sys.argv[2])
    repo = os.path.realpath(build.REPO)
    if os.path.commonpath([repo, out]) == repo:
        sys.exit("[중단] 출력 폴더는 저장소 밖이어야 한다.")
    _, items = build.load_source(src)
    excluded = build.load_exclude({it["key"] for it in items})
    dst = lambda it: os.path.join(out, it["pid"], f"{it['seq']:03d}.webp")
    for it in items:  # 나중에 제외한 사진이 공개 폴더에 남지 않게
        if it["key"] in excluded and os.path.exists(dst(it)):
            os.remove(dst(it))
    included = [it for it in items if it["keep"] and it["key"] not in excluded]
    if len(sys.argv) == 4:
        included = included[:int(sys.argv[3])]

    def make(it):
        path = dst(it)
        if os.path.exists(path):
            return
        info = build.inspect(it["path"])
        if info["orientation"] != 1:
            sys.exit(f"[중단] EXIF Orientation 이 1이 아닌 원본: {it['key']}")
        size = [str(MID_LONG), "0"] if info["w"] >= info["h"] else ["0", str(MID_LONG)]
        os.makedirs(os.path.dirname(path), exist_ok=True)
        subprocess.run([build.CWEBP, "-q", "60", "-metadata", "none", "-resize", *size, it["path"],
                        "-o", path + ".part"], check=True, capture_output=True)
        os.replace(path + ".part", path)

    build.run_parallel(make, included)
    total = sum(os.path.getsize(dst(it)) for it in included)
    print(f"중간 사진 {len(included)}장, {total}바이트 -> {out}")


if __name__ == "__main__":
    main()
