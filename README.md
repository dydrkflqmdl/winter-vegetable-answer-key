# 월동채소 정답지

고흥 금산 필지의 현장판정(정답)과 드론 줌 사진을 찾아보는 정적 웹 페이지. 자료 기준일 2026-12-22.
양파·마늘 탭으로 나눠 보고, 촬영일이 2026-11인 사진은 `일반 촬영`, 2026-12인 사진은 `추가 촬영`으로 표시한다.

## 사진

- 미리보기: 저장소의 `thumbs/<팜맵ID>/<순번>.webp` (긴 변 480px)
- 중간 사진(큰 화면에서 먼저): 별도 저장소의 Pages `<팜맵ID>/<순번>.webp` (긴 변 1600px)
- 원본 화질(확대용): GitHub 릴리스 `photos-1`, `photos-2`의 `<팜맵ID>_<순번>.jpg`

뷰어는 미리보기 → 중간 사진 → 원본 순으로 바꾼다. 받는 순서는 지금 사진의 중간본, 다음 사진의 중간본 1장, 지금 사진의 원본이며, 확대하거나 4초가 지나면 원본을 바로 받는다. 100%는 원본 1픽셀이 화면 1픽셀이며 200%까지 확대한다.

## 저장소

- [winter-vegetable-answer-key](https://github.com/dydrkflqmdl/winter-vegetable-answer-key): 페이지, `data.json`, 미리보기, 만드는 도구. 원본은 릴리스에 둔다.
- [winter-vegetable-photos](https://github.com/dydrkflqmdl/winter-vegetable-photos): 중간 사진만 Pages로 내보낸다.

## 다시 만들기

    python3 tools/build.py <원본 폴더>
    python3 tools/check.py <원본 폴더>

중간 사진은 저장소 밖 폴더(보통 `winter-vegetable-photos` 복제본)에 만든다. 이미 있는 파일은 건너뛰고 `exclude.txt`에 있는 파일은 지운다. 마지막 숫자를 주면 그 장수만 만든다.

    python3 tools/mid.py <원본 폴더> <출력 폴더> [장수]

공개용 사본은 저장소 밖 `/private/tmp/wv-release/`에 생긴다. 공개에서 뺄 사진 목록은 `tools/exclude.txt`에 둔다.
원본 사진과 원본 CSV는 커밋하지 않는다.

## 로컬에서 보기

    python3 -m http.server

`data.json`을 불러오므로 파일을 직접 열지 말고 서버로 연다.
