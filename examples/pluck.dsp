// An instrument: a plucked string (Karplus–Strong), eight voices.
declare name "Pluck";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "A plucked string after Karplus and Strong: a burst of noise in a tuned delay that slowly loses its highs.";
declare options "[nvoices:8]";
import("stdfaust.lib");

freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
damping = hslider("h:string/damping", 0.5, 0, 1, 0.01);
decay = hslider("h:string/decay[unit:s]", 3, 0.2, 10, 0.1);

// the pluck: a short burst of noise
pluck = no.noise * en.ar(0.001, 0.015, gate) * gain * 0.6;
// the string: a delay of one period; each round loses a little level and, by the damping, its highs
soften = _ <: *(1 - damping / 2), (mem : *(damping / 2)) :> _;
// (down to -60 dB in `decay` seconds while the key is held; a released key stops the string)
keep = pow(0.001, 1 / (freq * decay)) * (0.97 + 0.03 * gate);
string = + ~ (de.fdelay(8192, ma.SR / freq - 1) : soften : *(keep));

// (each string at 0.55: a chord stays under full scale)
process = pluck : string : *(0.55) <: _, _;
