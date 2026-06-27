# Личные спрайты из «Казаков»

Только для **личного использования** на вашем ПК. Графика принадлежит GSC Game World.

**Не коммитьте** PNG/TGA и `manifest.json` в git. **Не публикуйте** файлы в интернете.

## 1. Автоматическое извлечение (рекомендуется)

```powershell
cd C:\Users\ser\Projects\games\cossacks-tbs

# Один раз: клонировать Gpak-tools (если нет tools/Gpak-tools)
git clone --depth 1 https://github.com/klym1/Gpak-tools.git tools/Gpak-tools

# Распаковать all.gsc → .gp → PNG
npm run assets:extract

# Другой путь к игре:
npm run assets:extract -- --game "C:\Program Files (x86)\by Decepticon\Cossacks Back to War\bin"

# Русский репак (битая расшифровка):
npm run assets:extract -- --scheme scheme01
```

**Результат:** `client/assets/cossacks-origin/extracted/` — папки `gp/` (1086 `.gp`), `png/blue/`, `png/red/` (~1043 PNG каждая).

Требуется Node.js и .NET SDK (`tools/gp2png`).

### Ручной вариант (GSC Utility + GP Arch)

Инструменты: [CossacksHQ — Tools](https://cossackshq.net/c1-downloads-tools/). Для русской версии в GSC Utility — **Scheme01**.

## 2. Папка в проекте

```
client/assets/cossacks-origin/
  manifest.json          ← создайте из manifest.example.json
  terrain/
  buildings/
  units/p1/              ← синие
  units/p2/              ← красные
```

```powershell
cd C:\Users\ser\Projects\games\cossacks-tbs
copy client\assets\cossacks-origin\manifest.example.json client\assets\cossacks-origin\manifest.json
```

## 3. Копирование экспорта

```powershell
node scripts/organize-cossacks-assets.mjs --from "D:\cossacks-export\units" --to client/assets/cossacks-origin/units/p1
```

Опционально — файл переименований `rename.json`:

```json
{
  "MUSKET_RU_01.png": "musketeer.png",
  "PIKE_RU_01.png": "pikeman.png"
}
```

```powershell
node scripts/organize-cossacks-assets.mjs --from "D:\export" --to client/assets/cossacks-origin/units/p1 --map rename.json
```

Или через npm:

```powershell
npm run assets:organize -- --from "D:\export" --to client/assets/cossacks-origin/units/p1
```

## 4. Манифест

Отредактируйте `client/assets/cossacks-origin/manifest.json` — укажите пути к вашим файлам.

**Важно:** пока не все PNG на месте, оставьте `"useSprites": false` — игра будет с обычной графикой (клетки и буквы). Когда положите **все** файлы из списка ниже, поставьте `"useSprites": true`.

| Ключ игры | Файл (пример) |
|-----------|----------------|
| `units.p1.musketeer` | `units/p1/musketeer.png` |
| `buildings.town_center` | `buildings/town_center.png` |
| `terrain.plain` | `terrain/plain.png` |

Полный шаблон: [`manifest.example.json`](../client/assets/cossacks-origin/manifest.example.json).

## 5. Запуск

```powershell
npm start
```

Откройте http://localhost:3000. Если `manifest.json` и PNG на месте — отобразятся спрайты. Иначе — простая графика (клетки и буквы).

## Ограничения

- Статичные иконки на клетку, без анимаций и 8 направлений как в RTS.
- Все `.gp` конвертируются в PNG автоматически; для игры нужен ручной отбор и маппинг имён в `manifest.json`.
- Казаки 3 — другие форматы; эта инструкция для классики (Cossacks 1).
