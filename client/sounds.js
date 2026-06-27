let audioCtx = null;

function getCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioCtx;
}

function beep(freq, duration, type = 'square', volume = 0.08) {
  try {
    const ctx = getCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = volume;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.stop(ctx.currentTime + duration);
  } catch {
    /* ignore */
  }
}

export const sounds = {
  move() {
    beep(220, 0.08, 'sine', 0.06);
  },
  attack() {
    beep(120, 0.12, 'sawtooth', 0.1);
    setTimeout(() => beep(80, 0.1, 'square', 0.08), 40);
  },
  build() {
    beep(180, 0.06, 'triangle', 0.07);
    setTimeout(() => beep(240, 0.08, 'triangle', 0.06), 60);
  },
  recruit() {
    beep(330, 0.1, 'sine', 0.07);
    setTimeout(() => beep(440, 0.12, 'sine', 0.06), 80);
  },
  endTurn() {
    beep(160, 0.15, 'triangle', 0.08);
  },
  upgrade() {
    beep(280, 0.1, 'sine', 0.07);
    setTimeout(() => beep(520, 0.15, 'sine', 0.06), 100);
  },
  select() {
    beep(400, 0.04, 'sine', 0.04);
  },
};

export function resumeAudio() {
  try {
    const ctx = getCtx();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    /* ignore */
  }
}
