// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! MIDI onto the patch's controls, as faustwasm maps them (FaustBaseWebAudioDsp.ctrlChange / pitchWheel).
#![allow(unused_imports)]

use crate::*;

// A param's flags (config +88): bit 0 stepped, bit 1 `[midi:pitchwheel]`, bits 2, 3, 4 `[midi:start]`, `[midi:stop]`, `[midi:clock]`, bit 5 its values have names, bits 8..15 its ctrl's or key's number + 1 (0:
// none), bits 16..23 its channel (0: any, else 1..16), bits 24..25 which: 0 `[midi:ctrl N]`, 1 `[midi:key N]`,
// 2 `[midi:keyon N]`, 3 `[midi:keyoff N]`. A value laid linearly onto the param's range (faustwasm's remap).
pub(crate) const PITCHWHEEL: u32 = 2;
pub(crate) const CTRL: u32 = 0;
pub(crate) const KEY: u32 = 1;
pub(crate) const KEY_ON: u32 = 2;
pub(crate) const KEY_OFF: u32 = 3;
/** The patch's channel (`[midichannel:N]`, config 316): 0 hears every channel, else only N (1..16) — faustwasm's
 *  acceptMidiStatus, for notes and every channel message. */
pub(crate) unsafe fn hears_channel(chan: i32) -> bool {
    let c = cfg_u32(316);
    c == 0 || c as i32 == chan + 1
}
/** A note onto the controls bound to its key (a patch without voices — faustwasm's keyOn / keyOff of its base dsp):
 *  `key` and `keyon` take the note-on's velocity, `keyoff` the note-off's, `key` falls to 0 as the note ends.
 *  `velocity` 0..1 (MIDI's / 127). */
pub(crate) unsafe fn key_controls(s: &mut Inst, chan: i32, key: i32, on: bool, velocity: f64) {
    let mut i = 0;
    while i < params() {
        let at = param(i);
        let flags = cfg_u32(at + 88);
        let (n, ch, which) = ((flags >> 8) & 0xFF, (flags >> 16) & 0xFF, (flags >> 24) & 3);
        if which != CTRL && n as i32 == key + 1 && (ch == 0 || ch as i32 == chan + 1) {
            let (lo, hi) = (cfg_f64(at + 8), cfg_f64(at + 16));
            let to = lo + velocity * (hi - lo);
            match (which, on) {
                (KEY, true) | (KEY_ON, true) | (KEY_OFF, false) => apply_moved(s, i, to),
                (KEY, false) => apply_moved(s, i, 0.0),
                _ => {}
            }
        }
        i += 1;
    }
}
pub(crate) unsafe fn control_change(s: &mut Inst, chan: i32, ctrl: u32, value: f64) {
    // a poly patch: CC 123 lets the channel's voices go (their release), CC 120 stops them (faustwasm channelNotesOff)
    if instrument() && (ctrl == 123 || ctrl == 120) {
        let mut v = 0;
        while v < voices() {
            if s.voices[v].chan == chan && s.voices[v].cur != FREE {
                set_one(s.voices[v].dsp, 44, 0.0);
                s.voices[v].cur = if ctrl == 120 { FREE } else { RELEASE };
            }
            v += 1;
        }
        return;
    }
    let mut i = 0;
    while i < params() {
        let at = param(i);
        let flags = cfg_u32(at + 88);
        let (c, ch) = ((flags >> 8) & 0xFF, (flags >> 16) & 0xFF);
        if (flags >> 24) & 3 == CTRL && c == ctrl + 1 && (ch == 0 || ch as i32 == chan + 1) {
            let (lo, hi) = (cfg_f64(at + 8), cfg_f64(at + 16));
            apply_moved(s, i, lo + value / 127.0 * (hi - lo));
        }
        i += 1;
    }
}
/** The pitch wheel of MIDI channel `chan` (0..15) onto the controls bound to it — on every channel, or on theirs
 *  (bits 16..23: 1..16, as a ctrl's). */
pub(crate) unsafe fn pitch_wheel(s: &mut Inst, chan: i32, wheel: f64) {
    let mut i = 0;
    while i < params() {
        let at = param(i);
        let flags = cfg_u32(at + 88);
        let ch = (flags >> 16) & 0xFF;
        if flags & PITCHWHEEL != 0 && (ch == 0 || ch as i32 == chan + 1) {
            let (lo, hi) = (cfg_f64(at + 8), cfg_f64(at + 16));
            apply_moved(s, i, lo + wheel / 16383.0 * (hi - lo));
        }
        i += 1;
    }
}
/** Whether a control listens to MIDI (a ctrl, the pitch wheel): an effect then has a note input, else a host sends it none. */
pub(crate) unsafe fn hears_midi() -> bool {
    let mut i = 0;
    while i < params() {
        if cfg_u32(param(i) + 88) & (PITCHWHEEL | 0xFF00) != 0 {
            return true;
        }
        i += 1;
    }
    false
}

/** A note on or off, on the patch's channel: an instrument's voices take it, a patch without them its key controls. */
pub(crate) unsafe fn note(s: &mut Inst, key: i32, chan: i32, on: bool, velocity: f64) {
    if !hears_channel(chan) {
        return;
    }
    match (instrument(), on) {
        (true, true) => note_on(s, key, velocity, chan),
        (true, false) => note_off(s, key, chan),
        (false, _) => key_controls(s, chan, key, on, velocity),
    }
}

/** The host's transport — the block's (clap_process.transport, at its start) or an event of the block's (CLAP_EVENT_TRANSPORT,
 *  on its sample: the block is played up to it first) — the same struct: its tempo, its beat, its play. */
pub(crate) unsafe fn take_transport(s: &mut Inst, t: *const clap_event_transport) {
    let t = &*t;
    if t.flags & TRANSPORT_HAS_TEMPO != 0 {
        // the wait for the next tick is in samples at the old tempo: what is left of the tick, at the new one —
        // else every tick of a tempo ramp comes late and the clock stays behind the host's beat after it
        if t.tempo >= 1.0 && s.transport_bpm >= 1.0 && t.tempo != s.transport_bpm {
            s.clock_wait *= s.transport_bpm / t.tempo;
        }
        s.transport_bpm = t.tempo;
    }
    // (CLAP_BEATTIME_FACTOR: a beat is 2^31)
    s.transport_beat = t.song_pos_beats as f64 / 2147483648.0;
    let playing = t.flags & TRANSPORT_IS_PLAYING != 0;
    let started = playing && !s.playing;
    if playing != s.playing {
        transport_changed(s, playing);
    }
    s.playing = playing;
    if s.has_songpos && t.flags & TRANSPORT_HAS_BEATS_TIMELINE != 0 {
        song_position(s, started);
    }
}

/** The song position, as a MIDI master gives it (Song Position Pointer, then the clock): where the host's beat is, on
 *  the clock's grid (24 a quarter) — the next tick's place, in sixteenths — when the play begins and whenever the beat
 *  is not where the play so far would have brought it (a loop, a jump in the timeline, a locate while standing):
 *  `[midi:songpos]` is that place at once, the next tick falls on the sample where the host's beat reaches it, and
 *  from there each tick moves it on by a sixth (run_to). */
pub(crate) unsafe fn song_position(s: &mut Inst, started: bool) {
    let now = s.samples + s.voices_at as f64;
    let beat = s.transport_beat;
    let expected = if s.playing && s.pos_known && !started { s.pos_beat + (now - s.pos_at) * s.transport_bpm / (60.0 * s.sample_rate) } else { s.pos_beat };
    // (a jump: more than half a tick from where the play would be)
    let jumped = !s.pos_known || started || libm::fabs(beat - expected) > 1.0 / 48.0;
    s.pos_at = now;
    s.pos_beat = beat;
    s.pos_known = true;
    if !jumped {
        return;
    }
    // (+ 0.0: a ceil of a hair below 0 is -0, a place no host means)
    s.next_tick = libm::ceil(beat * 24.0 - 1e-9) + 0.0;
    let grid = s.next_tick / 24.0;
    sync_controls(s, SYNC_SONGPOS, Some(s.next_tick / 6.0));
    if s.playing && s.transport_bpm >= 1.0 {
        s.clock_wait = (grid - beat) * 60.0 / s.transport_bpm * s.sample_rate;
    }
}

pub(crate) unsafe fn take_event(s: &mut Inst, h: *const clap_event_header) {
    if h.is_null() || (*h).space_id != 0 {
        return;
    }
    match (*h).type_ {
        EV_NOTE_ON => {
            let e = h as *const clap_event_note;
            if (*e).key >= 0 {
                note(s, (*e).key as i32, ((*e).channel as i32).max(0), true, (*e).velocity);
            }
        }
        EV_NOTE_OFF | EV_NOTE_CHOKE => {
            let e = h as *const clap_event_note;
            let (key, chan, choke) = ((*e).key as i32, (*e).channel as i32, (*h).type_ == EV_NOTE_CHOKE);
            if key >= 0 && chan >= 0 && !choke {
                // (its velocity too: [midi:keyoff N] takes the note-off's)
                note(s, key, chan, false, (*e).velocity);
            } else {
                end_notes(s, key, chan, choke, (*e).velocity);
            }
        }
        EV_MIDI => {
            let d = (*(h as *const clap_event_midi)).data;
            let chan = (d[0] & 0x0F) as i32;
            if !hears_channel(chan) {
                return;
            }
            match d[0] & 0xF0 {
                0x90 | 0x80 => note(s, d[1] as i32, chan, d[0] & 0xF0 == 0x90 && d[2] > 0, d[2] as f64 / 127.0),
                0xB0 => control_change(s, chan, d[1] as u32, d[2] as f64),
                0xE0 => pitch_wheel(s, chan, d[2] as f64 * 128.0 + d[1] as f64),
                _ => {}
            }
        }
        // (a transport event: a host that changes play or tempo on its sample, inside the block — CLAP's events.h)
        EV_TRANSPORT => take_transport(s, h as *const clap_event_transport),
        EV_PARAM_VALUE => {
            let e = h as *const clap_event_param_value;
            let i = index_of((*e).param_id);
            if i != usize::MAX {
                apply(s, i, (*e).value);
            }
        }
        // (the host's modulation of a control, the whole of it — this plugin says of no param that it takes one per
        // note, key or channel, so only an event for all of them is its)
        EV_PARAM_MOD => {
            let e = h as *const clap_event_param_value;
            let i = index_of((*e).param_id);
            if i != usize::MAX && (*e).note_id == -1 && (*e).key == -1 && (*e).channel == -1 {
                modulate(s, i, (*e).value);
            }
        }
        _ => {}
    }
}
