// An effect with an output of its own: the LFO, shown by a bargraph.
declare name "Tremolo";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "A tremolo you can watch: a bargraph follows its LFO, and a menu picks the shape of the LFO.";
import("stdfaust.lib");

rate = hslider("h:lfo/rate[unit:Hz][scale:log]", 4, 0.1, 20, 0.01);
shape = nentry("h:lfo/shape[style:menu{'Sine':0;'Triangle':1;'Square':2}]", 0, 0, 2, 1);
depth = hslider("depth", 0.7, 0, 1, 0.01);

// the LFO, 0..1 — a page reads it through the bargraph
lfo = (os.osc(rate), os.lf_triangle(rate), os.lf_squarewave(rate)) : ba.selectn(3, shape) : *(0.5) : +(0.5) : hbargraph("h:lfo/level", 0, 1);
process = par(i, 2, *(1 - depth * lfo));
