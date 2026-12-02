// A small instrument: four voices, a filter, an echo.
declare name "Faust Keys";
declare author "faustwasm-webclap";
declare version "1.0.0";
declare license "MIT";
declare description "A small polyphonic synth: saw or square through a low-pass, with an echo over all voices.";
declare options "[nvoices:4]";
import("stdfaust.lib");

freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
bright = hslider("h:filter/bright[unit:Hz][scale:log]", 2400, 200, 9000, 1);
wave = nentry("h:osc/wave[style:menu{'Saw':0;'Square':1}]", 0, 0, 1, 1);

// (each voice at 0.4 of its gain: a chord with the echo stays under full scale)
process = (os.sawtooth(freq), os.square(freq) : select2(wave)) : fi.lowpass(2, bright) : *(en.adsr(0.005, 0.1, 0.6, 0.15, gate) * gain * 0.4) <: _, _;

// one effect over the voices' sum
time = hslider("h:echo/time[unit:s]", 0.3, 0.01, 1, 0.01);
echo = hslider("h:echo/amount", 0.3, 0, 0.9, 0.01);
effect = par(i, 2, _ <: _, de.fdelay(96000, ma.SR * time) * echo :> _);
