import { BUILDING_TYPES } from '../shared/constants.js';
import { footprintCells, goldMineAt } from '../shared/buildings.js';

const TERRAIN_COLORS = {
  plain: '#4a6b3a',
  forest: '#2f4f2a',
  water: '#2d5f8a',
  hill: '#6b5d45',
  fog: '#1a1410',
  shroud: '#2a2118',
};

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = null;
    this.playerId = null;
    this.onClick = null;
  }

  setState(state, playerId) {
    this.state = state;
    this.playerId = playerId;
    if (!state?.map) return;
    this.canvas.width = state.map.width * 8;
    this.canvas.height = state.map.height * 8;
  }

  setClickHandler(fn) {
    this.onClick = fn;
  }

  draw(viewRect = null) {
    const { ctx, canvas, state } = this;
    if (!state?.map) return;

    const tw = canvas.width / state.map.width;
    const th = canvas.height / state.map.height;
    const visible = new Set(state.fog?.visible || []);
    const explored = new Set(state.fog?.explored || []);

    for (let y = 0; y < state.map.height; y += 1) {
      for (let x = 0; x < state.map.width; x += 1) {
        const key = `${x},${y}`;
        const tile = state.map.tiles[y][x];
        let color = TERRAIN_COLORS[tile.terrain] || '#444';

        if (!explored.has(key)) {
          color = TERRAIN_COLORS.fog;
        } else if (!visible.has(key)) {
          color = TERRAIN_COLORS.shroud;
        }

        ctx.fillStyle = color;
        ctx.fillRect(x * tw, y * th, tw - 0.5, th - 0.5);
      }
    }

    if (state.roads) {
      for (const playerId of ['p1', 'p2']) {
        for (const key of state.roads[playerId] || []) {
          if (!explored.has(key) && playerId !== this.playerId) continue;
          const [rx, ry] = key.split(',').map(Number);
          ctx.fillStyle = state.players?.[playerId]?.color || '#c4a876';
          ctx.fillRect(rx * tw + 1, ry * th + 1, tw - 2, th - 2);
        }
      }
    }

    for (const deposit of state.map.goldDeposits || []) {
      if (goldMineAt(state.buildings, deposit.x, deposit.y)) continue;
      const key = `${deposit.x},${deposit.y}`;
      if (!explored.has(key)) continue;
      ctx.fillStyle = '#d4af37';
      ctx.fillRect(deposit.x * tw + 1, deposit.y * th + 1, tw - 2, th - 2);
    }

    for (const building of state.buildings) {
      const cells = footprintCells(building);
      const color = state.players[building.owner]?.color || '#888';
      for (const c of cells) {
        if (!visible.has(`${c.x},${c.y}`) && building.owner !== this.playerId) continue;
        ctx.fillStyle =
          building.type === BUILDING_TYPES.GOLD_MINE
            ? '#c9a227'
            : building.type === BUILDING_TYPES.BRIDGE
              ? '#8b6914'
              : color;
        ctx.fillRect(c.x * tw, c.y * th, tw - 0.5, th - 0.5);
      }
    }

    for (const unit of state.units) {
      if (!unit.hp || unit.hp <= 0 || unit.insideBuilding) continue;
      const key = `${unit.x},${unit.y}`;
      if (!visible.has(key) && unit.owner !== this.playerId) continue;
      ctx.fillStyle = state.players[unit.owner]?.color || '#fff';
      ctx.beginPath();
      ctx.arc(unit.x * tw + tw / 2, unit.y * th + th / 2, Math.min(tw, th) * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    if (viewRect?.canvasW && viewRect?.canvasH) {
      const x0 = (viewRect.scrollLeft / viewRect.zoom / viewRect.canvasW) * canvas.width;
      const y0 = (viewRect.scrollTop / viewRect.zoom / viewRect.canvasH) * canvas.height;
      const vw = (viewRect.viewW / viewRect.zoom / viewRect.canvasW) * canvas.width;
      const vh = (viewRect.viewH / viewRect.zoom / viewRect.canvasH) * canvas.height;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x0, y0, vw, vh);
    }
  }

  tileAt(px, py) {
    if (!this.state?.map) return null;
    const tw = this.canvas.width / this.state.map.width;
    const th = this.canvas.height / this.state.map.height;
    const x = Math.floor(px / tw);
    const y = Math.floor(py / th);
    if (x < 0 || y < 0 || x >= this.state.map.width || y >= this.state.map.height) return null;
    return { x, y };
  }
}
