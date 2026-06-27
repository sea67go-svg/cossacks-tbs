const ASSETS_BASE = '/assets/cossacks-origin';

let manifest = null;
const images = new Map();
let ready = false;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Не удалось загрузить: ${url}`));
    img.src = url;
  });
}

/** Убирает серый фон GP-конвертера и обрезает пустые поля. */
function prepareSprite(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, w, h);
  const { data } = imageData;

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 16) continue;
      if (Math.abs(r - 128) < 14 && Math.abs(g - 128) < 14 && Math.abs(b - 128) < 14) {
        data[i + 3] = 0;
        continue;
      }
      if (minX > x) minX = x;
      if (minY > y) minY = y;
      if (maxX < x) maxX = x;
      if (maxY < y) maxY = y;
    }
  }

  if (maxX < minX) return img;

  const pad = 1;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad);
  maxY = Math.min(h - 1, maxY + pad);
  const tw = maxX - minX + 1;
  const th = maxY - minY + 1;

  ctx.putImageData(imageData, 0, 0);
  const trimmed = document.createElement('canvas');
  trimmed.width = tw;
  trimmed.height = th;
  trimmed.getContext('2d').drawImage(canvas, minX, minY, tw, th, 0, 0, tw, th);

  const out = new Image();
  out.src = trimmed.toDataURL('image/png');
  return new Promise((resolve, reject) => {
    out.onload = () => resolve(out);
    out.onerror = () => reject(new Error('Ошибка обработки спрайта'));
  });
}

export async function initSprites() {
  if (ready) return true;

  let data;
  try {
    const res = await fetch(`${ASSETS_BASE}/manifest.json`);
    if (!res.ok) return false;
    data = await res.json();
  } catch {
    return false;
  }

  if (data.useSprites === false) return false;

  manifest = data;
  ready = true;

  const pathsToLoad = new Set();

  if (data.terrain?.forestOverlay) {
    pathsToLoad.add(data.terrain.forestOverlay);
  }
  if (data.buildingSprites === true && data.buildings) {
    for (const value of Object.values(data.buildings)) {
      if (typeof value === 'string') pathsToLoad.add(value);
    }
  }
  if (data.units) {
    for (const unit of Object.values(data.units)) {
      if (unit?.p1) pathsToLoad.add(unit.p1);
      if (unit?.p2) pathsToLoad.add(unit.p2);
    }
  }

  if (pathsToLoad.size === 0) return true;

  let loaded = 0;

  await Promise.all(
    [...pathsToLoad].map(async (rel) => {
      try {
        const img = await loadImage(`${ASSETS_BASE}/${rel}`);
        if (img.naturalWidth < 8 || img.naturalHeight < 8) {
          console.warn(`Слишком маленький спрайт: ${rel}`);
          return;
        }
        const prepared = rel.endsWith('.svg') ? img : await prepareSprite(img);
        images.set(rel, prepared);
        loaded += 1;
      } catch (err) {
        console.warn(err.message);
      }
    }),
  );

  if (loaded < pathsToLoad.size) {
    console.warn(`Спрайты: загружено ${loaded}/${pathsToLoad.size} — частичная графика`);
  }

  return true;
}

export function spritesReady() {
  return ready;
}

export function buildingSpritesReady() {
  return ready && manifest?.buildingSprites === true;
}

function getImage(rel) {
  return rel ? images.get(rel) : null;
}

export function getForestOverlay() {
  if (!ready || !manifest?.terrain?.forestOverlay) return null;
  return getImage(manifest.terrain.forestOverlay);
}

export function getBuildingSprite(type) {
  if (!ready || manifest?.buildingSprites !== true || !manifest?.buildings) return null;
  return getImage(manifest.buildings[type]);
}

export function getUnitSprite(type, owner) {
  if (!ready || !manifest?.units?.[type]) return null;
  const team = owner === 'p2' ? 'p2' : 'p1';
  return getImage(manifest.units[type][team]);
}

export function drawSprite(ctx, img, x, y, size, options = {}) {
  if (!img) return;
  const { anchor = 'center', padRatio = 0.06, fit = 'contain', width, height } = options;
  const boxW = width ?? size;
  const boxH = height ?? size;
  const pad = Math.max(0, Math.floor(Math.min(boxW, boxH) * padRatio));
  const innerW = boxW - pad * 2;
  const innerH = boxH - pad * 2;
  let scale;
  if (fit === 'cover') {
    scale = Math.max(innerW / img.naturalWidth, innerH / img.naturalHeight);
  } else {
    scale = Math.min(innerW / img.naturalWidth, innerH / img.naturalHeight);
  }
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  const dx = x + pad + (innerW - w) / 2;
  const dy = anchor === 'bottom'
    ? y + boxH - pad - h
    : y + pad + (innerH - h) / 2;
  ctx.drawImage(img, dx, dy, w, h);
}
