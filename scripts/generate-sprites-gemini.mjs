/**
 * Пакетная генерация спрайтов через Gemini API (ключ из AI Studio).
 *
 * Настройка:
 *   1. https://aistudio.google.com/apikey → создать ключ
 *   2. Скопировать .env.example → .env и вставить GEMINI_API_KEY=...
 *   3. Положить эталон idle: client/assets/cossacks-origin/generated/reference/pikeman_idle_p1.png
 *      (или передать --reference путь к PNG из Downloads)
 *
 * Примеры:
 *   npm run assets:generate -- --list
 *   npm run assets:generate -- --frame pikeman_idle_01_p1
 *   npm run assets:generate -- --team p1
 *   npm run assets:generate -- --team p1 --skip-existing
 *   npm run assets:generate -- --reference "C:/Users/ser/Downloads/idle.png" --team p1
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Modality } from '@google/genai';
import { loadEnvFile, getProjectRoot } from './lib/load-env.mjs';
import { buildPikemanFrames, allPikemanFrameIds } from './sprite-prompts/pikeman.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = getProjectRoot();
const GENERATED_ROOT = path.join(ROOT, 'client/assets/cossacks-origin/generated');
const DEFAULT_REFERENCE = path.join(GENERATED_ROOT, 'reference/pikeman_idle_p1.png');

loadEnvFile();

function parseArgs(argv) {
  const opts = {
    list: false,
    frame: null,
    team: null,
    reference: null,
    skipExisting: false,
    delayMs: 2500,
    model: process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') opts.list = true;
    else if (a === '--skip-existing') opts.skipExisting = true;
    else if (a === '--frame') opts.frame = argv[++i];
    else if (a === '--team') opts.team = argv[++i];
    else if (a === '--reference') opts.reference = argv[++i];
    else if (a === '--model') opts.model = argv[++i];
    else if (a === '--delay') opts.delayMs = Number(argv[++i]) || 2500;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
}

function printHelp() {
  console.log(`
Генерация спрайтов пикинёра (Gemini API)

  npm run assets:generate -- --list
  npm run assets:generate -- --frame pikeman_idle_01_p1
  npm run assets:generate -- --team p1
  npm run assets:generate -- --team p1 --skip-existing
  npm run assets:generate -- --reference "C:/path/to/idle.png" --team p1

Переменные (.env):
  GEMINI_API_KEY          ключ из AI Studio (обязательно)
  GEMINI_IMAGE_MODEL      по умолчанию gemini-2.5-flash-image

Эталон: ${DEFAULT_REFERENCE}
Выход:  ${GENERATED_ROOT}/pikeman/<team>/
`);
}

function mimeForPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function readBase64(filePath) {
  return fs.readFileSync(filePath).toString('base64');
}

function resolveFrames(opts) {
  let frames = [];
  if (opts.frame) {
    const all = [...buildPikemanFrames('p1'), ...buildPikemanFrames('p2')];
    const found = all.find((f) => f.id === opts.frame);
    if (!found) {
      throw new Error(`Неизвестный кадр: ${opts.frame}. Доступно: ${allPikemanFrameIds().join(', ')}`);
    }
    frames = [found];
  } else if (opts.team === 'p1' || opts.team === 'p2') {
    frames = buildPikemanFrames(opts.team);
  } else if (opts.team) {
    throw new Error('--team должен быть p1 или p2');
  } else {
    throw new Error('Укажите --frame <id> или --team p1|p2 (или --list)');
  }
  return frames;
}

function resolveReferencePath(opts, frame, generatedIdlePath) {
  if (!frame.useReference) return null;
  if (opts.reference && fs.existsSync(opts.reference)) return opts.reference;
  if (fs.existsSync(DEFAULT_REFERENCE)) return DEFAULT_REFERENCE;
  if (generatedIdlePath && fs.existsSync(generatedIdlePath)) return generatedIdlePath;
  throw new Error(
    `Для ${frame.id} нужен reference PNG. Положите файл в ${DEFAULT_REFERENCE} или укажите --reference`,
  );
}

async function generateImage(ai, model, prompt, referencePath) {
  const parts = [{ text: prompt }];
  if (referencePath) {
    parts.push({
      inlineData: {
        mimeType: mimeForPath(referencePath),
        data: readBase64(referencePath),
      },
    });
  }

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts }],
    config: {
      responseModalities: [Modality.TEXT, Modality.IMAGE],
    },
  });

  const outParts = response.candidates?.[0]?.content?.parts;
  if (!outParts?.length) {
    const hint = response.promptFeedback?.blockReason || response.text || 'empty response';
    throw new Error(`Нет кандидатов в ответе: ${hint}`);
  }

  for (const part of outParts) {
    if (part.inlineData?.data) {
      return Buffer.from(part.inlineData.data, 'base64');
    }
  }

  throw new Error('API не вернул изображение (только текст?). Проверьте модель и квоту.');
}

function parseRetrySeconds(err) {
  const raw = err?.message || String(err);
  const m = raw.match(/retry in ([\d.]+)s/i);
  return m ? Math.ceil(Number(m[1])) + 1 : 15;
}

async function generateImageWithRetry(ai, model, prompt, referencePath, maxAttempts = 4) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await generateImage(ai, model, prompt, referencePath);
    } catch (err) {
      lastErr = err;
      const msg = err?.message || String(err);
      const is429 = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
      if (!is429 || attempt === maxAttempts) throw err;
      const waitSec = parseRetrySeconds(err);
      console.log(`   ⏳ квота/лимит, пауза ${waitSec}s (попытка ${attempt}/${maxAttempts})…`);
      await sleep(waitSec * 1000);
    }
  }
  throw lastErr;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.list) {
    console.log('Кадры:', allPikemanFrameIds().join('\n'));
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Нет GEMINI_API_KEY. Создайте .env из .env.example и вставьте ключ из https://aistudio.google.com/apikey');
    process.exit(1);
  }

  const frames = resolveFrames(opts);
  const ai = new GoogleGenAI({ apiKey });
  const team = opts.team || (frames[0]?.id?.endsWith('_p2') ? 'p2' : 'p1');
  const idleOut = path.join(GENERATED_ROOT, `pikeman/${team}/pikeman_idle_01.png`);

  console.log(`Модель: ${opts.model}`);
  console.log(`Кадров: ${frames.length}`);

  for (const frame of frames) {
    const outPath = path.join(GENERATED_ROOT, frame.file);
    if (opts.skipExisting && fs.existsSync(outPath)) {
      console.log(`⏭  ${frame.id} (уже есть)`);
      continue;
    }

    const refPath = resolveReferencePath(opts, frame, idleOut);
    console.log(`🎨 ${frame.id}${refPath ? ` ← ref: ${path.basename(refPath)}` : ''}`);

    try {
      const buffer = await generateImageWithRetry(ai, opts.model, frame.prompt, refPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buffer);
      console.log(`   ✓ ${path.relative(ROOT, outPath)} (${buffer.length} bytes)`);
    } catch (err) {
      console.error(`   ✗ ${frame.id}: ${err.message}`);
      if (err.message?.includes('model')) {
        console.error('   Попробуйте: --model gemini-2.5-flash-image или gemini-3.1-flash-image');
      }
      process.exitCode = 1;
      break;
    }

    if (opts.delayMs > 0) await sleep(opts.delayMs);
  }

  console.log('\nГотово. Файлы в client/assets/cossacks-origin/generated/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
