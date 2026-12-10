// An arpeggiator in Faust, in time with the host: the keys held, played one after the other upwards, a sixteenth each.
// It sounds nothing — it plays the instrument after it. It hears keys as Faust does, a `[midi:key N]` control a key
// (its velocity while the key is held, 0 when it is let go), and sends notes as Faust does, a `[midi:keyon N]` bargraph
// a key (its value the note's velocity, 0 its end): the adapter makes the patch a CLAP note effect.
declare name "Arp Mini";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "The keys held, played upwards in sixteenths, in time with the host.";
// (MIDI on, as Faust names it: its keys heard, its notes sent — MidiUI)
declare options "[midi:on]";
import("stdfaust.lib");

KEYS = 128;
// (more than any key: "none" in a search for the lowest)
NONE = 1000;

// what the host's transport plays: 1 while it runs, a toggle on each of the 24 ticks of a quarter note, and the song's
// place in sixteenths (the place of the last tick)
play = checkbox("h:sync/play[midi:start][midi:stop]");
clock = checkbox("h:sync/clock[midi:clock]");
songpos = hslider("h:sync/songpos[midi:songpos]", 0, 0, 1e9, 0.0001);

tick = (clock != clock') * play;
// a tick that stands on a sixteenth (six ticks each) is a step
onStep = tick * (abs(songpos - rint(songpos)) < 0.01);
// a note sounds the first half of its step
gate = play * (ma.frac(songpos + 0.01) < 0.5);

velocity = hslider("velocity", 0.8, 0.01, 1, 0.01);

// the keys held: each key's control, 1 while it is down
held = par(k, KEYS, checkbox("v:keys/key %k[midi:key %k][hidden:1]") > 0);
// the lowest key held above `c`, NONE when there is none
above(c) = held : par(k, KEYS, select2(_ & (k > c), NONE, k)) : ba.parallelMin(KEYS);
// the key the step plays: on each step the next held key above the last one, from the lowest again past the highest;
// -1 when none is held
playing = next ~ _
with {
  next(c) = select2(onStep, c, ba.if(above(c) < NONE, above(c), ba.if(above(-1) < NONE, above(-1), -1)));
};

// the velocity a note begins with, held while it sounds: Faust's MidiUI sends a key-on on every change of a note's
// value — the slider moved meanwhile would send another one, no key-off between
held_velocity = velocity : ba.latch(gate);
// each key's note: its velocity while its step's gate is open, 0 (its end) otherwise
note(k) = (playing == k) * gate * held_velocity : hbargraph("v:notes/note %k[midi:keyon %k][hidden:1]", 0, 1);

// (no sound: the notes are all it makes — a Faust program has an output, a silent one here)
process = attach(0, par(k, KEYS, note(k)) :> _);
