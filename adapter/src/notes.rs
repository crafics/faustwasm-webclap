// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Notes: faustwasm's poly-dsp.
#![allow(unused_imports)]

use crate::*;

pub(crate) unsafe fn set_one(dsp: u32, off: usize, value: f64) {
    let index = cfg_u32(off);
    if index != NONE {
        voice_set(dsp, index as i32, value);
    }
}
/** A note started on a voice: its freq, gate, gain, key and velocity (MIDI 0..127) — as faustwasm's keyOn. */
pub(crate) unsafe fn key_on(s: &mut Inst, v: usize, key: i32, velocity: f64) {
    let dsp = s.voices[v].dsp;
    set_one(dsp, 36, cfg_f64(CFG_FREQ + 8 * (key.clamp(0, 127) as usize)));
    set_one(dsp, 44, 1.0);
    set_one(dsp, 40, velocity);
    set_one(dsp, 56, key as f64);
    set_one(dsp, 60, velocity * 127.0);
    s.voices[v].cur = key;
}
pub(crate) unsafe fn alloc(s: &mut Inst, v: usize, state: i32) -> usize {
    s.voices[v].date = s.date;
    s.date += 1;
    s.voices[v].cur = state;
    v
}
pub(crate) unsafe fn free_voice(s: &mut Inst) -> usize {
    let mut v = 0;
    while v < voices() {
        if s.voices[v].cur == FREE {
            s.voices[v].stealing = false;
            return alloc(s, v, 0);
        }
        v += 1;
    }
    // none free: the oldest released one, else the oldest playing one — stolen: its old note fades out, its new one in
    // (render_stolen). One already being taken over only when every voice is.
    let (mut release, mut playing, mut taken) = (usize::MAX, usize::MAX, usize::MAX);
    let (mut oldest_release, mut oldest_playing, mut oldest_taken) = (u32::MAX, u32::MAX, u32::MAX);
    v = 0;
    while v < voices() {
        let w = s.voices[v];
        if w.stealing {
            if w.date < oldest_taken {
                oldest_taken = w.date;
                taken = v;
            }
        } else if w.cur == RELEASE {
            if w.date < oldest_release {
                oldest_release = w.date;
                release = v;
            }
        } else if w.date < oldest_playing {
            oldest_playing = w.date;
            playing = v;
        }
        v += 1;
    }
    let v = if release != usize::MAX { release } else if playing != usize::MAX { playing } else { taken };
    let f = fade_frames(s);
    if !s.voices[v].stealing {
        s.voices[v].stealing = true;
        s.voices[v].fade = 0;
    } else if s.voices[v].fade >= f {
        // (its new note fading in, taken again: it fades out from where it stands — the same gain, the curve mirrored)
        s.voices[v].fade = 2 * f - s.voices[v].fade;
        set_one(s.voices[v].dsp, 44, 0.0);
    }
    // (fading out already: only the note it waits for changes)
    alloc(s, v, LEGATO)
}
pub(crate) unsafe fn note_on(s: &mut Inst, key: i32, velocity: f64, chan: i32) {
    let v = free_voice(s);
    s.voices[v].chan = chan;
    if s.voices[v].cur == LEGATO {
        s.voices[v].next_key = key;
        s.voices[v].next_vel = velocity;
    } else {
        key_on(s, v, key, velocity);
    }
}
/** A note-off or a choke whose key or channel is CLAP's wildcard -1 (events.h: "-1 for every key/channel"), or any choke:
 *  every matching note ends — a note-off releases (the voices sound out), a choke stops them at once (freed, silent from
 *  its sample). Before, a -1 key matched no voice (the notes hung) and a -1 channel became 0; a choke was a release
 *  (review 2026-11-20, R3). A patch without voices: its key controls let go. */
pub(crate) unsafe fn end_notes(s: &mut Inst, key: i32, chan: i32, choke: bool, velocity: f64) {
    if chan >= 0 && !hears_channel(chan) {
        return;
    }
    if instrument() {
        let mut v = 0;
        while v < voices() {
            let w = s.voices[v];
            // (a held voice by its key; a released one no longer knows its key — only a choke of every key stops it)
            let held = if w.cur == LEGATO { w.next_key } else { w.cur };
            let sounding = w.cur >= 0 || w.cur == LEGATO || (choke && key < 0 && w.cur == RELEASE);
            let ends = sounding && (key < 0 || held == key) && (chan < 0 || w.chan == chan);
            if ends {
                set_one(s.voices[v].dsp, 44, 0.0);
                s.voices[v].cur = if choke { FREE } else { RELEASE };
                if choke {
                    s.voices[v].stealing = false;
                }
            }
            v += 1;
        }
        return;
    }
    let (from, to) = if chan < 0 { (0, 16) } else { (chan, chan + 1) };
    let mut c = from;
    while c < to {
        let (k0, k1) = if key < 0 { (0, 128) } else { (key, key + 1) };
        let mut k = k0;
        while k < k1 {
            key_controls(s, c, k, false, velocity);
            k += 1;
        }
        c += 1;
    }
}

pub(crate) unsafe fn note_off(s: &mut Inst, key: i32, chan: i32) {
    // the oldest voice of the channel playing the key, or about to (a stolen one) — faustwasm's getPlayingVoice
    let (mut pick, mut oldest) = (usize::MAX, u32::MAX);
    let mut v = 0;
    while v < voices() {
        let w = s.voices[v];
        if w.chan == chan && (w.cur == key || (w.cur == LEGATO && w.next_key == key)) && w.date < oldest {
            oldest = w.date;
            pick = v;
        }
        v += 1;
    }
    if pick != usize::MAX {
        set_one(s.voices[pick].dsp, 44, 0.0);
        s.voices[pick].cur = RELEASE;
    }
}
