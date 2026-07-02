/**
 * Join a 1v1 room as player 2 ("Cursor") and play turns via built-in AI.
 * Sends one action per server state update (no local applyAction on fog state).
 * Usage: node scripts/join-opponent.mjs ROOMCODE
 */
import WebSocket from 'ws';
import { writeFileSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pickAiAction, AI_PLAYER } from '../shared/ai.js';

const code = String(process.argv[2] || '').toUpperCase();
if (!code) {
  console.error('Usage: node scripts/join-opponent.mjs ROOMCODE');
  process.exit(1);
}

const sessionPath = join(tmpdir(), `cossacks-cursor-${code}.json`);

function loadSession() {
  try {
    if (!existsSync(sessionPath)) return null;
    return JSON.parse(readFileSync(sessionPath, 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(data) {
  writeFileSync(sessionPath, JSON.stringify(data), 'utf8');
}

const host = process.env.GAME_HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3000;
const url = `ws://${host}:${port}`;

let ws;
let playing = false;
let lastVersion = -1;

function send(type, payload = {}) {
  ws.send(JSON.stringify({ type, ...payload }));
}

function maybePlay(state) {
  if (playing || !state?.canAct || state.you !== AI_PLAYER || state.winner) return;
  playing = true;
  const action = pickAiAction(state, AI_PLAYER);
  send('action', { action });
}

ws = new WebSocket(url);

ws.on('open', () => {
  console.log(`Подключено к ${url}, вход в комнату ${code}…`);
  const saved = loadSession();
  if (saved?.sessionToken) {
    send('rejoin_room', { code, sessionToken: saved.sessionToken, name: 'Cursor' });
  } else {
    send('join_room', { code, name: 'Cursor', nationId: 'poland' });
  }
});

ws.on('message', (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }

  switch (msg.type) {
    case 'joined':
      saveSession({
        sessionToken: msg.sessionToken,
        playerId: msg.playerId,
        roomCode: msg.room?.code || code,
      });
      console.log(`В комнате ${msg.room?.code || code}, слот ${msg.slot} (${msg.playerId})`);
      send('ready', { ready: true });
      console.log('Готов к бою. Жду старта…');
      break;
    case 'start':
      console.log(msg.message || 'Бой начался!');
      break;
    case 'state': {
      const st = msg.state;
      if (!st) break;
      playing = false;
      if (st.version !== lastVersion) {
        lastVersion = st.version;
        if (st.winner) {
          console.log(`Партия окончена. Победитель: ${st.winner}`);
          process.exit(0);
        }
        setTimeout(() => maybePlay(st), 350);
      }
      break;
    }
    case 'error':
      console.error('Ошибка:', msg.message);
      process.exit(1);
      break;
    case 'rejected':
      console.warn('Ход отклонён:', msg.reason);
      playing = false;
      break;
    default:
      break;
  }
});

ws.on('close', () => {
  console.log('Соединение закрыто.');
  process.exit(0);
});
