// A wavetable synth: two oscillators morphing through eight wavetables made at start, a filter that turns from
// low-pass to high-pass, a mod envelope, an LFO for the wobble, two macros — and one effect over all voices.
declare name "Wavetable";
declare author "FaustWave";
declare version "0.2.0";
declare license "CC0-1.0";
declare description "Two wavetable oscillators, a morphing filter, an LFO and two macros.";
declare options "[nvoices:8]";
import("stdfaust.lib");

// ---- the wavetables: F frames of N samples, made once at start (additive, so each is band-limited to its harmonics)
N = 2048;
F = 8;
T = N * F;

// sample i of the table: frame f, phase p (0..1)
tableInit = wave(f, p)
with {
  i = ba.time;
  f = int(i / N);
  p = (i % N) / N;
  s(k) = sin(2 * ma.PI * k * p);
  c(k) = cos(2 * ma.PI * k * p);
  sine = s(1);
  tri = sum(k, 8, (-1) ^ k * s(2 * k + 1) / ((2 * k + 1) ^ 2)) * 0.81;
  saw = sum(k, 32, s(k + 1) / (k + 1)) * 0.55;
  square = sum(k, 16, s(2 * k + 1) / (2 * k + 1)) * 1.1;
  pulse = sum(k, 32, sin(ma.PI * (k + 1) * 0.12) / (k + 1) * c(k + 1)) * 0.45;
  // a vowel: harmonics around the 6th, as a formant
  formant = sum(k, 24, exp(0 - ((k + 1 - 6) ^ 2) / 6) * s(k + 1)) * 0.5;
  // growl: the even harmonics strong, the odd ones weak, falling slowly
  growl = sum(k, 24, (1 - 0.7 * ((k + 1) % 2)) * s(k + 1) / sqrt(k + 1)) * 0.3;
  // metal: a few far harmonics, unevenly weighted
  metal = (s(1) + 0.6 * s(3) + 0.5 * s(7) + 0.45 * s(11) + 0.35 * s(13) + 0.3 * s(19) + 0.25 * s(23)) * 0.4;
  wave(f, p) = ba.selectn(F, f, sine, tri, saw, square, pulse, formant, growl, metal);
};

// one frame's sample at phase ph (0..1), linear between samples, wrapping within the frame
frameAt(fr, ph) = rdtable(T, tableInit, i0) * (1 - a) + rdtable(T, tableInit, i1) * a
with {
  x = ph * N;
  j = int(x);
  a = x - j;
  i0 = fr * N + (j % N);
  i1 = fr * N + ((j + 1) % N);
};

// the oscillator: its position 0..F-1 morphs between two neighbouring frames
wtOsc(freq, pos) = frameAt(f0, ph) * (1 - m) + frameAt(f1, ph) * m
with {
  ph = os.phasor(1, freq);
  p = max(0, min(F - 1.001, pos));
  f0 = int(p);
  f1 = f0 + 1;
  m = p - f0;
};

// ---- what the notes play
freq = hslider("freq", 220, 20, 8000, 0.01);
gain = hslider("gain", 0.8, 0, 1, 0.01);
gate = button("gate");

// ---- the controls
smooth = si.smoo;

aPos = hslider("h:[1]sound/h:[1]osc A/[0]position[style:knob][device:col:1]", 2, 0, 7, 0.01) : smooth;
aPitch = hslider("h:[1]sound/h:[1]osc A/[1]pitch[unit:st][style:knob]", 0, -24, 24, 1);
aLevel = hslider("h:[1]sound/h:[1]osc A/[2]level[device:fader]", 0.8, 0, 1, 0.01) : smooth;

bPos = hslider("h:[1]sound/h:[2]osc B/[0]position[style:knob][device:col:1]", 5, 0, 7, 0.01) : smooth;
bPitch = hslider("h:[1]sound/h:[2]osc B/[1]pitch[unit:st][style:knob]", -12, -24, 24, 1);
bDetune = hslider("h:[1]sound/h:[2]osc B/[2]detune[unit:ct][style:knob]", 7, -50, 50, 0.1);
bLevel = hslider("h:[1]sound/h:[2]osc B/[3]level[device:fader]", 0.5, 0, 1, 0.01) : smooth;
noise = hslider("h:[1]sound/h:[2]osc B/[4]noise[device:fader]", 0, 0, 1, 0.01) : smooth;

cutoff = hslider("h:[1]sound/h:[3]filter/[0]cutoff[unit:Hz][scale:log][style:knob][device:col:2]", 1800, 40, 16000, 1) : smooth;
reso = hslider("h:[1]sound/h:[3]filter/[1]resonance[style:knob]", 0.3, 0, 0.95, 0.01) : smooth;
ftype = hslider("h:[1]sound/h:[3]filter/[2]type[style:knob]", 0, 0, 2, 0.01) : smooth;
drive = hslider("h:[1]sound/h:[3]filter/[3]drive[style:knob]", 0.2, 0, 1, 0.01) : smooth;

att = hslider("h:[3]mod/h:[1]amp env/[0]attack[unit:s][scale:log][style:knob]", 0.005, 0.001, 4, 0.001);
dec = hslider("h:[3]mod/h:[1]amp env/[1]decay[unit:s][scale:log][style:knob]", 0.3, 0.001, 4, 0.001);
sus = hslider("h:[3]mod/h:[1]amp env/[2]sustain[style:knob]", 0.7, 0, 1, 0.01);
rel = hslider("h:[3]mod/h:[1]amp env/[3]release[unit:s][scale:log][style:knob]", 0.4, 0.001, 8, 0.001);

mAtt = hslider("h:[3]mod/h:[2]mod env/[0]attack[unit:s][scale:log][style:knob]", 0.01, 0.001, 4, 0.001);
mDec = hslider("h:[3]mod/h:[2]mod env/[1]decay[unit:s][scale:log][style:knob]", 0.6, 0.001, 4, 0.001);
mToCut = hslider("h:[3]mod/h:[2]mod env/[2]cutoff amt[unit:oct][style:knob]", 2, -4, 6, 0.01);
mToPos = hslider("h:[3]mod/h:[2]mod env/[3]position amt[style:knob]", 0, -4, 4, 0.01);

lfoRate = hslider("h:[3]mod/h:[3]lfo/[0]rate[unit:Hz][scale:log][style:knob]", 4, 0.05, 20, 0.01);
lfoShape = nentry("h:[3]mod/h:[3]lfo/[1]shape[style:menu{'Sine':0;'Triangle':1;'Saw':2;'Square':3}]", 0, 0, 3, 1);
lfoToCut = hslider("h:[3]mod/h:[3]lfo/[2]cutoff amt[unit:oct][style:knob]", 0, 0, 4, 0.01) : smooth;
lfoToPos = hslider("h:[3]mod/h:[3]lfo/[3]position amt[style:knob]", 0, 0, 4, 0.01) : smooth;

// the macros: one hand moves several things
// ([device:big]: a large knob on FaustWave's device stage)
wobble = hslider("h:[2]play/h:[2]macros/[0]wobble[style:knob][device:big]", 0, 0, 1, 0.01) : smooth;
bright = hslider("h:[2]play/h:[2]macros/[1]bright[style:knob][device:big]", 0.5, 0, 1, 0.01) : smooth;

// ---- the voice
lfo = (os.osc(lfoRate), os.lf_triangle(lfoRate), os.lf_saw(lfoRate), os.lf_squarewave(lfoRate)) : ba.selectn(4, lfoShape);
modEnv = en.adsr(mAtt, mDec, 0, 0.2, gate);
ampEnv = en.adsr(att, dec, sus, rel, gate);

// the macros' reach: wobble adds LFO to the cutoff (3 octaves) and the positions (2 frames); bright opens the filter
// (±2 octaves around its setting) and moves the tables up
cutLfo = lfoToCut + wobble * 3;
posLfo = lfoToPos + wobble * 2;
brightOct = (bright - 0.5) * 4;

semis(st) = 2 ^ (st / 12);
oscA = wtOsc(freq * semis(aPitch), aPos + modEnv * mToPos + lfo * posLfo + (bright - 0.5) * 2) * aLevel;
oscB = wtOsc(freq * semis(bPitch + bDetune / 100), bPos + modEnv * mToPos + lfo * posLfo + (bright - 0.5) * 2) * bLevel;
noiseSrc = no.noise * noise * 0.5;

fc = min(18000, max(30, cutoff * 2 ^ (modEnv * mToCut + lfo * cutLfo + brightOct)));
q = 0.7 + reso * 12;
// low-pass → band-pass → high-pass as `type` goes 0 → 1 → 2
morphFilter(x) = lp * max(0, 1 - ftype) + bp * max(0, 1 - abs(ftype - 1)) + hp * max(0, ftype - 1)
with {
  lp = x : fi.svf.lp(fc, q);
  bp = x : fi.svf.bp(fc, q);
  hp = x : fi.svf.hp(fc, q);
};
shaped(x) = ma.tanh(x * (1 + drive * 6)) / (1 + drive * 2);

// ---- what a voice shows of itself, on one screen (bargraphs a host's page may draw — on FaustWave's device stage a
// monitor, [device:monitor]): `view` switches it — Faust's own switch, a [style:radio] parameter and ba.selectn —
// between one period of what it plays (wave), its envelope over the last second (env) and its LFO over the last
// quarter (lfo); 32 points each, newest on the right.
POINTS = 32;
view = hslider("h:[2]play/h:[1]scope/[0]view[style:radio{'wave':0;'env':1;'lfo':2}]", 0, 0, 2, 1);
// a period of x: caught from each rising zero crossing, spread over the last period's samples, scaled by its level so
// a quiet note fills it as a loud one; silence holds the last shape
period(x) = par(k, POINTS, point(k))
with {
  up = (x' <= 0) & (x > 0);
  c = (+(1) : *(1 - up)) ~ _;
  len = ba.sAndH(up, c' + 1);
  level = x : abs : an.amp_follower(0.2) : max(0.0001);
  shown = x / level * 0.45 + 0.5;
  point(k) = ba.sAndH(c == int(k * len / POINTS), shown);
};
// sig over time: a chain of sample-and-holds, each point taking the one before it as it stood, at each tick
history(every, sig) = par(j, POINTS, at(POINTS - 1 - j))
with {
  tick = (ba.time % every) == 0;
  at(0) = ba.sAndH(tick, sig);
  at(n) = ba.sAndH(tick, at(n - 1)');
};
screen(x) = (period(x), history(1500, ampEnv), history(375, lfo * 0.5 + 0.5)) : ro.interleave(POINTS, 3)
  : par(k, POINTS, ba.selectn(3, view) : hbargraph("h:[2]play/h:[1]scope/s%2k[device:monitor:scope]", 0, 1)) :> _;

// (a voice at about -18 dBFS: eight of them in a chord stay under full scale)
voice = (oscA + oscB + noiseSrc) * 0.5 : morphFilter : shaped : *(ampEnv * gain * 0.18);
process = attach(voice, screen(voice)) <: _, _;

// ---- the effect over all voices: saturation, a dimension chorus, a room (its group under the patch's name, as the voice's
// are: Faust names a lone top group by itself — its addresses stay the plugin's)
satAmt = hslider("v:Wavetable/h:[2]play/h:[3]fx/[0]saturate[style:knob][device:col:3]", 0.1, 0, 1, 0.01) : smooth;
dimAmt = hslider("v:Wavetable/h:[2]play/h:[3]fx/[1]dimension[style:knob]", 0.3, 0, 1, 0.01) : smooth;
roomAmt = hslider("v:Wavetable/h:[2]play/h:[3]fx/[2]room[style:knob]", 0.2, 0, 1, 0.01) : smooth;

sat(x) = x * (1 - satAmt) + ma.tanh(x * 3) / 3 * 2 * satAmt;
// two short delays swaying apart: width, as a dimension expander gives it
dimension(l, r) = l + dl * dimAmt, r + dr * dimAmt
with {
  sway(ph) = 0.0007 * ma.SR * (1 + 0.5 * os.oscp(0.4, ph));
  dl = (l + r) * 0.5 : de.fdelay(2048, 0.012 * ma.SR + sway(0));
  dr = (l + r) * 0.5 : de.fdelay(2048, 0.017 * ma.SR + sway(ma.PI));
};
// (one stereo reverb: the dry pair and the wet pair, mixed channel by channel)
room = _, _ <: (_, _), re.stereo_freeverb(0.82, 0.5, 0.4, 23) : ro.interleave(2, 2) : par(i, 2, mix)
with {
  mix(dry, wet) = dry * (1 - roomAmt) + wet * roomAmt;
};

// (a soft ceiling at the end: transparent at playing levels, it rounds off what would clip)
effect = par(i, 2, sat) : dimension : room : par(i, 2, ma.tanh);
