'use strict';
const $ = id => document.getElementById(id);
const label = v => v || '판정 없음';
const name = p => `${p.ri} ${p.jibun}`;
let parcels = [], current, index = 0;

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
  const n = p.photos.length;
  const thumb = n
    ? el('img', { src: `thumbs/${p.id}/${p.photos[0].f}`, alt: `${name(p)} 현장 사진`, loading: 'lazy', width: 320, height: 240 })
    : el('span', { className: 'none' }, '공개 사진 없음');
  const button = el('button', { type: 'button', className: 'card' }, thumb,
    el('span', { className: 'body' },
      el('b', {}, name(p)),
      el('span', { className: 'meta' }, `사진 ${n}장`),
      el('span', { className: 'meta' }, '현장판정'),
      badge(el('strong', { className: 'badge' }), p.field),
      el('span', { className: 'drone' }, `드론최종: ${label(p.drone)}`)));
  button.addEventListener('click', () => open(p));
  p.node = el('li', {}, button);
  return p.node;
}

function filter() {
  const ri = $('ri').value, field = $('field').value, q = $('q').value.trim();
  let count = 0;
  for (const p of parcels) {
    const hit = (ri === '*' || p.ri === ri) && (field === '*' || p.field === field)
      && (p.jibun.includes(q) || p.id.includes(q));
    p.node.hidden = !hit;
    if (hit) count++;
  }
  $('status').textContent = `결과 ${count}건 / 전체 ${parcels.length}건`;
}

function open(p) {
  current = p;
  index = 0;
  $('v-title').textContent = name(p);
  badge($('v-field'), p.field);
  $('v-drone').textContent = label(p.drone);
  show();
  $('viewer').showModal();
}

function show() {
  const n = current.photos.length, photo = current.photos[index], img = $('v-img');
  img.hidden = !n;
  $('v-empty').hidden = !!n;
  img.removeAttribute('src'); // 새 사진이 오기 전에 이전 사진이 남지 않게
  if (n) {
    img.src = `photos/${current.id}/${photo.f}`;
    img.alt = `${name(current)} 사진 ${index + 1}/${n}`;
  }
  $('v-date').textContent = n ? `촬영일 ${photo.d}` : '';
  $('v-pos').textContent = n ? `${index + 1}/${n}` : '';
  $('prev').disabled = $('next').disabled = n < 2;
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
$('viewer').addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
});

let start = null;
$('stage').addEventListener('touchstart', e => {
  start = e.touches.length === 1 ? e.touches[0] : null;
}, { passive: true });
$('stage').addEventListener('touchend', e => {
  if (!start || e.touches.length) return;
  const dx = e.changedTouches[0].clientX - start.clientX;
  const dy = e.changedTouches[0].clientY - start.clientY;
  start = null;
  // 확대해서 둘러보는 중에는 넘기지 않는다
  if ((window.visualViewport?.scale ?? 1) > 1) return;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
}, { passive: true });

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
    for (const v of ['양파', '마늘', '기타작물', '휴경·없음', ''])
      $('field').append(new Option(label(v), v));
    $('list').append(...parcels.map(card));
    filter();
  })
  .catch(err => {
    console.warn(err);
    $('status').textContent = '자료를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.';
  });
