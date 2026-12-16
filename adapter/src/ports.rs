// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Audio ports and note ports (ext/audio-ports.h, ext/note-ports.h).
#![allow(unused_imports)]

use crate::*;

pub(crate) unsafe extern "C" fn ports_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    // (a note effect has none: it sends notes, its sound is no one's — nih-plug's midi_inverter, a note effect, has none)
    // (an instrument's input: what its effect hears past the voices — a tuner's microphone; an effect's: its sound)
    if is_input { (faust_in() > 0) as u32 } else { !sends_notes() as u32 }
}
pub(crate) unsafe extern "C" fn ports_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_audio_port_info) -> bool {
    if index != 0 || (is_input && faust_in() == 0) || (!is_input && sends_notes()) {
        return false;
    }
    let channels = if is_input { faust_in() } else { out_channels() };
    (*info).id = if is_input { 0 } else { 1 };
    // (an instrument's input is a side one — what it hears beside its own sound: named so in a DAW, as a sidechain is)
    let name: &[u8] = if !is_input { b"out\0" } else if instrument() { b"side in\0" } else { b"in\0" };
    copy_text((*info).name.as_mut_ptr(), 256, name.as_ptr(), name.len());
    // CLAP_AUDIO_PORT_IS_MAIN — but an instrument's input: its main sound is its own, what it hears is a side one
    (*info).flags = if is_input && instrument() { 0 } else { 1 };
    (*info).channel_count = channels as u32;
    (*info).port_type = if channels == 2 { STEREO.as_ptr().cast() } else if channels == 1 { MONO.as_ptr().cast() } else { ptr::null() };
    (*info).in_place_pair = u32::MAX;
    true
}
pub(crate) static AUDIO_PORTS: clap_plugin_audio_ports = clap_plugin_audio_ports { count: ports_count, get: ports_get };

pub(crate) unsafe extern "C" fn notes_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    // (an output: one a channel it sends on where it names an instrument a channel, else its one — none sending none)
    if is_input { (instrument() || hears_midi()) as u32 } else if ports_by_channel() { index().channels.count_ones() } else { (index().channels != 0) as u32 }
}
pub(crate) unsafe extern "C" fn notes_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_note_port_info) -> bool {
    if index >= notes_count(_p, is_input) {
        return false;
    }
    // an output (a note effect's): CLAP's notes, and MIDI for the control changes a bargraph sends (send_notes: CLAP has
    // no controller of its own, events.h) — one a channel it sends on,
    // named by it when there are more ("notes out ch 10": MIDI's number)
    if !is_input {
        (*info).id = index;
        (*info).supported_dialects = 1 | 2; // CLAP, MIDI
        (*info).preferred_dialect = 1;
        let mut name = *b"notes out ch 00\0";
        let mut len = 9;
        if notes_count(_p, false) > 1 {
            // (the index-th channel sent on: there is one, index < the ports)
            let channels = crate::index().channels;
            let (mut c, mut k) = (0, 0);
            while channels & (1 << c) == 0 || k < index {
                k += (channels & (1 << c) != 0) as u32;
                c += 1;
            }
            let midi = c + 1;
            len = if midi < 10 { name[13] = b'0' + midi as u8; 14 } else { name[13] = b'1'; name[14] = b'0' + (midi - 10) as u8; 15 };
        }
        name[len] = 0;
        copy_text((*info).name.as_mut_ptr(), 256, name.as_ptr(), len + 1);
        return true;
    }
    if index != 0 {
        return false;
    }
    (*info).id = 0;
    (*info).supported_dialects = 1 | 2; // CLAP, MIDI
    // MIDI: what a patch hears beside its notes, its bend and its controllers ([midi:...]), is MIDI to it (a CLAP
    // note expression it does not read) - a host that sends the preferred
    // dialect sends it all
    (*info).preferred_dialect = 2;
    let name: &[u8] = b"notes\0";
    copy_text((*info).name.as_mut_ptr(), 256, name.as_ptr(), name.len());
    true
}
pub(crate) static NOTE_PORTS: clap_plugin_note_ports = clap_plugin_note_ports { count: notes_count, get: notes_get };
