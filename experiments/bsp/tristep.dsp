// Tristep — a step sequencer after the BeatStep Pro's way of working: two melodic sequencers (SEQ1, SEQ2) and a drum
// sequencer of sixteen tracks (DRUM), sixteen steps each, in time with the host. It sounds nothing: it plays notes —
// SEQ1 on MIDI channel 1, SEQ2 on 2, DRUM on 10 (each track its own key, 36–51 at first, as the hardware sets them).
//
// Notes sent as Faust sends them (a `[midi:keyon N M]` bargraph: key N on channel M, its value the velocity, 0 its
// end): the build makes the patch a CLAP note effect. The steps run on the host's transport (Faust's MIDI sync
// controls), at the song's place — a loop or a jump lands on the right step.
declare name "Tristep";
declare version "0.4.0";
declare author "FaustWave";
declare license "CC0-1.0";
declare description "Two melodic step sequencers and sixteen drum tracks, sixteen steps each, in time with the host.";
declare instrument "lino-drum";
import("stdfaust.lib");

STEPS = 16;
TRACKS = 16;
KEYS = 128;

// ---- the host's transport -----------------------------------------------------------------------------------------
play = checkbox("h:sync/play[midi:start][midi:stop]");
clock = checkbox("h:sync/clock[midi:clock]");
songpos = hslider("h:sync/songpos[midi:songpos]", 0, 0, 1e9, 0.0001);
tick = (clock != clock') * play;
// between two ticks (six a sixteenth): how far on, so a gate ends inside its step, not on a tick
since = (*(1 - tick) : +(1)) ~ _;
interval = since' : ba.sAndH(tick);
between = ba.if(interval > 0, min((since - 1) / max(1, interval), 0.999), 0);

// a selection as a sum — each value times (index == its place): cheaper than ba.selectn's nested ifs
sel(n, i) = par(k, n, *(int(i) == k)) :> _;

// ---- the knobs for all: swing, randomness, probability (as on the hardware's left) -------------------------------------
// swing: every second sixteenth late — 50 % straight, 75 % by half a sixteenth; randomness: how many of the steps play
// another of the pattern, picked at random; probability: the chance a step plays at all
swing = hslider("h:[0]global/[1]swing[unit:%]", 50, 50, 75, 1);
randomness = hslider("h:[0]global/[2]randomness[unit:%]", 0, 0, 100, 1);
probability = hslider("h:[0]global/[3]probability[unit:%]", 100, 0, 100, 1);

// the sixteenth the song is on (a control, once a block), and a die thrown anew on each (0..1, held for the step)
base = int(floor(songpos + 0.01));
dice(k) = no.noises(64, k) * 0.5 + 0.5 : ba.sAndH((base != base') | (1 - 1'));
// how late a swung sixteenth begins (a part of it)
late = ba.if(base % 2 == 1, (swing - 50) / 50, 0);
// a sequencer's place: the step it plays (dice k, k+1: whether one at random, which) and how far into its sounding part
// (below 0: before a swung step begins)
place(len, k) = select2(dice(k) < randomness / 100, base % L, int(dice(k + 1) * L) % L), (ma.frac(songpos + between / 6) - late) / (1 - late)
with { L = int(max(1, len)); };
sounds(fr, g) = (fr >= 0) * (fr < g);
chance(k) = dice(k) < probability / 100;

// ---- SEQ1, SEQ2 -----------------------------------------------------------------------------------------------------
// each step: on, pitch (semitones from the root), velocity, gate (% of the step; 100 ties into the next)
sequencer(c) = environment {
  root = nentry("h:[%c]SEQ%c/[1]root", 48, 24, 84, 1);
  len = hslider("h:[%c]SEQ%c/[2]length[device:steps:SEQ%c]", STEPS, 1, STEPS, 1);
  ons = par(i, STEPS, checkbox("h:[%c]SEQ%c/v:[3]steps/h:on/%2i[device:steps:SEQ%c]"));
  pitch = par(i, STEPS, hslider("h:[%c]SEQ%c/v:[3]steps/h:pitch/%2i", 0, -24, 24, 1));
  velocity = par(i, STEPS, hslider("h:[%c]SEQ%c/v:[3]steps/h:velocity/%2i", 100, 1, 127, 1));
  gate = par(i, STEPS, hslider("h:[%c]SEQ%c/v:[3]steps/h:gate/%2i[unit:%]", 50, 1, 100, 1));
  mute = checkbox("h:[%c]SEQ%c/[4]mute");
};
// its note: the key and how loud (0: none) — the step's, while its gate is open
voice(c) = place(s.len, 3 * c) : \(ix, fr).(
    (s.ons : sel(STEPS, ix)), (s.pitch : sel(STEPS, ix)), (s.velocity : sel(STEPS, ix)), (s.gate : sel(STEPS, ix))
    : \(on, p, v, g).(s.root + p, on * play * (1 - s.mute) * chance(3 * c + 2) * sounds(fr, g / 100) * v / 127))
with { s = sequencer(c); };
// each key on the sequencer's channel: its velocity while the note sounds there, 0 else
notes(c) = voice(c) : \(key, vel).(par(m, KEYS, (key == m) * vel : hbargraph("v:notes%c/n%m[midi:keyon %m %c][hidden:1]", 0, 1)) :> _);
marker(c) = (int(floor(songpos + 0.01)) % int(max(1, sequencer(c).len)) + 1) * play : hbargraph("h:[%c]SEQ%c/v:[3]steps/[0]step[device:steps:SEQ%c]", 0, STEPS);

// ---- DRUM -----------------------------------------------------------------------------------------------------------
// sixteen tracks on channel 10, each sixteen steps (each with its velocity, as on the hardware) and its key (General MIDI's 36–51 at first);
// one length for all; the whole sequencer muted, or a track
dlen = hslider("h:[3]DRUM/[1]length[device:steps:DRUM]", STEPS, 1, STEPS, 1);
dmute = checkbox("h:[3]DRUM/[2]mute");
track(t) = place(dlen, 20) : \(ix, fr).((row : sel(STEPS, ix)) * play * (1 - dmute) * (1 - tmute) * chance(30 + t) * sounds(fr, 0.5) * (vels : sel(STEPS, ix)) / 127)
with {
  tmute = checkbox("h:[3]DRUM/h:[5]mute/T%2t");
  row = par(i, STEPS, checkbox("h:[3]DRUM/v:[2]tracks/h:T%2t/%2i[device:steps:DRUM]"));
  vels = par(i, STEPS, hslider("h:[3]DRUM/v:[3]velocity/h:T%2t/%2i", 100, 1, 127, 1));
};
dkey(t) = nentry("h:[3]DRUM/h:[4]note/T%2t", 36 + t, 0, 127, 1);
// each key on channel 10: the loudest track that plays it now, 0 when none does
drums = par(t, TRACKS, track(t)) <: par(m, KEYS, (par(t, TRACKS, *(dkey(t) == m)) : ba.parallelMax(TRACKS))
        : hbargraph("v:drumnotes/n%m[midi:keyon %m 10][hidden:1]", 0, 1)) :> _;
dmarker = (int(floor(songpos + 0.01)) % int(max(1, dlen)) + 1) * play : hbargraph("h:[3]DRUM/v:[2]tracks/[0]step[device:steps:DRUM]", 0, STEPS);

process = attach(attach(attach(attach(attach(attach(0, notes(1)), notes(2)), drums), marker(1)), marker(2)), dmarker);
