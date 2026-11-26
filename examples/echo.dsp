// An effect: a stereo echo whose repeats grow darker.
declare name "Tape Echo";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "A stereo echo. Each repeat passes a low-pass, so the tail darkens like tape.";
import("stdfaust.lib");

time = hslider("h:echo/time[unit:s]", 0.35, 0.02, 1.5, 0.01) : si.smoo;
feedback = hslider("h:echo/feedback", 0.45, 0, 0.95, 0.01);
tone = hslider("h:echo/tone[unit:Hz][scale:log]", 3000, 300, 12000, 1);
mix = hslider("mix", 0.4, 0, 1, 0.01);

// the delayed sound, fed back through the low-pass
repeats = (+ : de.fdelay(192000, ma.SR * time)) ~ (fi.lowpass(1, tone) : *(feedback));
process = par(i, 2, _ <: *(1 - mix), (repeats : *(mix)) :> _);
