const recall = (k, d) => d, remember = () => {};
import { TAKES } from './sfx.mjs';

export const SONGS = {
  lobby: ['music-lobby'], day: ['music-day-1', 'music-day-2', 'music-day-3'], night: ['music-night-1', 'music-night-2', 'music-night-3', 'music-night-4'],
  win: ['music-win'], lose: ['music-lose'],
};
const LOUD = { lobby: 0.38, day: 0.3, night: 0.32, win: 0.6, lose: 0.4 };
const ONCE = ['win', 'lose'];                               // these songs are not repeated
const REST = [14, 26];                                      // s of background alone between two songs
const AROUND = {
  none: [{}, {}],
  lobby: [{ day: 0.7, wind: 0.5, fire: 0.3 }, { night: 0.7, wind: 0.5, fire: 0.3 }],
  camp: [{ fire: 0.8, river: 0.35, day: 0.6 }, { fire: 0.9, river: 0.3, night: 0.6 }],
  bench: [{ day: 0.9, wind: 0.4 }, { fire: 0.6, night: 0.9 }],
  cave: [{ cave: 0.9, fire: 0.35 }, { cave: 0.8, fire: 0.8 }],
  wild: [{ river: 0.9, day: 0.7 }, { river: 0.8, night: 0.7 }],
  farm: [{ day: 0.9, wind: 0.7 }, { night: 0.9, wind: 0.5 }],
};
export const LOOPS = [...new Set(Object.values(AROUND).flat().flatMap(Object.keys))].map((k) => `amb-${k}`), ROOMS = ['room-open', 'room-cave'];
const LOOP = 32;                                            // s: a loop plays its first 0.2 s once more after this, so 0.1 to 0.1 + LOOP has no seam
const FAR = [15, 40];                                       // s between two sounds from far away
const FADE = 1.2;                                           // s: as long as day turns to night

const TUNE = /^(day|night|win|lose|dream|join|use-flute)$/;                       // keeps its pitch and loudness
const AFTER = /^(land-|cry-|storm|rockfall|danger)/;                             // heard once the card has turned over, and one after the other
const HEAVY = /^(win|lose|death|mural|storm|rockfall|cry-(mammoth|cat|bear|whale)|end-(flare|shatter|blizzard|grind))$/;   // the music makes room
const echo = (name) => /^(click|dice|eat|card-)/.test(name) ? 0.05 : /^far-/.test(name) ? 0.8 : /^(food|wood|stone|craft|use-|land-|go$|heal)/.test(name) ? 0.16 : 0.32;

export const sound = { fx: true, music: true, ...recall('sound', {}) };          // the two switches of the view menu; the background goes with fx
let ctx = null, songs, world, effects, rooms, wanted = null, here = { place: 'lobby', night: false }, song = null, heardOut = false, rest = 0, skipped = 0, voices = 0;
const files = new Map(), ready = new Map(), last = new Map(), playing = new Set(), loops = new Map(), sung = new Map();
const between = ([a, b]) => a + Math.random() * (b - a), any = (list) => list[Math.floor(Math.random() * list.length)];

const bytes = async (file) => { const r = await fetch(`sfx/${file}.mp3`); if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.arrayBuffer(); };
function load(file) {
  if (!files.has(file)) files.set(file, bytes(file).then((b) => ctx.decodeAudioData(b)).then((b) => { ready.set(file, b); return b; }));
  files.get(file).catch(() => files.delete(file));          // asked for again next time
  return files.get(file);
}
async function loadAll(names) {                             // six at a time, in this order
  const list = names.flatMap((name) => Array.from({ length: TAKES[name] }, (_, i) => `${name}-${i + 1}`));
  await Promise.all(Array.from({ length: 6 }, async () => { while (list.length) await load(list.shift()).catch(() => {}); }));
}
function ramp(param, to, sec) {
  const t = ctx.currentTime;
  param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); param.linearRampToValueAtTime(to, t + sec);
}

function wake() {
  if (!ctx) {
    ctx = new AudioContext();
    const out = new DynamicsCompressorNode(ctx, { threshold: -4, knee: 0, ratio: 20, attack: 0.002, release: 0.15 });   // several big sounds at once do not crackle
    out.connect(ctx.destination);
    const bus = (to) => { const g = new GainNode(ctx); g.connect(to); return g; };
    [songs, world, effects] = [bus(out), bus(out), bus(out)];
    rooms = ROOMS.map((name) => {
      const send = new GainNode(ctx, { gain: 0 }), room = new ConvolverNode(ctx);
      send.connect(room); room.connect(out);
      load(name).then((b) => { room.buffer = b; }).catch(() => {});
      return send;
    });
    loadAll(Object.keys(TAKES).filter((name) => !name.startsWith('end-')));
    tune(); surround(); farAway();
  }
  if (ctx.state !== 'running') ctx.resume();
}
for (const e of ['pointerdown', 'keydown']) addEventListener(e, wake, true);

function duck(sec) {
  const t = ctx.currentTime, hold = Math.min(2.2, Math.max(0.5, sec * 0.55));
  for (const { gain } of [songs, world]) {
    ramp(gain, 0.42, 0.08);
    gain.setValueAtTime(0.42, t + hold);
    gain.linearRampToValueAtTime(1, t + hold + 0.9);
  }
}

export function play(name, { gain = 1, pan = 0 } = {}) {
  const now = performance.now(), was = last.get(name), all = Array.from({ length: TAKES[name] ?? 0 }, (_, i) => `${name}-${i + 1}`);
  if (!ctx || !sound.fx || !all.length || now - (was?.at ?? -1e9) < 50) return;                 // four cards that open at once are one sound
  const there = all.filter((file) => ready.has(file)), fresh = there.filter((file) => file !== was?.file);
  if (!there.length) {                                      // still on its way: a little late is better than not at all
    const run = skipped;
    load(any(all)).then(() => { if (run === skipped && performance.now() - now < 8000) play(name, { gain, pan }); }).catch(() => {});
    return;
  }
  const file = any(fresh.length ? fresh : there), vary = TUNE.test(name) ? 0 : 1, buffer = ready.get(file);
  last.set(name, { at: now, file });
  const src = new AudioBufferSourceNode(ctx, { buffer, playbackRate: 1 + vary * (Math.random() - 0.5) * 0.06 });
  const out = new GainNode(ctx, { gain: gain * 10 ** (vary * (Math.random() - 0.5) * 3 / 20) }), wet = new GainNode(ctx, { gain: echo(name) }), side = new StereoPannerNode(ctx, { pan });
  const me = { name, src, out };
  playing.add(me);
  src.onended = () => { playing.delete(me); side.disconnect(); wet.disconnect(); };
  src.connect(out).connect(side).connect(name.startsWith('far-') ? world : effects);
  side.connect(wet);
  for (const room of rooms) wet.connect(room);
  if (AFTER.test(name)) voices = Math.max(ctx.currentTime + 0.15, Math.min(voices + 0.4, ctx.currentTime + 1.2));
  src.start(AFTER.test(name) ? voices : 0);
  if (HEAVY.test(name)) duck(buffer.duration);
}

export function stopEndingFx(sec = 0.4) {
  skipped++;
  const long = [...playing].filter((x) => x.name.startsWith('end-') && !x.over);
  for (const x of long) { x.over = true; ramp(x.out.gain, 0, sec); x.src.stop(ctx.currentTime + sec + 0.02); }
  if (long.length) for (const { gain } of [songs, world]) ramp(gain, 1, sec);
}
export const activeEndingFxCount = () => [...playing].filter((x) => x.name.startsWith('end-')).length;
export function preloadEnding() { if (ctx) loadAll(Object.keys(TAKES).filter((name) => name.startsWith('end-'))); }

export function stand(place, night = false) {
  if (here.place === place && here.night === !!night) return;
  here = { place, night: !!night };
  if (ctx) surround();
}
function surround() {
  const want = sound.fx ? (AROUND[here.place] ?? AROUND.camp)[+here.night] : {};
  for (const name of new Set([...loops.keys(), ...Object.keys(want)])) {
    let loop = loops.get(name);
    if (!loop) {
      loops.set(name, loop = { out: new GainNode(ctx, { gain: 0 }) });
      loop.out.connect(world);
      load(`amb-${name}`).then((buffer) => {
        const src = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: 0.1, loopEnd: 0.1 + LOOP });
        src.connect(loop.out); src.start(0, 0.1 + Math.random() * LOOP);
        loop.on = true; ramp(loop.out.gain, loop.want, FADE);
      }).catch(() => loops.delete(name));
    }
    loop.want = want[name] ?? 0;
    if (loop.on) ramp(loop.out.gain, loop.want, FADE);
  }
  rooms.forEach((room, i) => ramp(room.gain, +((here.place === 'cave') === (i === 1)), FADE));
}
function farAway() {
  setTimeout(() => {
    if (!document.hidden && here.place !== 'none') play(here.place === 'cave' ? 'far-cave' : here.night ? 'far-night' : 'far-day', { pan: (Math.random() - 0.5) * 1.4, gain: 0.7 + Math.random() * 0.5 });
    farAway();
  }, between(FAR) * 1000);
}

function begin(name) {
  const out = new GainNode(ctx, { gain: 0 }), me = { name, end: () => {}, stop() { me.stopped = true; ramp(out.gain, 0, FADE); setTimeout(() => { me.end(); out.disconnect(); }, FADE * 1000 + 100); } };
  const over = () => { if (song !== me) return; song = null; out.disconnect(); heardOut = ONCE.includes(wanted); if (!heardOut) rest = setTimeout(tune, between(REST) * 1000); };
  out.connect(songs);
  (async () => {
    const url = URL.createObjectURL(new Blob([await bytes(name)], { type: 'audio/mpeg' })), el = new Audio(url);         // whole: Safari plays nothing in parts from this server
    if (me.stopped) return URL.revokeObjectURL(url);
    el.onended = () => { URL.revokeObjectURL(url); over(); };
    new MediaElementAudioSourceNode(ctx, { mediaElement: el }).connect(out);
    me.end = () => { el.pause(); URL.revokeObjectURL(url); };
    await el.play();
    ramp(out.gain, LOUD[Object.keys(SONGS).find((k) => SONGS[k].includes(name))], FADE);
  })().catch(over);
  return me;
}
function tune() {
  if (!ctx) return;
  clearTimeout(rest);
  const list = sound.music ? SONGS[wanted] ?? [] : [];
  if (sound.music && wanted === 'lobby' && song?.name === 'music-win') return;               // the victory song is heard to its end
  if (song && !list.includes(song.name)) { song.stop(); song = null; }
  if (song || heardOut || !list.length) return;
  const before = (name) => sung.get(name) ?? 0, longest = Math.min(...list.map(before)), next = any(list.filter((name) => before(name) === longest));   // the one not heard for longest
  sung.set(next, Math.max(0, ...sung.values()) + 1);
  song = begin(next);
}
export function scene(name) {
  if (wanted === name) return;
  wanted = name; heardOut = false; tune();
}

export function setSound(change) { Object.assign(sound, change); remember('sound', sound); if (ctx) { tune(); surround(); } }
