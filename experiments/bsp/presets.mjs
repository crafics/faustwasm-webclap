// Writes tristep.presets.json: Tristep's projects (as the BeatStep Pro's, manual 2.1: the three sequencers' patterns and
// settings) — CLAP presets, in order the projects 1, 2, … that PROJECT + a step loads. Each a beat for Lino Drum in the
// drum's patterns 1 and 2 (2 a fill, chained 1 1 1 2), a bass line in SEQ1, a line over it in SEQ2.
import { writeFileSync } from 'node:fs';
const T = (t) => (t < 10 ? `T_${t}` : `T${t}`); // Faust's addresses: "T 0" is T_0, "T10" T10
const P = (q) => (q < 10 ? `P_${q}` : `P${q}`);
// Lino Drum's kit on the first tracks: kick, shaker, snare, clap, bongo, conga, closed hat — the open hat on T10
const KIT = { 0: 36, 1: 82, 2: 38, 3: 39, 4: 60, 5: 63, 6: 42, 10: 46 };

/** A project: its number (the hidden `project` control the page lights), its drum patterns (track → steps), its
 *  sequencers' lines (step → [pitch, gate?, velocity?]), their roots. */
// (roots C3 and C5: off Lino Drum's kit, so the lines sound only where a synth plays them)
function project(number, { drums, seq1, seq2, root1 = 48, root2 = 72, scale = 2 }) {
  const v = { '/Tristep/global/project': number };
  for (let t = 0; t < 16; t++) v[`/Tristep/DRUM/note/${T(t)}`] = KIT[t] ?? 36 + t;
  drums.forEach((rows, q) => { for (const [t, steps] of rows) for (const s of steps) v[`/Tristep/DRUM/${P(q)}/tracks/${T(t)}/${s}`] = 1; });
  if (drums.length > 1) {
    v['/Tristep/DRUM/chain_length'] = 4;
    [0, 0, 0, 1].forEach((q, j) => { v[`/Tristep/DRUM/chain/${j}`] = q; });
  }
  [[1, seq1, root1], [2, seq2, root2]].forEach(([c, line, root]) => {
    v[`/Tristep/SEQ${c}/root`] = root;
    v[`/Tristep/SEQ${c}/scale`] = scale;
    for (const [s, [pitch, gate = 50, velocity = 100]] of Object.entries(line)) {
      const at = `/Tristep/SEQ${c}/P_0`;
      v[`${at}/on/${s}`] = 1; v[`${at}/pitch/${s}`] = pitch; v[`${at}/gate/${s}`] = gate; v[`${at}/velocity/${s}`] = velocity;
    }
  });
  return v;
}

const house = project(0, {
  drums: [
    [[0, [0, 4, 8, 12]], [1, [0, 2, 4, 6, 8, 10, 12, 14]], [3, [4, 12]], [5, [7, 10, 15]], [6, [2, 6, 10, 14]], [10, [3, 11]]],
    [[0, [0, 4, 8, 12]], [1, [0, 2, 4, 6, 8, 10, 12, 14]], [3, [4, 12, 13, 14, 15]], [4, [9, 11]], [6, [2, 6, 10, 14]], [10, [3]]],
  ],
  seq1: { 2: [0], 6: [0], 10: [3], 14: [10] },
  seq2: { 0: [7, 30], 3: [10, 30], 6: [12, 30], 10: [10, 30, 80] },
});
const broken = project(1, {
  drums: [
    [[0, [0, 3, 6, 10]], [2, [4, 12]], [4, [5, 13, 14]], [6, [0, 2, 4, 6, 8, 10, 12, 14]], [3, [15]]],
    [[0, [0, 3, 6, 10, 11]], [2, [4, 12, 14, 15]], [4, [5, 13]], [6, [0, 2, 4, 6, 8, 10, 12]], [10, [14]]],
  ],
  seq1: { 0: [0, 80], 3: [0, 30], 6: [5, 40], 10: [3, 60] },
  seq2: { 4: [12, 20], 7: [15, 20], 12: [10, 40] },
});
const techno = project(2, {
  drums: [
    [[0, [0, 4, 8, 12]], [6, [2, 6, 10, 14]], [10, [2, 10]], [3, [4, 12]], [5, [3, 9, 15]]],
    [[0, [0, 4, 8, 12, 14]], [6, [2, 6, 10, 14]], [10, [2, 10]], [2, [8, 12, 13, 14, 15]]],
  ],
  seq1: { 0: [0, 20], 1: [0, 20], 3: [0, 20], 4: [7, 20], 6: [0, 20], 8: [0, 20], 9: [10, 20], 11: [0, 20], 14: [7, 20] },
  seq2: { 0: [0, 90, 70] },
});
const electro = project(3, {
  drums: [
    [[0, [0, 6, 10]], [2, [4, 12]], [6, [0, 2, 4, 6, 8, 10, 12, 14]], [4, [7, 15]]],
    [[0, [0, 6, 10, 11]], [2, [4, 12, 15]], [6, [0, 2, 4, 6, 8, 10, 12, 14]], [5, [7, 13, 14]]],
  ],
  seq1: { 0: [0, 40], 6: [0, 40], 10: [10, 40], 13: [3, 30] },
  seq2: { 0: [12, 40], 2: [15, 40], 4: [19, 40], 8: [17, 40], 12: [15, 70] },
});

writeFileSync(new URL('tristep.presets.json', import.meta.url), JSON.stringify({
  format: 'presets',
  presets: [{ name: 'House', values: house }, { name: 'Broken', values: broken }, { name: 'Techno', values: techno }, { name: 'Electro', values: electro }],
  demos: [{ name: 'House', bpm: 122, beats: 4, notes: [], values: house }],
}, null, 1));
