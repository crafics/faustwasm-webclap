// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Sound.
#![allow(unused_imports)]

use crate::*;

pub(crate) unsafe fn pointers(ptrs: *mut [u32; MAX_CH], bufs: &[u32; MAX_CH], at: usize) {
    let mut c = 0;
    while c < MAX_CH {
        (*ptrs)[c] = bufs[c] + (SB * at) as u32;
        c += 1;
    }
}
/** One voice's `n` frames (in TEMP from `from`) added into the mix at `at` — their RMS over the channels (faustwasm's
 *  mixCheckVoice). */
pub(crate) unsafe fn mix_in(s: &mut Inst, n: usize, from: usize, at: usize) -> f64 {
    let ch = faust_out();
    let mut squares: S = 0.0;
    let mut c = 0;
    while c < ch {
        let src = (s.temp[c] + (SB * from) as u32) as *const S;
        let to = (s.mix[c] + (SB * at) as u32) as *mut S;
        let mut i = 0;
        while i < n {
            let x = *src.add(i);
            squares += x * x;
            *to.add(i) += x;
            i += 1;
        }
        c += 1;
    }
    libm::sqrt((squares / (n * ch) as S) as f64)
}
/** A steal's two fades, each this long: 10 ms — longer than a block, so a low note is not cut within a wave (a half
 *  block, faustwasm's, was 1.3 ms at a browser's 128 frames: a 55 Hz note's wave is 18 ms). */
pub(crate) unsafe fn fade_frames(s: &Inst) -> u32 {
    (libm::round(s.sample_rate * 0.010) as u32).max(1)
}
/** The gain at `t` of a fade `f` long: out from 1 to 0, or in from 0 to 1 — a raised cosine (no corner at either end). */
fn fade_gain(t: u32, f: u32, out: bool) -> S {
    let c = libm::cos(core::f64::consts::PI * t as f64 / f as f64);
    (if out { 0.5 * (1.0 + c) } else { 0.5 * (1.0 - c) }) as S
}
/** The voices taken over while they sounded, over the whole block before its slices. Unlike faustwasm (renderStolenVoices:
 *  the old note half a block, faded out linearly, then the new one in), the old note fades out over fade_frames with its
 *  gate down, then the new one starts and fades in over as long — each a raised cosine, from the top of the block after
 *  the note came, over as many blocks as it takes. A pending note let go before it started: the voice fades out and is free. */
pub(crate) unsafe fn render_stolen(s: &mut Inst, frames: usize) {
    let ch = faust_out();
    let f = fade_frames(s);
    let mut v = 0;
    while v < voices() {
        s.voices[v].stolen = false;
        if s.voices[v].stealing && s.voices[v].cur == FREE {
            s.voices[v].stealing = false;
        }
        if s.voices[v].stealing {
            s.voices[v].stolen = true;
            let dsp = s.voices[v].dsp;
            let mut at = 0usize;
            while at < frames {
                // its old note faded out: its new one starts here — or, let go before it started, the voice is silent
                // and free (decided at the start of a part, never at the end of one: a note taken over again as the
                // fade-out ended is the one that starts)
                if s.voices[v].stealing && s.voices[v].fade == f {
                    if s.voices[v].cur == LEGATO {
                        key_on(s, v, s.voices[v].next_key, s.voices[v].next_vel);
                    } else if s.voices[v].cur < 0 {
                        s.voices[v].stealing = false;
                        s.voices[v].cur = FREE;
                        let mut c = 0;
                        while c < ch {
                            ptr::write_bytes((s.temp[c] as *mut S).add(at), 0, frames - at);
                            c += 1;
                        }
                        break;
                    }
                }
                let fade = s.voices[v].fade;
                // this part: the rest of a fade, or (both done) the rest of the block
                let n = if !s.voices[v].stealing { frames - at } else if fade < f { ((f - fade) as usize).min(frames - at) } else { ((2 * f - fade) as usize).min(frames - at) };
                if s.voices[v].stealing && fade == 0 {
                    set_one(dsp, 44, 0.0);
                }
                pointers(ptr::addr_of_mut!(s.temp_ptrs), &s.temp, at);
                voice_compute(dsp, n as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.temp_ptrs) as u32);
                if s.voices[v].stealing {
                    let out = fade < f;
                    let mut i = 0;
                    while i < n {
                        let g = if out { fade_gain(fade + i as u32, f, true) } else { fade_gain(fade - f + i as u32, f, false) };
                        let mut c = 0;
                        while c < ch {
                            *(s.temp[c] as *mut S).add(at + i) *= g;
                            c += 1;
                        }
                        i += 1;
                    }
                    s.voices[v].fade = fade + n as u32;
                    if s.voices[v].fade == 2 * f {
                        s.voices[v].stealing = false;
                    }
                }
                at += n;
            }
            s.voices[v].level = mix_in(s, frames, 0, 0);
        }
        v += 1;
    }
}
/** The voices' `n` frames at `at` (the stolen ones are done) — each its level, the most of the block kept. */
pub(crate) unsafe fn voices_into_mix(s: &mut Inst, n: usize, at: usize) {
    if n == 0 {
        return;
    }
    let mut v = 0;
    while v < voices() {
        if s.voices[v].cur != FREE && !s.voices[v].stolen {
            pointers(ptr::addr_of_mut!(s.temp_ptrs), &s.temp, 0);
            voice_compute(s.voices[v].dsp, n as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.temp_ptrs) as u32);
            let level = mix_in(s, n, 0, at);
            if level > s.voices[v].level {
                s.voices[v].level = level;
            }
        }
        v += 1;
    }
}
/** An effect's `n` frames at `at`: the patch from the host's input into the mix. */
pub(crate) unsafe fn effect_into_mix(s: &mut Inst, n: usize, at: usize) {
    if n == 0 {
        return;
    }
    pointers(ptr::addr_of_mut!(s.in_ptrs), &s.in_, at);
    pointers(ptr::addr_of_mut!(s.mix_ptrs), &s.mix, at);
    voice_compute(s.voices[0].dsp, n as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.mix_ptrs) as u32);
}
pub(crate) unsafe fn slice(s: &mut Inst, n: usize, at: usize) {
    if n == 0 {
        return;
    }
    if instrument() {
        voices_into_mix(s, n, at)
    } else {
        effect_into_mix(s, n, at)
    }
}
