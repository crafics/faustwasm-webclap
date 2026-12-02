// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Extensions.
#![allow(unused_imports)]

use crate::*;

pub(crate) unsafe extern "C" fn ports_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    if is_input { (faust_in() > 0 && !instrument()) as u32 } else { 1 }
}
pub(crate) unsafe extern "C" fn ports_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_audio_port_info) -> bool {
    if index != 0 || (is_input && (instrument() || faust_in() == 0)) {
        return false;
    }
    let channels = if is_input { faust_in() } else { out_channels() };
    (*info).id = if is_input { 0 } else { 1 };
    let name: &[u8] = if is_input { b"in\0" } else { b"out\0" };
    copy_text((*info).name.as_mut_ptr(), 256, name.as_ptr(), name.len());
    (*info).flags = 1; // CLAP_AUDIO_PORT_IS_MAIN
    (*info).channel_count = channels as u32;
    (*info).port_type = if channels == 2 { STEREO.as_ptr().cast() } else if channels == 1 { MONO.as_ptr().cast() } else { ptr::null() };
    (*info).in_place_pair = u32::MAX;
    true
}
pub(crate) static AUDIO_PORTS: clap_plugin_audio_ports = clap_plugin_audio_ports { count: ports_count, get: ports_get };

pub(crate) unsafe extern "C" fn notes_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    (is_input && (instrument() || hears_midi())) as u32
}
pub(crate) unsafe extern "C" fn notes_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_note_port_info) -> bool {
    if index != 0 || !is_input || !(instrument() || hears_midi()) {
        return false;
    }
    (*info).id = 0;
    (*info).supported_dialects = 1 | 2; // CLAP, MIDI
    // MIDI: what a patch hears beside its notes, its bend and its controllers ([midi:...]), is MIDI to it (a CLAP
    // note expression it does not read; docs/MIDI-NOTEN-FORMATE-FAKTEN-ZIEL.md N4) - a host that sends the preferred
    // dialect sends it all
    (*info).preferred_dialect = 2;
    let name: &[u8] = b"notes\0";
    copy_text((*info).name.as_mut_ptr(), 256, name.as_ptr(), name.len());
    true
}
pub(crate) static NOTE_PORTS: clap_plugin_note_ports = clap_plugin_note_ports { count: notes_count, get: notes_get };

pub(crate) const PARAM_NAMED: u32 = 1 << 5;
/** A bargraph: an output of the patch — told the page, no CLAP param. */
pub(crate) const PARAM_OUTPUT: u32 = 1 << 7;
/** Faust's `[hidden:1]`: CLAP_PARAM_IS_HIDDEN, a host shows it to no one. */
pub(crate) const PARAM_HIDDEN: u32 = 1 << 26;
pub(crate) unsafe fn menus() -> usize {
    (cfg_u32(48) as usize).min((CFG_LEN - CFG_PARAMS) / CFG_MENU)
}
pub(crate) unsafe fn menu(k: usize) -> usize {
    cfg_u32(52) as usize + k * CFG_MENU
}
/** The named value of param `i` nearest to `value` — its entry's place; usize::MAX when the param has none. */
pub(crate) unsafe fn menu_nearest(i: usize, value: f64) -> usize {
    let (mut best, mut least) = (usize::MAX, f64::INFINITY);
    let mut k = 0;
    while k < menus() {
        let e = menu(k);
        let d = libm::fabs(cfg_f64(e + 8) - value);
        if cfg_u32(e) as usize == i && d < least {
            least = d;
            best = e;
        }
        k += 1;
    }
    best
}
/** Whether the text is a name of the config (NUL-ended within `cap`), to the letter. */
pub(crate) unsafe fn text_is(text: *const c_char, name: *const u8, cap: usize) -> bool {
    let mut i = 0;
    while i < cap {
        let c = ptr::read_volatile(name.add(i));
        if *text.add(i) as u8 != c {
            return false;
        }
        if c == 0 {
            return true;
        }
        i += 1;
    }
    false
}

/** The controls (the config's params before its bargraphs — a bargraph is no CLAP param). */
pub(crate) unsafe fn controls() -> usize {
    let mut n = 0;
    let mut i = 0;
    while i < params() {
        n += !is_output(i) as usize;
        i += 1;
    }
    n
}
/** The config's place of the `k`th control (CLAP's param index `k`), whatever order the bargraphs lie in. */
pub(crate) unsafe fn control_at(k: usize) -> usize {
    let mut seen = 0;
    let mut i = 0;
    while i < params() {
        if !is_output(i) {
            if seen == k {
                return i;
            }
            seen += 1;
        }
        i += 1;
    }
    usize::MAX
}
pub(crate) unsafe extern "C" fn params_count(_p: *const clap_plugin) -> u32 {
    controls() as u32
}
pub(crate) unsafe extern "C" fn params_info(_p: *const clap_plugin, index: u32, info: *mut clap_param_info) -> bool {
    let i = control_at(index as usize);
    if i == usize::MAX {
        return false;
    }
    let at = param(i);
    (*info).id = param_id(i);
    // CLAP_PARAM_IS_AUTOMATABLE, and CLAP_PARAM_IS_STEPPED for a whole-number one (a button, a checkbox, a step of 1);
    // [hidden:1] CLAP_PARAM_IS_HIDDEN
    let flags = cfg_u32(at + 88);
    let hidden = if flags & PARAM_HIDDEN != 0 { 1 << 2 } else { 0 };
    (*info).flags = 1 << 5 | (flags & 1) | hidden | if flags & PARAM_NAMED != 0 { 1 << 16 } else { 0 }; // …, CLAP_PARAM_IS_ENUM
    (*info).cookie = ptr::null_mut();
    copy_text((*info).name.as_mut_ptr(), 256, cfg(at + 40), 32);
    copy_text((*info).module.as_mut_ptr(), 1024, cfg(at + 96), 64);
    (*info).min_value = cfg_f64(at + 8);
    (*info).max_value = cfg_f64(at + 16);
    (*info).default_value = cfg_f64(at + 24);
    true
}
pub(crate) unsafe extern "C" fn params_value(p: *const clap_plugin, id: u32, out: *mut f64) -> bool {
    let s = inst(p);
    let i = index_of(id);
    if i == usize::MAX {
        return false;
    }
    *out = s.values[i];
    true
}

/** A value as text: a named value's name; else as many decimals as its step asks (none for a step of 1, at most 4), then
 *  its unit. */
pub(crate) unsafe extern "C" fn params_to_text(_p: *const clap_plugin, id: u32, value: f64, out: *mut c_char, cap: u32) -> bool {
    let i = index_of(id);
    if i == usize::MAX || out.is_null() || cap < 2 {
        return false;
    }
    let at = param(i);
    if cfg_u32(at + 88) & PARAM_NAMED != 0 {
        let e = menu_nearest(i, value);
        if e != usize::MAX {
            copy_text(out, cap as usize, cfg(e + 16), 24);
            return true;
        }
    }
    let step = cfg_f64(at + 32);
    let mut decimals = 0usize;
    let mut scaled = if step > 0.0 { step } else { 0.01 };
    while decimals < 4 && libm::fabs(scaled - libm::round(scaled)) > 1e-9 {
        scaled *= 10.0;
        decimals += 1;
    }
    let mut buf = [0u8; 64];
    let mut n = format_number(&mut buf, value, decimals);
    let unit = cfg(at + 72);
    let mut u = 0;
    if ptr::read_volatile(unit) != 0 && n < buf.len() - 1 {
        buf[n] = b' ';
        n += 1;
    }
    while u < 16 && n < buf.len() - 1 {
        let c = ptr::read_volatile(unit.add(u));
        if c == 0 {
            break;
        }
        buf[n] = c;
        n += 1;
        u += 1;
    }
    copy_text(out, cap as usize, buf.as_ptr(), n);
    true
}
/** A number written with `decimals` digits after the point; its length. */
pub(crate) fn format_number(buf: &mut [u8; 64], value: f64, decimals: usize) -> usize {
    let mut n = 0;
    let v = if value < 0.0 { -value } else { value };
    let mut scale = 1.0f64;
    let mut d = 0;
    while d < decimals {
        scale *= 10.0;
        d += 1;
    }
    let whole = libm::round(v * scale) as u64;
    // (the sign only for what is left after rounding: -0.24 at whole steps is "0", not "-0" — read back, "-0" is 0 and
    // says "0", which a host's round trip finds inconsistent: clap-validator's param-conversions)
    if value < 0.0 && whole > 0 {
        buf[n] = b'-';
        n += 1;
    }
    let int = whole / scale as u64;
    let frac = whole % scale as u64;
    let mut digits = [0u8; 20];
    let mut k = 0;
    let mut i = int;
    loop {
        digits[k] = b'0' + (i % 10) as u8;
        k += 1;
        i /= 10;
        if i == 0 {
            break;
        }
    }
    while k > 0 {
        k -= 1;
        buf[n] = digits[k];
        n += 1;
    }
    if decimals > 0 {
        buf[n] = b'.';
        n += 1;
        let mut place = scale as u64 / 10;
        while place > 0 {
            buf[n] = b'0' + ((frac / place) % 10) as u8;
            n += 1;
            place /= 10;
        }
    }
    n
}
/** Text as a value: a named value's name; else a number at its start (a sign, digits, a point), whatever unit follows. */
pub(crate) unsafe extern "C" fn params_from_text(_p: *const clap_plugin, id: u32, text: *const c_char, out: *mut f64) -> bool {
    let index = index_of(id);
    if index == usize::MAX || text.is_null() {
        return false;
    }
    let mut k = 0;
    while k < menus() {
        let e = menu(k);
        if cfg_u32(e) as usize == index && text_is(text, cfg(e + 16), 24) {
            *out = cfg_f64(e + 8);
            return true;
        }
        k += 1;
    }
    let mut i = 0;
    while *text.add(i) as u8 == b' ' {
        i += 1;
    }
    let negative = *text.add(i) as u8 == b'-';
    if negative || *text.add(i) as u8 == b'+' {
        i += 1;
    }
    let (mut v, mut digits, mut place, mut point) = (0.0f64, 0, 1.0f64, false);
    loop {
        let c = *text.add(i) as u8;
        if c.is_ascii_digit() {
            if point {
                place /= 10.0;
                v += (c - b'0') as f64 * place;
            } else {
                v = v * 10.0 + (c - b'0') as f64;
            }
            digits += 1;
        } else if (c == b'.' || c == b',') && !point {
            point = true;
        } else {
            break;
        }
        i += 1;
    }
    if digits == 0 {
        return false;
    }
    *out = if negative { -v } else { v };
    true
}
pub(crate) unsafe extern "C" fn params_flush(p: *const clap_plugin, events: *const clap_input_events, out: *const clap_output_events) {
    let s = inst(p);
    if !events.is_null() {
        let n = ((*events).size)(events);
        let mut i = 0;
        while i < n {
            take_event(s, ((*events).get)(events, i));
            i += 1;
        }
    }
    push_pending(s, out);
}

/** What the page did: each value applied, and each value and gesture told to the host (it records automation). */
/** A control MIDI moved: applied, and marked to be told the host (clap params.h: a value the plugin changes itself —
 *  here by a MIDI ctrl, the pitch wheel, a key it listens to — it tells the host with CLAP_EVENT_PARAM_VALUE, or the host
 *  and its automation lane show a value the plugin no longer has). */
pub(crate) unsafe fn apply_moved(s: &mut Inst, i: usize, value: f64) {
    let before = s.values[i];
    apply(s, i, value);
    // (one it leaves where it was is no change to tell)
    if s.values[i] != before {
        s.moved[i / 64] |= 1 << (i % 64);
    }
}
/** The controls MIDI moved in the block, each told the host once with the value it was left at. */
pub(crate) unsafe fn moved_told(s: &mut Inst, out: *const clap_output_events, time: u32) {
    let mut w = 0;
    while w < MOVED_WORDS {
        let mut bits = s.moved[w];
        s.moved[w] = 0;
        while bits != 0 && !out.is_null() {
            let b = bits.trailing_zeros() as usize;
            bits &= bits - 1;
            let i = w * 64 + b;
            let e = clap_event_param_value {
                header: clap_event_header { size: 48, time, space_id: 0, type_: EV_PARAM_VALUE, flags: 0 },
                param_id: param_id(i),
                cookie: ptr::null_mut(),
                note_id: -1,
                port_index: -1,
                channel: -1,
                key: -1,
                value: s.values[i],
            };
            ((*out).try_push)(out, ptr::addr_of!(e).cast());
        }
        w += 1;
    }
}
pub(crate) unsafe fn push_pending(s: &mut Inst, out: *const clap_output_events) {
    let mut k = 0;
    while k < s.pending_n {
        let p = s.pending[k];
        let id = param_id(p.index);
        if p.kind == EV_PARAM_VALUE {
            apply(s, p.index, p.value);
            if !out.is_null() {
                let e = clap_event_param_value {
                    header: clap_event_header { size: 48, time: 0, space_id: 0, type_: EV_PARAM_VALUE, flags: 0 },
                    param_id: id,
                    cookie: ptr::null_mut(),
                    note_id: -1,
                    port_index: -1,
                    channel: -1,
                    key: -1,
                    value: p.value,
                };
                ((*out).try_push)(out, ptr::addr_of!(e).cast());
            }
        } else if !out.is_null() {
            let e = clap_event_param_gesture {
                header: clap_event_header { size: 20, time: 0, space_id: 0, type_: p.kind, flags: 0 },
                param_id: id,
            };
            ((*out).try_push)(out, ptr::addr_of!(e).cast());
        }
        k += 1;
    }
    s.pending_n = 0;
}
pub(crate) static PARAMS: clap_plugin_params = clap_plugin_params {
    count: params_count,
    get_info: params_info,
    get_value: params_value,
    value_to_text: params_to_text,
    text_to_value: params_from_text,
    flush: params_flush,
};

// the state: "FCS1", how many controls, each its CLAP id and its value — the controls where the hand left them, found
// again by their id when the patch changed (a control added, removed or moved keeps or drops its own value)
pub(crate) unsafe extern "C" fn state_save(p: *const clap_plugin, stream: *const clap_ostream) -> bool {
    let s = inst(p);
    // (the controls: a bargraph is the patch's to tell, not a setting)
    let n = controls();
    let mut head = [0u8; 8];
    head[..4].copy_from_slice(b"FCS1");
    head[4..].copy_from_slice(&(n as u32).to_le_bytes());
    if !write_all(stream, head.as_ptr(), 8) {
        return false;
    }
    let mut i = 0;
    while i < params() {
        if is_output(i) {
            i += 1;
            continue;
        }
        let mut b = [0u8; 12];
        b[..4].copy_from_slice(&param_id(i).to_le_bytes());
        b[4..].copy_from_slice(&s.values[i].to_le_bytes());
        if !write_all(stream, b.as_ptr(), 12) {
            return false;
        }
        i += 1;
    }
    true
}
pub(crate) unsafe fn write_all(stream: *const clap_ostream, from: *const u8, len: usize) -> bool {
    let mut done = 0;
    while done < len {
        let w = ((*stream).write)(stream, from.add(done).cast(), (len - done) as u64);
        if w <= 0 {
            return false;
        }
        done += w as usize;
    }
    true
}
pub(crate) unsafe fn read_all(stream: *const clap_istream, to: *mut u8, len: usize) -> bool {
    let mut done = 0;
    while done < len {
        let r = ((*stream).read)(stream, to.add(done).cast(), (len - done) as u64);
        if r <= 0 {
            return false;
        }
        done += r as usize;
    }
    true
}
pub(crate) unsafe extern "C" fn state_load(p: *const clap_plugin, stream: *const clap_istream) -> bool {
    let s = inst(p);
    let mut head = [0u8; 8];
    if !read_all(stream, head.as_mut_ptr(), 8) || &head[..4] != b"FCS1" {
        say(s, LOG_ERROR, b"faustwasm-webclap: state: not a state of this plugin (no FCS1 head) - the settings stay as they are\0");
        return false;
    }
    let n = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    // read whole, then taken whole: a stream cut short changes nothing (it took the values before the cut, and the host
    // was not told — its knobs showed the old ones; review 2026-11-20, R1)
    let mut next = [0f64; MAX_PARAMS];
    let mut given = [false; MAX_PARAMS];
    let mut k = 0;
    while k < n {
        let mut b = [0u8; 12];
        if !read_all(stream, b.as_mut_ptr(), 12) {
            say(s, LOG_ERROR, b"faustwasm-webclap: state: cut short - nothing of it is taken, the settings stay as they are\0");
            return false;
        }
        // (a saved value of a control this build has no more is read and dropped)
        let i = index_of(u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        if i != usize::MAX {
            let mut v = [0u8; 8];
            v.copy_from_slice(&b[4..]);
            next[i] = f64::from_le_bytes(v);
            given[i] = true;
        }
        k += 1;
    }
    let mut i = 0;
    while i < params() {
        if given[i] {
            apply(s, i, next[i]);
        }
        i += 1;
    }
    // (the values changed without the host's doing: it reads them again — its lanes and its knobs show the state's)
    rescan_values(s);
    true
}
pub(crate) static STATE: clap_plugin_state = clap_plugin_state { save: state_save, load: state_load };

// latency: none — every sample out belongs to the sample in
pub(crate) unsafe extern "C" fn latency_get(_p: *const clap_plugin) -> u32 {
    0
}
pub(crate) static LATENCY: clap_plugin_latency = clap_plugin_latency { get: latency_get };

/** How long it sounds on after its input or its last note ends, in samples — measured when it was built; endless when
 *  it may never fall silent (a feedback the patch keeps up). */
pub(crate) unsafe extern "C" fn tail_get(p: *const clap_plugin) -> u32 {
    let s = inst(p);
    let seconds = cfg_f64(288);
    if !(seconds >= 0.0) {
        return u32::MAX;
    }
    let samples = libm::ceil(seconds * s.sample_rate);
    if samples >= u32::MAX as f64 { u32::MAX } else { samples as u32 }
}
pub(crate) static TAIL: clap_plugin_tail = clap_plugin_tail { get: tail_get };

// voice-info (ext/voice-info.h): an instrument's voices, all of them usable — what a host's polyphonic modulation follows
// (one voice: the host maps its modulation globally). Overlapping notes are not claimed: a note's end finds its voice by
// channel and key, not by note_id.
#[repr(C)]
pub struct clap_voice_info {
    pub(crate) voice_count: u32,
    pub(crate) voice_capacity: u32,
    pub(crate) flags: u64,
}
#[repr(C)]
pub struct clap_plugin_voice_info {
    pub(crate) get: unsafe extern "C" fn(*const clap_plugin, *mut clap_voice_info) -> bool,
}
pub(crate) unsafe extern "C" fn voice_info_get(_p: *const clap_plugin, info: *mut clap_voice_info) -> bool {
    let n = voices() as u32;
    *info = clap_voice_info { voice_count: n, voice_capacity: n, flags: 0 };
    true
}
pub(crate) static VOICE_INFO: clap_plugin_voice_info = clap_plugin_voice_info { get: voice_info_get };

// note-name (ext/note-name.h): a patch without voices names the keys its controls are bound to (`[midi:key N]`,
// `[midi:keyon N]`, `[midi:keyoff N]`) by the control's label — a drum patch shows "kick" where a host showed C1. A key
// bound twice (its keyon and its keyoff) is named once, by the first of them in the params' order.
#[repr(C)]
pub struct clap_note_name {
    pub(crate) name: [c_char; 256],
    pub(crate) port: i16,
    pub(crate) key: i16,
    pub(crate) channel: i16,
}
#[repr(C)]
pub struct clap_plugin_note_name {
    pub(crate) count: unsafe extern "C" fn(*const clap_plugin) -> u32,
    pub(crate) get: unsafe extern "C" fn(*const clap_plugin, u32, *mut clap_note_name) -> bool,
}
/** The key and channel (flags' bits 8..15 key + 1, 16..23 channel 0 any / 1..16) a param is bound to by a key tag. */
pub(crate) unsafe fn key_binding(i: usize) -> Option<(u32, u32)> {
    let flags = cfg_u32(param(i) + 88);
    let (n, ch, which) = ((flags >> 8) & 0xFF, (flags >> 16) & 0xFF, (flags >> 24) & 3);
    if which != CTRL && n != 0 { Some((n - 1, ch)) } else { None }
}
/** The `k`-th named key: the param that names it; None past the last. */
pub(crate) unsafe fn named_key(k: u32) -> Option<usize> {
    let mut found = 0;
    let mut i = 0;
    while i < params() {
        if let Some(b) = key_binding(i) {
            let mut first = true;
            let mut j = 0;
            while j < i {
                if key_binding(j) == Some(b) {
                    first = false;
                    break;
                }
                j += 1;
            }
            if first {
                if found == k {
                    return Some(i);
                }
                found += 1;
            }
        }
        i += 1;
    }
    None
}
pub(crate) unsafe extern "C" fn note_name_count(_p: *const clap_plugin) -> u32 {
    let mut n = 0;
    while named_key(n).is_some() {
        n += 1;
    }
    n
}
pub(crate) unsafe extern "C" fn note_name_get(_p: *const clap_plugin, index: u32, out: *mut clap_note_name) -> bool {
    let Some(i) = named_key(index) else { return false };
    let (key, ch) = key_binding(i).unwrap();
    copy_text((*out).name.as_mut_ptr(), 256, cfg(param(i) + 40), 32);
    (*out).port = 0;
    (*out).key = key as i16;
    (*out).channel = if ch == 0 { -1 } else { ch as i16 - 1 };
    true
}
pub(crate) static NOTE_NAME: clap_plugin_note_name = clap_plugin_note_name { count: note_name_count, get: note_name_get };

// remote-controls (ext/remote-controls.h, "clap.remote-controls/2"): pages of 8 for a hardware controller, from Faust's
// groups — each group with controls a page in the params' order (more than 8: "name 1", "name 2" …), named by its last
// group, its section the group above it; controls outside any group are the plugin's own page, named as the plugin.
// Not on a page: a [hidden:1] control (a bargraph is no param at all).
#[repr(C)]
pub struct clap_remote_controls_page {
    pub(crate) section_name: [c_char; 256],
    pub(crate) page_id: u32,
    pub(crate) page_name: [c_char; 256],
    pub(crate) param_ids: [u32; 8],
    pub(crate) is_for_preset: bool,
}
#[repr(C)]
pub struct clap_plugin_remote_controls {
    pub(crate) count: unsafe extern "C" fn(*const clap_plugin) -> u32,
    pub(crate) get: unsafe extern "C" fn(*const clap_plugin, u32, *mut clap_remote_controls_page) -> bool,
}
pub(crate) const GROUP_LEN: usize = 64;
pub(crate) unsafe fn on_a_page(i: usize) -> bool {
    cfg_u32(param(i) + 88) & (PARAM_OUTPUT | PARAM_HIDDEN) == 0
}
/** The groups a param lies in (`a/b`, config +96), its length. */
pub(crate) unsafe fn group_of(i: usize) -> (*const u8, usize) {
    let g = cfg(param(i) + 96);
    let mut n = 0;
    while n < GROUP_LEN && ptr::read_volatile(g.add(n)) != 0 {
        n += 1;
    }
    (g, n)
}
pub(crate) unsafe fn same_group(i: usize, j: usize) -> bool {
    let ((a, n), (b, m)) = (group_of(i), group_of(j));
    if n != m {
        return false;
    }
    let mut k = 0;
    while k < n {
        if ptr::read_volatile(a.add(k)) != ptr::read_volatile(b.add(k)) {
            return false;
        }
        k += 1;
    }
    true
}
/** How many controls on a page the group of param `i` has. */
pub(crate) unsafe fn group_size(i: usize) -> usize {
    let mut n = 0;
    let mut j = 0;
    while j < params() {
        if on_a_page(j) && same_group(i, j) {
            n += 1;
        }
        j += 1;
    }
    n
}
/** The `k`-th page: the first param of its group, which page of the group, how many pages the group has. */
pub(crate) unsafe fn page_at(k: u32) -> Option<(usize, usize, usize)> {
    let mut left = k as usize;
    let mut i = 0;
    while i < params() {
        if on_a_page(i) {
            let mut first = true;
            let mut j = 0;
            while j < i {
                if on_a_page(j) && same_group(i, j) {
                    first = false;
                    break;
                }
                j += 1;
            }
            if first {
                let pages = group_size(i).div_ceil(8);
                if left < pages {
                    return Some((i, left, pages));
                }
                left -= pages;
            }
        }
        i += 1;
    }
    None
}
pub(crate) unsafe extern "C" fn remote_controls_count(_p: *const clap_plugin) -> u32 {
    let mut n = 0;
    while page_at(n).is_some() {
        n += 1;
    }
    n
}
/** `from`'s `len` bytes into `to` (cap with its NUL), after `at` bytes already there; where it ended. */
pub(crate) unsafe fn put_text(to: *mut c_char, cap: usize, at: usize, from: *const u8, len: usize) -> usize {
    let mut n = at;
    let mut k = 0;
    while k < len && n + 1 < cap {
        *to.add(n) = ptr::read_volatile(from.add(k)) as c_char;
        n += 1;
        k += 1;
    }
    *to.add(n) = 0;
    n
}
pub(crate) unsafe extern "C" fn remote_controls_get(_p: *const clap_plugin, index: u32, page: *mut clap_remote_controls_page) -> bool {
    let Some((first, part, pages)) = page_at(index) else { return false };
    let (g, n) = group_of(first);
    // its name: its last group (the plugin's name outside any), its section: the groups above it (else the same)
    let mut slash = usize::MAX;
    let mut k = 0;
    while k < n {
        if ptr::read_volatile(g.add(k)) == b'/' {
            slash = k;
        }
        k += 1;
    }
    let plugin_name = DESCRIPTOR.name as *const u8;
    let mut plugin_len = 0;
    while plugin_len < 255 && *plugin_name.add(plugin_len) != 0 {
        plugin_len += 1;
    }
    let (name, name_len) = if n == 0 { (plugin_name, plugin_len) } else if slash == usize::MAX { (g, n) } else { (g.add(slash + 1), n - slash - 1) };
    let (section, section_len) = if slash == usize::MAX { (name, name_len) } else { (g, slash) };
    put_text((*page).section_name.as_mut_ptr(), 256, 0, section, section_len);
    let at = put_text((*page).page_name.as_mut_ptr(), 256, 0, name, name_len);
    if pages > 1 {
        // " 1", " 2" … (at most 401 params: three digits)
        let mut digits = [b' ', 0, 0, 0];
        let (mut d, mut v) = (1, part + 1);
        let mut rev = [0u8; 3];
        let mut r = 0;
        while v > 0 || r == 0 {
            rev[r] = b'0' + (v % 10) as u8;
            v /= 10;
            r += 1;
        }
        while r > 0 {
            r -= 1;
            digits[d] = rev[r];
            d += 1;
        }
        put_text((*page).page_name.as_mut_ptr(), 256, at, digits.as_ptr(), d);
    }
    (*page).page_id = index;
    (*page).is_for_preset = false;
    // its controls: the group's, skipping the pages before it; empty places CLAP_INVALID_ID
    (*page).param_ids = [u32::MAX; 8];
    let mut skip = part * 8;
    let mut slot = 0;
    let mut j = 0;
    while j < params() && slot < 8 {
        if on_a_page(j) && same_group(first, j) {
            if skip > 0 {
                skip -= 1;
            } else {
                (*page).param_ids[slot] = param_id(j);
                slot += 1;
            }
        }
        j += 1;
    }
    true
}
pub(crate) static REMOTE_CONTROLS: clap_plugin_remote_controls = clap_plugin_remote_controls { count: remote_controls_count, get: remote_controls_get };
