import {
  getForestOverlay,
  getBuildingSprite,
  getUnitSprite,
  drawSprite,
} from './sprites.js';
import { BUILDING_STATS, MAP_WIDTH, MAP_HEIGHT } from '../shared/constants.js';
import { footprint, footprintCells, goldMineAt, isWorkerBuilding } from '../shared/buildings.js';
import { farmFields, WORK_ANIM, countActiveWorkers, workerCapacity } from '../shared/workers.js';
import { BUILDING_TYPES } from '../shared/constants.js';
import { neighbors8 } from '../shared/map.js';

const TILE_SIZE = 176;
const MAP_OFFSET = 56;

const TERRAIN_COLORS = {
  plain: '#4a6b3a',
  forest: '#2f4f2a',
  water: '#2d5f8a',
  hill: '#6b5d45',
};

const DEPOSIT_COLORS = {
  marker: '#d4af37',
  border: '#8a7020',
};

const UNIT_ICONS = {
  musketeer: 'М',
  pikeman: 'П',
  cossack: 'К',
  cannon: 'ПУ',
  peasant: 'Кр',
  dragoon: 'Др',
  grenadier: 'Гр',
};

const BUILDING_ICONS = {
  town_center: 'Р',
  barracks: 'Кз',
  stable: 'Кн',
  artillery_yard: 'Ар',
  farm: 'Ф',
  lumber_mill: 'Лс',
  gold_mine: 'Ш',
  bridge: 'Мт',
};

const UNIT_NAMES = {
  musketeer: 'Мушкетёр',
  pikeman: 'Пикинёр',
  cossack: 'Казак',
  cannon: 'Пушка',
  peasant: 'Крестьянин',
  dragoon: 'Драгун',
  grenadier: 'Гренадёр',
};

const BUILDING_NAMES = {
  town_center: 'Ратуша',
  barracks: 'Казарма',
  stable: 'Конюшня',
  artillery_yard: 'Артдвор',
  farm: 'Ферма',
  lumber_mill: 'Лесопилка',
  gold_mine: 'Золотая шахта',
  bridge: 'Мост',
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tileSize = TILE_SIZE;
    this.offsetX = MAP_OFFSET;
    this.offsetY = MAP_OFFSET;
    canvas.width = MAP_OFFSET * 2 + MAP_WIDTH * TILE_SIZE;
    canvas.height = MAP_OFFSET * 2 + MAP_HEIGHT * TILE_SIZE;
    this.state = null;
    this.selectedUnitId = null;
    this.selectedBuildingId = null;
    this.hoverTile = null;
    this.buildMode = false;
    this.rallyMode = false;
    this.farmExpandMode = false;
  }

  setState(state) {
    this.state = state;
  }

  setSelection(unitId, buildingId = null) {
    this.selectedUnitId = unitId;
    this.selectedBuildingId = buildingId;
    this.buildMode = false;
    this.rallyMode = false;
    this.farmExpandMode = false;
  }

  setBuildMode(enabled) {
    this.buildMode = enabled;
    if (enabled) {
      this.rallyMode = false;
      this.farmExpandMode = false;
    }
  }

  setRallyMode(enabled) {
    this.rallyMode = enabled;
    if (enabled) {
      this.buildMode = false;
      this.farmExpandMode = false;
    }
  }

  setFarmExpandMode(enabled) {
    this.farmExpandMode = enabled;
    if (enabled) {
      this.buildMode = false;
      this.rallyMode = false;
    }
  }

  setViewerId(id) {
    this.viewerId = id;
  }

  setHover(tile) {
    this.hoverTile = tile;
  }

  tileToScreen(x, y) {
    return {
      x: this.offsetX + x * this.tileSize,
      y: this.offsetY + y * this.tileSize,
    };
  }

  screenToTile(px, py) {
    const x = Math.floor((px - this.offsetX) / this.tileSize);
    const y = Math.floor((py - this.offsetY) / this.tileSize);
    if (!this.state?.map) return null;
    if (x < 0 || y < 0 || x >= this.state.map.width || y >= this.state.map.height) return null;
    return { x, y };
  }

  draw() {
    const { ctx, canvas, state } = this;
    if (!state) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.drawMap();
    this.drawFog();
    this.drawFarmFields();
    this.drawHighlights();
    this.drawRallyMarkers();
    this.drawBuildings();
    this.drawUnits();
    this.drawWorkerBuildingBars();
    this.drawGoldDeposits();
    this.drawHover();
  }

  drawMap() {
    const { ctx, state } = this;
    const forestImg = getForestOverlay();

    for (let y = 0; y < state.map.height; y += 1) {
      for (let x = 0; x < state.map.width; x += 1) {
        const tile = state.map.tiles[y][x];
        const pos = this.tileToScreen(x, y);
        const size = this.tileSize - 1;

        ctx.fillStyle = TERRAIN_COLORS[tile.terrain] || '#444';
        ctx.fillRect(pos.x, pos.y, size, size);

        if (tile.terrain === 'forest') {
          if (forestImg) {
            drawSprite(ctx, forestImg, pos.x, pos.y, size, {
              anchor: 'bottom',
              padRatio: 0.05,
              fit: 'contain',
            });
          } else {
            ctx.fillStyle = 'rgba(0,0,0,0.15)';
            ctx.beginPath();
            ctx.arc(pos.x + 48, pos.y + 56, 28, 0, Math.PI * 2);
            ctx.arc(pos.x + 96, pos.y + 84, 32, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  drawFog() {
    const { ctx, state } = this;
    if (!state.fog) return;

    const visible = new Set(state.fog.visible || []);
    const explored = new Set(state.fog.explored || []);

    for (let y = 0; y < state.map.height; y += 1) {
      for (let x = 0; x < state.map.width; x += 1) {
        const key = `${x},${y}`;
        const pos = this.tileToScreen(x, y);
        const size = this.tileSize - 1;

        if (!explored.has(key)) {
          ctx.fillStyle = 'rgba(10, 8, 6, 0.92)';
          ctx.fillRect(pos.x, pos.y, size, size);
        } else if (!visible.has(key)) {
          ctx.fillStyle = 'rgba(10, 8, 6, 0.55)';
          ctx.fillRect(pos.x, pos.y, size, size);
        }
      }
    }
  }

  drawGoldDeposits() {
    const { ctx, state } = this;
    const deposits = state.map?.goldDeposits;
    if (!deposits?.length) return;

    for (const deposit of deposits) {
      if (goldMineAt(state.buildings, deposit.x, deposit.y)) continue;
      const key = `${deposit.x},${deposit.y}`;
      if (state.fog && !state.fog.explored?.includes(key)) continue;

      const pos = this.tileToScreen(deposit.x, deposit.y);
      const size = this.tileSize - 1;
      const cx = pos.x + this.tileSize / 2;
      const cy = pos.y + this.tileSize / 2;
      const r = Math.floor(this.tileSize * 0.22);

      ctx.fillStyle = DEPOSIT_COLORS.marker;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = DEPOSIT_COLORS.border;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#fff8dc';
      ctx.font = `bold ${Math.floor(this.tileSize * 0.18)}px Georgia`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⛏', cx, cy + 2);
    }
  }

  drawFarmFields() {
    const { ctx, state } = this;
    if (!state) return;

    for (const building of state.buildings) {
      if (building.type !== BUILDING_TYPES.FARM || building.hp <= 0) continue;
      for (const field of farmFields(building)) {
        const key = `${field.x},${field.y}`;
        if (state.fog && !state.fog.explored?.includes(key)) continue;
        const pos = this.tileToScreen(field.x, field.y);
        this.drawFarmPlot(ctx, pos.x, pos.y, this.tileSize - 1);
      }
    }
  }

  /** Посевной участок — тот же «поле с грядками», что на спрайте фермы (правая часть farm.svg). */
  drawFarmPlot(ctx, x, y, size) {
    const pad = 2;
    const dx = x + pad;
    const dy = y + pad;
    const ds = size - pad * 2;
    const sprite = getBuildingSprite(BUILDING_TYPES.FARM);

    if (sprite) {
      const sw = sprite.naturalWidth;
      const sh = sprite.naturalHeight;
      const sx = Math.floor(sw * (72 / 176));
      const swCrop = Math.max(1, Math.floor(sw * (100 / 176)));
      ctx.drawImage(sprite, sx, 0, swCrop, sh, dx, dy, ds, ds);
    } else {
      ctx.fillStyle = '#6a8a42';
      ctx.fillRect(dx, dy, ds, ds);

      const rowCount = 5;
      const gap = Math.max(2, Math.floor(ds * 0.035));
      const rowH = Math.floor((ds - gap * (rowCount + 1)) / rowCount);

      for (let i = 0; i < rowCount; i += 1) {
        const ry = dy + gap + i * (rowH + gap);
        ctx.fillStyle = '#5a7a38';
        ctx.fillRect(dx + 3, ry, ds - 6, rowH);
        ctx.strokeStyle = '#4a6a2a';
        ctx.lineWidth = 1;
        ctx.strokeRect(dx + 3, ry, ds - 6, rowH);

        const wheatH = Math.max(2, Math.floor(rowH * 0.28));
        ctx.fillStyle = 'rgba(201, 168, 74, 0.82)';
        ctx.fillRect(dx + 5, ry + 1, ds - 10, wheatH);
      }
    }

    ctx.strokeStyle = '#c9a84a';
    ctx.lineWidth = 2;
    ctx.strokeRect(dx, dy, ds, ds);
  }

  drawWorkAnimation(pos, animType) {
    const { ctx } = this;
    const phase = (performance.now() % 900) / 900;
    const swing = Math.sin(phase * Math.PI * 2) * 0.45;
    const cx = pos.x + this.tileSize * 0.72;
    const cy = pos.y + this.tileSize * 0.42;
    const len = this.tileSize * 0.22;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(swing - 0.35);

    if (animType === WORK_ANIM.MINE) {
      const hx = len * 0.82;
      const hy = -len * 0.62;
      const handleW = Math.max(6, Math.floor(this.tileSize * 0.034));
      const headLen = Math.max(20, Math.floor(this.tileSize * 0.13));
      const angle = Math.atan2(hy, hx);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const px = Math.cos(angle + Math.PI / 2);
      const py = Math.sin(angle + Math.PI / 2);
      const socketW = headLen * 0.2;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#2a1808';
      ctx.lineWidth = handleW + 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(hx, hy);
      ctx.stroke();

      ctx.strokeStyle = '#6b4423';
      ctx.lineWidth = handleW;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(hx, hy);
      ctx.stroke();

      ctx.fillStyle = '#5a626a';
      ctx.strokeStyle = '#2e3438';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(hx - px * socketW, hy - py * socketW);
      ctx.lineTo(hx + px * socketW, hy + py * socketW);
      ctx.lineTo(hx + ux * socketW * 0.6, hy + uy * socketW * 0.6);
      ctx.lineTo(hx - ux * socketW * 0.6, hy - uy * socketW * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const drawSpike = (sign) => {
        const tipX = hx + px * headLen * sign;
        const tipY = hy + py * headLen * sign;
        const baseA = hx + ux * socketW * 0.35 - px * socketW * 0.55 * sign;
        const baseB = hy + uy * socketW * 0.35 - py * socketW * 0.55 * sign;
        const baseC = hx - ux * socketW * 0.35 - px * socketW * 0.55 * sign;
        const baseD = hy - uy * socketW * 0.35 - py * socketW * 0.55 * sign;
        ctx.fillStyle = sign > 0 ? '#a8b2bc' : '#8f989f';
        ctx.beginPath();
        ctx.moveTo(baseA, baseB);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(baseC, baseD);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };

      drawSpike(1);
      drawSpike(-1);
    } else if (animType === WORK_ANIM.LUMBER) {
      const handleW = Math.max(10, Math.floor(this.tileSize * 0.055));
      const bladeW = Math.max(16, Math.floor(this.tileSize * 0.09));
      const tipX = len;
      const tipY = -len * 0.2;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#3d2010';
      ctx.lineWidth = handleW + 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.strokeStyle = '#6b3f1f';
      ctx.lineWidth = handleW;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.fillStyle = '#b0b0b0';
      ctx.strokeStyle = '#454545';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(tipX - bladeW * 0.25, tipY - bladeW * 0.55);
      ctx.lineTo(tipX + bladeW * 0.95, tipY - bladeW * 0.05);
      ctx.lineTo(tipX + bladeW * 0.45, tipY + bladeW * 0.5);
      ctx.lineTo(tipX - bladeW * 0.4, tipY + bladeW * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (animType === WORK_ANIM.FARM) {
      const handleW = Math.max(10, Math.floor(this.tileSize * 0.05));
      const bladeR = Math.max(18, Math.floor(this.tileSize * 0.11));
      const tipX = len;
      const tipY = -len * 0.15;
      const arcStart = 0.4;
      const arcEnd = Math.PI * 1.18;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#4a3818';
      ctx.lineWidth = handleW + 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.strokeStyle = '#8a7030';
      ctx.lineWidth = handleW;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.fillStyle = '#c4c4c4';
      ctx.strokeStyle = '#3a3a3a';
      ctx.lineWidth = Math.max(5, Math.floor(this.tileSize * 0.03));
      ctx.beginPath();
      ctx.arc(tipX, tipY, bladeR, arcStart, arcEnd);
      ctx.arc(tipX, tipY, bladeR * 0.5, arcEnd, arcStart, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#e8e8e8';
      ctx.lineWidth = Math.max(3, Math.floor(this.tileSize * 0.018));
      ctx.beginPath();
      ctx.arc(tipX, tipY, bladeR * 0.78, arcStart + 0.08, arcEnd - 0.08);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawHighlights() {
    if (!this.state?.legal) return;
    const { ctx } = this;

    if (this.selectedUnitId) {
      const moves = this.state.legal.moves[this.selectedUnitId] || [];
      const attacks = this.state.legal.attacks[this.selectedUnitId] || [];

      for (const move of moves) {
        const pos = this.tileToScreen(move.x, move.y);
        ctx.fillStyle = move.work ? 'rgba(120, 220, 140, 0.45)' : 'rgba(120, 180, 255, 0.35)';
        ctx.fillRect(pos.x, pos.y, this.tileSize - 1, this.tileSize - 1);
      }

      for (const attack of attacks) {
        const target =
          attack.kind === 'unit'
            ? this.state.units.find((u) => u.id === attack.targetId)
            : this.state.buildings.find((b) => b.id === attack.targetId);
        if (!target) continue;
        const cells = attack.kind === 'building' ? footprintCells(target) : [{ x: target.x, y: target.y }];
        for (const cell of cells) {
          const pos = this.tileToScreen(cell.x, cell.y);
          ctx.fillStyle = 'rgba(255, 90, 90, 0.4)';
          ctx.fillRect(pos.x, pos.y, this.tileSize - 1, this.tileSize - 1);
        }
      }

      if (this.buildMode && this.selectedUnitId) {
        const unit = this.state.units.find((u) => u.id === this.selectedUnitId);
        if (unit) {
          for (const n of neighbors8(unit.x, unit.y)) {
            const pos = this.tileToScreen(n.x, n.y);
            ctx.fillStyle = 'rgba(201, 162, 39, 0.35)';
            ctx.fillRect(pos.x, pos.y, this.tileSize - 1, this.tileSize - 1);
          }
        }
      }
    }

    if (this.rallyMode && this.selectedBuildingId) {
      const targets = this.state.legal.rallyTargets?.[this.selectedBuildingId] || [];
      for (const target of targets) {
        const pos = this.tileToScreen(target.x, target.y);
        ctx.fillStyle = 'rgba(255, 196, 72, 0.42)';
        ctx.fillRect(pos.x, pos.y, this.tileSize - 1, this.tileSize - 1);
      }
    }

    if (this.farmExpandMode && this.selectedBuildingId) {
      const targets = this.state.legal.farmExpansions?.[this.selectedBuildingId] || [];
      for (const target of targets) {
        const pos = this.tileToScreen(target.x, target.y);
        ctx.fillStyle = 'rgba(196, 168, 72, 0.5)';
        ctx.fillRect(pos.x, pos.y, this.tileSize - 1, this.tileSize - 1);
      }
    }
  }

  drawRallyMarkers() {
    const { ctx, state } = this;
    if (!state) return;

    for (const building of state.buildings) {
      if (building.type !== 'town_center' || !building.rally || building.hp <= 0) continue;
      if (building.owner !== this.viewerId) continue;

      const pos = this.tileToScreen(building.rally.x, building.rally.y);
      const cx = pos.x + this.tileSize * 0.5;
      const cy = pos.y + this.tileSize * 0.35;

      ctx.fillStyle = 'rgba(220, 60, 60, 0.85)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 18);
      ctx.lineTo(cx + 14, cy + 10);
      ctx.lineTo(cx - 14, cy + 10);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#fff3c4';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  drawBuildings() {
    const { ctx, state } = this;
    for (const building of state.buildings) {
      const { w, h } = footprint(building.type);
      const pos = this.tileToScreen(building.x, building.y);
      const drawW = w * this.tileSize - 1;
      const drawH = h * this.tileSize - 1;
      const maxHp = BUILDING_STATS[building.type]?.hp || building.hp;
      const sprite = getBuildingSprite(building.type);
      const teamColor = state.players[building.owner]?.color || '#888';

      if (sprite) {
        this.drawBuildingSprite(ctx, sprite, pos, drawW, drawH, teamColor);
      } else if (building.type === BUILDING_TYPES.BRIDGE) {
        this.drawBridgeGraphic(ctx, building, pos, drawW, drawH, teamColor);
      } else {
        this.drawBuildingGraphic(ctx, building, pos, drawW, drawH, teamColor);
      }

      if (building.id === this.selectedBuildingId) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#f6d66a';
        ctx.strokeRect(pos.x + 3, pos.y + 3, drawW - 6, drawH - 6);
      }

      this.drawHpBar(pos.x + 16, pos.y + 12, drawW - 32, building.hp, maxHp);
    }
  }

  drawWorkerBuildingBars() {
    const { ctx, state } = this;
    for (const building of state.buildings) {
      if (!isWorkerBuilding(building.type) || building.hp <= 0) continue;
      const { w, h } = footprint(building.type);
      const pos = this.tileToScreen(building.x, building.y);
      const drawW = w * this.tileSize - 1;
      const drawH = h * this.tileSize - 1;
      const capacity = workerCapacity(state, building);
      const active = countActiveWorkers(state, building);
      this.drawWorkerBar(pos.x + 8, pos.y + drawH - 22, drawW - 16, active, capacity);
    }
  }

  drawBuildingSprite(ctx, sprite, pos, drawW, drawH, teamColor) {
    const { x, y } = pos;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, drawW, drawH);
    ctx.clip();
    drawSprite(ctx, sprite, x, y, drawW, {
      width: drawW,
      height: drawH,
      anchor: 'bottom',
      padRatio: 0.04,
      fit: 'contain',
    });
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = teamColor;
    ctx.globalAlpha = 0.28;
    ctx.fillRect(x, y, drawW, drawH);
    ctx.restore();
  }

  drawBridgeGraphic(ctx, building, pos, drawW, drawH, teamColor) {
    const { x, y } = pos;
    const plankH = Math.max(14, Math.floor(drawH * 0.28));
    const plankY = y + Math.floor((drawH - plankH) / 2);
    const pad = Math.max(8, Math.floor(drawW * 0.12));
    const px = x + pad;
    const pw = drawW - pad * 2;

    ctx.fillStyle = 'rgba(20, 50, 80, 0.4)';
    ctx.fillRect(x, y, drawW, drawH);

    const grad = ctx.createLinearGradient(px, plankY, px, plankY + plankH);
    grad.addColorStop(0, '#8b6914');
    grad.addColorStop(0.5, '#a07828');
    grad.addColorStop(1, '#6b4f12');
    ctx.fillStyle = grad;
    ctx.fillRect(px, plankY, pw, plankH);
    ctx.strokeStyle = '#3d2e0a';
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 1, plankY + 1, pw - 2, plankH - 2);

    ctx.strokeStyle = '#c9a84c';
    ctx.lineWidth = 1;
    for (const t of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(px + pw * (t - 0.08), plankY + plankH * 0.3);
      ctx.lineTo(px + pw * (t + 0.08), plankY + plankH * 0.3);
      ctx.stroke();
    }

    ctx.strokeStyle = this.shiftColor(teamColor, 20);
    ctx.lineWidth = 3;
    ctx.strokeRect(px - 2, plankY - 2, pw + 4, plankH + 4);
  }

  drawBuildingGraphic(ctx, building, pos, drawW, drawH, teamColor) {
    const pad = 4;
    const x = pos.x + pad;
    const y = pos.y + pad;
    const w = drawW - pad * 2;
    const h = drawH - pad * 2;

    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, this.shiftColor(teamColor, 40));
    grad.addColorStop(1, this.shiftColor(teamColor, -35));
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = '#f0e6d2';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

    const roofY = y + Math.floor(h * 0.28);
    ctx.fillStyle = this.shiftColor(teamColor, -55);
    ctx.fillRect(x + 2, y + 2, w - 4, roofY - y);
    ctx.beginPath();
    ctx.moveTo(x, roofY);
    ctx.lineTo(x + w / 2, y + 2);
    ctx.lineTo(x + w, roofY);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.min(44, Math.floor(w / 3))}px Georgia`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      BUILDING_ICONS[building.type] || '?',
      x + w / 2,
      y + h * 0.62,
    );
  }

  shiftColor(hex, amount) {
    const n = parseInt(hex.replace('#', ''), 16);
    const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amount));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amount));
    const b = Math.max(0, Math.min(255, (n & 255) + amount));
    return `rgb(${r},${g},${b})`;
  }

  drawUnits() {
    const { ctx, state } = this;
    for (const unit of state.units) {
      if (!unit.hp || unit.hp <= 0 || unit.insideBuilding) continue;
      const pos = this.tileToScreen(unit.x, unit.y);
      const size = this.tileSize - 1;
      const sprite = getUnitSprite(unit.type, unit.owner);

      if (sprite) {
        drawSprite(ctx, sprite, pos.x, pos.y, size, {
          anchor: 'bottom',
          padRatio: 0.04,
        });
      } else {
        const color = state.players[unit.owner]?.color || '#888';
        const radius = Math.floor(this.tileSize * 0.2);
        ctx.beginPath();
        ctx.arc(pos.x + this.tileSize / 2, pos.y + this.tileSize / 2, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${Math.floor(this.tileSize * 0.15)}px Georgia`;
        ctx.textAlign = 'center';
        ctx.fillText(
          UNIT_ICONS[unit.type] || '?',
          pos.x + this.tileSize / 2,
          pos.y + this.tileSize / 2 + 8,
        );
      }

      if (unit.id === this.selectedUnitId) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#f6d66a';
        ctx.strokeRect(pos.x + 6, pos.y + 6, size - 12, size - 12);
      }

      this.drawHpBar(
        pos.x + 20,
        pos.y + 16,
        this.tileSize - 40,
        unit.hp,
        unit.maxHp || unit.hp,
      );
    }
  }

  drawHpBar(x, y, width, hp, maxHp) {
    const { ctx } = this;
    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    const barH = 10;
    ctx.fillStyle = '#222';
    ctx.fillRect(x, y, width, barH);
    ctx.fillStyle = ratio > 0.35 ? '#5fbf6a' : '#d45b5b';
    ctx.fillRect(x, y, width * ratio, barH);
  }

  drawWorkerBar(x, y, width, active, capacity) {
    const { ctx } = this;
    const barH = 12;
    const ratio = capacity > 0 ? Math.max(0, Math.min(1, active / capacity)) : 0;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(x, y, width, barH);
    ctx.fillStyle = ratio >= 1 ? '#e8b84a' : '#4a9fd4';
    ctx.fillRect(x, y, width * ratio, barH);
    ctx.strokeStyle = '#f0e6d2';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, width, barH);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px Georgia';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${active}/${capacity}`, x + width / 2, y + barH / 2 + 1);
  }

  drawHover() {
    if (!this.hoverTile) return;
    const pos = this.tileToScreen(this.hoverTile.x, this.hoverTile.y);
    const { ctx } = this;
    ctx.strokeStyle = '#f6d66a';
    ctx.lineWidth = 3;
    ctx.strokeRect(pos.x + 2, pos.y + 2, this.tileSize - 4, this.tileSize - 4);
  }
}

export { UNIT_NAMES, BUILDING_NAMES };
