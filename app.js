'use strict';
const PHOTO_BASE = 'https://github.com/dydrkflqmdl/winter-vegetable-answer-key/releases/download';
const MID_BASE = 'https://dydrkflqmdl.github.io/winter-vegetable-photos';
const MID_WAIT = 4000; // 중간본·다음 장 미리 받기가 이보다 늦으면 원본을 함께 받는다
const $ = id => document.getElementById(id);
const label = v => v || '판정 없음';
const name = p => `${p.ri} ${p.jibun}`;
const kind = d => d.startsWith('2026-11') ? '일반 촬영' : '추가 촬영';
let parcels = [], current, index = 0, tab = '양파';

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function badge(node, value) {
  node.dataset.v = value;
  node.textContent = label(value);
  return node;
}

function card(p) {
  // 일반 → 추가 순. 종류마다 첫 장만 보여 준다
  p.photos.sort((a, b) => a.d.slice(0, 7).localeCompare(b.d.slice(0, 7)));
  const shots = ['일반 촬영', '추가 촬영'].map(k => {
    const list = p.photos.filter(photo => kind(photo.d) === k);
    if (!list.length) return el('span', { className: 'none' }, `${k} 없음`);
    const button = el('button', { type: 'button', className: 'shot' },
      el('img', { src: `thumbs/${p.id}/${list[0].f}.webp`, alt: `${name(p)} ${k} 사진`, loading: 'lazy', width: 320, height: 240 }),
      el('span', {}, list.length > 1 ? `${k} 외 ${list.length - 1}장` : k));
    // Safari 는 누른 단추에 초점을 주지 않아, 닫은 뒤 돌아올 자리를 직접 잡는다
    button.addEventListener('click', () => { button.focus({ preventScroll: true }); open(p, p.photos.indexOf(list[0])); });
    return button;
  });
  p.node = el('li', { className: 'card' },
    el('b', {}, name(p)),
    el('div', { className: 'shots' }, ...(p.photos.length ? shots : [el('span', { className: 'none all' }, '공개 사진 없음')])));
  return p.node;
}

function filter() {
  const ri = $('ri').value, q = $('q').value.trim();
  let count = 0;
  for (const p of parcels) {
    const hit = p.field === tab && (ri === '*' || p.ri === ri) && (p.jibun.includes(q) || p.id.includes(q));
    p.node.hidden = !hit;
    if (hit) count++;
  }
  $('status').textContent = `결과 ${count}건`;
}

const tabs = [...$('tabs').children];
function select(button) {
  tab = button.dataset.field;
  for (const t of tabs) {
    t.setAttribute('aria-selected', t === button);
    t.tabIndex = t === button ? 0 : -1;
  }
  $('panel').setAttribute('aria-labelledby', button.id);
  filter();
}
$('tabs').addEventListener('click', e => { if (e.target.role === 'tab') select(e.target); });
$('tabs').addEventListener('keydown', e => {
  const i = tabs.indexOf(e.target);
  const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  const button = tabs.at(next % tabs.length);
  button.focus();
  select(button);
});

function open(p, i) {
  current = p;
  index = i;
  $('v-title').textContent = name(p);
  badge($('v-field'), p.field);
  $('viewer').showModal();
  show();
}

// 뷰어: width 0 은 '맞춤'. 흐려지지 않게 transform 없이 img 의 실제 크기와 위치(left/top)를 바꾼다.
const stage = $('stage');
let preview, original, source, timer, loaded = false, failed = false, midShown = false, width = 0, x = 0, y = 0, aspect = 4 / 3;

function geometry() {
  const r = stage.getBoundingClientRect(), dpr = window.devicePixelRatio;
  const fit = Math.min(r.width, r.height * aspect);
  // 원본 1px = 화면 1px 인 CSS 폭. 오기 전에는 가장 작은 원본(4000px)으로 봐야 도착할 때 줄어들지 않는다
  const native = (loaded ? original.naturalWidth : 4000) / dpr;
  return { r, dpr, fit, native, w: width || fit };
}

function render() {
  const { r, dpr, fit, native, w } = geometry(), h = w / aspect;
  x = w <= r.width ? (r.width - w) / 2 : Math.min(0, Math.max(r.width - w, x));
  y = h <= r.height ? (r.height - h) / 2 : Math.min(0, Math.max(r.height - h, y));
  // 화면 물리 픽셀에 맞춰야 100% 에서 선명하다
  const tx = Math.round((r.left + x) * dpr) / dpr - r.left;
  const ty = Math.round((r.top + y) * dpr) / dpr - r.top;
  for (const img of stage.querySelectorAll('img')) {
    img.style.width = `${w}px`;
    img.style.height = `${h}px`;
    img.style.left = `${tx}px`;
    img.style.top = `${ty}px`;
  }
  $('v-scale').textContent = loaded ? `${Math.round(w / native * 100)}%` : '–%';
  stage.classList.toggle('zoomed', zoomed());
  notes();
}

// 중간본이 맞춤 상태로 잘 보이면 원본 소식은 확대할 때만 알린다
function notes() {
  const quiet = midShown && !zoomed();
  $('v-load').hidden = !original || loaded || failed || quiet;
  $('v-error').hidden = !failed || quiet;
}

function zoomed() {
  return width > geometry().fit + .5;
}

// (cx, cy) 화면 좌표의 사진 지점을 그대로 둔 채 폭을 target 으로. 생략하면 가운데 기준.
function zoomTo(target, cx, cy) {
  if (!preview) return;
  const { r, fit, native, w } = geometry();
  const next = Math.max(Math.min(fit, native), Math.min(Math.max(fit, native * 2), target));
  const px = cx === undefined ? r.width / 2 : cx - r.left;
  const py = cy === undefined ? r.height / 2 : cy - r.top;
  x = px - (px - x) * next / w;
  y = py - (py - y) * next / w;
  width = Math.abs(next - fit) < .5 ? 0 : next;
  render();
  if (zoomed()) wantOriginal();
}
const zoomBy = (factor, cx, cy) => zoomTo(geometry().w * factor, cx, cy);
// 원본이 오기 전에는 100% 폭을 몰라 맞춤의 3배로 둔다
const zoomFull = (cx, cy) => zoomTo(loaded ? geometry().native : geometry().fit * 3, cx, cy);
const zoomFit = () => { width = 0; render(); };
function pan(dx, dy) { x += dx; y += dy; render(); }

// 받은(받는 중인) 중간본. 미리 받은 장은 넘어갔을 때 같은 객체를 다시 쓴다
const mids = new Map();

function fetchMid(url) {
  let mid = mids.get(url);
  if (mid) return mid;
  const img = el('img', { draggable: false });
  mid = { img, done: false };
  mid.ready = new Promise(resolve => {
    img.onload = () => { mid.done = true; img.decode().catch(() => {}).then(() => resolve(true)); };
    img.onerror = () => { mids.delete(url); resolve(false); };
  });
  img.src = url;
  mids.set(url, mid);
  if (mids.size > 10) mids.delete(mids.keys().next().value);
  return mid;
}

// keep 에 없는, 아직 받는 중인 중간본은 취소한다
function cancelMids(...keep) {
  for (const [url, mid] of mids) {
    if (mid.done || keep.includes(url)) continue;
    mid.img.onload = mid.img.onerror = null;
    mid.img.removeAttribute('src');
    mids.delete(url);
  }
}

// 지난 사진의 늦은 load/error 를 끊고 내려받기를 취소한다
function drop() {
  clearTimeout(timer);
  for (const img of [preview, original]) {
    if (!img) continue;
    img.onload = img.onerror = null;
    img.removeAttribute('src');
  }
  for (const img of stage.querySelectorAll('img')) img.remove(); // 중간본은 src 를 남겨 다시 쓴다
  preview = original = source = null;
  loaded = failed = midShown = false;
  $('v-load').hidden = $('v-error').hidden = true;
}

function loadOriginal() {
  clearTimeout(timer);
  const img = el('img', { alt: source.alt, draggable: false });
  original = img;
  failed = false;
  notes();
  img.onload = () => img.decode().catch(() => {}).then(() => {
    if (img !== original) return;
    loaded = true;
    aspect = img.naturalWidth / img.naturalHeight;
    stage.querySelector('img')?.remove();
    stage.prepend(img);
    if (width) zoomTo(width); else render(); // 확대한 위치는 유지, 한도만 다시 적용
  });
  img.onerror = () => {
    failed = true;
    notes();
  };
  img.src = source.url;
}

function wantOriginal() {
  if (source && !original) loadOriginal();
}

// 순서: 지금 중간본 → 다음 중간본 1장 → 지금 원본. 늦거나 확대하면 원본을 바로 받는다
function show() {
  const n = current.photos.length, photo = current.photos[index];
  drop();
  width = 0;
  aspect = 4 / 3;
  const alt = `${name(current)} ${kind(photo.d)} 사진 ${index + 1}/${n}`;
  const img = preview = el('img', { alt, draggable: false });
  img.onload = () => {
    if (loaded || midShown) return;
    aspect = img.naturalWidth / img.naturalHeight;
    render();
  };
  img.src = `thumbs/${current.id}/${photo.f}.webp`;
  stage.prepend(img);
  source = { url: `${PHOTO_BASE}/photos-${photo.r}/${current.id}_${photo.f}.jpg`, alt };
  const midUrl = f => `${MID_BASE}/${current.id}/${f}.webp`;
  const url = midUrl(photo.f), next = n > 1 ? midUrl(current.photos[(index + 1) % n].f) : null;
  cancelMids(url, next);
  timer = setTimeout(wantOriginal, MID_WAIT);
  const mid = fetchMid(url);
  mid.ready.then(async ok => {
    if (preview !== img) return;
    if (ok && !loaded) {
      midShown = true;
      mid.img.alt = alt;
      aspect = mid.img.naturalWidth / mid.img.naturalHeight;
      img.remove();
      stage.prepend(mid.img);
      render();
    }
    if (ok && next && !original) await fetchMid(next).ready;
    if (preview === img) wantOriginal();
  });
  $('v-date').textContent = `${kind(photo.d)} · 촬영일 ${photo.d}`;
  $('v-pos').textContent = `${index + 1}/${n}`;
  $('prev').disabled = $('next').disabled = n < 2;
  render();
}

function step(d) {
  const n = current.photos.length;
  if (n < 2) return;
  index = (index + d + n) % n;
  show();
}

$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('close').addEventListener('click', () => $('viewer').close());
$('viewer').addEventListener('close', () => { drop(); cancelMids(); });
$('retry').addEventListener('click', () => { stage.focus(); loadOriginal(); });
$('zoom-in').addEventListener('click', () => zoomBy(1.5));
$('zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
new ResizeObserver(() => { if (preview) render(); }).observe(stage);

document.addEventListener('keydown', e => {
  if (!$('viewer').open || e.ctrlKey || e.metaKey || e.altKey) return;
  const arrow = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (arrow && preview && zoomed()) pan(arrow[0] * 100, arrow[1] * 100);
  else if (arrow?.[0]) step(-arrow[0]);
  else if (e.key === '+' || e.key === '=') zoomBy(1.5);
  else if (e.key === '-') zoomBy(1 / 1.5);
  else if (e.key === '0') zoomFit();
  else if (e.key === '1') zoomFull();
  else return;
  e.preventDefault();
});

stage.addEventListener('wheel', e => {
  e.preventDefault();
  const delta = e.deltaY * (e.deltaMode ? 16 : 1);
  zoomBy(Math.exp(-delta * (e.ctrlKey ? .01 : .0015)), e.clientX, e.clientY); // ctrlKey: 트랙패드 핀치
}, { passive: false });

// 마우스·터치 공통: 드래그 이동, 핀치, 두 번 누르기, 맞춤 상태의 스와이프
const pointers = new Map();
let gesture, lastTap;
stage.addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('button')) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, moved: false, pinched: false };
  else gesture.pinched = true;
});
stage.addEventListener('pointermove', e => {
  const old = pointers.get(e.pointerId);
  if (!old) return;
  const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
  const now = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, now);
  if (Math.hypot(now.x - gesture.x, now.y - gesture.y) > 10) gesture.moved = true;
  if (other) {
    pan((now.x - old.x) / 2, (now.y - old.y) / 2);
    const before = Math.hypot(old.x - other.x, old.y - other.y);
    if (before) zoomBy(Math.hypot(now.x - other.x, now.y - other.y) / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
  } else if (preview && zoomed()) pan(now.x - old.x, now.y - old.y);
});
function release(e) {
  if (!pointers.delete(e.pointerId) || pointers.size || gesture.pinched || e.type === 'pointercancel') return;
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (gesture.moved) {
    lastTap = null;
    if (e.pointerType !== 'mouse' && !zoomed() && (window.visualViewport?.scale ?? 1) <= 1
      && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  } else if (lastTap && e.timeStamp - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
    lastTap = null;
    if (zoomed()) zoomFit();
    else zoomFull(e.clientX, e.clientY);
  } else lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
}
stage.addEventListener('pointerup', release);
stage.addEventListener('pointercancel', release);

$('filters').addEventListener('input', filter);
$('filters').addEventListener('submit', e => e.preventDefault());

fetch('data.json')
  .then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  })
  .then(data => {
    parcels = data.parcels;
    for (const ri of [...new Set(parcels.map(p => p.ri))].sort((a, b) => a.localeCompare(b, 'ko')))
      $('ri').append(new Option(ri, ri));
    for (const t of tabs) t.textContent = `${t.dataset.field} ${parcels.filter(p => p.field === t.dataset.field).length}`;
    $('list').append(...parcels.map(card));
    filter();
  })
  .catch(err => {
    console.warn(err);
    $('status').textContent = '자료를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.';
  });
