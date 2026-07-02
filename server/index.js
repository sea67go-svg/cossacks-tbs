import express from 'express';
import http from 'http';
import path from 'path';
import { existsSync, mkdirSync } from 'fs';
import { readFile, readdir, writeFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { createInitialState, applyAction, publicState } from '../shared/game.js';
import { isActivePlayer, isPeacePeriod } from '../shared/peace.js';
import { syncWorkerAssignments } from '../shared/buildings.js';
import { pickAiAction, AI_PLAYER } from '../shared/ai.js';
import { aiActionPaceMs, isActionVisibleToViewer } from '../shared/aiPacing.js';
import { normalizeNationId, randomNationId, getNation, pickCommanderName } from '../shared/nations.js';
import { SCENARIO_IDS, resolveScenarioId } from '../shared/scenarios.js';
import { normalizeGameSettings, gameSettingsSummary } from '../shared/gameSettings.js';
import {
  appendReplayAction,
  createReplayRecord,
  finalizeReplay,
  replaySummary,
} from '../shared/replay.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPLAYS_DIR = path.join(__dirname, '../replays');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const AI_ACTION_DELAY_MS = 450;
const AI_INVISIBLE_BATCH_MAX = 12;
const AI_TURN_END_PAUSE_MS = 320;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, '../client')));
app.use('/shared', express.static(path.join(__dirname, '../shared')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

function ensureReplaysDir() {
  if (!existsSync(REPLAYS_DIR)) mkdirSync(REPLAYS_DIR, { recursive: true });
}

async function saveReplayToDisk(replay) {
  if (!replay || replay.saved || replay.actions.length === 0) return null;
  ensureReplaysDir();
  const id =
    replay.id ||
    `${Date.now()}_${replay.roomCode}_${Math.random().toString(36).slice(2, 8)}`;
  replay.id = id;
  replay.saved = true;
  const filePath = path.join(REPLAYS_DIR, `${id}.json`);
  await writeFile(filePath, JSON.stringify(replay, null, 2), 'utf8');
  return id;
}

async function listReplaysFromDisk() {
  ensureReplaysDir();
  const files = await readdir(REPLAYS_DIR);
  const summaries = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = await readFile(path.join(REPLAYS_DIR, file), 'utf8');
      const replay = JSON.parse(raw);
      if (replay.id) summaries.push(replaySummary(replay));
    } catch {
      /* skip corrupt files */
    }
  }
  summaries.sort((a, b) =>
    String(b.endedAt || b.startedAt).localeCompare(String(a.endedAt || a.startedAt)),
  );
  return summaries;
}

async function loadReplayFromDisk(id) {
  ensureReplaysDir();
  const filePath = path.join(REPLAYS_DIR, `${id}.json`);
  if (!existsSync(filePath)) return null;
  const raw = await readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

app.get('/api/replays', async (_req, res) => {
  try {
    const replays = await listReplaysFromDisk();
    res.json({ replays });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to list replays' });
  }
});

app.get('/api/replays/:id', async (req, res) => {
  try {
    const replay = await loadReplayFromDisk(req.params.id);
    if (!replay) {
      res.status(404).json({ error: 'Replay not found' });
      return;
    }
    res.json({ replay });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load replay' });
  }
});

const rooms = new Map();

function makeSessionToken() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function makeRoomCode() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function attachPlayerToSlot(room, slotIndex, ws, { name, ready = false, nationId } = {}) {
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

  if (!room.nations) room.nations = {};

  room.slots[slotIndex] = {
    ws,
    playerId,
    name: name || existing?.name || (playerId === 'p1' ? 'Синие' : 'Красные'),
    ready: ready || Boolean(existing?.ready),
    sessionToken,
    nationId: normalizeNationId(nationId || existing?.nationId || room.nations[playerId]),
  };
  room.nations[playerId] = room.slots[slotIndex].nationId;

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
  const settingsSummary = room.gameSettings
    ? gameSettingsSummary(room.gameSettings)
    : null;
  return {
    code: room.code,
    aiMode: Boolean(room.aiPlayer),
    scenario: room.scenario || SCENARIO_IDS.CLASSIC,
    gameSettings: room.gameSettings || null,
    settingsSummary,
    players: room.slots.map((s, i) => {
      const playerId = i === 0 ? 'p1' : 'p2';
      const nationId = s?.nationId || room.nations?.[playerId];
      const nation = nationId ? getNation(nationId) : null;
      return {
        slot: i,
        name: s?.name || (room.aiPlayer && i === 1 ? 'Компьютер' : null),
        ready: room.aiPlayer ? Boolean(s?.ready) || i === 1 : Boolean(s?.ready),
        connected: room.aiPlayer ? i === 0 || Boolean(s?.ws) : Boolean(s?.ws),
        nationId: nation?.id || null,
        nationName: nation?.name || null,
      };
    }),
    started: room.started,
  };
}

function clearAiTimer(room) {
  if (room.aiTimer) {
    clearTimeout(room.aiTimer);
    room.aiTimer = null;
  }
}

function initRoomReplay(room) {
  if (!room.state) return;
  room.replay = createReplayRecord(room, room.state);
}

async function persistRoomReplay(room, endReason) {
  if (!room.replay || room.replay.saved) return null;
  if (room.state?.winner) {
    finalizeReplay(room.replay, room.state.winner, endReason || room.state.log?.slice(-1)[0] || null);
  }
  return saveReplayToDisk(room.replay);
}

function logRoomAction(room, playerId, action) {
  if (!room.replay || !room.state) return;
  appendReplayAction(room.replay, playerId, action, room.state);
}

function applyRoomAction(room, playerId, action) {
  const result = applyAction(room.state, playerId, action);
  if (!result.ok) return result;
  room.state = result.state;
  logRoomAction(room, playerId, action);
  return result;
}

function parseScenario(raw) {
  const id = resolveScenarioId(raw) || resolveScenarioId(SCENARIO_IDS.CLASSIC);
  return id;
}

function startGame(room) {
  const scenario = parseScenario(room.scenario);
  room.scenario = scenario;
  const seed = room.mapSeed ?? Math.floor(Math.random() * 100000);
  const gameSettings = normalizeGameSettings(room.gameSettings);
  room.gameSettings = gameSettings;
  room.state = createInitialState(seed, scenario, {
    vsAi: Boolean(room.aiPlayer),
    gameSettings,
    nations: room.nations,
    playerNames: {
      p1: room.slots[0]?.name,
      p2: room.aiPlayer
        ? room.slots[1]?.name || pickCommanderName(room.nations?.p2)
        : room.slots[1]?.name,
    },
  });
  room.gameSettings = room.state.gameSettings;
  room.started = true;
  initRoomReplay(room);
  broadcastRoom(room, 'start', {
    message: room.aiPlayer ? 'Бой против компьютера!' : 'Бой начался!',
  });
  pushState(room);
  scheduleAiTurn(room);
}

async function rematchGame(room) {
  if (!room.state?.winner) return false;
  await persistRoomReplay(room, 'Реванш — архив предыдущей партии');
  clearAiTimer(room);
  room.mapSeed = Math.floor(Math.random() * 100000);
  const scenario = parseScenario(room.scenario);
  room.scenario = scenario;
  const gameSettings = normalizeGameSettings(room.gameSettings);
  room.state = createInitialState(room.mapSeed, scenario, {
    vsAi: Boolean(room.aiPlayer),
    gameSettings,
    nations: room.nations,
    playerNames: {
      p1: room.slots[0]?.name,
      p2: room.aiPlayer
        ? room.slots[1]?.name || pickCommanderName(room.nations?.p2)
        : room.slots[1]?.name,
    },
  });
  room.gameSettings = room.state.gameSettings;
  room.started = true;
  initRoomReplay(room);
  broadcastRoom(room, 'start', { message: 'Реванш!', rematch: true });
  pushState(room);
  scheduleAiTurn(room);
  return true;
}

async function declareWinner(room, winnerId, reason) {
  if (!room.state || room.state.winner) return;
  room.state.winner = winnerId;
  room.state.log.push(reason);
  clearAiTimer(room);
  await persistRoomReplay(room, reason);
  pushState(room);
}

function notifyOpponentDisconnected(room, slotIndex) {
  const slot = room.slots[slotIndex];
  if (!slot || room.aiPlayer || !room.started || room.state?.winner) return;

  broadcastRoom(room, 'opponent_disconnected', {
    message: `${slot.name} отключился. Ожидание возвращения — время на ход не ограничено.`,
    slot: slotIndex,
  });
}

function notifyOpponentReconnected(room, slotIndex) {
  broadcastRoom(room, 'opponent_reconnected', { slot: slotIndex });
}

function notifyAiThinking(room, thinking) {
  const human = humanSlot(room);
  if (!human?.ws) return;
  send(human.ws, 'ai_status', { thinking });
}

function humanViewerId(room) {
  if (!room.aiPlayer) return null;
  return room.aiPlayer === AI_PLAYER ? 'p1' : 'p2';
}

function runAiTurnPaced(room) {
  const ai = room.aiPlayer;
  if (!room.state || room.state.winner || !isActivePlayer(room.state, ai)) {
    notifyAiThinking(room, false);
    return;
  }

  const viewerId = humanViewerId(room);
  let invisibleBatch = 0;
  notifyAiThinking(room, true);

  while (isActivePlayer(room.state, ai) && !room.state.winner) {
    const before = room.state;
    const action = pickAiAction(before, ai);
    const result = applyAction(before, ai, action);
    if (!result.ok) break;

    room.state = result.state;
    logRoomAction(room, ai, action);

    const visible = viewerId && isActionVisibleToViewer(before, viewerId, action);
    const ended = action.type === 'end_turn' || !isActivePlayer(room.state, ai);

    if (visible || ended || invisibleBatch >= AI_INVISIBLE_BATCH_MAX) {
      pushState(room);

      const delay = ended
        ? visible
          ? aiActionPaceMs(action)
          : AI_TURN_END_PAUSE_MS
        : visible
          ? aiActionPaceMs(action)
          : 48;

      room.aiTimer = setTimeout(() => {
        room.aiTimer = null;
        if (ended || !isActivePlayer(room.state, ai)) {
          notifyAiThinking(room, false);
          if (room.state?.winner) {
            persistRoomReplay(room, room.state.log?.slice(-1)[0] || null);
          }
          scheduleAiTurn(room);
          return;
        }
        runAiTurnPaced(room);
      }, delay);
      return;
    }

    invisibleBatch += 1;
  }

  notifyAiThinking(room, false);
  pushState(room);
  if (room.state?.winner) {
    persistRoomReplay(room, room.state.log?.slice(-1)[0] || null);
  }
  scheduleAiTurn(room);
}

function scheduleAiTurn(room) {
  if (!room.aiPlayer || !room.state || room.state.winner) return;
  const ai = room.aiPlayer;
  const aiCanAct = isActivePlayer(room.state, ai);
  if (!aiCanAct) return;
  if (room.aiTimer) return;

  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (!room.state || room.state.winner) return;
    const stillCanAct = isActivePlayer(room.state, room.aiPlayer);
    if (!stillCanAct) return;
    runAiTurnPaced(room);
  }, AI_ACTION_DELAY_MS);
}

function afterPlayerAction(room) {
  pushState(room);
  if (room.state?.winner) {
    persistRoomReplay(room, room.state.log?.slice(-1)[0] || null);
  }
  scheduleAiTurn(room);
}

function detachPlayer(room, slotIndex, { notifyDisconnect = true } = {}) {
  const slot = room.slots[slotIndex];
  if (!slot) return;

  if (room.aiPlayer) {
    room.slots[slotIndex] = { ...slot, ws: null };
    return;
  }

  room.slots[slotIndex] = { ...slot, ws: null, ready: false };
  broadcastRoom(room, 'room', { room: roomSummary(room) });

  if (notifyDisconnect && room.started && room.state && !room.state.winner) {
    notifyOpponentDisconnected(room, slotIndex);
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

  ws.on('message', async (raw) => {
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

      const slot = room.slots[slotIndex];
      attachPlayerToSlot(room, slotIndex, ws, { nationId: slot?.nationId });
      notifyOpponentReconnected(room, slotIndex);
      sendJoined(ws, room, slotIndex, { reconnected: true });
      resumeRoomForPlayer(room, slotIndex);

      if (!room.started) {
        broadcastRoom(room, 'room', { room: roomSummary(room) });
      }
      return;
    }

    if (type === 'start_vs_ai') {
      const scenario = resolveScenarioId(msg.scenario);
      if (!scenario) {
        send(ws, 'error', { message: 'Неизвестный сценарий.' });
        return;
      }
      const gameSettings = normalizeGameSettings(msg.gameSettings);
      const humanNation = normalizeNationId(msg.nationId);
      const aiNation = randomNationId(humanNation);
      const code = makeRoomCode();
      const room = {
        code,
        slots: [null, null],
        state: null,
        started: false,
        aiPlayer: AI_PLAYER,
        aiTimer: null,
        scenario,
        gameSettings,
        mapSeed: msg.seed ?? Math.floor(Math.random() * 100000),
        nations: { p1: humanNation, p2: aiNation },
      };
      rooms.set(code, room);

      attachPlayerToSlot(room, 0, ws, {
        name: msg.name || 'Полководец',
        ready: true,
        nationId: humanNation,
      });
      room.slots[1] = {
        ws: null,
        playerId: 'p2',
        name: pickCommanderName(aiNation),
        ready: true,
        sessionToken: null,
        nationId: aiNation,
      };

      sendJoined(ws, room, 0);
      startGame(room);
      return;
    }

    if (type === 'create_room') {
      const scenario = resolveScenarioId(msg.scenario);
      if (!scenario) {
        send(ws, 'error', { message: 'Неизвестный сценарий.' });
        return;
      }
      if (scenario === SCENARIO_IDS.SURVIVAL) {
        send(ws, 'error', {
          message: 'Сценарий «Выживание» доступен только против ИИ.',
        });
        return;
      }

      const code = makeRoomCode();
      const gameSettings = normalizeGameSettings(msg.gameSettings);
      const room = {
        code,
        slots: [null, null],
        state: null,
        started: false,
        aiPlayer: null,
        aiTimer: null,
        scenario,
        gameSettings,
        mapSeed: msg.seed ?? Math.floor(Math.random() * 100000),
        nations: {},
      };
      rooms.set(code, room);

      attachPlayerToSlot(room, 0, ws, {
        name: msg.name || 'Синие',
        ready: false,
        nationId: msg.nationId,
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
          const slot = room.slots[slotIndex];
          attachPlayerToSlot(room, slotIndex, ws, { nationId: slot?.nationId });
          notifyOpponentReconnected(room, slotIndex);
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
        nationId: msg.nationId,
      });

      sendJoined(ws, room, freeSlot);
      broadcastRoom(room, 'room', { room: roomSummary(room) });
      return;
    }

    if (type === 'list_replays') {
      try {
        const replays = await listReplaysFromDisk();
        send(ws, 'replays_list', { replays });
      } catch (err) {
        send(ws, 'error', { message: err.message || 'Не удалось загрузить повторы' });
      }
      return;
    }

    if (type === 'get_replay') {
      try {
        const replay = await loadReplayFromDisk(String(msg.id || ''));
        if (!replay) {
          send(ws, 'error', { message: 'Повтор не найден' });
          return;
        }
        send(ws, 'replay_data', { replay });
      } catch (err) {
        send(ws, 'error', { message: err.message || 'Не удалось загрузить повтор' });
      }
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
      if (
        !isPeacePeriod(room.state) &&
        room.state.currentPlayer === room.aiPlayer
      ) {
        send(ws, 'rejected', { reason: 'Сейчас ход компьютера.' });
        return;
      }
      if (!isActivePlayer(room.state, slot.playerId)) {
        send(ws, 'rejected', {
          reason: isPeacePeriod(room.state)
            ? 'Вы уже закончили ход в этом раунде.'
            : 'Сейчас не ваш ход.',
        });
        return;
      }

      const result = applyRoomAction(room, slot.playerId, msg.action);
      if (!result.ok) {
        send(ws, 'rejected', { reason: result.error });
        return;
      }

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
      if (!(await rematchGame(room))) {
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
        detachPlayer(r, slotIndex, { notifyDisconnect: false });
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
    detachPlayer(room, slot, { notifyDisconnect: true });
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
