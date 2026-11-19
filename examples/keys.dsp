// A small instrument: four voices, a filter, an echo.
declare options "[nvoices:4]";
import("stdfaust.lib");

freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
bright = hslider("bright[unit:Hz]", 2400, 200, 9000, 1);

process = os.sawtooth(freq) : fi.lowpass(2, bright) : *(en.adsr(0.005, 0.1, 0.6, 0.15, gate) * gain) <: _, _;

// one effect over the voices' sum
time = hslider("time[unit:s]", 0.3, 0.01, 1, 0.01);
echo = hslider("echo", 0.3, 0, 0.9, 0.01);
effect = par(i, 2, _ <: _, de.fdelay(96000, ma.SR * time) * echo :> _);
