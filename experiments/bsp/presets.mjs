// Writes tristep.presets.json: Tristep's beats for Lino Drum, in the drum's first pattern.
import { writeFileSync } from 'node:fs';
const T = (t) => (t < 10 ? `T_${t}` : `T${t}`); // Faust's addresses: "T 0" is T_0, "T10" T10
const at = (t, s) => `/Tristep/DRUM/P_0/tracks/${T(t)}/${s}`;
const key = (t) => `/Tristep/DRUM/note/${T(t)}`;
// Lino Drum's kit on the first tracks: kick, shaker, snare, clap, bongo, conga, closed hat — the open hat on T10
const KIT = { 0: 36, 1: 82, 2: 38, 3: 39, 4: 60, 5: 63, 6: 42, 10: 46 };
const beat = (rows) => {
  const v = {};
  for (let t = 0; t < 16; t++) v[key(t)] = KIT[t] ?? 36 + t;
  for (const [t, steps] of rows) for (const s of steps) v[at(t, s)] = 1;
  return v;
};
const house = beat([[0, [0, 4, 8, 12]], [1, [0, 2, 4, 6, 8, 10, 12, 14]], [3, [4, 12]], [5, [7, 10, 15]], [6, [2, 6, 10, 14]], [10, [3, 11]]]);
const broken = beat([[0, [0, 3, 6, 10]], [2, [4, 12]], [4, [5, 13, 14]], [6, [0, 2, 4, 6, 8, 10, 12, 14]], [3, [15]]]);
writeFileSync(new URL('tristep.presets.json', import.meta.url), JSON.stringify({
  format: 'presets',
  presets: [{ name: 'House', values: house }, { name: 'Broken', values: broken }],
  demos: [{ name: 'House', bpm: 122, beats: 4, notes: [], values: house }],
}, null, 1));
