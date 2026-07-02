import { Renderer, UNIT_NAMES, BUILDING_NAMES } from './renderer.js';
import { initSprites } from './sprites.js';
import { sounds, resumeAudio } from './sounds.js';
import { Minimap } from './minimap.js';
import { MapViewport } from './mapViewport.js';
import {
  actionIcon,
  buildingIcon,
  cmdSection,
  iconBtn,
  iconGrid,
  portraitHtml,
  unitIcon,
  upgradeIcon,
} from './actionIcons.js';
import {
  buildingAt,
  countGoldMines,
  findPeasantAssignment,
  isWorkerBuilding,
} from '../shared/buildings.js';
import {
  RECRUIT_COSTS,
  BUILDING_STATS,
  BUILDING_TYPES,
  FARM_FIELD_COST,
  MAX_FARM_FIELDS,
  REPAIR_COST,
  ROAD_BUILD_COST,
  ROADS_PER_PEASANT_TURN,
  UNIT_TYPES,
  UPGRADE_INFO,
  isRecruitBuilding,
  WORKER_YIELD,
  isCombatUnit,
} from '../shared/constants.js';
import { SCENARIOS } from '../shared/scenarios.js';
import { countActiveWorkers, workerCapacity } from '../shared/workers.js';
import { findLastActionIndexForTurn, replayPublicState } from '../shared/replay.js';
import { getMarchTarget } from '../shared/march.js';
import { getRecruitCost, getBuildingCost } from '../shared/game.js';
import {
  DEFAULT_NATION_ID,
  NATION_LIST,
  NATIONS,
  getNation,
  isPresetCommanderName,
  nationGrantsGrenadiers,
  normalizeNationId,
  pickCommanderName,
} from '../shared/nations.js';

function recruitTypesForBuilding(buildingType, upgrades = {}, nationId = null) {
  if (buildingType === BUILDING_TYPES.TOWN_CENTER) {
    return [UNIT_TYPES.PEASANT];
  }
  if (buildingType === BUILDING_TYPES.BARRACKS) {
    const types = [UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN];
    if (upgrades.grenade_tech || nationGrantsGrenadiers(nationId)) {
      types.push(UNIT_TYPES.GRENADIER);
    }
    return types;
  }
  if (buildingType === BUILDING_TYPES.STABLE) {
    const types = [UNIT_TYPES.COSSACK];
    if (upgrades.stable_plus) types.push(UNIT_TYPES.DRAGOON);
    return types;
  }
  if (buildingType === BUILDING_TYPES.ARTILLERY_YARD) return [UNIT_TYPES.CANNON];
  return [];
}

const BUILD_OPTIONS = [
  { type: BUILDING_TYPES.GOLD_MINE, label: 'Шахта', hint: 'На месторождении; не обязательно рядом с базой' },
  { type: BUILDING_TYPES.FARM, label: 'Ферма', hint: 'Расширяйте участки; работа на ферме или поле' },
  { type: BUILDING_TYPES.LUMBER_MILL, label: 'Лесопилка', hint: 'Рубка леса рядом с лесопилкой; 1–5 крестьян → древесина' },
  { type: BUILDING_TYPES.BRIDGE, label: 'Мост', hint: 'На воде между двумя берегами; для широкой реки — несколько мостов' },
  { type: BUILDING_TYPES.WATCHTOWER, label: 'Башня', hint: 'Стреляет автоматически по врагам в радиусе' },
  { type: BUILDING_TYPES.SMITHY, label: 'Кузница', hint: 'Улучшения для армии' },
  { type: BUILDING_TYPES.BARRACKS, label: 'Казарма', hint: 'Мушкетёры, пикинёры, гренадёры' },
  { type: BUILDING_TYPES.STABLE, label: 'Конюшня' },
  { type: BUILDING_TYPES.ARTILLERY_YARD, label: 'Артдвор' },
  { type: BUILDING_TYPES.TOWN_CENTER, label: 'Ратуша', hint: 'Вторая база — можно построить в любом подходящем месте' },
];

let selectedBuildType = BUILDING_TYPES.FARM;

function resolveWsUrl() {
  const params = new URLSearchParams(location.search);
  const server = params.get('server');
  if (server) {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${protocol}://${server}`;
  }
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

const wsUrl = resolveWsUrl();
let ws;
let playerId = null;
let gameState = null;
let selectedUnitId = null;
let selectedBuildingId = null;
let buildMode = false;
let roadMode = false;
let rallyMode = false;
let moveOrderMode = false;
let farmExpandMode = false;
let ready = false;

function peasantCanAct(unit) {
  return (
    unit?.type === UNIT_TYPES.PEASANT &&
    unit.hp > 0 &&
    !unit.acted &&
    !unit.insideBuilding
  );
}

function peasantCanBuildRoad(unit) {
  return (
    unit?.type === UNIT_TYPES.PEASANT &&
    unit.hp > 0 &&
    !unit.acted &&
    !unit.insideBuilding &&
    (unit.roadsBuiltThisTurn || 0) < ROADS_PER_PEASANT_TURN
  );
}

function canExpandFarm(buildingId) {
  const expansions = gameState?.legal?.farmExpansions?.[buildingId] || [];
  return expansions.length > 0 && canAfford(FARM_FIELD_COST);
}

function syncActionModes() {
  if (!gameState) return;
  const unit = selectedUnitId
    ? gameState.units.find((u) => u.id === selectedUnitId)
    : null;
  if (!peasantCanAct(unit) && buildMode) {
    buildMode = false;
    renderer.setBuildMode(false);
  }
  if (!peasantCanBuildRoad(unit) && roadMode) {
    roadMode = false;
    renderer.setRoadMode(false);
  }
  if (selectedBuildingId && farmExpandMode && !canExpandFarm(selectedBuildingId)) {
    farmExpandMode = false;
    renderer.setFarmExpandMode(false);
  }
}
let aiMode = false;
let aiThinking = false;
let lastStateVersion = 0;
let pendingRejoin = false;
let serverJoined = false;
let currentRoomCode = null;

const ROOM_MESSAGE_TYPES = new Set(['action', 'ready', 'resign', 'rematch', 'leave_room']);
let opponentDisconnected = false;
let opponentDisconnectMessage = '';

let replayMode = false;
let activeReplay = null;
let replayStep = -1;
let replayPlaying = false;
let replayTimer = null;
let replaySummaries = [];
let selectedReplayId = null;

const SESSION_KEY = 'cossacks_tbs_session';
const LOBBY_PREFS_KEY = 'cossacks_tbs_lobby_prefs';

function getSelectedNationId() {
  const selected = document.querySelector('.nation-card.selected');
  return normalizeNationId(selected?.dataset?.nation || DEFAULT_NATION_ID);
}

function syncCommanderNameForNation(nationId) {
  const input = document.getElementById('playerName');
  if (!input || !isPresetCommanderName(input.value)) return;
  input.value = pickCommanderName(nationId);
  updateCommanderDatalist(nationId);
}

function updateCommanderDatalist(nationId) {
  const list = document.getElementById('commanderNames');
  if (!list) return;
  const names = getNation(nationId).commanders || [];
  list.innerHTML = names.map((name) => `<option value="${escapeHtml(name)}"></option>`).join('');
}

function selectNation(nationId) {
  const id = normalizeNationId(nationId);
  document.querySelectorAll('.nation-card').forEach((el) => {
    const active = el.dataset.nation === id;
    el.classList.toggle('selected', active);
    el.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  updateNationLobbyUi();
  syncCommanderNameForNation(id);
}

function updateNationLobbyUi() {
  const desc = document.getElementById('nationDesc');
  if (!desc) return;
  const nation = getNation(getSelectedNationId());
  desc.textContent = `${nation.tagline}. ${nation.description}`;
}

function initNationPicker() {
  const wrap = document.getElementById('nationCards');
  if (!wrap || wrap.dataset.ready) return;
  wrap.dataset.ready = '1';
  wrap.innerHTML = NATION_LIST.map((id) => {
    const nation = NATIONS[id];
    return `<button type="button" class="nation-card" role="option" data-nation="${id}" style="--nation-color:${nation.color}" aria-selected="false"><span class="nation-card-name">${escapeHtml(nation.name)}</span><span class="nation-card-tag">${escapeHtml(nation.tagline)}</span></button>`;
  }).join('');
  wrap.addEventListener('click', (e) => {
    const card = e.target.closest('.nation-card');
    if (!card) return;
    selectNation(card.dataset.nation);
    saveLobbyPrefs();
  });
  selectNation(DEFAULT_NATION_ID);
}

function saveLobbyPrefs() {
  try {
    const prefs = {
      playerName: document.getElementById('playerName').value,
      nationId: getSelectedNationId(),
      scenario: document.getElementById('scenarioSelect').value,
      peaceTurns: document.getElementById('peaceSelect').value,
      resources: document.getElementById('resourcesSelect').value,
      startMode: document.getElementById('startModeSelect').value,
      mapSize: document.getElementById('mapSizeSelect').value,
      water: document.getElementById('waterSelect').value,
      battleArmy: document.getElementById('battleArmySelect').value,
    };
    localStorage.setItem(LOBBY_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

function loadLobbyPrefs() {
  try {
    const raw = localStorage.getItem(LOBBY_PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (prefs.playerName) document.getElementById('playerName').value = prefs.playerName;
    if (prefs.scenario && SCENARIOS[prefs.scenario]) {
      document.getElementById('scenarioSelect').value = prefs.scenario;
    }
    const setSelect = (id, value) => {
      const el = document.getElementById(id);
      if (value != null && [...el.options].some((o) => o.value === String(value))) {
        el.value = String(value);
      }
    };
    setSelect('peaceSelect', prefs.peaceTurns);
    setSelect('resourcesSelect', prefs.resources);
    setSelect('startModeSelect', prefs.startMode);
    setSelect('mapSizeSelect', prefs.mapSize);
    setSelect('waterSelect', prefs.water);
    setSelect('battleArmySelect', prefs.battleArmy);
    if (prefs.nationId) selectNation(prefs.nationId);
    else updateNationLobbyUi();
    updateScenarioLobbyUi();
  } catch {
    /* ignore */
  }
}

function initLobbyPrefsListeners() {
  const ids = [
    'playerName',
    'scenarioSelect',
    'peaceSelect',
    'resourcesSelect',
    'startModeSelect',
    'mapSizeSelect',
    'waterSelect',
    'battleArmySelect',
  ];
  for (const id of ids) {
    const el = document.getElementById(id);
    el?.addEventListener('change', saveLobbyPrefs);
    if (id === 'playerName') {
      el?.addEventListener('input', saveLobbyPrefs);
    }
  }
}

function saveSession(patch) {
  try {
    const prev = loadSession() || {};
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    /* ignore quota / private mode */
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

const renderer = new Renderer(document.getElementById('gameCanvas'));
const minimap = new Minimap(document.getElementById('minimapCanvas'));
const gameBoardEl = document.getElementById('gameBoard');
const mapScrollEl = document.getElementById('mapScroll');
const mapViewport = new MapViewport(mapScrollEl, renderer.canvas);
const mapZoomLabel = document.getElementById('mapZoomLabel');
let mapViewportReady = false;
let lastMapSizeKey = '';

function updateMapZoomLabel() {
  if (mapZoomLabel) {
    mapZoomLabel.textContent = `${Math.round(mapViewport.zoom * 100)}%`;
  }
}

mapViewport.onZoomChange = () => {
  updateMapZoomLabel();
  if (gameState) {
    minimap.draw(mapViewport.getViewRect());
  }
};

function syncMapViewportSize(fit = false) {
  mapViewport.applyZoom();
  if (fit) {
    mapViewport.fitToView();
    mapViewportReady = true;
  }
}

const els = {
  connectionStatus: document.getElementById('connectionStatus'),
  lobby: document.getElementById('lobby'),
  game: document.getElementById('game'),
  lobbyInfo: document.getElementById('lobbyInfo'),
  readyBtn: document.getElementById('readyBtn'),
  turnInfo: document.getElementById('turnInfo'),
  resGold: document.getElementById('resGold'),
  resFood: document.getElementById('resFood'),
  resWood: document.getElementById('resWood'),
  resPopulation: document.getElementById('resPopulation'),
  lobbyActions: document.getElementById('lobbyActions'),
  copyRoomCodeBtn: document.getElementById('copyRoomCodeBtn'),
  inviteLinkWrap: document.getElementById('inviteLinkWrap'),
  inviteLink: document.getElementById('inviteLink'),
  copyInviteLinkBtn: document.getElementById('copyInviteLinkBtn'),
  gameOverOverlay: document.getElementById('gameOverOverlay'),
  gameOverTitle: document.getElementById('gameOverTitle'),
  gameOverMessage: document.getElementById('gameOverMessage'),
  rematchBtn: document.getElementById('rematchBtn'),
  gameOverLobbyBtn: document.getElementById('gameOverLobbyBtn'),
  watchReplayBtn: document.getElementById('watchReplayBtn'),
  replayList: document.getElementById('replayList'),
  refreshReplaysBtn: document.getElementById('refreshReplaysBtn'),
  replayLaunch: document.getElementById('replayLaunch'),
  replayPerspective: document.getElementById('replayPerspective'),
  startReplayBtn: document.getElementById('startReplayBtn'),
  replayControls: document.getElementById('replayControls'),
  replayMeta: document.getElementById('replayMeta'),
  replayStepLabel: document.getElementById('replayStepLabel'),
  replayTurnLabel: document.getElementById('replayTurnLabel'),
  replayPrevBtn: document.getElementById('replayPrevBtn'),
  replayPlayBtn: document.getElementById('replayPlayBtn'),
  replayNextBtn: document.getElementById('replayNextBtn'),
  replayTurnJump: document.getElementById('replayTurnJump'),
  replayJumpBtn: document.getElementById('replayJumpBtn'),
  exitReplayBtn: document.getElementById('exitReplayBtn'),
  unitList: document.getElementById('unitList'),
  gameLog: document.getElementById('gameLog'),
  selectionPanel: document.getElementById('selectionPanel'),
  selectionPortrait: document.getElementById('selectionPortrait'),
  selectionTitle: document.getElementById('selectionTitle'),
  selectionInfo: document.getElementById('selectionInfo'),
  selectionActions: document.getElementById('selectionActions'),
  clearSelectionBtn: document.getElementById('clearSelectionBtn'),
  selectionEmptyHint: document.getElementById('selectionEmptyHint'),
  panelControl: document.querySelector('.dock-panel-object'),
  endTurnFab: document.getElementById('endTurnFab'),
  endTurnDock: document.getElementById('endTurnDock'),
  minimapToggle: document.getElementById('minimapToggle'),
  minimapPopover: document.getElementById('minimapPopover'),
};

const mobileDockTabsMq = window.matchMedia('(max-width: 1023px) and (orientation: portrait)');
let activeDockTab = 'object';

const PANEL_DOCK_KEY = 'cossacks.panelDock';
const PANEL_DOCKS = ['bottom', 'left', 'right'];

function usesMobileDockTabs() {
  return mobileDockTabsMq.matches;
}

function applyPanelDock(dock) {
  const value = PANEL_DOCKS.includes(dock) ? dock : 'right';
  els.game.classList.remove('panel-dock-bottom', 'panel-dock-left', 'panel-dock-right');
  els.game.classList.add(`panel-dock-${value}`);
  try {
    localStorage.setItem(PANEL_DOCK_KEY, value);
  } catch {
    /* ignore */
  }
  document.querySelectorAll('[data-dock]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dock === value);
  });
  if (gameState) {
    mapViewport.fitToView();
    minimap.draw(mapViewport.getViewRect());
  }
}

function initPanelDock() {
  let saved = 'right';
  try {
    saved = localStorage.getItem(PANEL_DOCK_KEY) || 'right';
  } catch {
    /* ignore */
  }
  applyPanelDock(saved);

  const menu = document.getElementById('hudDockMenu');
  const toggleBtn = document.getElementById('hudDockBtn');

  toggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = menu?.classList.contains('hidden');
    menu?.classList.toggle('hidden', !opening);
    toggleBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  });

  menu?.querySelectorAll('[data-dock]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPanelDock(btn.dataset.dock);
      menu.classList.add('hidden');
      toggleBtn?.setAttribute('aria-expanded', 'false');
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.hud-dock-wrap')) {
      menu?.classList.add('hidden');
      toggleBtn?.setAttribute('aria-expanded', 'false');
    }
  });
}

function setGameScreenVisible(visible) {
  document.body.classList.toggle('game-active', visible);
}

function setDockTab(tab) {
  activeDockTab = tab;
  document.querySelectorAll('.dock-tab').forEach((btn) => {
    const isActive = btn.dataset.dockTab === tab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  if (!usesMobileDockTabs()) return;
  document.querySelectorAll('.dock-panel').forEach((panel) => {
    const panelId = panel.dataset.dockPanel;
    if (panelId === 'object') {
      panel.classList.toggle('hidden', tab === 'log');
      panel.classList.toggle('army-tab-active', tab === 'army');
      return;
    }
    if (panelId === 'log') {
      panel.classList.toggle('hidden', tab !== 'log');
    }
  });
}

function openSelectionDockTab() {
  if (usesMobileDockTabs()) setDockTab('object');
}

function syncDockTabsLayout() {
  if (usesMobileDockTabs()) {
    setDockTab(activeDockTab);
    return;
  }
  document.querySelectorAll('.dock-panel').forEach((panel) => {
    if (panel.classList.contains('dock-panel-log')) {
      panel.classList.add('hidden');
      panel.classList.remove('log-popover-open');
      return;
    }
    panel.classList.remove('hidden', 'army-tab-active');
  });
}

document.querySelectorAll('.dock-tab').forEach((btn) => {
  btn.addEventListener('click', () => setDockTab(btn.dataset.dockTab));
});

mobileDockTabsMq.addEventListener('change', syncDockTabsLayout);
syncDockTabsLayout();

els.minimapToggle?.addEventListener('click', (e) => {
  e.stopPropagation();
  els.minimapPopover.classList.toggle('hidden');
  const isOpen = !els.minimapPopover.classList.contains('hidden');
  els.minimapToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  if (isOpen && gameState) minimap.draw(mapViewport.getViewRect());
});

document.addEventListener('click', (e) => {
  if (
    els.minimapPopover &&
    !els.minimapPopover.classList.contains('hidden') &&
    !e.target.closest('.minimap-wrap')
  ) {
    els.minimapPopover.classList.add('hidden');
    els.minimapToggle?.setAttribute('aria-expanded', 'false');
  }
});

function syncEndTurnControls(disabled) {
  document.getElementById('endTurnBtn').disabled = disabled;
  if (els.endTurnFab) els.endTurnFab.disabled = disabled;
  if (els.endTurnDock) els.endTurnDock.disabled = disabled;
}

function syncTurnChrome(canAct) {
  els.game.classList.toggle('my-turn', Boolean(canAct));
}

function isRoomConnected() {
  return Boolean(serverJoined && !pendingRejoin && ws?.readyState === WebSocket.OPEN);
}

function connect() {
  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    loadReplayList();
    const session = loadSession();
    if (session?.roomCode && session?.sessionToken) {
      pendingRejoin = true;
      serverJoined = false;
      els.connectionStatus.textContent = gameState
        ? 'Восстановление сессии…'
        : 'Подключено';
      send('rejoin_room', {
        code: session.roomCode,
        sessionToken: session.sessionToken,
      });
      if (gameState) renderGame();
    } else {
      els.connectionStatus.textContent = 'Подключено';
    }
  });

  ws.addEventListener('close', () => {
    serverJoined = false;
    els.connectionStatus.textContent = gameState ? 'Переподключение…' : 'Отключено';
    if (gameState) renderGame();
    setTimeout(connect, 1500);
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    handleMessage(msg);
  });
}

function send(type, payload = {}) {
  if (ROOM_MESSAGE_TYPES.has(type) && !isRoomConnected()) return;
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'joined':
      pendingRejoin = false;
      serverJoined = true;
      playerId = msg.playerId;
      aiMode = Boolean(msg.aiMode || msg.room?.aiMode);
      saveSession({
        roomCode: msg.room?.code,
        playerId: msg.playerId,
        sessionToken: msg.sessionToken,
        aiMode,
        started: Boolean(msg.room?.started),
      });
      updateLobby(msg.room);
      if (msg.reconnected && msg.room?.started) {
        els.lobby.classList.add('hidden');
        els.game.classList.remove('hidden');
        setGameScreenVisible(true);
        if (aiMode) els.readyBtn.classList.add('hidden');
        els.connectionStatus.textContent = 'Игра восстановлена';
      }
      break;
    case 'room':
      aiMode = Boolean(msg.room?.aiMode);
      saveSession({
        roomCode: msg.room?.code,
        started: Boolean(msg.room?.started),
        aiMode,
      });
      updateLobby(msg.room);
      break;
    case 'start':
      serverJoined = true;
      hideGameOver();
      opponentDisconnected = false;
      opponentDisconnectMessage = '';
      els.lobby.classList.add('hidden');
      els.game.classList.remove('hidden');
      setGameScreenVisible(true);
      if (aiMode) els.readyBtn.classList.add('hidden');
      saveSession({ started: true });
      if (msg.resumed) {
        els.connectionStatus.textContent = 'Игра восстановлена';
      }
      if (msg.rematch) {
        clearSelection();
        lastStateVersion = 0;
        mapViewportReady = false;
        lastMapSizeKey = '';
      }
      break;
    case 'ai_status':
      aiThinking = Boolean(msg.thinking);
      if (!aiThinking) renderer.clearUnitMotions();
      renderGame();
      break;
    case 'state':
      playSoundsForStateChange(gameState, msg.state);
      if (aiThinking && gameState) {
        renderer.queueMotionFromStates(gameState, msg.state, playerId);
      }
      gameState = msg.state;
      renderGame();
      break;
    case 'opponent_disconnected':
      opponentDisconnected = true;
      opponentDisconnectMessage = msg.message || 'Соперник отключился. Ожидание возвращения.';
      if (gameState) renderGame();
      else els.connectionStatus.textContent = opponentDisconnectMessage;
      break;
    case 'opponent_reconnected':
      opponentDisconnected = false;
      opponentDisconnectMessage = '';
      if (gameState) renderGame();
      else els.connectionStatus.textContent = 'Подключено';
      break;
    case 'left_room':
      returnToLobby({ notifyServer: false });
      break;
    case 'rejoin_failed':
      if (!pendingRejoin) break;
      pendingRejoin = false;
      serverJoined = false;
      clearSession();
      if (gameState) {
        returnToLobby({ notifyServer: false });
        alert(
          msg.message ||
            'Сессия истекла (перезапуск сервера или долгое отключение). Начните игру заново.',
        );
      } else {
        els.connectionStatus.textContent = msg.message || 'Сессия не найдена';
      }
      break;
    case 'rejected':
      alert(msg.reason || 'Действие отклонено');
      break;
    case 'error':
      if (msg.message === 'Вы не в комнате' && gameState) {
        pendingRejoin = false;
        serverJoined = false;
        clearSession();
        returnToLobby({ notifyServer: false });
        alert(
          'Связь с комнатой потеряна (перезапуск сервера или обрыв связи). Начните игру заново.',
        );
      } else {
        alert(msg.message || 'Ошибка');
      }
      break;
    case 'replays_list':
      replaySummaries = msg.replays || [];
      renderReplayList();
      break;
    case 'replay_data':
      if (msg.replay) beginReplay(msg.replay, els.replayPerspective.value || playerId || 'p1');
      break;
    default:
      break;
  }
}

function collectGameSettings() {
  const scenario = document.getElementById('scenarioSelect').value;
  const settings = {
    peaceTurns: Number(document.getElementById('peaceSelect').value),
    resources: document.getElementById('resourcesSelect').value,
    startMode: document.getElementById('startModeSelect').value,
    mapSize: document.getElementById('mapSizeSelect').value,
    water: document.getElementById('waterSelect').value,
  };
  if (scenario === 'battle') {
    settings.battleArmy = document.getElementById('battleArmySelect').value;
  }
  return settings;
}

function updateScenarioLobbyUi() {
  const scenario = document.getElementById('scenarioSelect').value;
  const s = SCENARIOS[scenario];
  document.getElementById('scenarioDesc').textContent = s?.description || '';

  const isBattle = scenario === 'battle';
  document.getElementById('battleArmyWrap').classList.toggle('hidden', !isBattle);

  const peaceSelect = document.getElementById('peaceSelect');
  const resourcesSelect = document.getElementById('resourcesSelect');
  const startModeSelect = document.getElementById('startModeSelect');
  const mapSizeSelect = document.getElementById('mapSizeSelect');
  const waterSelect = document.getElementById('waterSelect');

  peaceSelect.disabled = isBattle;
  resourcesSelect.disabled = isBattle;
  startModeSelect.disabled = isBattle;
  mapSizeSelect.disabled = isBattle;
  waterSelect.disabled = isBattle;

  if (isBattle) {
    peaceSelect.value = '0';
    resourcesSelect.value = 'low';
    startModeSelect.value = 'minimal';
    mapSizeSelect.value = 'medium';
    waterSelect.value = 'none';
  }
}

function formatRoomSettings(room) {
  const s = room.settingsSummary;
  const scenarioName = SCENARIOS[room.scenario]?.name;
  const scenarioLine = scenarioName ? `Сценарий: ${scenarioName}` : '';
  if (!s) return scenarioLine;
  const battleLine =
    room.scenario === 'battle' && s.battleArmyLabel ? ` · армии: ${s.battleArmyLabel}` : '';
  const settingsLine = `Карта: ${s.mapSizeLabel} · вода: ${s.waterLabel} · ресурсы: ${s.resourcesLabel} · мир: ${s.peaceLabel} · старт: ${s.startModeLabel}${battleLine}`;
  return scenarioLine ? `${scenarioLine}\n${settingsLine}` : settingsLine;
}

function syncLobbyScenarioFromRoom(room) {
  if (!room?.scenario || !SCENARIOS[room.scenario]) return;
  const select = document.getElementById('scenarioSelect');
  if (select.value !== room.scenario) {
    select.value = room.scenario;
    updateScenarioLobbyUi();
  }
}

function updateLobby(room) {
  if (!room) return;
  currentRoomCode = room.code || null;
  syncLobbyScenarioFromRoom(room);

  if (room.aiMode) {
    els.lobbyActions.classList.add('hidden');
    els.inviteLinkWrap.classList.add('hidden');
    const settingsLine = formatRoomSettings(room);
    const youNation = room.players[0]?.nationName ? ` (${room.players[0].nationName})` : '';
    const foeNation = room.players[1]?.nationName || 'Компьютер';
    els.lobbyInfo.textContent = `Режим: против компьютера\nВы: ${room.players[0]?.name || 'Синие'}${youNation}\nПротивник: ${foeNation}${settingsLine ? `\n${settingsLine}` : ''}`;
    els.lobbyInfo.classList.remove('hidden');
    els.readyBtn.classList.add('hidden');
    return;
  }

  const lines = room.players.map((p, i) => {
    const label = i === 0 ? 'Синие' : 'Красные';
    if (!p.name) return `${label}: ожидание...`;
    const nationPart = p.nationName ? ` (${p.nationName})` : '';
    return `${p.name}${nationPart} ${p.ready ? '✓ готов' : '— не готов'}`;
  });
  els.lobbyInfo.textContent = `Комната ${room.code}\n${lines.join('\n')}${formatRoomSettings(room) ? `\n${formatRoomSettings(room)}` : ''}`;
  els.lobbyInfo.classList.remove('hidden');
  els.readyBtn.classList.remove('hidden');

  if (room.code) {
    els.lobbyActions.classList.remove('hidden');
    els.inviteLinkWrap.classList.remove('hidden');
    const inviteUrl = `${location.origin}${location.pathname}?join=${encodeURIComponent(room.code)}`;
    els.inviteLink.value = inviteUrl;
  } else {
    els.lobbyActions.classList.add('hidden');
    els.inviteLinkWrap.classList.add('hidden');
  }
}

document.getElementById('scenarioSelect').addEventListener('change', () => {
  updateScenarioLobbyUi();
  saveLobbyPrefs();
});
initNationPicker();
initLobbyPrefsListeners();
loadLobbyPrefs();

document.getElementById('startAiBtn').addEventListener('click', () => {
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  const scenario = document.getElementById('scenarioSelect').value;
  saveLobbyPrefs();
  resumeAudio();
  clearSession();
  pendingRejoin = false;
  serverJoined = false;
  send('start_vs_ai', {
    name,
    scenario,
    nationId: getSelectedNationId(),
    gameSettings: collectGameSettings(),
  });
});

document.getElementById('createRoomBtn').addEventListener('click', () => {
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  const scenario = document.getElementById('scenarioSelect').value;
  if (scenario === 'survival') {
    alert('Сценарий «Выживание» доступен только против ИИ.');
    return;
  }
  saveLobbyPrefs();
  resumeAudio();
  clearSession();
  pendingRejoin = false;
  serverJoined = false;
  send('create_room', {
    name,
    scenario,
    nationId: getSelectedNationId(),
    gameSettings: collectGameSettings(),
  });
});

document.getElementById('joinRoomBtn').addEventListener('click', () => {
  const code = document.getElementById('roomCode').value.trim();
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  if (!code) {
    alert('Введите код комнаты');
    return;
  }
  resumeAudio();
  clearSession();
  pendingRejoin = false;
  serverJoined = false;
  send('join_room', { code, name, nationId: getSelectedNationId() });
});

els.readyBtn.addEventListener('click', () => {
  ready = !ready;
  els.readyBtn.textContent = ready ? 'Отменить готовность' : 'Готов к бою';
  send('ready', { ready });
});

document.getElementById('endTurnBtn').addEventListener('click', () => {
  sounds.endTurn();
  send('action', { action: { type: 'end_turn' } });
});

els.endTurnFab?.addEventListener('click', () => {
  if (els.endTurnFab.disabled) return;
  sounds.endTurn();
  send('action', { action: { type: 'end_turn' } });
});

els.endTurnDock?.addEventListener('click', () => {
  if (els.endTurnDock.disabled) return;
  sounds.endTurn();
  send('action', { action: { type: 'end_turn' } });
});

document.getElementById('resignBtn').addEventListener('click', () => {
  if (!confirm('Сдаться и признать поражение?')) return;
  send('resign');
});

els.rematchBtn.addEventListener('click', () => {
  send('rematch');
});

els.gameOverLobbyBtn.addEventListener('click', () => {
  returnToLobby();
});

els.copyRoomCodeBtn.addEventListener('click', () => {
  if (currentRoomCode) copyToClipboard(currentRoomCode, els.copyRoomCodeBtn, 'Код скопирован');
});

els.copyInviteLinkBtn.addEventListener('click', () => {
  copyToClipboard(els.inviteLink.value, els.copyInviteLinkBtn, 'Ссылка скопирована');
});

els.clearSelectionBtn.addEventListener('click', () => {
  clearSelection();
});

function clearSelection() {
  selectedUnitId = null;
  selectedBuildingId = null;
  buildMode = false;
  roadMode = false;
  rallyMode = false;
  farmExpandMode = false;
  moveOrderMode = false;
  renderer.setSelection(null, null);
  renderer.setBuildMode(false);
  renderer.setRoadMode(false);
  renderer.setRallyMode(false);
  renderer.setFarmExpandMode(false);
  renderer.setMoveOrderMode(false);
  renderer.draw();
  renderSelectionPanel();
  renderUnitList();
}

function hideGameOver() {
  els.gameOverOverlay.classList.add('hidden');
  els.watchReplayBtn?.classList.add('hidden');
}

function updateGameOverOverlay() {
  if (!gameState?.winner) {
    hideGameOver();
    return;
  }
  const won = gameState.winner === playerId;
  els.gameOverTitle.textContent = won ? 'Победа!' : 'Поражение';
  const lastLog = (gameState.log || []).slice(-1)[0] || '';
  const winnerName = gameState.players[gameState.winner]?.name || '';
  els.gameOverMessage.textContent =
    lastLog || (won ? 'Вы одержали победу.' : `${winnerName} победил.`);
  els.watchReplayBtn.classList.remove('hidden');
  els.gameOverOverlay.classList.remove('hidden');
}

async function copyToClipboard(text, btn, okLabel = 'Скопировано') {
  const prev = btn.textContent;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    btn.textContent = okLabel;
    setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  } catch {
    alert(`Скопируйте вручную:\n${text}`);
  }
}

function returnToLobby({ notifyServer = true } = {}) {
  if (replayMode) {
    exitReplay();
    return;
  }

  if (
    !els.lobby.classList.contains('hidden') &&
    els.game.classList.contains('hidden') &&
    !gameState
  ) {
    hideGameOver();
    return;
  }

  if (notifyServer && loadSession()?.roomCode) {
    send('leave_room');
  }
  pendingRejoin = false;
  serverJoined = false;
  hideGameOver();
  opponentDisconnected = false;
  opponentDisconnectMessage = '';
  currentRoomCode = null;
  clearSession();
  clearSelection();
  gameState = null;
  buildMode = false;
  rallyMode = false;
  aiThinking = false;
  ready = false;
  lastStateVersion = 0;

  els.lobby.classList.remove('hidden');
  els.game.classList.add('hidden');
  setGameScreenVisible(false);
  els.game.classList.remove('my-turn');
  activeDockTab = 'object';
  syncDockTabsLayout();
  els.minimapPopover?.classList.add('hidden');
  els.minimapToggle?.setAttribute('aria-expanded', 'false');
  els.lobbyInfo.classList.add('hidden');
  els.lobbyActions.classList.add('hidden');
  els.inviteLinkWrap.classList.add('hidden');
  els.readyBtn.classList.add('hidden');
  els.readyBtn.textContent = 'Готов к бою';
  els.selectionPanel.classList.add('hidden');
  els.turnInfo.textContent = '';
  els.gameLog.innerHTML = '';
  els.unitList.innerHTML = '';
  els.resGold.textContent = '0';
  els.resFood.textContent = '0';
  els.resWood.textContent = '0';
  els.resPopulation.textContent = '0 / 0';

  renderer.setState(null);
  renderer.setBuildMode(false);
  renderer.setRallyMode(false);
  renderer.draw();
  minimap.setState(null, playerId);
  minimap.draw();
}

function playSoundsForStateChange(prev, next) {
  if (!next || next.version === lastStateVersion) return;
  const log = next.log || [];
  const lastLine = log[log.length - 1] || '';
  if (lastLine.includes('переместился')) sounds.move();
  else if (lastLine.includes('уничтожил') || lastLine.includes('ранил') || lastLine.includes('повредил') || lastLine.includes('разрушил')) sounds.attack();
  else if (lastLine.includes('Построена')) sounds.build();
  else if (lastLine.includes('Нанят')) sounds.recruit();
  else if (lastLine.includes('улучшение')) sounds.upgrade();
  lastStateVersion = next.version;
}

function scrollToTile(x, y) {
  const pos = renderer.tileToScreen(x, y);
  mapViewport.scrollToCanvasPoint(pos.x, pos.y);
  minimap.draw(mapViewport.getViewRect());
}

function selectUnitByIndex(index) {
  if (!gameState) return;
  const units = gameState.units.filter((u) => u.owner === playerId);
  const unit = units[index];
  if (!unit) return;
  selectedUnitId = unit.id;
  selectedBuildingId = null;
  buildMode = false;
  sounds.select();
  renderer.setSelection(selectedUnitId, selectedBuildingId);
  renderer.setBuildMode(buildMode);
  renderer.draw();
  renderUnitList();
  renderSelectionPanel();
  scrollToTile(unit.x, unit.y);
}

function formatCost(cost) {
  const parts = [];
  if (cost.gold) parts.push(`${cost.gold} з`);
  if (cost.food) parts.push(`${cost.food} пр`);
  if (cost.wood) parts.push(`${cost.wood} др`);
  return parts.join(' / ') || '—';
}

/** Стрелка на кнопке хода: направление от юнита к целевой клетке. */
function moveDirectionArrow(fromX, fromY, toX, toY) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (dx === 0 && dy === 0) return '•';
  const sx = dx === 0 ? 0 : dx > 0 ? 1 : -1;
  const sy = dy === 0 ? 0 : dy > 0 ? 1 : -1;
  if (sx > 0 && sy === 0) return '→';
  if (sx < 0 && sy === 0) return '←';
  if (sx === 0 && sy > 0) return '↓';
  if (sx === 0 && sy < 0) return '↑';
  if (sx > 0 && sy > 0) return '↘';
  if (sx > 0 && sy < 0) return '↗';
  if (sx < 0 && sy > 0) return '↙';
  return '↖';
}

function formatBuildingIncome(buildingType, workerCount = 0, maxWorkers = null) {
  const yieldPer = WORKER_YIELD[buildingType];
  if (!yieldPer) return null;
  const parts = [];
  if (yieldPer.food) parts.push(`+${yieldPer.food} провизии/крестьянин`);
  if (yieldPer.wood) parts.push(`+${yieldPer.wood} древесины/крестьянин`);
  if (yieldPer.gold) parts.push(`+${yieldPer.gold} золота/крестьянин`);
  const base = parts.join(', ');
  if (workerCount > 0) {
    const total = [];
    if (yieldPer.food) total.push(`+${yieldPer.food * workerCount} провизии`);
    if (yieldPer.wood) total.push(`+${yieldPer.wood * workerCount} древесины`);
    if (yieldPer.gold) total.push(`+${yieldPer.gold * workerCount} золота`);
    return `${base} (сейчас ${total.join(', ')} за ход)`;
  }
  const capHint = maxWorkers != null ? `до ${maxWorkers}` : 'крестьяне';
  return `${base} (нужны ${capHint})`;
}

function playerLabel(ownerId) {
  const p = gameState?.players[ownerId];
  if (!p) return ownerId;
  if (ownerId === playerId) return 'Вы';
  return p.name || ownerId;
}

function statusTag(done, doneLabel, readyLabel) {
  const cls = done ? 'done' : 'ready';
  const text = done ? doneLabel : readyLabel;
  return `<span class="status-tag ${cls}">${text}</span>`;
}

function attackTargetLabel(attack) {
  if (attack.kind === 'unit') {
    const u = gameState.units.find((x) => x.id === attack.targetId);
    if (!u) return 'цель';
    return `${UNIT_NAMES[u.type] || u.type} (${u.x},${u.y})`;
  }
  const b = gameState.buildings.find((x) => x.id === attack.targetId);
  if (!b) return 'здание';
  return `${BUILDING_NAMES[b.type] || b.type} (${b.x},${b.y})`;
}

function canAfford(cost) {
  const res = gameState?.players[playerId]?.resources;
  if (!res) return false;
  return res.gold >= (cost.gold || 0) && res.food >= (cost.food || 0) && res.wood >= (cost.wood || 0);
}

function canActNow() {
  return Boolean(
    !replayMode && isRoomConnected() && gameState?.canAct && !gameState.winner && !aiThinking,
  );
}

async function loadReplayList() {
  els.replayList.innerHTML = '<p class="replay-empty">Загрузка…</p>';
  try {
    const res = await fetch('/api/replays');
    if (!res.ok) throw new Error('Не удалось загрузить список');
    const data = await res.json();
    replaySummaries = data.replays || [];
    renderReplayList();
  } catch {
    replaySummaries = [];
    els.replayList.innerHTML = '<p class="replay-empty">Не удалось загрузить повторы.</p>';
    els.replayLaunch.classList.add('hidden');
  }
}

function formatReplayDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function renderReplayList() {
  if (!replaySummaries.length) {
    els.replayList.innerHTML = '<p class="replay-empty">Пока нет сохранённых партий. Сыграйте партию до конца.</p>';
    els.replayLaunch.classList.add('hidden');
    selectedReplayId = null;
    return;
  }

  els.replayList.innerHTML = replaySummaries
    .map((item) => {
      const winner =
        item.winner === 'p1'
          ? item.players?.p1 || 'Синие'
          : item.winner === 'p2'
            ? item.players?.p2 || 'Красные'
            : '—';
      const selected = item.id === selectedReplayId ? 'selected' : '';
      return `<div class="replay-item ${selected}" data-id="${escapeHtml(item.id)}">
        <div class="replay-item-title">${escapeHtml(item.players?.p1 || 'Синие')} vs ${escapeHtml(item.players?.p2 || 'Красные')}</div>
        <div class="replay-item-meta">${escapeHtml(item.scenario || 'classic')} · ${item.actionCount || 0} действий · победа: ${escapeHtml(winner)} · ${formatReplayDate(item.endedAt || item.startedAt)}</div>
      </div>`;
    })
    .join('');

  els.replayList.querySelectorAll('.replay-item').forEach((node) => {
    node.addEventListener('click', () => {
      selectedReplayId = node.dataset.id;
      renderReplayList();
      els.replayLaunch.classList.remove('hidden');
    });
  });

  if (selectedReplayId && replaySummaries.some((r) => r.id === selectedReplayId)) {
    els.replayLaunch.classList.remove('hidden');
  }
}

async function fetchReplayById(id) {
  const res = await fetch(`/api/replays/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error('Повтор не найден');
  const data = await res.json();
  return data.replay;
}

function stopReplayPlayback() {
  replayPlaying = false;
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  if (els.replayPlayBtn) els.replayPlayBtn.textContent = '▶ Авто';
}

function setReplayStep(step) {
  if (!activeReplay) return;
  const maxStep = activeReplay.actions.length - 1;
  replayStep = Math.max(-1, Math.min(step, maxStep));
  playerId = els.replayPerspective.value || playerId || 'p1';
  gameState = replayPublicState(activeReplay, replayStep, playerId);
  lastStateVersion = gameState.version || 0;
  updateReplayControlsUi();
  renderGame();
}

function updateReplayControlsUi() {
  if (!activeReplay) return;
  const total = activeReplay.actions.length;
  const action = replayStep >= 0 ? activeReplay.actions[replayStep] : null;
  els.replayStepLabel.textContent = `Шаг ${replayStep + 1} / ${Math.max(total, 1)}`;
  els.replayTurnLabel.textContent = `Ход ${action?.turn ?? 1}`;
  els.replayPrevBtn.disabled = replayStep <= -1;
  els.replayNextBtn.disabled = replayStep >= total - 1;
  if (action?.turn) els.replayTurnJump.value = String(action.turn);
}

function beginReplay(replay, perspective = 'p1') {
  stopReplayPlayback();
  hideGameOver();
  replayMode = true;
  activeReplay = replay;
  replayStep = -1;
  playerId = perspective === 'p2' ? 'p2' : 'p1';
  els.replayPerspective.value = playerId;
  els.lobby.classList.add('hidden');
  els.game.classList.remove('hidden');
  setGameScreenVisible(true);
  document.body.classList.add('replay-mode');
  els.replayControls.classList.remove('hidden');
  els.readyBtn.classList.add('hidden');
  els.replayMeta.textContent = `${replay.players?.p1 || 'Синие'} vs ${replay.players?.p2 || 'Красные'} · ${replay.scenario} · ${replay.actions.length} действий`;
  clearSelection();
  mapViewportReady = false;
  lastMapSizeKey = '';
  setReplayStep(-1);
}

function exitReplay() {
  stopReplayPlayback();
  replayMode = false;
  activeReplay = null;
  replayStep = -1;
  gameState = null;
  document.body.classList.remove('replay-mode');
  els.replayControls.classList.add('hidden');
  hideGameOver();
  opponentDisconnected = false;
  opponentDisconnectMessage = '';
  clearSelection();
  buildMode = false;
  rallyMode = false;
  aiThinking = false;
  lastStateVersion = 0;
  els.lobby.classList.remove('hidden');
  els.game.classList.add('hidden');
  setGameScreenVisible(false);
  els.game.classList.remove('my-turn');
  loadReplayList();
}

function startSelectedReplay() {
  if (!selectedReplayId) return;
  fetchReplayById(selectedReplayId)
    .then((replay) => beginReplay(replay, els.replayPerspective.value))
    .catch((err) => alert(err.message || 'Не удалось загрузить повтор'));
}

function watchLatestReplay() {
  loadReplayList().then(() => {
    if (!replaySummaries.length) {
      alert('Повторы пока не сохранены.');
      return;
    }
    const latest = replaySummaries[0];
    fetchReplayById(latest.id)
      .then((replay) => beginReplay(replay, playerId || 'p1'))
      .catch((err) => alert(err.message || 'Не удалось загрузить повтор'));
  });
}

els.refreshReplaysBtn.addEventListener('click', () => loadReplayList());
els.startReplayBtn.addEventListener('click', () => startSelectedReplay());
els.replayPrevBtn.addEventListener('click', () => setReplayStep(replayStep - 1));
els.replayNextBtn.addEventListener('click', () => setReplayStep(replayStep + 1));
els.replayJumpBtn.addEventListener('click', () => {
  if (!activeReplay) return;
  const turn = Number(els.replayTurnJump.value);
  if (!Number.isFinite(turn) || turn < 1) return;
  const index = findLastActionIndexForTurn(activeReplay, turn);
  setReplayStep(index);
});
els.replayPlayBtn.addEventListener('click', () => {
  if (!activeReplay) return;
  if (replayPlaying) {
    stopReplayPlayback();
    return;
  }
  replayPlaying = true;
  els.replayPlayBtn.textContent = '⏸ Пауза';
  replayTimer = setInterval(() => {
    if (replayStep >= activeReplay.actions.length - 1) {
      stopReplayPlayback();
      return;
    }
    setReplayStep(replayStep + 1);
  }, 700);
});
els.exitReplayBtn.addEventListener('click', () => exitReplay());
els.watchReplayBtn.addEventListener('click', () => {
  hideGameOver();
  watchLatestReplay();
});
els.replayPerspective.addEventListener('change', () => {
  if (replayMode && activeReplay) setReplayStep(replayStep);
});

function renderSelectionPanel() {
  const hasSelection = selectedUnitId || selectedBuildingId;
  if (!hasSelection || !gameState) {
    els.selectionPanel.classList.add('hidden');
    els.selectionEmptyHint?.classList.remove('hidden');
    els.panelControl?.classList.add('panel-empty');
    if (els.selectionPortrait) {
      els.selectionPortrait.innerHTML = '';
      els.selectionPortrait.setAttribute('aria-hidden', 'true');
    }
    return;
  }

  els.selectionPanel.classList.remove('hidden');
  els.selectionEmptyHint?.classList.add('hidden');
  els.panelControl?.classList.remove('panel-empty');
  openSelectionDockTab();
  const myTurn = canActNow();
  syncActionModes();

  if (selectedBuildingId && !selectedUnitId) {
    renderBuildingSelection(myTurn);
    return;
  }

  if (selectedUnitId) {
    renderUnitSelection(myTurn);
    if (selectedBuildingId) {
      renderBuildingRecruitSection(myTurn);
    }
  }
}

function renderUnitSelection(myTurn) {
  const unit = gameState.units.find((u) => u.id === selectedUnitId);
  if (!unit) {
    clearSelection();
    return;
  }

  const name = UNIT_NAMES[unit.type] || unit.type;
  els.selectionTitle.textContent = name;
  const isMine = unit.owner === playerId;
  const assignment = isMine ? findPeasantAssignment(gameState, unit.id) : null;
  const maxHp = unit.maxHp || unit.hp;

  if (els.selectionPortrait) {
    els.selectionPortrait.innerHTML = portraitHtml({
      icon: unitIcon(unit.type, unit.owner),
      name,
      hp: unit.hp,
      maxHp,
      subtitle: assignment ? BUILDING_NAMES[assignment.type] || '' : `(${unit.x}, ${unit.y})`,
    });
    els.selectionPortrait.removeAttribute('aria-hidden');
  }

  const statusBits = [];
  if (assignment) statusBits.push(`работа: ${BUILDING_NAMES[assignment.type] || assignment.type}`);
  if (unit.rallyTarget) statusBits.push(`сбор (${unit.rallyTarget.x},${unit.rallyTarget.y})`);
  if (unit.moveTarget) statusBits.push(`марш (${unit.moveTarget.x},${unit.moveTarget.y})`);
  if (isCombatUnit(unit.type)) {
    statusBits.push(unit.defending ? 'держит позицию' : unit.acted ? 'действовал' : 'готов');
  } else if (unit.type === UNIT_TYPES.PEASANT) {
    statusBits.push(unit.acted ? 'действовал' : 'готов');
  }

  els.selectionInfo.innerHTML = statusBits.length
    ? `<p class="cmd-stats-line">${escapeHtml(statusBits.join(' · '))}</p>`
    : '';

  const actions = [];
  const moves = isMine && myTurn ? (gameState.legal?.moves?.[selectedUnitId] || []) : [];
  const attacks = isMine && myTurn ? (gameState.legal?.attacks?.[selectedUnitId] || []) : [];
  const defends = isMine && myTurn ? (gameState.legal?.defend?.[selectedUnitId] || []) : [];

  if (!isMine) {
    actions.push('<p class="action-hint">Чужой юнит — только просмотр.</p>');
  } else if (!myTurn) {
    actions.push('<p class="action-hint">Сейчас не ваш ход.</p>');
  } else {
    const combatIcons = [];
    const orderIcons = [];
    const isPeasant = unit.type === UNIT_TYPES.PEASANT;
    const isCombat = isCombatUnit(unit.type);

    if (isCombat && defends.length) {
      combatIcons.push(
        iconBtn({
          icon: actionIcon('defend'),
          alt: 'Держать позицию',
          title: 'Держать позицию (−50% урона)',
          action: 'defend',
          dataset: { unit: selectedUnitId },
          className: 'defend-btn',
        }),
      );
    }

    if (isCombat && attacks.length) {
      for (const a of attacks) {
        const targetUnit = gameState.units.find((u) => u.id === a.targetId);
        const targetBuilding = gameState.buildings.find((b) => b.id === a.targetId);
        const targetIcon = targetUnit
          ? unitIcon(targetUnit.type, targetUnit.owner)
          : targetBuilding
            ? buildingIcon(targetBuilding.type)
            : actionIcon('attack');
        combatIcons.push(
          iconBtn({
            icon: targetIcon,
            alt: attackTargetLabel(a),
            title: `Атаковать: ${attackTargetLabel(a)}`,
            action: 'attack',
            dataset: { target: a.targetId },
            className: 'attack-btn',
          }),
        );
      }
    }

    const moveOrders = gameState.legal?.moveOrderTargets?.[selectedUnitId] || [];
    if (moveOrders.length && !unit.acted && !assignment) {
      const marchBtn = iconBtn({
        icon: actionIcon('march'),
        alt: 'Приказ марша',
        title: 'Установить цель марша на карте',
        action: 'toggle-move-order',
        active: moveOrderMode,
        className: moveOrderMode ? 'active-mode' : '',
      });
      if (isPeasant) orderIcons.push(marchBtn);
      else combatIcons.push(marchBtn);
    }

    if ((unit.rallyTarget || unit.moveTarget) && (gameState.legal?.cancelMarch?.[selectedUnitId] || []).length) {
      const target = unit.moveTarget || unit.rallyTarget;
      const cancelBtn = iconBtn({
        icon: actionIcon('cancel'),
        alt: 'Отменить марш',
        title: `Отменить марш (${target.x}, ${target.y})`,
        action: 'cancel-march',
        dataset: { unit: selectedUnitId },
      });
      if (isPeasant) orderIcons.push(cancelBtn);
      else combatIcons.push(cancelBtn);
    }

    if (combatIcons.length) {
      actions.push(cmdSection('Бой', iconGrid(combatIcons)));
    } else if (moves.length && isCombat) {
      actions.push('<p class="action-hint">Кликните подсвеченную клетку на карте для хода.</p>');
    }

    if (orderIcons.length && !isPeasant) {
      actions.push(cmdSection('Приказы', iconGrid(orderIcons)));
    }

    if (isPeasant) {
      const peasantIcons = [];
      const canRoad = peasantCanBuildRoad(unit);
      const canBuild = peasantCanAct(unit);

      if (canBuild) {
        for (const opt of BUILD_OPTIONS) {
          const cost = getBuildingCost(gameState, playerId, opt.type) || {};
          peasantIcons.push(
            iconBtn({
              icon: buildingIcon(opt.type),
              alt: opt.label,
              title: `${opt.label} — ${formatCost(cost)}${opt.hint ? `. ${opt.hint}` : ''}`,
              action: 'pick-build',
              dataset: { build: opt.type },
              className: 'build-btn',
              active: buildMode && selectedBuildType === opt.type,
              disabled: !canAfford(cost),
              cost,
            }),
          );
        }
      }

      if (canRoad) {
        peasantIcons.push(
          iconBtn({
            icon: actionIcon('road'),
            alt: 'Дорога',
            title: `Проложить дорогу (до ${ROADS_PER_PEASANT_TURN}/ход) — ${formatCost(ROAD_BUILD_COST)}`,
            action: 'toggle-road',
            className: 'road-btn',
            active: roadMode,
            disabled: !canAfford(ROAD_BUILD_COST),
            cost: ROAD_BUILD_COST,
          }),
        );
      }

      const repairs = gameState.legal?.repairs?.[selectedUnitId] || [];
      for (const r of repairs) {
        const b = gameState.buildings.find((x) => x.id === r.buildingId);
        peasantIcons.push(
          iconBtn({
            icon: b ? buildingIcon(b.type) : actionIcon('repair'),
            alt: 'Ремонт',
            title: `Починить ${b ? BUILDING_NAMES[b.type] : 'здание'} — ${formatCost(REPAIR_COST)}`,
            action: 'repair',
            dataset: { building: r.buildingId },
            className: 'repair-btn',
            cost: REPAIR_COST,
          }),
        );
      }

      const workerAssigns = gameState.legal?.workerAssigns?.[selectedUnitId] || [];
      for (const a of workerAssigns) {
        const b = gameState.buildings.find((x) => x.id === a.buildingId);
        peasantIcons.push(
          iconBtn({
            icon: b ? buildingIcon(b.type) : actionIcon('worker'),
            alt: 'Назначить',
            title: `Пойти работать: ${b ? BUILDING_NAMES[b.type] : 'здание'}`,
            action: 'assign-worker',
            dataset: { peasant: selectedUnitId, building: a.buildingId },
          }),
        );
      }

      const workerUnassigns = gameState.legal?.workerUnassigns?.[selectedUnitId] || [];
      for (const a of workerUnassigns) {
        const b = gameState.buildings.find((x) => x.id === a.buildingId);
        peasantIcons.push(
          iconBtn({
            icon: actionIcon('cancel'),
            alt: 'Снять с работы',
            title: `Снять с ${b ? BUILDING_NAMES[b.type] : 'здания'}`,
            action: 'unassign-worker',
            dataset: { peasant: selectedUnitId, building: a.buildingId },
          }),
        );
      }

      const allPeasantIcons = [...peasantIcons, ...orderIcons];
      if (allPeasantIcons.length) {
        actions.push(iconGrid(allPeasantIcons));
      }

      if (buildMode && canBuild) {
        actions.push('<p class="action-hint">Кликните клетку на карте для постройки выбранного здания.</p>');
      } else if (roadMode && canRoad) {
        const roadsBuilt = unit.roadsBuiltThisTurn || 0;
        if (roadsBuilt > 0) {
          actions.push(
            `<p class="action-hint">Проложена ${roadsBuilt} из ${ROADS_PER_PEASANT_TURN} дорог — кликните клетку для следующей.</p>`,
          );
        } else {
          actions.push('<p class="action-hint">Кликните подсвеченную клетку для прокладки дороги.</p>');
        }
      } else if (canRoad && (unit.roadsBuiltThisTurn || 0) > 0) {
        actions.push(
          `<p class="action-hint">Проложена ${unit.roadsBuiltThisTurn} из ${ROADS_PER_PEASANT_TURN} дорог — можно проложить ещё одну.</p>`,
        );
      } else if (!canBuild && !canRoad && !assignment) {
        actions.push('<p class="action-hint">Крестьянин уже действовал в этом ходу.</p>');
      }
    }
  }

  els.selectionActions.innerHTML = actions.join('');
  wireSelectionActions();
}

function renderBuildingSelection(myTurn) {
  const building = gameState.buildings.find((b) => b.id === selectedBuildingId);
  if (!building) {
    clearSelection();
    return;
  }

  const name = BUILDING_NAMES[building.type] || building.type;
  els.selectionTitle.textContent = name;
  const isMine = building.owner === playerId;
  const maxHp = BUILDING_STATS[building.type]?.hp || building.hp;
  const activeWorkers = countActiveWorkers(gameState, building);
  const workerInfoData = gameState.legal?.buildingWorkers?.[building.id];
  const capacity =
    workerInfoData?.capacity ??
    (isWorkerBuilding(building.type) ? workerCapacity(gameState, building) : 0);

  if (els.selectionPortrait) {
    els.selectionPortrait.innerHTML = portraitHtml({
      icon: buildingIcon(building.type),
      name,
      hp: building.hp,
      maxHp,
      subtitle: `(${building.x}, ${building.y})`,
    });
    els.selectionPortrait.removeAttribute('aria-hidden');
  }

  const statusBits = [];
  if (isWorkerBuilding(building.type)) {
    statusBits.push(`работники ${activeWorkers}/${capacity}`);
    const incomeText = formatBuildingIncome(building.type, activeWorkers, capacity);
    if (incomeText) statusBits.push(incomeText);
  }
  if (building.type === BUILDING_TYPES.FARM) {
    statusBits.push(`участки ${(building.fields || []).length}/${MAX_FARM_FIELDS}`);
  }
  if (isRecruitBuilding(building.type)) {
    if (building.rally) {
      statusBits.push(`сбор (${building.rally.x},${building.rally.y})`);
    } else {
      statusBits.push('сбор не задан');
    }
    if (building.type !== BUILDING_TYPES.TOWN_CENTER) {
      statusBits.push(building.acted ? 'нанял в ходу' : 'может нанять');
    }
  }

  els.selectionInfo.innerHTML = statusBits.length
    ? `<p class="cmd-stats-line">${escapeHtml(statusBits.join(' · '))}</p>`
    : '';

  const actions = [];
  if (!isMine) {
    actions.push('<p class="action-hint">Чужое здание — только просмотр.</p>');
  } else {
    const buildingRepairs = myTurn ? (gameState.legal?.buildingRepairs?.[building.id] || []) : [];
    const utilityIcons = [];

    if (buildingRepairs.length) {
      const repair = buildingRepairs[0];
      utilityIcons.push(
        iconBtn({
          icon: actionIcon('repair'),
          alt: 'Ремонт',
          title: `Починить (+5 HP) — ${formatCost(REPAIR_COST)}`,
          action: 'repair',
          dataset: { peasant: repair.peasantId, building: repair.buildingId },
          className: 'repair-btn',
          cost: REPAIR_COST,
        }),
      );
    }

    if (isRecruitBuilding(building.type) && myTurn) {
      utilityIcons.push(
        iconBtn({
          icon: actionIcon('rally'),
          alt: 'Точка сбора',
          title: 'Установить точку сбора на карте',
          action: 'toggle-rally',
          className: 'rally-btn',
          active: rallyMode,
        }),
      );
      if (building.rally) {
        utilityIcons.push(
          iconBtn({
            icon: actionIcon('cancel'),
            alt: 'Снять сбор',
            title: 'Снять точку сбора',
            action: 'clear-rally',
            dataset: { building: building.id },
          }),
        );
      }
    }

    if (building.type === BUILDING_TYPES.FARM && myTurn) {
      const expansions = gameState.legal?.farmExpansions?.[building.id] || [];
      if (expansions.length && (building.fields || []).length < MAX_FARM_FIELDS) {
        utilityIcons.push(
          iconBtn({
            icon: actionIcon('wheat'),
            alt: 'Расширить участок',
            title: `Расширить участок — ${formatCost(FARM_FIELD_COST)}`,
            action: 'toggle-farm-expand',
            active: farmExpandMode,
            disabled: !canExpandFarm(building.id),
            cost: FARM_FIELD_COST,
          }),
        );
      }
    }

    if (utilityIcons.length) {
      actions.push(cmdSection('Управление', iconGrid(utilityIcons)));
    }

    if (isWorkerBuilding(building.type)) {
      renderWorkerHtml(building, myTurn, actions);
    }
    renderBuildingRecruitHtml(building, myTurn, actions);
    if (building.type === BUILDING_TYPES.SMITHY || building.type === BUILDING_TYPES.STABLE) {
      renderUpgradeHtml(building, myTurn, actions);
    }

    if (farmExpandMode && building.type === BUILDING_TYPES.FARM) {
      actions.push('<p class="action-hint">Кликните подсвеченную клетку на карте для расширения фермы.</p>');
    }
    if (rallyMode && isRecruitBuilding(building.type)) {
      actions.push('<p class="action-hint">Кликните клетку на карте для точки сбора.</p>');
    }
  }

  els.selectionActions.innerHTML = actions.join('');
  wireSelectionActions();
}

function renderWorkerHtml(building, myTurn, actions) {
  const workerIds = building.workers || [];
  const workers = workerIds
    .map((id) => gameState.units.find((u) => u.id === id))
    .filter((u) => u && u.hp > 0 && u.insideBuilding === building.id);

  const info = myTurn ? gameState.legal?.buildingWorkers?.[building.id] : null;
  const assignable = info?.assignable || [];
  const workerIcons = [];

  for (const p of workers) {
    workerIcons.push(
      iconBtn({
        icon: unitIcon(UNIT_TYPES.PEASANT, p.owner),
        alt: 'Снять крестьянина',
        title: 'Снять крестьянина с добычи',
        action: 'unassign-worker',
        dataset: { peasant: p.id, building: building.id },
        disabled: !myTurn,
      }),
    );
  }

  if (myTurn) {
    for (const a of assignable) {
      const p = gameState.units.find((u) => u.id === a.peasantId);
      workerIcons.push(
        iconBtn({
          icon: unitIcon(UNIT_TYPES.PEASANT, p?.owner || playerId),
          alt: 'Назначить',
          title: p ? `Назначить крестьянина (${p.x},${p.y})` : 'Назначить крестьянина',
          action: 'assign-worker',
          dataset: { peasant: a.peasantId, building: building.id },
        }),
      );
    }
  }

  if (workerIcons.length) {
    actions.push(cmdSection('Добыча', iconGrid(workerIcons)));
  } else if (!myTurn) {
    actions.push('<p class="action-hint">На добыче никого.</p>');
  } else {
    actions.push('<p class="action-hint">Подведите крестьянина к зданию для назначения.</p>');
  }
}

function renderUpgradeHtml(building, myTurn, actions) {
  const upgrades = gameState.players[playerId]?.upgrades || {};
  const owned = Object.entries(upgrades).filter(([, v]) => v).map(([k]) => UPGRADE_INFO[k]?.name).filter(Boolean);
  if (owned.length) {
    actions.push(`<p class="action-hint">Куплено: ${owned.join(', ')}</p>`);
  }
  if (!myTurn) return;

  const options = gameState.legal?.upgrades?.[building.id] || [];
  if (!options.length) return;

  const upgradeButtons = options.map((opt) =>
    iconBtn({
      icon: upgradeIcon(opt.upgradeType),
      alt: opt.info.name,
      title: `${opt.info.name} — ${formatCost(opt.cost)}. ${opt.info.description}`,
      action: 'upgrade',
      dataset: { building: building.id, upgrade: opt.upgradeType },
      cost: opt.cost,
    }),
  );

  actions.push(cmdSection('Улучшения', iconGrid(upgradeButtons)));
}

function renderBuildingRecruitSection(myTurn) {
  const building = gameState.buildings.find((b) => b.id === selectedBuildingId);
  if (!building || building.owner !== playerId) return;

  const section = [];
  renderBuildingRecruitHtml(building, myTurn, section);
  if (section.length) {
    els.selectionActions.insertAdjacentHTML('beforeend', section.join(''));
    wireSelectionActions();
  }
}

function getRecruitCostDisplay(unitType) {
  if (!gameState || !playerId) return { ...RECRUIT_COSTS[unitType] };
  return getRecruitCost(gameState, playerId, unitType);
}

function renderBuildingRecruitHtml(building, myTurn, actions) {
  const upgrades = gameState.players[building.owner]?.upgrades || {};
  const nationId = gameState.players[building.owner]?.nationId;
  const types = recruitTypesForBuilding(building.type, upgrades, nationId);
  if (!types?.length) return;
  const townPeasantRecruit = building.type === BUILDING_TYPES.TOWN_CENTER;
  if (!myTurn) {
    actions.push('<p class="action-hint">Найм доступен в ваш ход.</p>');
    return;
  }
  if (building.acted && !townPeasantRecruit) {
    actions.push('<p class="action-hint">Здание уже действовало в этом ходу.</p>');
    return;
  }

  const pop = gameState.population;
  const popFull = pop && pop.current >= pop.max;
  if (popFull) {
    actions.push('<p class="action-hint">Достигнут лимит населения.</p>');
  }

  const recruitButtons = types.map((unitType) => {
    const cost = getRecruitCostDisplay(unitType);
    const enabled = canAfford(cost) && !popFull;
    return iconBtn({
      icon: unitIcon(unitType, building.owner),
      alt: UNIT_NAMES[unitType] || unitType,
      title: `Нанять ${UNIT_NAMES[unitType] || unitType} — ${formatCost(cost)}`,
      action: 'recruit',
      dataset: { building: building.id, unit: unitType },
      className: 'recruit-btn',
      disabled: !enabled,
      cost,
    });
  });

  actions.push(cmdSection('Найм', iconGrid(recruitButtons)));

  if (building.type === BUILDING_TYPES.BARRACKS && !building.acted) {
    const squads = gameState.legal?.recruitSquads?.[building.id] || [];
    if (squads.length) {
      const squadButtons = squads.map((squad) =>
        iconBtn({
          icon: actionIcon('squad'),
          alt: squad.label,
          title: `${squad.label} — ${formatCost(squad.cost)}`,
          action: 'recruit-squad',
          dataset: { building: building.id, squad: squad.squadId },
          className: 'recruit-btn',
          cost: squad.cost,
        }),
      );
      actions.push(cmdSection('Отряды', iconGrid(squadButtons)));
    }
  }
}

function wireSelectionActions() {
  /* обработчик один раз на контейнере — см. initSelectionActions() */
}

function handleSelectionAction(btn) {
  const action = btn.dataset.action;
  switch (action) {
    case 'move':
      send('action', {
        action: {
          type: 'move',
          unitId: selectedUnitId,
          x: Number(btn.dataset.x),
          y: Number(btn.dataset.y),
        },
      });
      break;
    case 'attack':
      send('action', {
        action: {
          type: 'attack',
          unitId: selectedUnitId,
          targetId: btn.dataset.target,
        },
      });
      break;
    case 'defend':
      send('action', {
        action: {
          type: 'defend',
          unitId: btn.dataset.unit || selectedUnitId,
        },
      });
      break;
    case 'toggle-build': {
      const unit = gameState.units.find((u) => u.id === selectedUnitId);
      if (!peasantCanAct(unit)) break;
      buildMode = !buildMode;
      if (buildMode) {
        roadMode = false;
        rallyMode = false;
        farmExpandMode = false;
        moveOrderMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRoadMode(roadMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.setMoveOrderMode(moveOrderMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'toggle-road': {
      const unit = gameState.units.find((u) => u.id === selectedUnitId);
      if (!peasantCanBuildRoad(unit) || !canAfford(ROAD_BUILD_COST)) break;
      roadMode = !roadMode;
      if (roadMode) {
        buildMode = false;
        rallyMode = false;
        farmExpandMode = false;
        moveOrderMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRoadMode(roadMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.setMoveOrderMode(moveOrderMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'pick-build': {
      selectedBuildType = btn.dataset.build;
      const unit = gameState.units.find((u) => u.id === selectedUnitId);
      if (peasantCanAct(unit)) {
        buildMode = true;
        roadMode = false;
        rallyMode = false;
        farmExpandMode = false;
        moveOrderMode = false;
        renderer.setBuildMode(true);
        renderer.setRoadMode(false);
        renderer.setRallyMode(false);
        renderer.setFarmExpandMode(false);
        renderer.setMoveOrderMode(false);
      }
      renderer.setSelectedBuildType(selectedBuildType);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'recruit': {
      const buildingId = btn.dataset.building || selectedBuildingId;
      if (!buildingId) {
        alert('Сначала выберите здание для найма.');
        break;
      }
      send('action', {
        action: {
          type: 'recruit',
          buildingId,
          unitType: btn.dataset.unit,
        },
      });
      break;
    }
    case 'recruit-squad':
      send('action', {
        action: {
          type: 'recruit_squad',
          buildingId: btn.dataset.building || selectedBuildingId,
          squadId: btn.dataset.squad,
        },
      });
      break;
    case 'repair':
      send('action', {
        action: {
          type: 'repair',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'upgrade':
      send('action', {
        action: {
          type: 'upgrade',
          buildingId: btn.dataset.building || selectedBuildingId,
          upgradeType: btn.dataset.upgrade,
        },
      });
      break;
    case 'assign-worker':
      send('action', {
        action: {
          type: 'assign_worker',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'unassign-worker':
      send('action', {
        action: {
          type: 'unassign_worker',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'toggle-farm-expand': {
      if (!canExpandFarm(selectedBuildingId)) {
        break;
      }
      farmExpandMode = !farmExpandMode;
      if (farmExpandMode) {
        buildMode = false;
        rallyMode = false;
        moveOrderMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.setMoveOrderMode(moveOrderMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'toggle-rally':
      rallyMode = !rallyMode;
      if (rallyMode) {
        buildMode = false;
        farmExpandMode = false;
        moveOrderMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.setMoveOrderMode(moveOrderMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    case 'toggle-move-order':
      moveOrderMode = !moveOrderMode;
      if (moveOrderMode) {
        buildMode = false;
        roadMode = false;
        rallyMode = false;
        farmExpandMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRoadMode(roadMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.setMoveOrderMode(moveOrderMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    case 'cancel-march':
      send('action', {
        action: {
          type: 'cancel_march',
          unitId: btn.dataset.unit || selectedUnitId,
        },
      });
      break;
    case 'clear-rally':
      send('action', {
        action: {
          type: 'clear_rally',
          buildingId: btn.dataset.building || selectedBuildingId,
        },
      });
      rallyMode = false;
      renderer.setRallyMode(false);
      break;
    case 'cancel-rally-march':
      send('action', {
        action: {
          type: 'cancel_rally_march',
          unitId: btn.dataset.unit || selectedUnitId,
        },
      });
      break;
    case 'end-turn':
      sounds.endTurn();
      send('action', { action: { type: 'end_turn' } });
      break;
    default:
      break;
  }
}

function initSelectionActions() {
  els.selectionActions.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    handleSelectionAction(btn);
  });
}

const canvas = document.getElementById('gameCanvas');

canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tile = renderer.screenToTile(
    (e.clientX - rect.left) * scaleX,
    (e.clientY - rect.top) * scaleY,
  );
  renderer.setHover(tile);
  renderer.draw();
});

canvas.addEventListener('mouseleave', () => {
  renderer.setHover(null);
  renderer.draw();
});

canvas.addEventListener('click', (e) => {
  if (!gameState) return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tile = renderer.screenToTile(
    (e.clientX - rect.left) * scaleX,
    (e.clientY - rect.top) * scaleY,
  );
  if (!tile) return;
  handleTileClick(tile);
});

function handleTileClick(tile) {
  const myTurn = canActNow();

  const clickedUnit = gameState.units.find((u) => u.x === tile.x && u.y === tile.y);
  const clickedBuilding = buildingAt(gameState.buildings, tile.x, tile.y);

  if (farmExpandMode && selectedBuildingId && myTurn) {
    const expansions = gameState.legal?.farmExpansions?.[selectedBuildingId] || [];
    if (expansions.some((t) => t.x === tile.x && t.y === tile.y)) {
      send('action', {
        action: {
          type: 'expand_farm',
          farmId: selectedBuildingId,
          x: tile.x,
          y: tile.y,
        },
      });
      farmExpandMode = false;
      renderer.setFarmExpandMode(false);
      return;
    }
  }

  if (buildMode && selectedUnitId && myTurn) {
    const unit = gameState.units.find((u) => u.id === selectedUnitId);
    if (unit?.type === UNIT_TYPES.PEASANT && peasantCanAct(unit)) {
      send('action', {
        action: {
          type: 'build',
          peasantId: selectedUnitId,
          buildingType: selectedBuildType,
          x: tile.x,
          y: tile.y,
        },
      });
      buildMode = false;
      renderer.setBuildMode(false);
      return;
    }
  }

  if (roadMode && selectedUnitId && myTurn) {
    const unit = gameState.units.find((u) => u.id === selectedUnitId);
    const sites = gameState.legal?.roadSites?.[selectedUnitId] || [];
    if (
      unit?.type === UNIT_TYPES.PEASANT &&
      peasantCanAct(unit) &&
      sites.some((s) => s.x === tile.x && s.y === tile.y)
    ) {
      send('action', {
        action: {
          type: 'build_road',
          peasantId: selectedUnitId,
          x: tile.x,
          y: tile.y,
        },
      });
      roadMode = false;
      renderer.setRoadMode(false);
      return;
    }
  }

  if (moveOrderMode && selectedUnitId && myTurn) {
    const targets = gameState.legal?.moveOrderTargets?.[selectedUnitId] || [];
    if (targets.some((t) => t.x === tile.x && t.y === tile.y)) {
      send('action', {
        action: {
          type: 'set_move_order',
          unitId: selectedUnitId,
          x: tile.x,
          y: tile.y,
        },
      });
      renderer.flashOrder(selectedUnitId);
      moveOrderMode = false;
      renderer.setMoveOrderMode(false);
      return;
    }
  }

  if (rallyMode && selectedBuildingId && myTurn) {
    const building = gameState.buildings.find((b) => b.id === selectedBuildingId);
    if (building && isRecruitBuilding(building.type)) {
      const targets = gameState.legal?.rallyTargets?.[selectedBuildingId] || [];
      if (targets.some((t) => t.x === tile.x && t.y === tile.y)) {
        send('action', {
          action: {
            type: 'set_rally',
            buildingId: selectedBuildingId,
            x: tile.x,
            y: tile.y,
          },
        });
        renderer.flashOrder(selectedBuildingId);
        rallyMode = false;
        renderer.setRallyMode(false);
        return;
      }
    }
  }

  if (clickedUnit?.owner === playerId) {
    selectedUnitId = clickedUnit.id;
    selectedBuildingId = clickedBuilding?.owner === playerId ? clickedBuilding.id : null;
    buildMode = false;
    rallyMode = false;
    moveOrderMode = false;
    sounds.select();
    renderer.setSelection(selectedUnitId, selectedBuildingId);
    renderer.setBuildMode(buildMode);
    renderer.setRallyMode(rallyMode);
    renderer.setMoveOrderMode(moveOrderMode);
    renderer.draw();
    renderSelectionPanel();
    renderUnitList();
    return;
  }

  if (clickedBuilding?.owner === playerId) {
    const unit = selectedUnitId
      ? gameState.units.find((u) => u.id === selectedUnitId)
      : null;
    if (unit?.type === UNIT_TYPES.PEASANT && myTurn && isWorkerBuilding(clickedBuilding.type)) {
      const moves = gameState.legal?.moves?.[selectedUnitId] || [];
      if (moves.some((m) => m.x === tile.x && m.y === tile.y)) {
        send('action', {
          action: { type: 'move', unitId: selectedUnitId, x: tile.x, y: tile.y },
        });
        return;
      }
    }
    selectedBuildingId = clickedBuilding.id;
    selectedUnitId = null;
    buildMode = false;
    rallyMode = false;
    moveOrderMode = false;
    sounds.select();
    renderer.setSelection(selectedUnitId, selectedBuildingId);
    renderer.setBuildMode(buildMode);
    renderer.setRallyMode(rallyMode);
    renderer.setMoveOrderMode(moveOrderMode);
    renderer.draw();
    renderSelectionPanel();
    renderUnitList();
    return;
  }

  if (!clickedUnit && !clickedBuilding) {
    const moves = gameState.legal?.moves?.[selectedUnitId] || [];
    const onLegalMove = moves.some((m) => m.x === tile.x && m.y === tile.y);
    if (!myTurn || !selectedUnitId || !onLegalMove) {
      if (!buildMode && !roadMode && !rallyMode && !moveOrderMode) {
        clearSelection();
      }
      return;
    }
  }

  const attacks = gameState.legal?.attacks?.[selectedUnitId] || [];
  if (clickedUnit && clickedUnit.owner !== playerId) {
    const target = attacks.find((a) => a.targetId === clickedUnit.id);
    if (target) {
      send('action', {
        action: { type: 'attack', unitId: selectedUnitId, targetId: clickedUnit.id },
      });
      return;
    }
  }

  if (clickedBuilding && clickedBuilding.owner !== playerId) {
    const target = attacks.find((a) => a.targetId === clickedBuilding.id);
    if (target) {
      send('action', {
        action: { type: 'attack', unitId: selectedUnitId, targetId: clickedBuilding.id },
      });
      return;
    }
  }

  const moves = gameState.legal?.moves?.[selectedUnitId] || [];
  if (myTurn && selectedUnitId && moves.some((m) => m.x === tile.x && m.y === tile.y)) {
    send('action', {
      action: { type: 'move', unitId: selectedUnitId, x: tile.x, y: tile.y },
    });
  }
}

function renderGame() {
  if (!gameState) return;

  syncActionModes();

  if (replayMode) {
    renderer.setViewerId(playerId);
  }

  renderer.setState(gameState);
  renderer.setSelectedBuildType(selectedBuildType);
  renderer.setViewerId(playerId);
  renderer.setSelection(selectedUnitId, selectedBuildingId);
  renderer.setBuildMode(buildMode);
  renderer.setRoadMode(roadMode);
  renderer.setRallyMode(rallyMode);
  renderer.setFarmExpandMode(farmExpandMode);
  renderer.draw();

  const mapSizeKey = gameState.map
    ? `${gameState.map.width}x${gameState.map.height}`
    : '';
  if (mapSizeKey && mapSizeKey !== lastMapSizeKey) {
    lastMapSizeKey = mapSizeKey;
    mapViewportReady = false;
  }
  if (!mapViewportReady && renderer.canvas.width > 0) {
    syncMapViewportSize(true);
  }

  minimap.setState(gameState, playerId);
  minimap.draw(mapViewport.getViewRect());

  const me = gameState.players[playerId];
  const resources = me?.resources || { gold: 0, food: 0, wood: 0 };
  els.resGold.textContent = resources.gold;
  els.resFood.textContent = resources.food;
  els.resWood.textContent = resources.wood;

  const pop = gameState.population || { current: 0, max: 0 };
  els.resPopulation.textContent = `${pop.current} / ${pop.max}`;

  const canAct = Boolean(!replayMode && gameState.canAct && !gameState.winner);
  const peace = gameState.peace?.active;
  const peaceWaiting = gameState.peace?.waitingForOpponent;
  const peaceLimit = gameState.peace?.limit;
  const peaceUsed = gameState.peace?.used?.[playerId] ?? 0;
  const scenarioName = gameState.scenarioInfo?.name || '';
  const nationSuffix = me?.nationName ? ` · ${escapeHtml(me.nationName)}` : '';
  if (replayMode) {
    const action = replayStep >= 0 ? activeReplay?.actions?.[replayStep] : null;
    const actor = action ? activeReplay.players?.[action.playerId] || action.playerId : '—';
    const actionLabel = action ? `${actor}: ${action.action?.type || '?'}` : 'Начальная позиция';
    els.turnInfo.innerHTML = `<span class="turn-peace">Повтор</span> · ${escapeHtml(actionLabel)}${scenarioName ? ` · ${scenarioName}` : ''}${nationSuffix}`;
    syncEndTurnControls(true);
    syncTurnChrome(false);
  } else if (gameState.winner) {
    const won = gameState.winner === playerId;
    els.turnInfo.textContent = won ? 'Победа!' : 'Поражение';
    syncEndTurnControls(true);
    syncTurnChrome(false);
  } else if (!isRoomConnected()) {
    const reconnectMsg = pendingRejoin ? 'Восстановление сессии…' : 'Нет связи с сервером';
    els.turnInfo.innerHTML = `<span class="disconnect-notice">${escapeHtml(reconnectMsg)}</span>${scenarioName ? ` · ${scenarioName}` : ''}${nationSuffix}`;
    syncEndTurnControls(true);
    syncTurnChrome(false);
  } else if (opponentDisconnected && opponentDisconnectMessage) {
    els.turnInfo.innerHTML = `<span class="disconnect-notice">${escapeHtml(opponentDisconnectMessage)}</span>${scenarioName ? ` · ${scenarioName}` : ''}${nationSuffix}`;
    syncEndTurnControls(!canAct);
    syncTurnChrome(canAct);
  } else if (aiThinking) {
    els.turnInfo.innerHTML = `<span class="turn-p2">Компьютер думает…</span>${scenarioName ? ` · ${scenarioName}` : ''}${nationSuffix}`;
    syncEndTurnControls(true);
    syncTurnChrome(false);
  } else {
    syncEndTurnControls(!canAct);
    syncTurnChrome(canAct);
    const extra =
      gameState.scenario === 'gold_rush' && me
        ? ` · шахты ${countGoldMines(gameState.buildings, playerId)}`
        : gameState.scenario === 'survival' && gameState.waveNumber
          ? ` · волна ${gameState.waveNumber}`
          : '';
    if (peace && peaceWaiting) {
      els.turnInfo.innerHTML = `<span class="peace-waiting"><span class="peace-hourglass" aria-hidden="true">⏳</span> Ожидание соперника</span> · перемирие ${peaceUsed}/${peaceLimit}${scenarioName ? ` · ${scenarioName}` : ''}${extra}${nationSuffix}`;
    } else if (peace && canAct) {
      els.turnInfo.innerHTML = `<span class="turn-peace">Ваш ход</span> · перемирие ${peaceUsed + 1}/${peaceLimit}${scenarioName ? ` · ${scenarioName}` : ''}${extra}${nationSuffix}`;
    } else if (peace && !canAct) {
      els.turnInfo.innerHTML = `<span class="peace-waiting"><span class="peace-hourglass" aria-hidden="true">⏳</span> Ожидание соперника</span> · перемирие ${scenarioName ? ` · ${scenarioName}` : ''}${extra}${nationSuffix}`;
    } else if (canAct) {
      els.turnInfo.innerHTML = `<span class="turn-${playerId}">Ваш ход</span> · ход ${gameState.turn}${scenarioName ? ` · ${scenarioName}` : ''}${extra}${nationSuffix}`;
    } else {
      const current = gameState.players[gameState.currentPlayer];
      els.turnInfo.innerHTML = `Ходит ${escapeHtml(current.name)} · ход ${gameState.turn}${scenarioName ? ` · ${scenarioName}` : ''}${extra}${nationSuffix}`;
    }
  }

  els.gameLog.innerHTML = (gameState.log || [])
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');

  renderUnitList();
  renderSelectionPanel();
  updateGameOverOverlay();
}

function renderUnitList() {
  const units = gameState.units.filter((u) => u.owner === playerId);
  els.unitList.innerHTML = units
    .map((unit, i) => {
      const active = unit.id === selectedUnitId ? 'active' : '';
      const hotkey = i < 9 ? String(i + 1) : '';
      return `<button type="button" class="unit-card ${active}" data-id="${unit.id}" title="${escapeHtml(UNIT_NAMES[unit.type] || unit.type)} · HP ${unit.hp}/${unit.maxHp}">
        ${hotkey ? `<span class="unit-card-hotkey">${hotkey}</span>` : ''}
        <img class="unit-card-icon" src="${unitIcon(unit.type, unit.owner)}" alt="">
        <span class="unit-card-hp">${unit.hp}</span>
      </button>`;
    })
    .join('');

  els.unitList.querySelectorAll('.unit-card').forEach((card) => {
    card.addEventListener('click', () => {
      selectedUnitId = card.dataset.id;
      selectedBuildingId = null;
      buildMode = false;
      sounds.select();
      renderer.setSelection(selectedUnitId, selectedBuildingId);
      renderer.setBuildMode(buildMode);
      renderer.draw();
      renderUnitList();
      renderSelectionPanel();
    });
  });
}

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

const helpDialog = document.getElementById('helpDialog');

function openHelp() {
  if (typeof helpDialog.showModal === 'function') {
    helpDialog.showModal();
  }
}

document.getElementById('helpBtn')?.addEventListener('click', openHelp);
document.getElementById('helpBtnLobby')?.addEventListener('click', openHelp);
document.getElementById('hudHelpBtn')?.addEventListener('click', openHelp);

document.getElementById('hudLogBtn')?.addEventListener('click', () => {
  if (usesMobileDockTabs()) {
    setDockTab('log');
    return;
  }
  const logPanel = document.querySelector('.dock-panel-log');
  if (!logPanel) return;
  const opening = logPanel.classList.contains('hidden');
  logPanel.classList.toggle('hidden', !opening);
  logPanel.classList.toggle('log-popover-open', opening);
});

document.getElementById('mapZoomIn')?.addEventListener('click', () => mapViewport.zoomIn());
document.getElementById('mapZoomOut')?.addEventListener('click', () => mapViewport.zoomOut());
document.getElementById('mapZoomFit')?.addEventListener('click', () => mapViewport.fitToView());

mapScrollEl.addEventListener('scroll', () => {
  if (gameState) minimap.draw(mapViewport.getViewRect());
});

document.getElementById('minimapCanvas').addEventListener('click', (e) => {
  const canvas = e.target;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tile = minimap.tileAt((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
  if (tile) scrollToTile(tile.x, tile.y);
});

document.addEventListener('keydown', (e) => {
  if (replayMode && activeReplay) {
    if (e.target.matches('input, textarea, select')) return;
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      setReplayStep(replayStep - 1);
      return;
    }
    if (e.code === 'ArrowRight') {
      e.preventDefault();
      setReplayStep(replayStep + 1);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      els.replayPlayBtn.click();
      return;
    }
    if (e.code === 'Escape') {
      exitReplay();
      return;
    }
  }

  if (!gameState || els.game.classList.contains('hidden')) return;
  if (e.target.matches('input, textarea, select')) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (canActNow()) {
      sounds.endTurn();
      send('action', { action: { type: 'end_turn' } });
    }
    return;
  }

  if (e.code === 'Escape') {
    clearSelection();
    return;
  }

  if (e.code === 'KeyB') {
    const unit = gameState.units.find((u) => u.id === selectedUnitId);
    if (peasantCanAct(unit) && unit.owner === playerId) {
      buildMode = !buildMode;
      renderer.setBuildMode(buildMode);
      renderer.draw();
      renderSelectionPanel();
    }
    return;
  }

  const PAN_STEP = 96;
  if (e.code === 'ArrowUp') {
    e.preventDefault();
    mapScrollEl.scrollTop -= PAN_STEP;
    return;
  }
  if (e.code === 'ArrowDown') {
    e.preventDefault();
    mapScrollEl.scrollTop += PAN_STEP;
    return;
  }
  if (e.code === 'ArrowLeft') {
    e.preventDefault();
    mapScrollEl.scrollLeft -= PAN_STEP;
    return;
  }
  if (e.code === 'ArrowRight') {
    e.preventDefault();
    mapScrollEl.scrollLeft += PAN_STEP;
    return;
  }

  const num = Number(e.key);
  if (num >= 1 && num <= 9) {
    selectUnitByIndex(num - 1);
  }
});

initSprites().then(() => {
  if (gameState) renderer.draw();
});

initSelectionActions();
initPanelDock();

const urlParams = new URLSearchParams(location.search);
const joinCode = urlParams.get('join');
if (joinCode) {
  const roomCodeInput = document.getElementById('roomCode');
  roomCodeInput.value = joinCode.trim().toUpperCase();
  roomCodeInput.focus();
}

connect();
