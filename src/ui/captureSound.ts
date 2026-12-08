// Guided capture's sounds (owner 2026-12-05): a tick at 3, 2 and 1 s before Auto's next pose, a shutter at each pose change, a
// rising two-note chime when the last pose is done. Made here with Web Audio, no files. navigator.audioSession is left alone
// (owner's choice): Web Audio on iOS is then ambient, so the silent switch silences it and music playing goes on under it. The
// camera is opened with audio: false, so none of it gets into the recording.
// The daily spin (ui/DailySpin, owner 2026-12-07) uses the same context and the same on/off choice: a peg's click as each slice
// passes the pointer, and a burst when it lands on a ticket.

import { getPref } from '../state/prefs';

/** Sounds on or off: this phone's choice (capture's sound button sets it), on until turned off. */
export const SOUND_PREF: [string, string] = ['device', 'capture:sound'];
export const soundOn = (): boolean => getPref<boolean>(...SOUND_PREF) !== false;

let ctx: AudioContext | null = null;

/** Called in a tap (Record, the sound button): iOS starts an AudioContext only in one. One for the page's life, reused. */
export function wakeSound() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  } catch { ctx = null; /* no Web Audio here: capture goes on silent */ }
}
/** Leaving capture: the context sleeps until the next Record tap. */
export function sleepSound() { if (ctx?.state === 'running') void ctx.suspend().catch(() => {}); }

/** A tone of `hz` from `at` s, rising in 5 ms and dying away over `len` s. */
function tone(c: AudioContext, hz: number, at: number, len: number, peak: number, type: OscillatorType = 'sine') {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = hz;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(c.destination);
  o.start(at); o.stop(at + len + 0.02);
}
/** A burst of noise through a band around `hz`: one click of a shutter. */
function click(c: AudioContext, at: number, len: number, hz: number, peak: number) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * len), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = b; f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = 0.9; g.gain.value = peak;
  s.connect(f).connect(g).connect(c.destination);
  s.start(at);
}

export type Sound = 'tick' | 'shutter' | 'chime' | 'peg' | 'burst';
export function playSound(kind: Sound) {
  const c = ctx;
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + 0.01;
  if (kind === 'tick') tone(c, 1760, t, 0.05, 0.25, 'triangle');
  // The mirror going up then the curtain: two clicks 70 ms apart, the second softer and lower.
  else if (kind === 'shutter') { click(c, t, 0.045, 3200, 0.9); click(c, t + 0.07, 0.06, 2000, 0.6); }
  else if (kind === 'peg') click(c, t, 0.018, 2600, 0.35); // a wheel's peg against the pointer
  // A ticket: a bright run up (C6 E6 G6 C7) over a spray of noise.
  else if (kind === 'burst') { click(c, t, 0.25, 5200, 0.25); [1047, 1319, 1568, 2093].forEach((hz, i) => tone(c, hz, t + i * 0.06, 0.4, 0.22, 'triangle')); }
  else { tone(c, 784, t, 0.35, 0.3); tone(c, 1175, t + 0.13, 0.5, 0.3); } // G5 then D6: done
}
