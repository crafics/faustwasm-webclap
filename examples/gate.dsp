// An effect in time with the host: Faust's MIDI sync controls, played by the host's transport.
declare name "Clock Gate";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "A rhythmic gate in time with the host. It counts the ticks of the MIDI clock in Faust, which the transport of the host plays.";
import("stdfaust.lib");

// what the host's transport plays: 1 while it runs, and a toggle on each of the 24 ticks of a quarter note
play = checkbox("h:sync/play[midi:start][midi:stop]");
clock = checkbox("h:sync/clock[midi:clock]");
division = nentry("h:gate/step[style:menu{'1/4':24;'1/8':12;'1/16':6}]", 12, 6, 24, 6);
length = hslider("h:gate/length", 0.5, 0.1, 1, 0.01);
depth = hslider("depth", 1, 0, 1, 0.01);

tick = clock != clock';
// the ticks since the transport began (back to none when it stands)
ticks = (+(tick) : *(play)) ~ _;
// where in its step the gate is, 0..1 — open for `length` of it
place = (int(max(0, ticks - 1)) % int(division)) / division;
open = (place < length) : hbargraph("h:gate/open", 0, 1);

// standing, the sound passes; running, it is cut to the rhythm
process = par(i, 2, *(1 - depth * play * (1 - open) : si.smooth(0.99)));
