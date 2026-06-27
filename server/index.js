import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { createInitialState, applyAction, publicState } from '../shared/game.js';
import { syncWorkerAssignments } from '../shared/buildings.js';
import { runAiTurn, AI_PLAYER } from '../shared/ai.js';
import { SCENARIO_IDS } from '../shared/scenarios.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const AI_ACTION_DELAY_MS = 450;
const DISCONNECT_FORFEIT_MS = Number(process.env.DISCONNECT_FORFEIT_MS) || 90_000;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, '../client')));
app.use('/shared', express.static(path.join(__dirname, '../shared')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

const rooms = new Map();

function makeSessionToken() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function makeRoomCode() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function attachPlayerToSlot(room, slotIndex, ws, { name, ready = false } = {}) {
  const playerId = slotIndex === 0 ? 'p1' : 'p2';
  const existing = room.slots[slotIndex];
  const sessionToken = existing?.sessionToken || makeSessionToken();

  if (existing?.ws && existing.ws !== ws) {
    try {
      existing.ws.close();
    } catch {
      /* ignore */
    }
  }

  if (existing?.forfeitTimer) {
    clearTimeout(existing.forfeitTimer);
    existing.forfeitTimer = null;
  }

  room.slots[slotIndex] = {
    ws,
    playerId,
    name: name || existing?.name || (playerId === 'p1' ? 'Синие' : 'Красные'),
    ready: ready || Boolean(existing?.ready),
    sessionToken,
    forfeitTimer: null,
  };

  ws.meta.roomCode = room.code;
  ws.meta.slot = slotIndex;

  return room.slots[slotIndex];
}

function sendJoined(ws, room, slotIndex, extra = {}) {
  const slot = room.slots[slotIndex];
  send(ws, 'joined', {
    slot: slotIndex,
    playerId: slot.playerId,
    sessionToken: slot.sessionToken,
    room: roomSummary(room),
    aiMode: Boolean(room.aiPlayer),
    publicUrl: PUBLIC_URL || null,
    ...extra,
  });
}

function resumeRoomForPlayer(room, slotIndex) {
  if (!room.started || !room.state) return;
  const slot = room.slots[slotIndex];
  send(slot.ws, 'start', { message: 'Игра восстановлена', resumed: true });
  if (room.state) syncWorkerAssignments(room.state);
  send(slot.ws, 'state', { state: publicState(room.state, slot.playerId) });
  scheduleAiTurn(room);
}

function send(ws, type, payload = {}) {
  if (ws?.readyState === ws.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcastRoom(room, type, payload = {}, except = null) {
  for (const slot of room.slots) {
    if (!slot?.ws || slot.ws === except) continue;
    send(slot.ws, type, payload);
  }
}

function humanSlot(room) {
  return room.slots.find((s) => s?.ws);
}

function pushState(room) {
  if (room.state) syncWorkerAssignments(room.state);
  for (const slot of room.slots) {
    if (!slot?.ws) continue;
    send(slot.ws, 'state', { state: publicState(room.state, slot.playerId) });
  }
}

function roomSummary(room) {
  return {
    code: room.code,
    aiMode: Boolean(room.aiPlayer),
    scenario: room.scenario || SCENARIO_IDS.CLASSIC,
    players: room.slots.map((s, i) => ({
      slot: i,
      name: s?.name || (room.aiPlayer && i === 1 ? 'Компьютер' : null),
      ready: room.aiPlayer ? Boolean(s?.ready) || i === 1 : Boolean(s?.ready),
      connected: room.aiPlayer ? i === 0 || Boolean(s?.ws) : Boolean(s?.ws),
    })),
    started: room.started,
  };
}

function clearAiTimer(room) {
  if (room.aiTimer) {
    clearTimeout(room.aiTimer);
    room.aiTimer = null;
  }
}

function startGame(room) {
  const scenario = room.scenario || SCENARIO_IDS.CLASSIC;
  const seed = room.mapSeed ?? Math.floor(Math.random() * 100000);
  room.state = createInitialState(seed, scenario, { vsAi: Boolean(room.aiPlayer) });
  room.state.players.p1.name = room.slots[0]?.name || 'Синие';
  room.state.players.p2.name = room.aiPlayer ? 'Компьютер' : room.slots[1]?.name || 'Красные';
  room.started = true;
  broadcastRoom(room, 'start', {
    message: room.aiPlayer ? 'Бой против компьютера!' : 'Бой начался!',
  });
  pushState(room);
  scheduleAiTurn(room);
}

function rematchGame(room) {
  if (!room.state?.winner) return false;
  clearAiTimer(room);
  room.mapSeed = Math.floor(Math.random() * 100000);
  room.state = createInitialState(room.mapSeed, room.scenario || SCENARIO_IDS.CLASSIC, {
    vsAi: Boolean(room.aiPlayer),
  });
  room.state.players.p1.name = room.slots[0]?.name || 'Синие';
  room.state.players.p2.name = room.aiPlayer ? 'Компьютер' : room.slots[1]?.name || 'Красные';
  room.started = true;
  broadcastRoom(room, 'start', { message: 'Реванш!', rematch: true });
  pushState(room);
  scheduleAiTurn(room);
  return true;
}

function declareWinner(room, winnerId, reason) {
  if (!room.state || room.state.winner) return;
  room.state.winner = winnerId;
  room.state.log.push(reason);
  clearAiTimer(room);
  for (const slot of room.slots) {
    if (slot?.forfeitTimer) {
      clearTimeout(slot.forfeitTimer);
      slot.forfeitTimer = null;
    }
  }
  pushState(room);
}

function scheduleDisconnectForfeit(room, slotIndex) {
  const slot = room.slots[slotIndex];
  if (!slot || room.aiPlayer || !room.started || room.state?.winner) return;

  if (slot.forfeitTimer) clearTimeout(slot.forfeitTimer);

  broadcastRoom(room, 'opponent_disconnected', {
    message: `${slot.name} отключился. Победа через ${Math.round(DISCONNECT_FORFEIT_MS / 1000)} с, если не вернётся.`,
    slot: slotIndex,
    deadlineMs: DISCONNECT_FORFEIT_MS,
  });

  slot.forfeitTimer = setTimeout(() => {
    slot.forfeitTimer = null;
    if (!room.state || room.state.winner) return;
    if (room.slots[slotIndex]?.ws) return;
    const winner = slot.playerId === 'p1' ? 'p2' : 'p1';
    declareWinner(room, winner, `${slot.name} не вернулся — поражение по отключению.`);
  }, DISCONNECT_FORFEIT_MS);
}

function cancelDisconnectForfeit(room, slotIndex) {
  const slot = room.slots[slotIndex];
  if (slot?.forfeitTimer) {
    clearTimeout(slot.forfeitTimer);
    slot.forfeitTimer = null;
  }
  broadcastRoom(room, 'opponent_reconnected', { slot: slotIndex });
}

function notifyAiThinking(room, thinking) {
  const human = humanSlot(room);
  if (!human?.ws) return;
  send(human.ws, 'ai_status', { thinking });
}

function scheduleAiTurn(room) {
  if (!room.aiPlayer || !room.state || room.state.winner) return;
  if (room.state.currentPlayer !== room.aiPlayer) return;
  if (room.aiTimer) return;

  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (!room.state || room.state.winner || room.state.currentPlayer !== room.aiPlayer) return;

    notifyAiThinking(room, true);
    room.state = runAiTurn(room.state, room.aiPlayer);
    notifyAiThinking(room, false);
    pushState(room);
    scheduleAiTurn(room);
  }, AI_ACTION_DELAY_MS);
}

function afterPlayerAction(room) {
  pushState(room);
  scheduleAiTurn(room);
}

function detachPlayer(room, slotIndex, { scheduleForfeit = true } = {}) {
  const slot = room.slots[slotIndex];
  if (!slot) return;

  if (slot.forfeitTimer) {
    clearTimeout(slot.forfeitTimer);
    slot.forfeitTimer = null;
  }

  if (room.aiPlayer) {
    room.slots[slotIndex] = { ...slot, ws: null };
    return;
  }

  room.slots[slotIndex] = { ...slot, ws: null, ready: false };
  broadcastRoom(room, 'room', { room: roomSummary(room) });

  if (scheduleForfeit && room.started && room.state && !room.state.winner) {
    scheduleDisconnectForfeit(room, slotIndex);
  }

  const empty = room.slots.every((s) => !s?.ws);
  if (empty && (!room.started || room.state?.winner)) {
    clearAiTimer(room);
    rooms.delete(room.code);
  }
}

wss.on('connection', (ws) => {
  ws.meta = { roomCode: null, slot: null };

  send(ws, 'hello', {
    message: 'Подключено к серверу Казаки TBS',
    publicUrl: PUBLIC_URL || null,
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      send(ws, 'error', { message: 'Некорректный JSON' });
      return;
    }

    const { type } = msg;

    if (type === 'rejoin_room') {
      const code = String(msg.code || '').toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        send(ws, 'rejoin_failed', { message: 'Сессия истекла или комната не найдена' });
        return;
      }

      const slotIndex = room.slots.findIndex((s) => s?.sessionToken === msg.sessionToken);
      if (slotIndex === -1) {
        send(ws, 'rejoin_failed', { message: 'Не удалось восстановить игру' });
        return;
      }

      attachPlayerToSlot(room, slotIndex, ws);
      cancelDisconnectForfeit(room, slotIndex);
      sendJoined(ws, room, slotIndex, { reconnected: true });
      resumeRoomForPlayer(room, slotIndex);

      if (!room.started) {
        broadcastRoom(room, 'room', { room: roomSummary(room) });
      }
      return;
    }

    if (type === 'start_vs_ai') {
      const scenario = msg.scenario || SCENARIO_IDS.CLASSIC;
      const code = makeRoomCode();
      const room = {
        code,
        slots: [null, null],
        state: null,
        started: false,
        aiPlayer: AI_PLAYER,
        aiTimer: null,
        scenario,
        mapSeed: msg.seed ?? Math.floor(Math.random() * 100000),
      };
      rooms.set(code, room);

      attachPlayerToSlot(room, 0, ws, {
        name: msg.name || 'Полководец',
        ready: true,
      });
      room.slots[1] = {
        ws: null,
        playerId: 'p2',
        name: 'Компьютер',
        ready: true,
        sessionToken: null,
        forfeitTimer: null,
      };

      sendJoined(ws, room, 0);
      startGame(room);
      return;
    }

    if (type === 'create_room') {
      const scenario = msg.scenario || SCENARIO_IDS.CLASSIC;
      if (scenario === SCENARIO_IDS.SURVIVAL) {
        send(ws, 'error', {
          message: 'Сценарий «Выживание» доступен только против ИИ.',
        });
        return;
      }

      const code = makeRoomCode();
      const room = {
        code,
        slots: [null, null],
        state: null,
        started: false,
        aiPlayer: null,
        aiTimer: null,
        scenario,
        mapSeed: msg.seed ?? Math.floor(Math.random() * 100000),
      };
      rooms.set(code, room);

      attachPlayerToSlot(room, 0, ws, {
        name: msg.name || 'Синие',
        ready: false,
      });

      sendJoined(ws, room, 0);
      return;
    }

    if (type === 'join_room') {
      const code = String(msg.code || '').toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        send(ws, 'error', { message: 'Комната не найдена' });
        return;
      }
      if (room.started) {
        const slotIndex = room.slots.findIndex((s) => s?.sessionToken === msg.sessionToken);
        if (slotIndex !== -1) {
          attachPlayerToSlot(room, slotIndex, ws);
          cancelDisconnectForfeit(room, slotIndex);
          sendJoined(ws, room, slotIndex, { reconnected: true });
          resumeRoomForPlayer(room, slotIndex);
          return;
        }
        send(ws, 'error', { message: 'Игра уже началась' });
        return;
      }
      if (room.aiPlayer) {
        send(ws, 'error', { message: 'Это одиночная игра против ИИ' });
        return;
      }

      const freeSlot = room.slots.findIndex((s) => !s);
      if (freeSlot === -1) {
        send(ws, 'error', { message: 'Комната заполнена' });
        return;
      }

      attachPlayerToSlot(room, freeSlot, ws, {
        name: msg.name || (freeSlot === 0 ? 'Синие' : 'Красные'),
        ready: false,
      });

      sendJoined(ws, room, freeSlot);
      broadcastRoom(room, 'room', { room: roomSummary(room) });
      return;
    }

    const room = rooms.get(ws.meta.roomCode);
    if (!room) {
      send(ws, 'error', { message: 'Вы не в комнате' });
      return;
    }

    const slot = room.slots[ws.meta.slot];
    if (!slot) {
      send(ws, 'error', { message: 'Слот не найден' });
      return;
    }

    if (type === 'ready') {
      if (room.aiPlayer) return;
      slot.ready = Boolean(msg.ready);
      broadcastRoom(room, 'room', { room: roomSummary(room) });

      const bothReady = room.slots.every((s) => s?.ready);
      const bothConnected = room.slots.every((s) => s?.ws);
      if (bothReady && bothConnected && !room.started) {
        startGame(room);
      }
      return;
    }

    if (type === 'action') {
      if (!room.started || !room.state) {
        send(ws, 'error', { message: 'Игра ещё не началась' });
        return;
      }
      if (room.state.currentPlayer === room.aiPlayer) {
        send(ws, 'rejected', { reason: 'Сейчас ход компьютера.' });
        return;
      }

      const result = applyAction(room.state, slot.playerId, msg.action);
      if (!result.ok) {
        send(ws, 'rejected', { reason: result.error });
        return;
      }

      room.state = result.state;
      afterPlayerAction(room);
      return;
    }

    if (type === 'resign') {
      if (!room.state || room.state.winner) return;
      declareWinner(
        room,
        slot.playerId === 'p1' ? 'p2' : 'p1',
        `${slot.name} сдался.`,
      );
      return;
    }

    if (type === 'rematch') {
      if (!room.state?.winner) {
        send(ws, 'error', { message: 'Реванш доступен после окончания партии.' });
        return;
      }
      if (!room.aiPlayer) {
        const other = room.slots.find((s, i) => i !== ws.meta.slot && s?.ws);
        if (!other) {
          send(ws, 'error', { message: 'Соперник не в комнате.' });
          return;
        }
      }
      if (!rematchGame(room)) {
        send(ws, 'error', { message: 'Не удалось начать реванш.' });
      }
      return;
    }

    if (type === 'leave_room') {
      const { roomCode, slot: slotIndex } = ws.meta;
      ws.meta.roomCode = null;
      ws.meta.slot = null;
      send(ws, 'left_room', {});
      if (roomCode && rooms.has(roomCode)) {
        const r = rooms.get(roomCode);
        detachPlayer(r, slotIndex, { scheduleForfeit: false });
      }
      return;
    }

    send(ws, 'error', { message: `Неизвестный тип: ${type}` });
  });

  ws.on('close', () => {
    const { roomCode, slot } = ws.meta;
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;

    const current = room.slots[slot];
    if (current?.ws !== ws) return;

    clearAiTimer(room);
    detachPlayer(room, slot, { scheduleForfeit: true });
  });
});

server.listen(PORT, HOST, () => {
  const local = `http://localhost:${PORT}`;
  console.log(`Казаки TBS: ${local}`);
  if (HOST === '0.0.0.0') {
    console.log(`Слушает на 0.0.0.0:${PORT} — доступ по LAN/интернету при пробросе порта`);
  }
  if (PUBLIC_URL) {
    console.log(`Публичный URL: ${PUBLIC_URL}`);
  }
});
