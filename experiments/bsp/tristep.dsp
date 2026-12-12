// Tristep — a step sequencer after the BeatStep Pro's way of working: two melodic sequencers (SEQ1, SEQ2) and a drum
// sequencer of sixteen tracks (DRUM), sixteen steps each, in time with the host. It sounds nothing: it plays notes —
// SEQ1 on MIDI channel 1, SEQ2 on 2, DRUM on 10 (each track its own key, 36–51 at first, as the hardware sets them).
//
// Notes sent as Faust sends them (a `[midi:keyon N M]` bargraph: key N on channel M, its value the velocity, 0 its
// end): the build makes the patch a CLAP note effect. The steps run on the host's transport (Faust's MIDI sync
// controls), at the song's place — a loop or a jump lands on the right step.
declare name "Tristep";
declare version "0.18.2";
declare author "FaustWave";
declare license "CC0-1.0";
declare description "Two melodic step sequencers and sixteen drum tracks, sixteen steps each, in time with the host.";
declare instrument "1: cellar-pipe; 2: tine-73; 10: lino-drum";
import("stdfaust.lib");

STEPS = 16;
PATTERNS = 16;
TRACKS = 16;
KEYS = 128;

// ---- the host's transport -----------------------------------------------------------------------------------------
play = checkbox("h:sync/play[midi:start][midi:stop]");
songpos = hslider("h:sync/songpos[midi:songpos]", 0, 0, 1e9, 0.0001);
// (read by nothing — attached: the adapter moves the song position on, tick by tick, only for a patch with a clock)
clock = checkbox("h:sync/clock[midi:clock]");

// a selection as a sum — each value times (index == its place): cheaper than ba.selectn's nested ifs
sel(n, i) = par(k, n, *(int(i) == k)) :> _;

// ---- the knobs for all: swing, randomness, probability (as on the hardware's left) -------------------------------------
// swing: every second sixteenth late — 50 % straight, 75 % by half a sixteenth; randomness: how many of the steps play
// another of the pattern, picked at random; probability: the chance a step plays at all
swing = hslider("h:[0]global/[1]swing[unit:%]", 50, 50, 75, 1);
randomness = hslider("h:[0]global/[2]randomness[unit:%]", 0, 0, 100, 1);
probability = hslider("h:[0]global/[3]probability[unit:%]", 100, 0, 100, 1);

// the song's place in sixteenths, moving on inside a block: the host says it once a block (songpos); how fast it goes
// on is how far it went from the block before — a jump (backwards, or a sixteenth and more at once) is no speed
// (counted only while the transport runs: a stopped song stands)
sinceSongpos = (+(1) : *((songpos == songpos') & play)) ~ _;
moved = songpos != songpos';
step16 = songpos - songpos';
speed = step16 / (sinceSongpos' + 1) : ba.sAndH(moved & (step16 > 0) & (step16 < 1));
pos = songpos + sinceSongpos * speed;

// a sequencer's clock — its rate (1/4 … 1/32 of a bar's whole note), triplets (three in the time of two), its
// direction (forward, reverse, there and back, at random) — as on the hardware's shifted pads
// (a label is no argument in Faust: SEQ's and DRUM's written out)
// a step's length in sixteenths
spanOf(rate, triplet) = 4 / pow(2, rate) * ba.if(triplet, 2 / 3, 1);
seqClock(c) = environment {
  rate = nentry("h:[%c]SEQ%c/[5]rate[style:menu{'1/4':0;'1/8':1;'1/16':2;'1/32':3}]", 2, 0, 3, 1);
  triplet = checkbox("h:[%c]SEQ%c/[6]triplet");
  direction = nentry("h:[%c]SEQ%c/[7]direction[style:menu{'Forward':0;'Reverse':1;'Alternate':2;'Random':3}]", 0, 0, 3, 1);
  span = spanOf(rate, triplet);
};
drumClock = environment {
  rate = nentry("h:[3]DRUM/[5]rate[style:menu{'1/4':0;'1/8':1;'1/16':2;'1/32':3}]", 2, 0, 3, 1);
  triplet = checkbox("h:[3]DRUM/[6]triplet");
  direction = nentry("h:[3]DRUM/[7]direction[style:menu{'Forward':0;'Reverse':1;'Alternate':2;'Random':3}]", 0, 0, 3, 1);
  span = spanOf(rate, triplet);
};
// the Roller/Looper strip, as on the hardware: touched at a rate, the sequencer it is on (the strip shown on the page)
// plays on — until let go, then where the song is — as the hardware's SHIFT + Step 9 switches it:
// a Roller: the step it was on, again on each of the rate's notes (on DRUM a pad held: that pad's track alone)
// a Looper: what it plays that long from the step it was on, again and again
roller = nentry("h:[0]global/[4]roller[style:menu{'Off':0;'1/4':1;'1/8':2;'1/16':3;'1/32':4}]", 0, 0, 4, 1);
rollerOn = nentry("h:[0]global/[5]roller on[style:menu{'SEQ1':0;'SEQ2':1;'DRUM':2}]", 0, 0, 2, 1);
looper = nentry("h:[0]global/[6]roller mode[style:menu{'Roller':0;'Looper':1}]", 0, 0, 1, 1);
rollerSpan = spanOf(roller - 1, 0);
// a sequencer's roll or loop: how many of its steps (0: none) — none while a pad rolls
loopOf(target, ck, rolling) = ba.if((roller > 0) & (rollerOn == target) & (1 - rolling), rollerSpan / ck.span, 0);

// a die thrown anew on each of a sequencer's steps (0..1, held for the step)
dice(k, n) = no.noises(64, k) * 0.5 + 0.5 : ba.sAndH((n != n') | (1 - 1'));
// a sequencer's place: the step it plays and how far into its sounding part (below 0: before a swung step begins).
// `n` counts its steps from the song's start (the step changes once a block, as the host's place does: a step begins
// on the block it falls in); its direction picks the step of the pattern; randomness (dice k, k+1) one at random
place(len, ck, k, loop) = ix, (fr - late) / (1 - late)
with {
  L = int(max(1, len));
  song = songpos / ck.span + 0.001;
  ns = int(floor(song));
  // (how far into the step only ever grows inside it — the host's next place may lie behind the one counted on — and
  // anew when the transport starts)
  frs = min(0.999, pos / ck.span - ns) : grow ~ _ with { grow(prev, x) = select2((ns != ns') | (play > play'), max(prev, x), x); };
  // from the step it was on when the strip was touched: the Looper that many steps (half a one: the step twice as
  // fast), the Roller that step again, each time that many steps on
  from = floor(song) : ba.sAndH((loop > 0) & (loop' == 0));
  unit = max(0.001, ba.if(looper, min(1, loop), loop));
  nl = int(ba.if(looper, floor(from + fmod(song - from, max(loop, 0.001))), from));
  frl = min(0.999, fmod(max(0, pos / ck.span - from), unit) / unit);
  n = select2(loop > 0, ns, nl);
  fr = select2(loop > 0, frs, frl);
  P = max(1, 2 * L - 2);
  m = n % P;
  way = (n % L), (L - 1 - n % L), ba.if(L < 2, 0, ba.if(m < L, m, P - m)), (int(dice(k + 1, n) * L) % L) : sel(4, ck.direction);
  ix = select2(dice(k, n) < randomness / 100, way, int(dice(k + 1, n) * L) % L);
  // swing: every second step late, by up to half a step
  late = ba.if(n % 2 == 1, (swing - 50) / 50, 0);
};
// the number of the step a sequencer is on (for the dice of its probability)
stepNo(ck) = int(floor(songpos / ck.span + 0.001));
sounds(fr, g) = (fr >= 0) * (fr < g);
chance(k, n) = dice(k, n) < probability / 100;

// ---- scales --------------------------------------------------------------------------------------------------------
// a step's pitch on the scale: each of an octave's twelve semitones down to the scale's next note — chromatic, major,
// minor, dorian, mixolydian, harmonic minor, blues (the hardware's shifted pads; its user scale not here)
SCALES = waveform{
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
  0, 0, 2, 2, 4, 5, 5, 7, 7, 9, 9, 11,
  0, 0, 2, 3, 3, 5, 5, 7, 8, 8, 10, 10,
  0, 0, 2, 3, 3, 5, 5, 7, 7, 9, 10, 10,
  0, 0, 2, 2, 4, 5, 5, 7, 7, 9, 10, 10,
  0, 0, 2, 3, 3, 5, 5, 7, 8, 8, 8, 11,
  0, 0, 0, 3, 3, 5, 6, 7, 7, 7, 10, 10
};
onScale(scale, p) = 12 * o + ((SCALES, int(scale) * 12 + int(p - 12 * o)) : rdtable)
with { o = floor(p / 12); };

// ---- SEQ1, SEQ2 -----------------------------------------------------------------------------------------------------
// sixteen patterns, each step: on, pitch (semitones from the root), velocity, gate (% of the step; 100 ties into the
// next). The pattern asked for plays from the end of the one playing — at once while the transport stands
sequencer(c) = environment {
  root = nentry("h:[%c]SEQ%c/[1]root", 48, 24, 84, 1);
  len = hslider("h:[%c]SEQ%c/[2]length", STEPS, 1, STEPS, 1);
  pattern = nentry("h:[%c]SEQ%c/[0]pattern", 0, 0, PATTERNS - 1, 1);
  on(q, i) = checkbox("h:[%c]SEQ%c/v:[3]P%2q/h:on/%2i");
  pitch(q, i) = hslider("h:[%c]SEQ%c/v:[3]P%2q/h:pitch/%2i", 0, -24, 24, 1);
  velocity(q, i) = hslider("h:[%c]SEQ%c/v:[3]P%2q/h:velocity/%2i", 100, 1, 127, 1);
  gate(q, i) = hslider("h:[%c]SEQ%c/v:[3]P%2q/h:gate/%2i[unit:%]", 50, 1, 100, 1);
  // tied to the step before (as the hardware's Step + Step): it goes on with that step's note
  tie(q, i) = checkbox("h:[%c]SEQ%c/v:[3]P%2q/h:tie/%2i");
  mute = checkbox("h:[%c]SEQ%c/[4]mute");
  ck = seqClock(c);
  scale = nentry("h:[%c]SEQ%c/[8]scale[style:menu{'Chromatic':0;'Major':1;'Minor':2;'Dorian':3;'Mixolydian':4;'Harmonic minor':5;'Blues':6}]", 0, 0, 6, 1);
  octave = nentry("h:[%c]SEQ%c/[9]octave", 0, -3, 3, 1);
  // a chain (as the hardware's SHIFT + SEQ + Steps): its patterns one after the other, again and again — 0 long: none
  chainLength = nentry("h:[%c]SEQ%c/[0]chain length", 0, 0, PATTERNS, 1);
  chain = par(j, PATTERNS, nentry("h:[%c]SEQ%c/v:chain/%2j", 0, 0, PATTERNS - 1, 1));
  playing = active(pattern, len, ck, chainLength, chain);
  loop = loopOf(c - 1, ck, 0);
};
// waiting to load (as the hardware's SHIFT + Step 14): a pattern asked for comes in at the end of the one playing — or
// at once, on the step the song is on
// the project loaded (as the hardware's PROJECT + a step): Tristep's presets are its projects, each sets this to its
// number — the page lights it; it sounds nothing
project = nentry("h:[0]global/[8]project[hidden:1]", 0, 0, PATTERNS - 1, 1);
waitToLoad = nentry("h:[0]global/[7]wait to load[style:menu{'Off':0;'On':1}]", 1, 0, 1, 1);
// the pattern that plays: the one asked for — or the chain's, by how many times the pattern has played from the song's
// start — taken at the pattern's first step (or while the transport stands, or not waiting to load)
active(pattern, len, ck, chainLength, chain) = asked : ba.sAndH((1 - play) | (1 - waitToLoad) | ((n != n') & (n % L == 0)) | (1 - 1'))
with {
  n = stepNo(ck);
  L = int(max(1, len));
  asked = select2(chainLength > 0, pattern, chain : sel(PATTERNS, int(floor(n / L)) % int(max(1, chainLength))));
};
// a field of the pattern playing, at step ix. A sample picking among all patterns' steps (256 of them) costs the most of
// all here: a pattern's sixteen are packed into words instead — a sum of controls, once a block — and a sample picks
// among sixteen words, then unpacks its step. Three values a word (-128..127, a byte each: 24 bits, as many as a
// single-precision float holds whole); an on/off field's sixteen in one word, a bit each. Unpacked by floor and shifts:
// fmod and pow are no WebAssembly instructions but calls, and cost the most here once each track has its own step
field(f, ix, q) = par(w, WORDS, par(p, PATTERNS, word(p, w)) : sel(PATTERNS, q)) : sel(WORDS, int(floor(ix / 3)))
  : \(x).(floor(x / d) - 256 * floor(x / (256 * d)) - 128 with { d = 1 << (8 * (int(ix) % 3)); })
with {
  WORDS = 6;
  word(p, w) = sum(j, 3, ba.if(3 * w + j < STEPS, f(p, min(STEPS - 1, 3 * w + j)) + 128, 0) * pow(256, j));
};
flags(f, ix, q) = par(p, PATTERNS, sum(i, STEPS, (f(p, i) > 0.5) * pow(2, i))) : sel(PATTERNS, q)
  : \(x).(floor(x / d) - 2 * floor(x / (2 * d)) with { d = 1 << int(ix); });
// its note: the key and how loud (0: none) — the step's, while its gate is open
// (a tied step plays its tie's first step's note — whole while the next step is tied on — from its swung start's
// wait on too — and the die of the step before: a tie plays whole or not at all)
voice(c) = place(s.len, s.ck, 3 * c, s.loop) : \(ix, fr).(
    field(start, ix, s.playing), flags(s.tie, ix, s.playing), flags(next, ix, s.playing)
    : \(from, tied, goesOn).(
      flags(s.on, from, s.playing), field(s.pitch, from, s.playing), field(s.velocity, from, s.playing), field(s.gate, from, s.playing)
      : \(on, p, v, g).(s.root + 12 * s.octave + onScale(s.scale, p),
          on * play * (1 - s.mute) * (\(was).(select2(tied, chance(3 * c + 2, stepNo(s.ck)), was)) ~ _) * select2(tied, sounds(fr, gate), fr < gate) * v / 127
        with { gate = select2(goesOn, g / 100, 1); })))
with {
  s = sequencer(c);
  start(q, i) = tieStart(s.tie, q, i);
  next(q, i) = s.tie(q, (i + 1) % STEPS) * (i < STEPS - 1);
};
// the step a step's tie begins on (itself when untied)
tieStart(tie, q, 0) = 0;
tieStart(tie, q, i) = select2(tie(q, i), i, tieStart(tie, q, i - 1));
// each key on the sequencer's channel: its velocity while the note sounds there, 0 else
notes(c) = voice(c) : \(key, vel).(par(m, KEYS, (key == m) * vel : hbargraph("v:notes%c/n%m[midi:keyon %m %c][hidden:1]", 0, 1)) :> _);
// for the page — which computes no note itself: each step's key of the pattern asked for as it plays (root, octave,
// scale), the pattern playing, the step it is on
keys(c) = par(i, STEPS, par(q, PATTERNS, s.pitch(q, i)) : sel(PATTERNS, s.pattern)
          : \(p).(s.root + 12 * s.octave + onScale(s.scale, p)) : hbargraph("h:[%c]SEQ%c/v:keys/k%2i[hidden:1]", 0, 127)) :> _
with { s = sequencer(c); };
playingShown(c) = sequencer(c).playing : hbargraph("h:[%c]SEQ%c/[0]playing[hidden:1]", 0, PATTERNS);
marker(c) = (place(s.len, s.ck, 3 * c, s.loop) : _, !) + 1 : *(play) with { s = sequencer(c); } : hbargraph("h:[%c]SEQ%c/[0]step[hidden:1]", 0, STEPS);

// ---- DRUM -----------------------------------------------------------------------------------------------------------
// sixteen patterns of sixteen tracks on channel 10, each sixteen steps, each with its velocity (as on the hardware);
// each track its key (General MIDI's 36–51 at first); one length for all; the whole sequencer muted, or a track
dlen = hslider("h:[3]DRUM/[1]length", STEPS, 1, STEPS, 1);
dmute = checkbox("h:[3]DRUM/[2]mute");
// polyrhythm (as the hardware's SHIFT + Step 16): each track its own length — a pattern then as long as its longest
polyrhythm = checkbox("h:[3]DRUM/[8]polyrhythm");
tlen(t) = hslider("h:[3]DRUM/h:[9]length/T%2t", STEPS, 1, STEPS, 1);
trackLength(t) = select2(polyrhythm, dlen, tlen(t));
longest = par(t, TRACKS, trackLength(t)) : ba.parallelMax(TRACKS);
dpattern = nentry("h:[3]DRUM/[0]pattern", 0, 0, PATTERNS - 1, 1);
dck = drumClock;
dchainLength = nentry("h:[3]DRUM/[0]chain length", 0, 0, PATTERNS, 1);
dchain = par(j, PATTERNS, nentry("h:[3]DRUM/v:chain/%2j", 0, 0, PATTERNS - 1, 1));
dplaying = active(dpattern, longest, dck, dchainLength, dchain);
// a pad held: its track rolls (the strip on DRUM) — not saved, the hand's
hold(t) = button("h:[3]DRUM/h:[6]hold/T%2t");
rolling = (par(t, TRACKS, hold(t)) :> >(0)) * (1 - looper);
dloop = loopOf(2, dck, rolling);
track(t) = place(trackLength(t), dck, 20, dloop) : \(ix, fr).(play * (1 - dmute) * (1 - tmute) * select2(rolls,
    flags(hit, ix, dplaying) * chance(30 + t, stepNo(dck)) * sounds(fr, 0.5) * field(vel, ix, dplaying) / 127,
    sounds(ma.frac(pos / rollerSpan), 0.5) * 100 / 127))
with {
  tmute = checkbox("h:[3]DRUM/h:[5]mute/T%2t");
  rolls = (roller > 0) & (rollerOn == 2) & (1 - looper) & hold(t);
  hit(q, i) = checkbox("h:[3]DRUM/v:[2]P%2q/v:tracks/h:T%2t/%2i");
  vel(q, i) = hslider("h:[3]DRUM/v:[2]P%2q/v:velocity/h:T%2t/%2i", 100, 1, 127, 1);
};
dkey(t) = nentry("h:[3]DRUM/h:[4]note/T%2t", 36 + t, 0, 127, 1);
// each key on channel 10: the loudest track that plays it now, 0 when none does
drums = par(t, TRACKS, track(t)) <: par(m, KEYS, (par(t, TRACKS, *(dkey(t) == m)) : ba.parallelMax(TRACKS))
        : hbargraph("v:drumnotes/n%m[midi:keyon %m 10][hidden:1]", 0, 1)) :> _;
dplayingShown = dplaying : hbargraph("h:[3]DRUM/[0]playing[hidden:1]", 0, PATTERNS);
// each track's step (all one while no polyrhythm)
dmarker = par(t, TRACKS, (place(trackLength(t), dck, 20, dloop) : _, !) + 1 : *(play) : hbargraph("h:[3]DRUM/v:steps/T%2t[hidden:1]", 0, STEPS)) :> _;

process = 0 : attach(_, notes(1)) : attach(_, notes(2)) : attach(_, drums) : attach(_, marker(1)) : attach(_, marker(2))
  : attach(_, dmarker) : attach(_, project) : attach(_, clock) : attach(_, keys(1)) : attach(_, keys(2)) : attach(_, playingShown(1))
  : attach(_, playingShown(2)) : attach(_, dplayingShown);
