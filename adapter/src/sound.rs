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
/** The stolen voices, over the whole block before its slices: the old note with the gate down for half the block, faded
 *  out, then the new one faded in (faustwasm's renderStolenVoices, computeLegato, fadeOut, fadeIn). */
pub(crate) unsafe fn render_stolen(s: &mut Inst, frames: usize) {
    let half = frames >> 1;
    let ch = faust_out();
    let mut v = 0;
    while v < voices() {
        s.voices[v].stolen = false;
        if s.voices[v].cur == LEGATO {
            s.voices[v].stolen = true;
            let dsp = s.voices[v].dsp;
            set_one(dsp, 44, 0.0);
            pointers(ptr::addr_of_mut!(s.temp_ptrs), &s.temp, 0);
            voice_compute(dsp, half as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.temp_ptrs) as u32);
            key_on(s, v, s.voices[v].next_key, s.voices[v].next_vel);
            pointers(ptr::addr_of_mut!(s.temp_ptrs), &s.temp, half);
            voice_compute(dsp, (frames - half) as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.temp_ptrs) as u32);
            let mut c = 0;
            while c < ch {
                let t = s.temp[c] as *mut S;
                let mut factor: S = 1.0;
                let step = factor / half as S;
                let mut i = 0;
                while i < half {
                    *t.add(i) *= factor;
                    factor -= step;
                    i += 1;
                }
                let rest = frames - half;
                i = 0;
                while i < rest {
                    *t.add(half + i) *= (i + 1) as S / rest as S;
                    i += 1;
                }
                c += 1;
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
