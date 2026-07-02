/**
 * Генерирует client/sprite-prompts.html из scripts/sprite-prompts/*.mjs
 * Запуск: npm run sprite-prompts:viewer
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildPikemanFrames, buildPikemanWalkSheet, buildPikemanFullSheet } from './sprite-prompts/pikeman.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'client/sprite-prompts.html');

const REFERENCE = 'client/assets/cossacks-origin/generated/reference/pikeman_idle_p1.png';
const OUTPUT_ROOT = 'client/assets/cossacks-origin/generated';

function collectFrames() {
  const frames = [];
  for (const team of ['p1', 'p2']) {
    buildPikemanFrames(team).forEach((frame, i) => {
      frames.push({
        unit: 'pikeman',
        unitLabel: 'Пикинёр',
        team,
        index: i + 1,
        globalIndex: frames.length + 1,
        ...frame,
        outputPath: `${OUTPUT_ROOT}/${frame.file}`,
      });
    });
  }
  for (const team of ['p1', 'p2']) {
    buildPikemanWalkSheet(team).forEach((frame) => {
      frames.push({
        unit: 'pikeman',
        unitLabel: 'Пикинёр · walk sheet',
        team,
        index: null,
        globalIndex: frames.length + 1,
        ...frame,
        outputPath: `${OUTPUT_ROOT}/${frame.file}`,
      });
    });
  }
  for (const team of ['p1', 'p2']) {
    buildPikemanFullSheet(team).forEach((frame) => {
      frames.push({
        unit: 'pikeman',
        unitLabel: 'Пикинёр · full sheet',
        team,
        index: null,
        globalIndex: frames.length + 1,
        ...frame,
        outputPath: `${OUTPUT_ROOT}/${frame.file}`,
      });
    });
  }
  return frames;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extraMetaHtml(frame) {
  let html = '';
  if (frame.negativePrompt) {
    html += `
      <p class="extra-prompt"><strong>Negative:</strong> ${escapeHtml(frame.negativePrompt)}</p>`;
  }
  if (frame.promptRu) {
    html += `
      <p class="extra-prompt"><strong>RU:</strong> ${escapeHtml(frame.promptRu)}</p>`;
  }
  return html;
}

function sliceMetaHtml(frame) {
  if (!frame.spriteSheet) return '';
  const s = frame.spriteSheet;
  const outs = s.outputFiles.map((f) => `${OUTPUT_ROOT}/pikeman/${frame.team}/${f}`).join(', ');
  return `
      <dl class="slice-meta">
        <div><dt>Лист</dt><dd>${s.frameCount} кадра · ${s.layout} · ${s.sheetWidth}×${s.sheetHeight} px</dd></div>
        <div><dt>Ячейка</dt><dd>${s.frameWidth}×${s.frameHeight} px, без зазоров</dd></div>
        <div><dt>Нарезка →</dt><dd><code>${escapeHtml(outs)}</code></dd></div>
      </dl>`;
}

function renderPage(frames) {
  const perTeam = frames.filter((f) => !f.experimental).reduce((acc, f) => {
    acc[f.team] = (acc[f.team] || 0) + 1;
    return acc;
  }, {});
  const standardCount = frames.filter((f) => !f.experimental).length;
  const cards = frames
    .map(
      (f) => `
    <article class="card${f.experimental ? ' experimental' : ''}" data-team="${f.team}" data-unit="${f.unit}">
      <header class="card-head">
        <span class="num">#${f.globalIndex}</span>
        <span class="badge team-${f.team}">${f.team === 'p1' ? 'p1 · синие' : 'p2 · красные'}</span>
        <span class="badge unit">${escapeHtml(f.unitLabel)}</span>
        ${f.experimental ? '<span class="badge exp">эксперимент · sprite sheet</span>' : ''}
        ${f.useReference ? '<span class="badge ref">+ эталон idle</span>' : '<span class="badge base">базовый кадр</span>'}
        <button type="button" class="copy-btn" data-copy="${escapeHtml(f.prompt)}" title="Копировать промпт">Копировать</button>
      </header>
      <dl class="meta">
        <div><dt>ID</dt><dd><code>${escapeHtml(f.id)}</code></dd></div>
        <div><dt>Файл</dt><dd><code>${escapeHtml(f.outputPath)}</code></dd></div>
        ${f.index != null ? `<div><dt>Кадр в команде</dt><dd>${f.index} / ${perTeam[f.team]}</dd></div>` : ''}
      </dl>${sliceMetaHtml(f)}${extraMetaHtml(f)}
      <p class="prompt">${escapeHtml(f.prompt)}</p>
    </article>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Промпты спрайтов — Cossacks TBS</title>
  <style>
    :root {
      --bg: #1a1410;
      --panel: #2a2118;
      --border: #5c4a32;
      --text: #f0e6d2;
      --muted: #b8a88e;
      --accent: #c9a227;
      --p1: #4a7ab8;
      --p2: #b84a4a;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, Segoe UI, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    .wrap { max-width: 960px; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
    h1 { margin: 0 0 0.35rem; font-size: 1.5rem; color: var(--accent); }
    .lead { color: var(--muted); margin: 0 0 1rem; }
    .note {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.85rem 1rem;
      margin-bottom: 1.25rem;
      font-size: 0.92rem;
    }
    .note code { color: var(--accent); }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      margin-bottom: 1rem;
    }
    .toolbar button, .copy-btn {
      cursor: pointer;
      background: var(--panel);
      border: 1px solid var(--border);
      color: var(--text);
      border-radius: 6px;
      padding: 0.35rem 0.65rem;
      font-size: 0.85rem;
    }
    .toolbar button:hover, .copy-btn:hover { border-color: var(--accent); }
    .toolbar button.active { background: #3d3224; border-color: var(--accent); }
    .count { color: var(--muted); font-size: 0.85rem; margin-left: auto; }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.85rem 1rem;
      margin-bottom: 0.75rem;
    }
    .card.hidden { display: none; }
    .card-head {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      align-items: center;
      margin-bottom: 0.6rem;
    }
    .num { font-weight: 700; color: var(--accent); min-width: 2rem; }
    .badge {
      font-size: 0.75rem;
      padding: 0.15rem 0.45rem;
      border-radius: 4px;
      border: 1px solid var(--border);
    }
    .badge.team-p1 { border-color: var(--p1); color: #9ec4f0; }
    .badge.team-p2 { border-color: var(--p2); color: #f0a0a0; }
    .badge.ref { border-color: var(--accent); color: var(--accent); }
    .badge.exp { border-color: #9a7ab8; color: #d4b8f0; }
    .badge.base { color: var(--muted); }
    .card.experimental { border-color: #6a5080; }
    .slice-meta {
      display: grid;
      grid-template-columns: 1fr;
      gap: 0.35rem;
      margin: 0 0 0.65rem;
      padding: 0.55rem 0.65rem;
      font-size: 0.82rem;
      background: #241a2e;
      border-radius: 6px;
      border: 1px solid #4a3860;
    }
    .slice-meta div { display: flex; gap: 0.4rem; }
    .slice-meta dt { color: var(--muted); margin: 0; min-width: 4.5rem; }
    .slice-meta dd { margin: 0; word-break: break-all; }
    .copy-btn { margin-left: auto; }
    .copy-btn.copied { border-color: #5a9a5a; color: #9fd49f; }
    .meta {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 0.35rem 1rem;
      margin: 0 0 0.65rem;
      font-size: 0.82rem;
    }
    .meta div { display: flex; gap: 0.4rem; }
    .meta dt { color: var(--muted); margin: 0; }
    .meta dd { margin: 0; word-break: break-all; }
    .meta code { font-size: 0.78rem; }
    .prompt {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 0.88rem;
      padding: 0.65rem 0.75rem;
      background: #1f1812;
      border-radius: 6px;
      border: 1px solid #3a2e1f;
    }
    .extra-prompt {
      margin: 0 0 0.5rem;
      font-size: 0.82rem;
      padding: 0.5rem 0.65rem;
      background: #1a2418;
      border-radius: 6px;
      border: 1px solid #2e4a2e;
      color: var(--muted);
    }
    .extra-prompt strong { color: var(--text); }
    footer { margin-top: 1.5rem; color: var(--muted); font-size: 0.8rem; }
    footer a { color: var(--accent); }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Промпты генерации спрайтов</h1>
    <p class="lead">Пикинёр · ${standardCount} кадров (p1 + p2) + ${frames.length - standardCount} эксперимент. Источник: <code>scripts/sprite-prompts/pikeman.mjs</code></p>

    <div class="note">
      <strong>Ручная генерация в AI Studio:</strong> прикрепите эталон
      <code>${REFERENCE}</code> (для кадров с меткой «+ эталон idle»).
      Префикс уже встроен в промпт: «Same character as the reference image… Only change pose.»
      Сохраняйте PNG в <code>${OUTPUT_ROOT}/</code> по пути из колонки «Файл».
    </div>

    <div class="note">
      <strong>Sprite sheet (эксперимент):</strong> walk — 256×64 (4×64); full — 640×64 (10×64, idle+walk+attack+defend).
      Нарезка: шаг 64 px по X в порядке имён из блока «Нарезка →».
      Рендерер пока не читает лист целиком — нужны отдельные файлы.
    </div>

    <div class="toolbar">
      <button type="button" class="filter active" data-filter="all">Все</button>
      <button type="button" class="filter" data-filter="p1">p1 (синие)</button>
      <button type="button" class="filter" data-filter="p2">p2 (красные)</button>
      <button type="button" id="copyAll">Копировать все видимые</button>
      <span class="count" id="count"></span>
    </div>

    <div id="list">
${cards}
    </div>

    <footer>
      Сгенерировано <code>scripts/build-sprite-prompts-viewer.mjs</code> ·
      <a href="/">← в игру</a>
    </footer>
  </div>

  <script>
    const cards = [...document.querySelectorAll('.card')];
    const countEl = document.getElementById('count');
    let filter = 'all';

    function visibleCards() {
      return cards.filter((c) => filter === 'all' || c.dataset.team === filter);
    }

    function updateView() {
      cards.forEach((c) => {
        c.classList.toggle('hidden', filter !== 'all' && c.dataset.team !== filter);
      });
      countEl.textContent = visibleCards().length + ' / ' + cards.length;
    }

    document.querySelectorAll('.filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        filter = btn.dataset.filter;
        updateView();
      });
    });

    async function copyText(text, btn) {
      try {
        await navigator.clipboard.writeText(text);
        if (btn) {
          btn.classList.add('copied');
          const prev = btn.textContent;
          btn.textContent = 'Скопировано';
          setTimeout(() => {
            btn.classList.remove('copied');
            btn.textContent = prev;
          }, 1400);
        }
      } catch {
        window.prompt('Скопируйте промпт:', text);
      }
    }

    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => copyText(btn.dataset.copy, btn));
    });

    document.getElementById('copyAll').addEventListener('click', () => {
      const text = visibleCards()
        .map((c) => {
          const id = c.querySelector('.meta code')?.textContent || '';
          const prompt = c.querySelector('.prompt')?.textContent || '';
          return id + '\\n' + prompt;
        })
        .join('\\n\\n---\\n\\n');
      copyText(text, null);
    });

    updateView();
  </script>
</body>
</html>`;
}

const frames = collectFrames();
fs.writeFileSync(OUT, renderPage(frames), 'utf8');
console.log(`Wrote ${frames.length} prompts → ${path.relative(ROOT, OUT)}`);
console.log('Open: client/sprite-prompts.html (file) or http://localhost:3000/sprite-prompts.html (npm run dev)');
