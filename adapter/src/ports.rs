// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Audio ports and note ports (ext/audio-ports.h, ext/note-ports.h).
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
