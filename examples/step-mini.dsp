// A step sequencer in Faust, in time with the host: two drums, sixteen steps. The host's transport plays Faust's MIDI
// sync controls; a step is where the song is (its position in sixteenths), so a loop or a jump lands on the right step.
declare name "Step Mini";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "Two drums on sixteen steps, in time with the host.";
import("stdfaust.lib");

STEPS = 16;

// what the host's transport plays: 1 while it runs, a toggle on each of the 24 ticks of a quarter note, and the song's
// place in sixteenths (the place of the last tick)
play = checkbox("h:sync/play[midi:start][midi:stop]");
clock = checkbox("h:sync/clock[midi:clock]");
songpos = hslider("h:sync/songpos[midi:songpos]", 0, 0, 1e9, 0.0001);

tick = (clock != clock') * play;
// a tick that stands on a sixteenth (six ticks each) is a step
onStep = tick * (abs(songpos - rint(songpos)) < 0.01);
// how many of the steps play: the pattern begins anew after them
length = hslider("h:[2]mix/[3]length[device:steps:pattern]", STEPS, 1, STEPS, 1);
// (the step the song is IN: rint would run half a step ahead of the sound)
step = int(floor(songpos + 0.01)) % int(length);

// a row of the pattern: its sixteen boxes, the one of the running step read on the step's sample
row(boxes) = boxes : ba.selectn(STEPS, step) : *(onStep);
bdRow = row(par(i, STEPS, checkbox("v:[1]pattern/h:[1]BD/%2i[device:steps:pattern]")));
chRow = row(par(i, STEPS, checkbox("v:[1]pattern/h:[2]CH/%2i[device:steps:pattern]")));

// a hit's envelope: 1 on its sample, then down by 60 dB in t60 seconds
hit(t60) = max ~ *(ba.tau2pole(t60 / 6.91));

bd = sin(2 * ma.PI * phase) * (bdRow : hit(0.3)) * level
with {
  // (the sine begins anew with each hit, its pitch falling from 180 Hz to 48 Hz)
  f = 48 + 132 * (bdRow : hit(0.06));
  phase = (+(f / ma.SR) : *(1 - bdRow) : ma.frac) ~ _;
  level = hslider("h:[2]mix/[1]BD", 0.8, 0, 1, 0.01);
};

ch = no.noise : fi.highpass(2, 7000) : *(chRow : hit(0.05)) : *(hslider("h:[2]mix/[2]CH", 0.5, 0, 1, 0.01));

// the running step for the page: 1..16, 0 while the transport stands
marker = (step + 1) * play : hbargraph("v:[1]pattern/[9]step[device:steps:pattern]", 0, STEPS);

// (a drum and a hat on one step add to more than full scale: bent softly under it)
process = attach(bd + ch : ma.tanh, marker) <: _, _;
