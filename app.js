'use strict';
const PHOTO_BASE = 'https://github.com/dydrkflqmdl/winter-vegetable-answer-key/releases/download';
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
  const shots = ['일반 촬영', '추가 촬영'].flatMap(k => {
    const list = p.photos.filter(photo => kind(photo.d) === k);
    if (!list.length) return [];
    const button = el('button', { type: 'button', className: 'shot' },
      el('img', { src: `thumbs/${p.id}/${list[0].f}.webp`, alt: `${name(p)} ${k} 사진`, loading: 'lazy', width: 320, height: 240 }),
      el('span', {}, k, list.length > 1 ? el('span', { className: 'meta' }, ` 외 ${list.length - 1}장`) : ''));
    button.addEventListener('click', () => open(p, p.photos.indexOf(list[0])));
    return [button];
  });
  p.node = el('li', { className: 'card' },
    el('div', { className: 'shots' }, ...(shots.length ? shots : [el('span', { className: 'none' }, '공개 사진 없음')])),
    el('div', { className: 'body' },
      el('b', {}, name(p)),
      el('span', { className: 'meta' }, `사진 ${p.photos.length}장`),
      badge(el('strong', { className: 'badge' }), p.field)));
  return p.node;
}

function filter() {
  const ri = $('ri').value, q = $('q').value.trim();
  let count = 0, total = 0;
  for (const p of parcels) {
    const mine = p.field === tab;
    const hit = mine && (ri === '*' || p.ri === ri) && (p.jibun.includes(q) || p.id.includes(q));
    p.node.hidden = !hit;
    if (mine) total++;
    if (hit) count++;
  }
  $('status').textContent = `결과 ${count}건 / 전체 ${total}건`;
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
let preview, original, loaded = false, width = 0, x = 0, y = 0, aspect = 4 / 3;

function geometry() {
  const r = stage.getBoundingClientRect(), dpr = window.devicePixelRatio;
  const fit = Math.min(r.width, r.height * aspect);
  const native = (loaded ? original.naturalWidth : 8192) / dpr; // 원본 1px = 화면 1px 인 CSS 폭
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
  $('full').disabled = !loaded;
  stage.classList.toggle('zoomed', zoomed());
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
}
const zoomBy = (factor, cx, cy) => zoomTo(geometry().w * factor, cx, cy);
const zoomFull = (cx, cy) => { if (loaded) zoomTo(geometry().native, cx, cy); };
const zoomFit = () => { width = 0; render(); };
function pan(dx, dy) { x += dx; y += dy; render(); }

// 지난 사진의 늦은 load/error 를 끊고 내려받기를 취소한다
function drop() {
  for (const img of [preview, original]) {
    if (!img) continue;
    img.onload = img.onerror = null;
    img.removeAttribute('src');
    img.remove();
  }
  preview = original = null;
  loaded = false;
  $('v-load').hidden = $('v-error').hidden = true;
}

function loadOriginal(url, alt) {
  const img = el('img', { alt, draggable: false });
  original = img;
  $('v-load').hidden = false;
  $('v-error').hidden = true;
  img.onload = () => img.decode().catch(() => {}).then(() => {
    if (img !== original) return;
    loaded = true;
    aspect = img.naturalWidth / img.naturalHeight;
    preview.remove();
    stage.prepend(img);
    $('v-load').hidden = true;
    if (width) zoomTo(width); else render(); // 미리보기에서 확대한 위치는 유지, 한도만 다시 적용
  });
  img.onerror = () => {
    $('v-load').hidden = true;
    $('v-error').hidden = false;
  };
  img.src = url;
}

function show() {
  const n = current.photos.length, photo = current.photos[index];
  drop();
  width = 0;
  aspect = 4 / 3;
  const alt = `${name(current)} ${kind(photo.d)} 사진 ${index + 1}/${n}`;
  const img = preview = el('img', { alt, draggable: false });
  img.onload = () => {
    if (loaded) return;
    aspect = img.naturalWidth / img.naturalHeight;
    render();
  };
  img.src = `thumbs/${current.id}/${photo.f}.webp`;
  stage.prepend(img);
  const url = `${PHOTO_BASE}/photos-${photo.r}/${current.id}_${photo.f}.jpg`;
  loadOriginal(url, alt);
  $('retry').onclick = () => { stage.focus(); loadOriginal(url, alt); };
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
$('viewer').addEventListener('close', drop);
$('zoom-in').addEventListener('click', () => zoomBy(1.5));
$('zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
$('fit').addEventListener('click', zoomFit);
$('full').addEventListener('click', () => zoomFull());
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
    else if (loaded) zoomFull(e.clientX, e.clientY);
    else zoomBy(3, e.clientX, e.clientY);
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
