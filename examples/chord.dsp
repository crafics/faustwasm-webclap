// A chord from each key in Faust: the key held and the notes of its chord above it, played by the instrument after it.
// It sounds nothing. It hears keys as Faust does, a `[midi:key N]` control a key (its velocity while the key is held, 0
// when it is let go), and sends notes as Faust does, a `[midi:keyon N]` bargraph a key (its value the note's velocity,
// 0 its end): the adapter makes the patch a CLAP note effect.
declare name "Chord Mini";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "Each key held played as a chord: major, minor, sus4 or seventh.";
// (MIDI on, as Faust names it: its keys heard, its notes sent — MidiUI)
declare options "[midi:on]";
import("stdfaust.lib");

KEYS = 128;

chord = nentry("chord[style:menu{'major':0;'minor':1;'sus4':2;'seventh':3}]", 0, 0, 3, 1);
velocity = hslider("velocity", 0.8, 0.01, 1, 0.01);

// the note over the root: a major third, a minor one, a fourth; the seventh's a major third with a minor seventh too
middle = ba.selectn(4, chord, 4, 3, 5, 4);
seventh = chord == 3;

// the keys held: each key's control, 1 while it is down
held = par(k, KEYS, checkbox("v:keys/key %k[midi:key %k][hidden:1]") > 0);
// key j of the keys held, 0 below the lowest
at(j) = ba.selector(max(j, 0), KEYS) : *(j >= 0);
// key k sounds while it is held, or a key held lies under it by the chord's middle note, its fifth or its seventh
sounds(k) = si.bus(KEYS) <: (at(k), (at(k - 3) : *(middle == 3)), (at(k - 4) : *(middle == 4)), (at(k - 5) : *(middle == 5)),
  at(k - 7), (at(k - 10) : *(seventh))) :> >(0);

// each key's note: the velocity it began with while it sounds (held: Faust's MidiUI sends a key-on on every change of
// a note's value — the slider moved meanwhile would send another one, no key-off between), 0 (its end) otherwise
note(k) = sounds(k) <: _, (_, velocity : ba.latch) : * : hbargraph("v:notes/note %k[midi:keyon %k][hidden:1]", 0, 1);

// (no sound: the notes are all it makes — a Faust program has an output, a silent one here)
process = attach(0, held <: par(k, KEYS, note(k)) :> _);
