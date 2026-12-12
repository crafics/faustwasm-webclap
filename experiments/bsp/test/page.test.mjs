// Tristep's page on the local site, in a Chrome window you can watch: every scenario a hand plays on it, Lino Drum
// after it, what it sounds measured at the page's output. Each scenario's name is shown at the window's top.
// Needs the local stack (website on :5180, hub, player) with the version of tristep.dsp pushed and published there.
// Run:  node --test --test-concurrency=1 experiments/bsp/test/page.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/Mani Weber/Projects/faustwave/faustwave-platform/packages/website/package.json');
const { chromium } = require('playwright');
const URL_ = 'http://localhost:5180/plugins/tristep';
const VERSION = /declare version "([^"]+)"/.exec(readFileSync(new URL('../tristep.dsp', import.meta.url), 'utf8'))[1];
const T = { timeout: 60000 };

let browser, page, frame, errors;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: false, slowMo: 120, args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1500,1250'] });
});
after(async () => { await browser?.close(); });

/** The page anew — a fresh plugin, Lino Drum after it — the scenario's name shown at the top. */
async function open(name) {
  // (the scenario before stays a moment, to be seen)
  if (page) { await page.waitForTimeout(1500); await page.close(); }
  page = await browser.newPage({ viewport: { width: 1480, height: 1150 } });
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // the page's sound, heard where it leaves for the speakers
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      if (dest instanceof AudioDestinationNode && !window.ear) { const ear = new AnalyserNode(this.context, { fftSize: 2048 }); connect.call(this, ear); window.ear = ear; }
      return connect.call(this, dest, ...rest);
    };
  });
  await page.goto(URL_);
  await page.evaluate((name) => {
    const b = document.createElement('div');
    b.textContent = '▶ ' + name;
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;padding:10px 18px;background:#111;color:#7CFC9A;font:600 18px system-ui';
    document.body.append(b);
  }, name);
  await page.getByRole('button', { name: 'Play the plugin' }).click();
  await page.getByTestId('demo').first().waitFor({ timeout: 30000 });
  frame = page.frames().find((f) => f.url().includes('/_wclap/'));
  await frame.locator('.step').first().waitFor();
  await page.locator('iframe').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
}
const loudness = (ms) => page.evaluate(async (ms) => {
  const t = new Float32Array(2048); let peak = 0;
  for (const end = performance.now() + ms; performance.now() < end; await new Promise((r) => setTimeout(r, 40))) {
    window.ear?.getFloatTimeDomainData(t); for (const v of t) peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}, ms);
const strip = (k) => frame.locator('.track .name').nth(k).click();
const step = (i) => frame.locator('.step').nth(i);
const knobText = (i) => frame.locator('#knobs .knob .v').nth(i).innerText();
const transport = () => page.getByRole('button', { name: /^(Play|Stop)$/ });
const noErrors = () => assert.deepEqual(errors, []);

test('the page loads the version built, Lino Drum after it', T, async () => {
  await open('the page loads the version built, Lino Drum after it');
  // (the site keeps a plugin's page a few seconds: a version published just now may show after a reload)
  for (let i = 0; i < 5 && !(await page.locator('main').innerText()).includes(`v${VERSION}`); i++) {
    await page.waitForTimeout(3000);
    await open('the page loads the version built, Lino Drum after it');
  }
  assert.match(await page.locator('main').innerText(), new RegExp(`v${VERSION.replace(/\./g, '\\.')}`), `the site shows ${VERSION} — push and publish it locally`);
  assert.match(await page.getByTestId('chain').innerText(), /Lino Drum/);
  assert.equal(await frame.locator('#knobs .knob').count(), 16);
  assert.equal(await frame.locator('.step').count(), 16);
  assert.equal(await frame.locator('.pad').count(), 16);
  noErrors();
});

test('a strip clicked is the one shown: SEQ2, DRUM, SEQ1', T, async () => {
  await open('a strip clicked is the one shown: SEQ2, DRUM, SEQ1');
  for (const k of [1, 2, 0]) {
    await strip(k);
    assert.equal(await frame.locator('.track.sel .name').innerText(), ['SEQUENCER 1', 'SEQUENCER 2', 'DRUM'][k]);
  }
  noErrors();
});

test('a step clicked turns on, clicked again off — each strip its own steps', T, async () => {
  await open('a step clicked turns on, clicked again off — each strip its own steps');
  await step(4).click();
  assert.match(await step(4).getAttribute('class'), /\bon\b/);
  await strip(2);
  assert.doesNotMatch(await step(4).getAttribute('class'), /\bon\b/, 'DRUM has its own steps');
  await strip(0);
  await step(4).click();
  assert.doesNotMatch(await step(4).getAttribute('class'), /\bon\b/);
  noErrors();
});

test('an empty pattern is silent; a kick step sounds through Lino Drum; Stop silences', T, async () => {
  await open('an empty pattern is silent; a kick step sounds through Lino Drum; Stop silences');
  await transport().click();
  assert.ok((await loudness(1500)) < 0.001, 'silent with nothing on');
  await strip(2);
  await step(0).click(); await step(8).click();
  assert.ok((await loudness(2500)) > 0.05, 'the kick sounds');
  await transport().click();
  await page.waitForTimeout(1200);
  assert.ok((await loudness(1000)) < 0.001, 'silent after Stop');
  noErrors();
});

test('the running step moves with the transport, and stands when it stops', T, async () => {
  await open('the running step moves with the transport, and stands when it stops');
  await transport().click();
  const seen = new Set();
  for (let i = 0; i < 12; i++) { seen.add(await frame.locator('.step').evaluateAll((s) => s.findIndex((e) => e.classList.contains('now')))); await page.waitForTimeout(150); }
  assert.ok(seen.size >= 5, `the steps it ran over: ${[...seen]}`);
  await transport().click();
  await page.waitForTimeout(500);
  assert.equal(await frame.locator('.step.now').count(), 0);
  noErrors();
});

test("LST STEP, then a step: the strip's length; the steps past it dim", T, async () => {
  await open("LST STEP, then a step: the strip's length; the steps past it dim");
  await strip(2);
  await frame.locator('#last').click();
  assert.match(await frame.locator('#last').getAttribute('class'), /\bon\b/);
  await step(11).click();
  assert.equal(await frame.locator('.step.off').count(), 4);
  assert.equal(await frame.locator('.step.on').count(), 0, 'LST STEP sets no step on');
  assert.doesNotMatch(await frame.locator('#last').getAttribute('class') ?? '', /\bon\b/);
  await step(11).click();
  assert.equal(await frame.locator('.step.on').count(), 1, 'after it a step is on/off again');
  noErrors();
});

test("PATTERN: ‹ › choose the strip's pattern — each its own steps; the next plays at the end of the one playing", T, async () => {
  await open("PATTERN: ‹ › choose the strip's pattern — each its own steps; the next plays at the end of the one playing");
  const seq = frame.locator('.track').nth(0);
  const lcd = () => seq.locator('.lcd b').innerText().then((x) => x.trim());
  assert.equal(await lcd(), '1');
  await step(0).click();
  await seq.locator('[data-d="1"]').click();
  assert.equal(await lcd(), '2');
  assert.equal(await frame.locator('.step.on').count(), 0, 'pattern 2: its own steps');
  await step(4).click(); await step(5).click();
  await seq.locator('[data-d="-1"]').click();
  assert.equal(await lcd(), '1');
  assert.deepEqual(await frame.locator('.step.on').allInnerTexts(), ['1']);
  // playing: pattern 2 asked for blinks until pattern 1 has played to its end
  await transport().click();
  await page.waitForTimeout(400);
  await seq.locator('[data-d="1"]').click();
  assert.match(await seq.locator('.lcd').getAttribute('class'), /\bpending\b/);
  // (a bar at 122 bpm: under 2 s)
  let waited = 0;
  while (/\bpending\b/.test(await seq.locator('.lcd').getAttribute('class')) && waited < 4000) { await page.waitForTimeout(100); waited += 100; }
  assert.ok(waited > 0 && waited < 4000, `pattern 2 played after ${waited} ms`);
  assert.deepEqual(await frame.locator('.step.on').allInnerTexts(), ['5', '6']);
  await transport().click();
  noErrors();
});

test('a knob dragged up and down changes its step\'s value (SEQ1 VELO)', T, async () => {
  await open('a knob dragged up and down changes its step\'s value (SEQ1 VELO)');
  await frame.locator('.track').nth(0).locator('[data-m="velocity"]').click();
  assert.equal(await knobText(0), '100');
  const box = await frame.locator('#knobs .knob svg').first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 60, { steps: 8 }); await page.mouse.up();
  const down = Number(await knobText(0));
  assert.ok(down < 70, `dragged down: ${down}`);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 30, { steps: 8 }); await page.mouse.up();
  assert.ok(Number(await knobText(0)) > down, 'dragged up: higher');
  noErrors();
});

test('a pad sets the selected step\'s note; the root moves every step', T, async () => {
  await open('a pad sets the selected step\'s note; the root moves every step');
  await step(2).click(); // selected (and on)
  assert.match(await step(2).getAttribute('class'), /\bsel\b/);
  await frame.locator('.pad').nth(12).click(); // G
  assert.equal(await knobText(2), 'G3');
  await frame.locator('.pad').nth(1).click(); // D#
  assert.equal(await knobText(2), 'D#3');
  await frame.locator('#root-up').click();
  assert.equal(await frame.locator('#root').innerText(), 'C#3');
  assert.equal(await knobText(2), 'E3', 'the step follows the root');
  assert.equal(await knobText(0), 'C#3');
  noErrors();
});

test('DRUM: a pad picks the track the steps show', T, async () => {
  await open('DRUM: a pad picks the track the steps show');
  await strip(2);
  await step(0).click(); await step(4).click();      // BD
  await frame.locator('.pad').nth(2).click();         // SD
  assert.match(await frame.locator('.pad').nth(2).getAttribute('class'), /\bsel\b/);
  assert.equal(await frame.locator('.step.on').count(), 0, 'SD\'s row is empty');
  await step(12).click();
  await frame.locator('.pad').nth(0).click();         // back to BD
  assert.deepEqual(await frame.locator('.step').evaluateAll((s) => s.flatMap((e, i) => (e.classList.contains('on') ? [i] : []))), [0, 4]);
  noErrors();
});

test('DRUM NOTE: a knob sets a track\'s key, its pad\'s name follows', T, async () => {
  await open('DRUM NOTE: a knob sets a track\'s key, its pad\'s name follows');
  await strip(2);
  await frame.locator('.track').nth(2).locator('[data-m="note"]').click();
  assert.equal(await knobText(0), 'C2');
  assert.equal(await frame.locator('.pad .lbl').nth(0).innerText(), 'BD');
  const box = await frame.locator('#knobs .knob svg').first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 4, { steps: 2 }); await page.mouse.up();
  const key = await knobText(0);
  assert.notEqual(key, 'C2', 'the key moved');
  assert.notEqual(await frame.locator('.pad .lbl').nth(0).innerText(), 'BD');
  await frame.locator('#knobs .knob').first().dblclick();
  assert.equal(await knobText(0), 'C2', 'a double click: back to its first key');
  noErrors();
});

test('the House demo plays its beat, shown on the steps, and stops', T, async () => {
  await open('the House demo plays its beat, shown on the steps, and stops');
  await page.getByTestId('demo').first().click();
  await strip(2);
  await page.waitForTimeout(800);
  assert.deepEqual(await frame.locator('.step').evaluateAll((s) => s.flatMap((e, i) => (e.classList.contains('on') ? [i] : []))), [0, 4, 8, 12], 'the kick\'s row');
  assert.ok((await loudness(3000)) > 0.05, 'it sounds');
  let lit = 0;
  for (let i = 0; i < 20 && !lit; i++) { lit = await frame.locator('.pad.hit').count(); await page.waitForTimeout(50); }
  assert.ok(lit > 0, 'a pad lights with its track\'s hit');
  await page.getByTestId('demo').first().click();
  await page.waitForTimeout(1200);
  assert.ok((await loudness(1000)) < 0.001, 'silent after it');
  noErrors();
});

/** A knob of the page dragged by `dy` pixels (up: negative). */
async function drag(knob, dy) {
  const box = await knob.locator('svg').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + dy, { steps: 8 }); await page.mouse.up();
}

test('MUTE: a muted strip lights its MUTE and is silent; unmuted it sounds again', T, async () => {
  await open('MUTE: a muted strip lights its MUTE and is silent; unmuted it sounds again');
  await strip(2);
  await step(0).click(); await step(8).click();
  await transport().click();
  assert.ok((await loudness(2000)) > 0.05, 'the kick sounds');
  const drum = frame.locator('.track').nth(2);
  await drum.locator('.mute').click();
  assert.match(await drum.getAttribute('class'), /\bmuted\b/);
  // MUTE on another strip mutes it, and leaves the strip shown
  await frame.locator('.track').nth(1).locator('.mute').click();
  assert.equal(await frame.locator('.track.sel .name').innerText(), 'DRUM');
  assert.match(await frame.locator('.track').nth(1).getAttribute('class'), /\bmuted\b/);
  await page.waitForTimeout(1000);
  assert.ok((await loudness(2000)) < 0.001, 'silent, muted');
  await drum.locator('.mute').click();
  assert.ok((await loudness(2500)) > 0.05, 'it sounds again');
  await transport().click();
  noErrors();
});

test("MUTE: a drum pad's M mutes its track alone", T, async () => {
  await open("MUTE: a drum pad's M mutes its track alone");
  await strip(2);
  await step(0).click(); await step(8).click();              // BD
  await frame.locator('.pad').nth(0).locator('.m').click();  // BD muted
  assert.match(await frame.locator('.pad').nth(0).getAttribute('class'), /\bmuted\b/);
  assert.match(await frame.locator('.pad').nth(0).getAttribute('class'), /\bsel\b/, 'BD stays the track shown');
  await transport().click();
  assert.ok((await loudness(2000)) < 0.001, 'the muted kick is silent');
  await frame.locator('.pad').nth(3).click();                // CP
  await step(4).click(); await step(12).click();
  assert.ok((await loudness(2500)) > 0.05, 'the clap sounds');
  await transport().click();
  noErrors();
});

test('SWING, RANDOMNESS, PROBABILITY: three knobs at 50 %, 0 %, 100 %; dragged, a double click back', T, async () => {
  await open('SWING, RANDOMNESS, PROBABILITY: three knobs at 50 %, 0 %, 100 %; dragged, a double click back');
  const g = frame.locator('#globals .knob');
  assert.deepEqual(await frame.locator('#globals .knob .n').allInnerTexts(), ['SWING', 'RANDOMNESS', 'PROBABILITY']);
  assert.deepEqual(await frame.locator('#globals .knob .v').allInnerTexts(), ['50%', '0%', '100%']);
  await drag(g.nth(0), -60);
  assert.ok(parseInt(await g.nth(0).locator('.v').innerText()) > 55, 'swing up');
  await g.nth(0).dblclick();
  assert.equal(await g.nth(0).locator('.v').innerText(), '50%');
  noErrors();
});

test('PROBABILITY at 0 % silences a running beat, back at 100 % it plays', T, async () => {
  await open('PROBABILITY at 0 % silences a running beat, back at 100 % it plays');
  await page.getByTestId('demo').first().click();
  assert.ok((await loudness(2000)) > 0.05, 'the beat sounds');
  const prob = frame.locator('#globals .knob').nth(2);
  await drag(prob, 200);
  assert.equal(await prob.locator('.v').innerText(), '0%');
  await page.waitForTimeout(1000);
  assert.ok((await loudness(2000)) < 0.001, 'silent at 0 %');
  await prob.dblclick();
  assert.ok((await loudness(2500)) > 0.05, 'it plays again at 100 %');
  await page.getByTestId('demo').first().click();
  noErrors();
});

test('DRUM VELO: the knobs are the selected track\'s steps — each its own velocity', T, async () => {
  await open('DRUM VELO: the knobs are the selected track\'s steps — each its own velocity');
  await strip(2);
  assert.deepEqual(await frame.locator('#knobs .knob .n').allInnerTexts(), Array.from({ length: 16 }, (_, i) => String(i + 1)));
  const k5 = frame.locator('#knobs .knob').nth(4);
  await drag(k5, 80);
  const low = Number(await k5.locator('.v').innerText());
  assert.ok(low < 80, `step 5 of BD: ${low}`);
  assert.equal(await knobText(3), '100', 'step 4 keeps its own');
  await frame.locator('.pad').nth(2).click();      // SD: its own steps' velocities
  assert.equal(await knobText(4), '100');
  await frame.locator('.pad').nth(0).click();      // back to BD
  assert.equal(await knobText(4), String(low));
  noErrors();
});

const info = (k) => frame.locator('.track').nth(k).locator('.info').innerText();
// (by its label: a pad's text holds its hidden M too)
const shiftPad = (name) => frame.locator('.pad.shifted').filter({ has: frame.locator('.lbl', { hasText: new RegExp(`^${name}$`) }) });
/** What `look` gives in the plugin's page over `ms`, a change at a time — watched inside the page every 10 ms, one call
 *  from here: each call from here waits slowMo's 120 ms, as long as a step at 1/16, so watching from here misses steps. */
const watch = (look, ms) => frame.evaluate(([look, ms]) => new Promise((done) => {
  const seen = [], see = new Function(`return (${look})()`);
  const t = setInterval(() => { const v = see(); if (seen.at(-1) !== v) seen.push(v); }, 10);
  setTimeout(() => { clearInterval(t); done(seen); }, ms);
}), [look.toString(), ms]);
/** The running steps seen over `ms`, in order (a step once each time it comes). */
const runningSteps = async (ms) =>
  (await watch(() => [...document.querySelectorAll('.step')].findIndex((e) => e.classList.contains('now')), ms)).filter((i) => i >= 0)
    .filter((i, k, all) => k === 0 || all[k - 1] !== i);

test('SHIFT: the pads are the strip\'s rate, triplets and direction — shown on the strip', T, async () => {
  await open('SHIFT: the pads are the strip\'s rate, triplets and direction — shown on the strip');
  assert.equal(await info(0), '1/16 ▶');
  await frame.locator('#shift').click();
  assert.deepEqual((await frame.locator('.pad .lbl').allInnerTexts()).filter(Boolean),
    ['CHROMATIC', 'MAJOR', 'MINOR', 'DORIAN', 'MIXOLYDIAN', 'HARM MINOR', 'BLUES', 'RANDOM', 'FORWARD', 'REVERSE', 'ALTERNATE', 'TRIPLET', '1/4', '1/8', '1/16', '1/32']);
  await shiftPad('1/8').click();
  assert.equal(await info(0), '1/8 ▶');
  assert.match(await shiftPad('1/8').getAttribute('class'), /\bsel\b/);
  await shiftPad('TRIPLET').click();
  assert.equal(await info(0), '1/8T ▶');
  await shiftPad('REVERSE').click();
  assert.equal(await info(0), '1/8T ◀');
  // DRUM: its own (SHIFT off first — SHIFT and a strip's name is a chain)
  await frame.locator('#shift').click(); await strip(2); await frame.locator('#shift').click();
  assert.equal(await info(2), '1/16 ▶');
  await shiftPad('1/4').click();
  assert.equal(await info(2), '1/4 ▶');
  assert.equal(await info(0), '1/8T ◀', 'SEQ1 keeps its own');
  await frame.locator('#shift').click();            // SHIFT off: the drum pads again
  assert.equal(await frame.locator('.pad .lbl').nth(0).innerText(), 'BD');
  noErrors();
});

test('RATE on the page: at 1/4 the running step goes a quarter as fast as at 1/16', T, async () => {
  await open('RATE on the page: at 1/4 the running step goes a quarter as fast as at 1/16');
  await transport().click();
  const fast = await runningSteps(2000);
  await frame.locator('#shift').click();
  await shiftPad('1/4').click();
  await page.waitForTimeout(500);
  const slow = await runningSteps(2000);
  await transport().click();
  assert.ok(fast.length >= 12 && slow.length <= 5, `steps in 2 s — 1/16: ${fast.length}, 1/4: ${slow.length}`);
  noErrors();
});

test('REVERSE on the page: the running step goes backwards', T, async () => {
  await open('REVERSE on the page: the running step goes backwards');
  await frame.locator('#shift').click();
  await shiftPad('REVERSE').click();
  await transport().click();
  const seen = await runningSteps(2500);
  await transport().click();
  const back = seen.slice(1).filter((s, i) => s === (seen[i] + 15) % 16).length;
  assert.ok(back >= seen.length - 3, `steps seen: ${seen}`);
  noErrors();
});

test('SCALE: on SHIFT the upper pads; a step\'s note shown as the scale plays it', T, async () => {
  await open('SCALE: on SHIFT the upper pads; a step\'s note shown as the scale plays it');
  await step(2).click();                             // step 3, selected
  await frame.locator('.pad').nth(10).click();       // E
  assert.equal(await knobText(2), 'E3');
  await frame.locator('#shift').click();
  await shiftPad('MINOR').click();
  assert.match(await shiftPad('MINOR').getAttribute('class'), /\bsel\b/);
  assert.equal(await info(0), '1/16 ▶ MIN');
  await frame.locator('#shift').click();
  assert.equal(await knobText(2), 'D#3', 'E is no note of C minor: D#');
  await frame.locator('#shift').click();
  await shiftPad('CHROMATIC').click();
  await frame.locator('#shift').click();
  assert.equal(await knobText(2), 'E3');
  noErrors();
});

test('OCT− and OCT+: the sequencer an octave down or up, shown at the root', T, async () => {
  await open('OCT− and OCT+: the sequencer an octave down or up, shown at the root');
  // (the upper row's last two pads, as on the hardware)
  const pad = (name) => frame.locator('.pad').nth(name === 'OCT−' ? 6 : 7);
  assert.equal(await pad('OCT+').innerText(), 'OCT+');
  await pad('OCT+').click();
  assert.equal(await frame.locator('#root').innerText(), 'C3 +1');
  assert.equal(await knobText(0), 'C4');
  await pad('OCT−').click(); await pad('OCT−').click();
  assert.equal(await frame.locator('#root').innerText(), 'C3 -1');
  assert.equal(await knobText(0), 'C2');
  await strip(1);
  assert.equal(await frame.locator('#root').innerText(), 'C3', 'SEQ2 keeps its own');
  noErrors();
});

test('SCALE pads stand empty for DRUM', T, async () => {
  await open('SCALE pads stand empty for DRUM');
  await strip(2);
  await frame.locator('#shift').click();
  assert.equal(await frame.locator('.pad.shifted.empty').count(), 7);
  noErrors();
});

test("PATTERN on the pads: the strip's name again, then a pad — the pattern asked for framed, the one playing lit", T, async () => {
  await open("PATTERN on the pads: the strip's name again, then a pad — the pattern asked for framed, the one playing lit");
  const seq = frame.locator('.track').nth(0);
  const lcd = () => seq.locator('.lcd b').innerText().then((x) => x.trim());
  await strip(0);                                    // shown already: its pads are its patterns
  assert.deepEqual(await frame.locator('.pad .lbl').allInnerTexts(), Array.from({ length: 16 }, (_, i) => String(i + 1)));
  assert.match(await frame.locator('.pad').nth(0).getAttribute('class'), /\bsel\b/);
  await frame.locator('.pad').nth(8).click();        // pattern 9, at once while stopped
  assert.equal(await lcd(), '9');
  assert.equal(await frame.locator('.pad .lbl').nth(8).innerText(), 'C', 'the pads are keys again');
  await step(3).click();
  // playing: pattern 1 asked for — its pad blinks until pattern 9 has played to its end, then lit
  await transport().click();
  await page.waitForTimeout(300);
  await strip(0);
  assert.match(await frame.locator('.pad').nth(8).getAttribute('class'), /\bhit\b/, 'pattern 9 plays');
  await frame.locator('.pad').nth(0).click();
  await strip(0);
  assert.match(await frame.locator('.pad').nth(0).getAttribute('class'), /\bpending\b/);
  let waited = 0;
  while (/\bpending\b/.test(await frame.locator('.pad').nth(0).getAttribute('class')) && waited < 4000) { await page.waitForTimeout(100); waited += 100; }
  assert.ok(waited < 4000, `pattern 1 played after ${waited} ms`);
  assert.match(await frame.locator('.pad').nth(0).getAttribute('class'), /\bhit\b/);
  await transport().click();
  // another strip's name: that strip, its pads as before
  await strip(2);
  assert.equal(await frame.locator('.pad.pattern').count(), 0);
  noErrors();
});

test('LOOPER: the strip at 1/8 — the strip shown loops two steps; clicked again it lets go', T, async () => {
  await open('LOOPER: the strip at 1/8 — the strip shown loops two steps; clicked again it lets go');
  const zone = (name) => frame.locator('#roller button', { hasText: new RegExp(`^${name}$`) });
  await frame.locator('#shift').click(); await step(8).click();      // SHIFT + Step 9: the Looper
  await transport().click();
  await page.waitForTimeout(600);
  await zone('1/8').click();
  assert.match(await zone('1/8').getAttribute('class'), /\bon\b/);
  const looped = await runningSteps(2500);
  assert.ok(new Set(looped.slice(1)).size <= 2 && looped.length >= 6, `steps seen looping: ${looped}`);
  await zone('1/8').click();
  assert.doesNotMatch(await zone('1/8').getAttribute('class') ?? '', /\bon\b/);
  const free = await runningSteps(2000);
  assert.ok(new Set(free).size >= 8, `steps seen let go: ${free}`);
  await transport().click();
  noErrors();
});

test('ROLLER: on DRUM with the strip at 1/16, a pad held rolls its track — let go, it stops', T, async () => {
  await open('ROLLER: on DRUM with the strip at 1/16, a pad held rolls its track — let go, it stops');
  const zone = (name) => frame.locator('#roller button', { hasText: new RegExp(`^${name}$`) });
  await strip(2);
  await transport().click();
  await page.waitForTimeout(600);
  await zone('1/16').click();
  const pad = frame.locator('.pad').nth(2);           // SD — no steps of its own
  // (the times SD lights: its pad's hit turning on)
  const lit = async (ms) => (await watch(() => document.querySelectorAll('.pad')[2].classList.contains('hit'), ms)).filter(Boolean).length;
  const box = await pad.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const rolled = await lit(2000);
  await page.mouse.up();
  assert.ok(rolled >= 6, `SD lit ${rolled} times in 2 s held`);
  await page.waitForTimeout(300);
  assert.equal(await lit(1500), 0, 'let go: SD silent');
  await zone('1/16').click();
  await transport().click();
  noErrors();
});

test('the page fits its window: nothing cut off, nothing stretched', T, async () => {
  await open('the page fits its window: nothing cut off, nothing stretched');
  const fit = await frame.locator('body').evaluate(() => {
    const out = [...document.querySelectorAll('.left > *, .pad, .knob, .step, .track')]
      .filter((e) => e.getBoundingClientRect().bottom > innerHeight + 0.5).map((e) => e.className || e.tagName);
    return { out, scroll: document.documentElement.scrollHeight, height: innerHeight };
  });
  assert.deepEqual(fit.out, [], 'below the window');
  assert.ok(fit.scroll <= fit.height, `the page ${fit.scroll} px high in ${fit.height}`);
  noErrors();
});

const onSteps = () => frame.locator('.step.on').allInnerTexts();
const seqVelo = () => frame.locator('.track').nth(0).locator('[data-m="velocity"]').click();
const knob = (i) => frame.locator('#knobs .knob').nth(i);

test('SHIFT + Step 1 clears the whole pattern; SHIFT + Step 2 its steps alone', T, async () => {
  await open('SHIFT + Step 1 clears the whole pattern; SHIFT + Step 2 its steps alone');
  await step(2).click(); await step(6).click();
  await seqVelo(); await drag(knob(2), 60);
  const low = await knobText(2);
  assert.ok(Number(low) < 100);
  await frame.locator('#shift').click(); await step(1).click();          // SHIFT + Step 2
  assert.deepEqual(await onSteps(), [], 'the steps off');
  assert.equal(await knobText(2), low, 'their values kept');
  assert.doesNotMatch(await frame.locator('#shift').getAttribute('class') ?? '', /\bon\b/);
  await step(2).click();
  await frame.locator('#shift').click(); await step(0).click();          // SHIFT + Step 1
  assert.deepEqual(await onSteps(), []);
  assert.equal(await knobText(2), '100', 'the values as they began');
  noErrors();
});

test('SAVE + Step: the shown pattern saved on that pattern — the one shown stays', T, async () => {
  await open('SAVE + Step: the shown pattern saved on that pattern — the one shown stays');
  const seq = frame.locator('.track').nth(0);
  await step(0).click(); await step(9).click();
  await seqVelo(); await drag(knob(9), 60);
  const low = await knobText(9);
  await frame.locator('#save').click();
  assert.match(await frame.locator('#save').getAttribute('class'), /\bon\b/);
  await step(4).click();                                                 // saved on pattern 5
  assert.equal((await seq.locator('.lcd b').innerText()).trim(), '1');
  assert.deepEqual(await onSteps(), ['1', '10'], 'SAVE sets no step');
  for (let i = 0; i < 4; i++) await seq.locator('[data-d="1"]').click();
  assert.equal((await seq.locator('.lcd b').innerText()).trim(), '5');
  assert.deepEqual(await onSteps(), ['1', '10']);
  assert.equal(await knobText(9), low);
  await seq.locator('[data-d="1"]').click();
  assert.deepEqual(await onSteps(), [], 'pattern 6 untouched');
  noErrors();
});

test('SHIFT + Knob 1 offsets the value of all active steps, SHIFT + Knob 2 sets it — the rest keep theirs', T, async () => {
  await open('SHIFT + Knob 1 offsets the value of all active steps, SHIFT + Knob 2 sets it — the rest keep theirs');
  await seqVelo();
  await step(3).click(); await step(7).click();
  await drag(knob(7), 30);                                              // step 8 lower than step 4
  const a0 = Number(await knobText(3)), b0 = Number(await knobText(7));
  assert.ok(b0 < a0);
  await frame.locator('#shift').click(); await drag(knob(0), 20);        // SHIFT + Knob 1: both down by as much
  const a1 = Number(await knobText(3)), b1 = Number(await knobText(7));
  assert.ok(a1 < a0 && a0 - a1 === b0 - b1, `offset: ${a0}→${a1}, ${b0}→${b1}`);
  assert.equal(await knobText(0), '100', 'knob 1\'s own step (off) kept');
  assert.equal(await knobText(5), '100', 'an inactive step kept');
  await drag(knob(1), -20);                                             // SHIFT + Knob 2: both one value
  assert.equal(await knobText(3), await knobText(7));
  assert.equal(await knobText(5), '100');
  await frame.locator('#shift').click();
  noErrors();
});

test('SHIFT + Step 9 switches the strip between Roller and Looper; the Roller repeats the step it was on', T, async () => {
  await open('SHIFT + Step 9 switches the strip between Roller and Looper; the Roller repeats the step it was on');
  const lit = () => frame.locator('.roller small span.on').innerText();
  assert.equal(await lit(), 'ROLLER');
  await frame.locator('#shift').click(); await step(8).click();
  assert.equal(await lit(), 'LOOPER');
  assert.deepEqual(await onSteps(), [], 'SHIFT + Step 9 sets no step');
  await frame.locator('#shift').click(); await step(8).click();
  assert.equal(await lit(), 'ROLLER');
  await transport().click();
  await page.waitForTimeout(600);
  await frame.locator('#roller button', { hasText: /^1\/16$/ }).click();
  const held = await runningSteps(2000);
  assert.ok(held.length === 1, `steps seen rolling: ${held}`);
  await frame.locator('#roller button', { hasText: /^1\/16$/ }).click();
  await transport().click();
  noErrors();
});

test("CHAIN: SHIFT, the strip's name, then steps — its patterns one after the other; a pattern chosen ends it", T, async () => {
  await open("CHAIN: SHIFT, the strip's name, then steps — its patterns one after the other; a pattern chosen ends it");
  const seq = frame.locator('.track').nth(0);
  const lcd = () => seq.locator('.lcd b').innerText().then((x) => x.trim());
  await frame.locator('#last').click(); await step(3).click();          // four steps: a pattern each half second
  await frame.locator('#shift').click(); await strip(0);
  assert.match(await seq.locator('.name').getAttribute('class'), /\bon\b/);
  for (const i of [0, 0, 2, 1]) await step(i).click();
  assert.equal(await seq.locator('.lcd .chain').innerText(), '⛓ 1 1 3 2');
  assert.deepEqual(await onSteps(), ['1', '2', '3'], 'the steps: the chain\'s patterns');
  await strip(0);                                                       // the name again: done
  assert.doesNotMatch(await seq.locator('.name').getAttribute('class') ?? '', /\bon\b/);
  assert.equal(await seq.locator('.lcd .chain').innerText(), '⛓ 1 1 3 2');
  await transport().click();
  const seen = [];
  for (const end = Date.now() + 4500; Date.now() < end; await page.waitForTimeout(50)) {
    const n = await lcd(); if (seen.at(-1) !== n) seen.push(n);
  }
  await transport().click();
  assert.match(seen.join(','), /1,3,2,1/, `patterns seen: ${seen}`);
  await seq.locator('[data-d="1"]').click();
  assert.equal(await seq.locator('.lcd .chain').innerText(), '', 'a pattern chosen: no chain');
  assert.equal(await info(0), '1/16 ▶');
  noErrors();
});

test('TIE: pressed on one step, let go on a later one — the steps after it tied on; a tied step clicked is untied', T, async () => {
  await open('TIE: pressed on one step, let go on a later one — the steps after it tied on; a tied step clicked is untied');
  const tied = () => frame.locator('.step.tied').allInnerTexts();
  const a = await step(0).boundingBox(), b = await step(3).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); await page.mouse.up();
  assert.deepEqual(await onSteps(), ['1'], 'the first step on');
  assert.deepEqual(await tied(), ['2', '3', '4']);
  await step(2).click();
  assert.deepEqual(await tied(), ['2', '4'], 'step 3 untied');
  assert.deepEqual(await onSteps(), ['1'], 'and not turned on');
  await frame.locator('#shift').click(); await step(1).click();          // SHIFT + Step 2: the steps — ties too — off
  assert.deepEqual(await tied(), []);
  noErrors();
});

test('SHIFT + Step 14: waiting to load off — a pattern chosen plays at once; SHIFT shows it on step 14', T, async () => {
  await open('SHIFT + Step 14: waiting to load off — a pattern chosen plays at once; SHIFT shows it on step 14');
  const seq = frame.locator('.track').nth(0);
  await frame.locator('#shift').click();
  assert.deepEqual(await onSteps(), ['14'], 'SHIFT: waiting to load is on');
  await step(13).click();                                                // off (SHIFT lets go)
  await frame.locator('#shift').click();
  assert.deepEqual(await onSteps(), [], 'SHIFT: and off now');
  await frame.locator('#shift').click();
  await transport().click();
  await page.waitForTimeout(400);
  await seq.locator('[data-d="1"]').click();                             // pattern 2, a bar before pattern 1 ends
  await strip(0);                                                        // the pads: the pattern playing lit
  await page.waitForTimeout(250);
  assert.match(await frame.locator('.pad').nth(1).getAttribute('class'), /\bhit\b/, 'pattern 2 plays at once');
  await strip(0);
  await transport().click();
  noErrors();
});

test('POLYRHYTHM: SHIFT + Step 16 on DRUM — LST STEP sets the selected track\'s length; its steps run their own loop', T, async () => {
  await open('POLYRHYTHM: SHIFT + Step 16 on DRUM — LST STEP sets the selected track\'s length; its steps run their own loop');
  await strip(2);
  await frame.locator('#shift').click(); await step(15).click();          // polyrhythm on
  await frame.locator('#shift').click();
  assert.deepEqual(await onSteps(), ['14', '16'], 'SHIFT: polyrhythm on (and waiting to load, as it begins)');
  await frame.locator('#shift').click();
  await frame.locator('.pad').nth(0).click();                              // track 1 …
  await frame.locator('#last').click(); await step(2).click();             // … three steps long
  assert.equal(await frame.locator('.step.off').count(), 13);
  await frame.locator('.pad').nth(1).click();
  assert.equal(await frame.locator('.step.off').count(), 0, 'track 2 keeps sixteen');
  await frame.locator('.pad').nth(0).click();
  await transport().click();
  await page.waitForTimeout(400);
  const seen = await runningSteps(2000);
  await transport().click();
  assert.ok(seen.length >= 6 && seen.every((s) => s < 3), `track 1's steps seen: ${seen}`);
  noErrors();
});

test('PROJECT + a step loads that project (Tristep\'s presets); the step of the one loaded lit', T, async () => {
  await open('PROJECT + a step loads that project (Tristep\'s presets); the step of the one loaded lit');
  await frame.locator('#project').click();
  assert.deepEqual(await onSteps(), ['1'], 'project 1 as Tristep begins');
  await step(2).click();                                                 // Techno
  // (the page's picture of it: a picture or two later)
  await frame.waitForFunction(() => document.querySelectorAll('.step.on').length > 0, null, { timeout: 5000 });
  assert.doesNotMatch(await frame.locator('#project').getAttribute('class') ?? '', /\bon\b/, 'PROJECT lets go');
  assert.deepEqual(await onSteps(), ['1', '2', '4', '5', '7', '9', '10', '12', '15'], 'SEQ1: Techno\'s line');
  await strip(2);
  assert.deepEqual(await onSteps(), ['1', '5', '9', '13'], 'DRUM: Techno\'s kick');
  await frame.locator('#project').click();
  assert.deepEqual(await onSteps(), ['3'], 'project 3 lit');
  await frame.locator('#project').click();
  noErrors();
});
