// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! The WebCLAP adapter: a Faust patch as one CLAP plugin module.
//!
//! Two Faust modules are merged into it (the wasm backend, external memory; single precision, or `-double` in the
//! double build — the cargo feature "single" chooses): "faust" — the patch itself (an
//! effect) or its voice (an instrument) — and "effect" — an instrument's effect over the voices' sum, or a module that
//! passes its input through. Their memory and their maths are ours. What it must know of a patch lies in
//! FAUSTWASM_WEBCLAP_CONFIG, filled before the merge.
//!
//! An instrument plays as faustwasm's poly-dsp does, sample for sample: a free voice takes a note at once; with none free
//! the oldest released voice, else the oldest playing one, is stolen — at the top of the next block it plays its old note
//! with the gate down for half the block, faded out, then the new one faded in; a released voice whose RMS over a block
//! falls below -90 dB is free again. Notes and parameter changes fall on their sample; the host's transport plays the
//! patch's MIDI sync controls.
#![no_std]
#![allow(non_camel_case_types, static_mut_refs)]

use core::ffi::{c_char, c_void};
use core::ptr;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

// ---- the two Faust modules ---------------------------------------------------------------------------------------------
#[link(wasm_import_module = "faust")]
extern "C" {
    #[link_name = "compute"]
    fn voice_compute(dsp: u32, count: i32, inputs: u32, outputs: u32);
    #[link_name = "init"]
    fn voice_init(dsp: u32, sample_rate: i32);
    #[link_name = "setParamValue"]
    fn voice_set_raw(dsp: u32, index: i32, value: S);
    #[link_name = "getParamValue"]
    fn voice_get_raw(dsp: u32, index: i32) -> S;
}
#[link(wasm_import_module = "effect")]
extern "C" {
    #[link_name = "compute"]
    fn effect_compute(dsp: u32, count: i32, inputs: u32, outputs: u32);
    #[link_name = "init"]
    fn effect_init(dsp: u32, sample_rate: i32);
    #[link_name = "setParamValue"]
    fn effect_set_raw(dsp: u32, index: i32, value: S);
    #[link_name = "getParamValue"]
    fn effect_get_raw(dsp: u32, index: i32) -> S;
}

/** The Faust modules' sample: f64 for a patch compiled with -double, f32 by default (Faust's own default) - the
 *  adapter is built once for each (the cargo feature "single"). Their soundfiles' integers are as wide (faustwasm's
 *  Soundfile: fIntSize = fSampleSize). */
#[cfg(not(feature = "single"))]
type S = f64;
#[cfg(feature = "single")]
type S = f32;
#[cfg(not(feature = "single"))]
type I = i64;
#[cfg(feature = "single")]
type I = i32;
const SB: usize = core::mem::size_of::<S>();
/** The single build says so (an export of its own): a build of the package merges a patch only with its precision's. */
#[cfg(feature = "single")]
#[no_mangle]
pub extern "C" fn faustwasm_webclap_single() -> i32 {
    1
}
unsafe fn voice_set(dsp: u32, index: i32, value: f64) {
    voice_set_raw(dsp, index, value as S)
}
unsafe fn voice_get(dsp: u32, index: i32) -> f64 {
    voice_get_raw(dsp, index) as f64
}
unsafe fn effect_set(dsp: u32, index: i32, value: f64) {
    effect_set_raw(dsp, index, value as S)
}
unsafe fn effect_get(dsp: u32, index: i32) -> f64 {
    effect_get_raw(dsp, index) as f64
}

// ---- the maths the Faust modules import from "env" (the merge names this module "env") --------------------------------
macro_rules! math1 {
    ($($export:literal $name:ident $f:path),*) => { $( #[export_name = $export] pub extern "C" fn $name(x: f64) -> f64 { $f(x) } )* };
}
macro_rules! math2 {
    ($($export:literal $name:ident $f:path),*) => { $( #[export_name = $export] pub extern "C" fn $name(x: f64, y: f64) -> f64 { $f(x, y) } )* };
}
math1!("_acos" m_acos libm::acos, "_asin" m_asin libm::asin, "_atan" m_atan libm::atan, "_cos" m_cos libm::cos,
       "_exp" m_exp libm::exp, "_log" m_log libm::log, "_log10" m_log10 libm::log10, "_sin" m_sin libm::sin,
       "_tan" m_tan libm::tan, "_acosh" m_acosh libm::acosh, "_asinh" m_asinh libm::asinh, "_atanh" m_atanh libm::atanh,
       "_cosh" m_cosh libm::cosh, "_sinh" m_sinh libm::sinh, "_tanh" m_tanh libm::tanh, "_ceil" m_ceil libm::ceil,
       "_floor" m_floor libm::floor, "_sqrt" m_sqrt libm::sqrt);
math2!("_atan2" m_atan2 libm::atan2, "_fmod" m_fmod libm::fmod, "_pow" m_pow libm::pow);

// faustwasm's float set (createWasmImport): JavaScript's Math on the float, in double, rounded back - so here: the
// double function on the float, rounded (not libm's f32 ones: other last bits, and its expf is slow where it
// underflows, measured 26.11.)
macro_rules! math1f {
    ($($export:literal $name:ident $f:path),*) => { $( #[export_name = $export] pub extern "C" fn $name(x: f32) -> f32 { $f(x as f64) as f32 } )* };
}
macro_rules! math2f {
    ($($export:literal $name:ident $f:path),*) => { $( #[export_name = $export] pub extern "C" fn $name(x: f32, y: f32) -> f32 { $f(x as f64, y as f64) as f32 } )* };
}
math1f!("_acosf" f_acos libm::acos, "_asinf" f_asin libm::asin, "_atanf" f_atan libm::atan, "_cosf" f_cos libm::cos,
        "_expf" f_exp libm::exp, "_logf" f_log libm::log, "_log10f" f_log10 libm::log10, "_sinf" f_sin libm::sin,
        "_tanf" f_tan libm::tan, "_acoshf" f_acosh libm::acosh, "_asinhf" f_asinh libm::asinh, "_atanhf" f_atanh libm::atanh,
        "_coshf" f_cosh libm::cosh, "_sinhf" f_sinh libm::sinh, "_tanhf" f_tanh libm::tanh, "_ceilf" f_ceil libm::ceil,
        "_floorf" f_floor libm::floor, "_sqrtf" f_sqrt libm::sqrt, "_roundf" f_round js_round);
math2f!("_atan2f" f_atan2 libm::atan2, "_fmodf" f_fmod libm::fmod, "_powf" f_pow libm::pow, "_remainderf" f_rem m_rem,
        "_max_f" f_max m_max, "_min_f" f_min m_min, "_copysignf" f_copysign m_copysign);
#[export_name = "_isnanf"]
pub extern "C" fn f_isnan(x: f32) -> i32 {
    x.is_nan() as i32
}
#[export_name = "_isinff"]
pub extern "C" fn f_isinf(x: f32) -> i32 {
    !x.is_finite() as i32
}

// The rest of faustwasm's "env" (FaustWasmInstantiator.createWasmImport, its double set), as faustwasm computes them —
// a patch that uses one imports it (the master analysis' abs: "_abs"), and a name missing failed the plugin's build.
/** Math.round: half up (−2.5 → −2), not libm's half away from zero. */
fn js_round(x: f64) -> f64 {
    let r = libm::floor(x);
    if x - r >= 0.5 { r + 1.0 } else { r }
}
#[export_name = "_round"]
pub extern "C" fn m_round(x: f64) -> f64 {
    js_round(x)
}
/** faustwasm's remainder: x − Math.round(x / y)·y (not IEEE's, which rounds half to even). */
#[export_name = "_remainder"]
pub extern "C" fn m_rem(x: f64, y: f64) -> f64 {
    x - js_round(x / y) * y
}
/** The integer abs (i32). */
#[export_name = "_abs"]
pub extern "C" fn m_abs(x: i32) -> i32 {
    x.wrapping_abs()
}
#[export_name = "_max_"]
pub extern "C" fn m_max(x: f64, y: f64) -> f64 {
    if x.is_nan() || y.is_nan() { f64::NAN } else if x > y { x } else { y }
}
#[export_name = "_min_"]
pub extern "C" fn m_min(x: f64, y: f64) -> f64 {
    if x.is_nan() || y.is_nan() { f64::NAN } else if x < y { x } else { y }
}
#[export_name = "_isnan"]
pub extern "C" fn m_isnan(x: f64) -> i32 {
    x.is_nan() as i32
}
#[export_name = "_isinf"]
pub extern "C" fn m_isinf(x: f64) -> i32 {
    !x.is_finite() as i32
}
/** faustwasm's copysign: x when its sign is y's, else −x (Math.sign: 0 has its own). */
#[export_name = "_copysign"]
pub extern "C" fn m_copysign(x: f64, y: f64) -> f64 {
    let sign = |v: f64| if v > 0.0 { 1 } else if v < 0.0 { -1 } else { 0 };
    if sign(x) == sign(y) { x } else { -x }
}

// ---- the patch, as it is written in (little endian) ---------------------------------------------------------------------
// 0 magic[8] | 8 flags (1: an instrument) | 12 faust_size | 16 effect_size | 20 voices | 24 faust_in | 28 faust_out | 32 out
// 36 freq | 40 gain | 44 gate | 48 menus u32, 52 their table u32 | 56 key | 60 vel  (indices in the "faust" module, NONE when absent)
// 64 params | 68 id[64] | 132 name[64] | 196 vendor[64] | 260 version[16] | 276, 280 unused
// 284 ui u32 (1: the package carries a page — clap.gui + clap.webview) | 288 tail f64 (seconds; < 0: endless)
// 296 ui width u32 | 300 ui height u32 | 304 unused
// 308 samples u32, 312 their length u32 — the segment of the patch's soundfiles (faustwasm-webclap samples.ts; 0, 0 without)
// 316 the patch's MIDI channel u32 ([midichannel:N]: 1..16; 0 every channel)
// 320 freq[128] f64 — each MIDI key's frequency as faustwasm computes it (its pow, not ours: the same last bit)
// 1344 params × { 0 target u32 (0 "faust", 1 "effect"), 4 index u32, 8 min f64, 16 max f64, 24 init f64, 32 step f64,
//                40 name[32], 72 unit[16], 88 flags u32 (1 stepped, PARAM_OUTPUT a bargraph, PARAM_HIDDEN [hidden:1]),
//                92 clap id u32 (a hash of its Faust path: stable), 96 module[64] (the groups it lies in, `a/b`) }
//                — the controls, then the bargraphs: no CLAP params, told the page only (a bargraph's target: 0 "faust",
//                read from voice 0, 1 "effect" — as faustwasm reads a poly patch's output from its effect, else voice 0)
// the menus' table (config 52, from the block's start): menus × { 0 param u32 (its place above), 8 value f64, 16 label[24] }
// — a control's named values (`[style:menu{…}]`, `[style:radio{…}]`)
// (64 KB: about 400 controls)
pub const CFG_LEN: usize = 65536;
const CFG_FREQ: usize = 320;
const CFG_PARAMS: usize = 1344;
const CFG_PARAM: usize = 160;
const CFG_MENU: usize = 40;
const MAX_PARAMS: usize = (CFG_LEN - CFG_PARAMS) / CFG_PARAM;
const NONE: u32 = u32::MAX;
const MAX_VOICES: usize = 32;
const MAX_CH: usize = 8;
/** faustwasm's VOICE_STOP_LEVEL: a released voice whose RMS over a block falls below it (-90 dB) is free. */
const STOP_LEVEL: f64 = 3162e-8;

#[no_mangle]
pub static mut FAUSTWASM_WEBCLAP_CONFIG: [u8; CFG_LEN] = {
    let mut a = [0xAAu8; CFG_LEN];
    let m = *b"FAUSTWC2";
    let mut i = 0;
    while i < 8 {
        a[i] = m[i];
        i += 1;
    }
    a
};

unsafe fn cfg(off: usize) -> *const u8 {
    ptr::addr_of!(FAUSTWASM_WEBCLAP_CONFIG).cast::<u8>().add(off)
}
unsafe fn cfg_u32(off: usize) -> u32 {
    let mut b = [0u8; 4];
    let mut i = 0;
    while i < 4 {
        b[i] = ptr::read_volatile(cfg(off + i));
        i += 1;
    }
    u32::from_le_bytes(b)
}
unsafe fn cfg_f64(off: usize) -> f64 {
    f64::from_bits(cfg_u32(off) as u64 | (cfg_u32(off + 4) as u64) << 32)
}
unsafe fn instrument() -> bool {
    cfg_u32(8) & 1 != 0
}
unsafe fn params() -> usize {
    (cfg_u32(64) as usize).min(MAX_PARAMS)
}
unsafe fn voices() -> usize {
    if instrument() { (cfg_u32(20) as usize).clamp(1, MAX_VOICES) } else { 1 }
}
unsafe fn faust_in() -> usize {
    (cfg_u32(24) as usize).min(MAX_CH)
}
unsafe fn faust_out() -> usize {
    (cfg_u32(28) as usize).clamp(1, MAX_CH)
}
unsafe fn out_channels() -> usize {
    (cfg_u32(32) as usize).clamp(1, MAX_CH)
}
unsafe fn param(i: usize) -> usize {
    CFG_PARAMS + i * CFG_PARAM
}
unsafe fn param_id(i: usize) -> u32 {
    cfg_u32(param(i) + 92)
}
/** A control by its CLAP id — its place in the config; usize::MAX when there is none — a bargraph is none: it is no param (CLAP's params are the host's to control, params.h),
 *  only the page is told its value). */
unsafe fn index_of(id: u32) -> usize {
    let mut i = 0;
    while i < params() {
        if param_id(i) == id && !is_output(i) {
            return i;
        }
        i += 1;
    }
    usize::MAX
}
unsafe fn has_ui() -> bool {
    cfg_u32(284) & 1 != 0
}

// ---- malloc and free ---------------------------------------------------------------------------------------------------
// The module's memory is the plugins' and the host's: each instance takes its voices, its effect and its buffers here, and
// a host its own bits (the wclap-bridge its arenas, a test host its structs) — and gives them back. Each block carries a
// 16-byte head: its size class, or its size. Small blocks (head included, up to 64 KiB) come in powers of two and go back
// to their class's list: malloc and free take the same few steps whatever was freed before (none of it is called while a
// block plays — init, activate and destroy are the main thread's). Large ones (a long delay, a sample) keep their size;
// a freed one is taken again by a request that fits it at least half-full, so a plugin made again finds its blocks.
extern "C" {
    static __heap_base: u8;
}
static mut BRK: usize = 0;
const HEAD: usize = 16;
const SMALL_CLASSES: usize = 17; // 1 << 16 = 64 KiB
/** The freed small blocks of each class (2^k bytes, head included): each points to the next in its first word. */
static mut SMALL_FREE: [usize; SMALL_CLASSES] = [0; SMALL_CLASSES];
/** The freed large blocks: each points to the next in its first word (its size is in its head). */
static mut LARGE_FREE: usize = 0;
/** A head's mark for a large block (its size is the rest); a small one's head holds its class. */
const LARGE: usize = 1 << 31;

unsafe fn grow_to(size: usize) -> usize {
    if BRK == 0 {
        // (above the samples' segment when the build put one past the heap's start)
        BRK = (ptr::addr_of!(__heap_base) as usize).max(samples_span().1);
    }
    // (checked: on wasm32 a huge size wrapped `end` below BRK — the block handed out overlapped live memory, and
    // malloc is exported; review 2026-11-20, R1)
    let Some(end) = ((BRK + 15) & !15).checked_add(size) else { return 0 };
    let start = (BRK + 15) & !15;
    let have = core::arch::wasm32::memory_size(0) * 65536;
    if end > have && core::arch::wasm32::memory_grow(0, (end - have + 65535) / 65536) == usize::MAX {
        return 0;
    }
    BRK = end;
    start
}

#[no_mangle]
pub unsafe extern "C" fn malloc(size: usize) -> *mut c_void {
    let Some(need) = size.max(1).checked_add(HEAD) else { return ptr::null_mut() };
    let block;
    if need <= 1 << (SMALL_CLASSES - 1) {
        let mut k = 5; // 32 bytes at least
        while (1usize << k) < need {
            k += 1;
        }
        block = if SMALL_FREE[k] != 0 {
            let b = SMALL_FREE[k];
            SMALL_FREE[k] = *(b as *const usize);
            b
        } else {
            grow_to(1 << k)
        };
        if block == 0 {
            return ptr::null_mut();
        }
        *(block as *mut usize) = k;
    } else {
        // a freed large block it fills at least half
        let (mut prev, mut at) = (0usize, LARGE_FREE);
        while at != 0 {
            let have = *((at + 4) as *const usize);
            if have >= need && have / 2 <= need {
                break;
            }
            prev = at;
            at = *(at as *const usize);
        }
        block = if at != 0 {
            let next = *(at as *const usize);
            if prev == 0 { LARGE_FREE = next } else { *(prev as *mut usize) = next }
            at
        } else {
            let b = grow_to(need);
            if b == 0 {
                return ptr::null_mut();
            }
            *((b + 4) as *mut usize) = need;
            b
        };
        *(block as *mut usize) = LARGE;
    }
    (block + HEAD) as *mut c_void
}

#[no_mangle]
pub unsafe extern "C" fn free(p: *mut c_void) {
    if p.is_null() {
        return;
    }
    let block = p as usize - HEAD;
    let mark = *(block as *const usize);
    if mark == LARGE {
        *(block as *mut usize) = LARGE_FREE;
        LARGE_FREE = block;
    } else if mark < SMALL_CLASSES {
        *(block as *mut usize) = SMALL_FREE[mark];
        SMALL_FREE[mark] = block;
    }
}

// ---- CLAP, the part used (C ABI, wasm32) -------------------------------------------------------------------------------
#[repr(C)]
#[derive(Clone, Copy)]
pub struct clap_version {
    major: u32,
    minor: u32,
    revision: u32,
}
const VERSION: clap_version = clap_version { major: 1, minor: 2, revision: 7 };

#[repr(C)]
pub struct clap_plugin_entry {
    clap_version: clap_version,
    init: unsafe extern "C" fn(*const c_char) -> bool,
    deinit: unsafe extern "C" fn(),
    get_factory: unsafe extern "C" fn(*const c_char) -> *const c_void,
}
#[repr(C)]
pub struct clap_plugin_factory {
    get_plugin_count: unsafe extern "C" fn(*const clap_plugin_factory) -> u32,
    get_plugin_descriptor: unsafe extern "C" fn(*const clap_plugin_factory, u32) -> *const clap_plugin_descriptor,
    create_plugin: unsafe extern "C" fn(*const clap_plugin_factory, *const c_void, *const c_char) -> *const clap_plugin,
}
#[repr(C)]
pub struct clap_plugin_descriptor {
    clap_version: clap_version,
    id: *const c_char,
    name: *const c_char,
    vendor: *const c_char,
    url: *const c_char,
    manual_url: *const c_char,
    support_url: *const c_char,
    version: *const c_char,
    description: *const c_char,
    features: *const *const c_char,
}
#[repr(C)]
pub struct clap_plugin {
    desc: *const clap_plugin_descriptor,
    plugin_data: *mut c_void,
    init: unsafe extern "C" fn(*const clap_plugin) -> bool,
    destroy: unsafe extern "C" fn(*const clap_plugin),
    activate: unsafe extern "C" fn(*const clap_plugin, f64, u32, u32) -> bool,
    deactivate: unsafe extern "C" fn(*const clap_plugin),
    start_processing: unsafe extern "C" fn(*const clap_plugin) -> bool,
    stop_processing: unsafe extern "C" fn(*const clap_plugin),
    reset: unsafe extern "C" fn(*const clap_plugin),
    process: unsafe extern "C" fn(*const clap_plugin, *const clap_process) -> i32,
    get_extension: unsafe extern "C" fn(*const clap_plugin, *const c_char) -> *const c_void,
    on_main_thread: unsafe extern "C" fn(*const clap_plugin),
}
#[repr(C)]
pub struct clap_audio_buffer {
    data32: *mut *mut f32,
    data64: *mut *mut f64,
    channel_count: u32,
    latency: u32,
    constant_mask: u64,
}
#[repr(C)]
pub struct clap_event_header {
    size: u32,
    time: u32,
    space_id: u16,
    type_: u16,
    flags: u32,
}
const EV_NOTE_ON: u16 = 0;
const EV_NOTE_OFF: u16 = 1;
const EV_NOTE_CHOKE: u16 = 2;
const EV_PARAM_VALUE: u16 = 5;
const EV_PARAM_GESTURE_BEGIN: u16 = 7;
const EV_PARAM_GESTURE_END: u16 = 8;
const EV_TRANSPORT: u16 = 9;
const EV_MIDI: u16 = 10;

#[repr(C)]
pub struct clap_event_note {
    header: clap_event_header,
    note_id: i32,
    port_index: i16,
    channel: i16,
    key: i16,
    velocity: f64,
}
#[repr(C)]
pub struct clap_event_param_value {
    header: clap_event_header,
    param_id: u32,
    cookie: *mut c_void,
    note_id: i32,
    port_index: i16,
    channel: i16,
    key: i16,
    value: f64,
}
#[repr(C)]
pub struct clap_event_param_gesture {
    header: clap_event_header,
    param_id: u32,
}
#[repr(C)]
pub struct clap_output_events {
    ctx: *mut c_void,
    try_push: unsafe extern "C" fn(*const clap_output_events, *const clap_event_header) -> bool,
}
#[repr(C)]
pub struct clap_event_midi {
    header: clap_event_header,
    port_index: u16,
    data: [u8; 3],
}
#[repr(C)]
pub struct clap_event_transport {
    header: clap_event_header,
    flags: u32,
    song_pos_beats: i64,
    song_pos_seconds: i64,
    tempo: f64,
}
const TRANSPORT_HAS_TEMPO: u32 = 1;
const TRANSPORT_HAS_BEATS_TIMELINE: u32 = 1 << 1;
const TRANSPORT_IS_PLAYING: u32 = 1 << 4;

#[repr(C)]
pub struct clap_input_events {
    ctx: *mut c_void,
    size: unsafe extern "C" fn(*const clap_input_events) -> u32,
    get: unsafe extern "C" fn(*const clap_input_events, u32) -> *const clap_event_header,
}
#[repr(C)]
pub struct clap_process {
    steady_time: i64,
    frames_count: u32,
    transport: *const clap_event_transport,
    audio_inputs: *const clap_audio_buffer,
    audio_outputs: *mut clap_audio_buffer,
    audio_inputs_count: u32,
    audio_outputs_count: u32,
    in_events: *const clap_input_events,
    out_events: *const clap_output_events,
}
#[repr(C)]
pub struct clap_audio_port_info {
    id: u32,
    name: [c_char; 256],
    flags: u32,
    channel_count: u32,
    port_type: *const c_char,
    in_place_pair: u32,
}
#[repr(C)]
pub struct clap_plugin_audio_ports {
    count: unsafe extern "C" fn(*const clap_plugin, bool) -> u32,
    get: unsafe extern "C" fn(*const clap_plugin, u32, bool, *mut clap_audio_port_info) -> bool,
}
#[repr(C)]
pub struct clap_note_port_info {
    id: u32,
    supported_dialects: u32,
    preferred_dialect: u32,
    name: [c_char; 256],
}
#[repr(C)]
pub struct clap_plugin_note_ports {
    count: unsafe extern "C" fn(*const clap_plugin, bool) -> u32,
    get: unsafe extern "C" fn(*const clap_plugin, u32, bool, *mut clap_note_port_info) -> bool,
}
#[repr(C)]
pub struct clap_param_info {
    id: u32,
    flags: u32,
    cookie: *mut c_void,
    name: [c_char; 256],
    module: [c_char; 1024],
    min_value: f64,
    max_value: f64,
    default_value: f64,
}
#[repr(C)]
pub struct clap_plugin_params {
    count: unsafe extern "C" fn(*const clap_plugin) -> u32,
    get_info: unsafe extern "C" fn(*const clap_plugin, u32, *mut clap_param_info) -> bool,
    get_value: unsafe extern "C" fn(*const clap_plugin, u32, *mut f64) -> bool,
    value_to_text: unsafe extern "C" fn(*const clap_plugin, u32, f64, *mut c_char, u32) -> bool,
    text_to_value: unsafe extern "C" fn(*const clap_plugin, u32, *const c_char, *mut f64) -> bool,
    flush: unsafe extern "C" fn(*const clap_plugin, *const clap_input_events, *const clap_output_events),
}
#[repr(C)]
pub struct clap_plugin_latency {
    get: unsafe extern "C" fn(*const clap_plugin) -> u32,
}
#[repr(C)]
pub struct clap_plugin_tail {
    get: unsafe extern "C" fn(*const clap_plugin) -> u32,
}
#[repr(C)]
pub struct clap_plugin_gui {
    is_api_supported: unsafe extern "C" fn(*const clap_plugin, *const c_char, bool) -> bool,
    get_preferred_api: unsafe extern "C" fn(*const clap_plugin, *mut *const c_char, *mut bool) -> bool,
    create: unsafe extern "C" fn(*const clap_plugin, *const c_char, bool) -> bool,
    destroy: unsafe extern "C" fn(*const clap_plugin),
    set_scale: unsafe extern "C" fn(*const clap_plugin, f64) -> bool,
    get_size: unsafe extern "C" fn(*const clap_plugin, *mut u32, *mut u32) -> bool,
    can_resize: unsafe extern "C" fn(*const clap_plugin) -> bool,
    get_resize_hints: unsafe extern "C" fn(*const clap_plugin, *mut c_void) -> bool,
    adjust_size: unsafe extern "C" fn(*const clap_plugin, *mut u32, *mut u32) -> bool,
    set_size: unsafe extern "C" fn(*const clap_plugin, u32, u32) -> bool,
    set_parent: unsafe extern "C" fn(*const clap_plugin, *const c_void) -> bool,
    set_transient: unsafe extern "C" fn(*const clap_plugin, *const c_void) -> bool,
    suggest_title: unsafe extern "C" fn(*const clap_plugin, *const c_char),
    show: unsafe extern "C" fn(*const clap_plugin) -> bool,
    hide: unsafe extern "C" fn(*const clap_plugin) -> bool,
}
#[repr(C)]
pub struct clap_plugin_webview {
    get_uri: unsafe extern "C" fn(*const clap_plugin, *mut c_char, u32) -> i32,
    get_resource: unsafe extern "C" fn(*const clap_plugin, *const c_char, *mut c_char, u32, *const clap_ostream) -> bool,
    receive: unsafe extern "C" fn(*const clap_plugin, *const c_void, u32) -> bool,
}
#[repr(C)]
pub struct clap_host {
    clap_version: [u32; 3],
    host_data: *mut c_void,
    name: *const c_char,
    vendor: *const c_char,
    url: *const c_char,
    version: *const c_char,
    get_extension: unsafe extern "C" fn(*const clap_host, *const c_char) -> *const c_void,
    request_restart: unsafe extern "C" fn(*const clap_host),
    request_process: unsafe extern "C" fn(*const clap_host),
    request_callback: unsafe extern "C" fn(*const clap_host),
}
#[repr(C)]
pub struct clap_host_params {
    rescan: unsafe extern "C" fn(*const clap_host, u32),
    clear: unsafe extern "C" fn(*const clap_host, u32, u32),
    request_flush: unsafe extern "C" fn(*const clap_host),
}
#[repr(C)]
pub struct clap_host_gui {
    resize_hints_changed: unsafe extern "C" fn(*const clap_host),
    request_resize: unsafe extern "C" fn(*const clap_host, u32, u32) -> bool,
    request_show: unsafe extern "C" fn(*const clap_host) -> bool,
    request_hide: unsafe extern "C" fn(*const clap_host) -> bool,
    closed: unsafe extern "C" fn(*const clap_host, bool),
}
#[repr(C)]
pub struct clap_host_webview {
    send: unsafe extern "C" fn(*const clap_host, *const c_void, u32) -> bool,
}
#[repr(C)]
pub struct clap_host_log {
    log: unsafe extern "C" fn(*const clap_host, i32, *const c_char),
}
const LOG_WARNING: i32 = 2;
const LOG_ERROR: i32 = 3;
/** Why something failed, told the host (clap.log, ext/log.h: thread-safe, as is the host's get_extension) — what would
 *  otherwise only be a `false` it cannot explain. `msg` ends in a NUL. A host without clap.log hears nothing. */
unsafe fn say(s: &Inst, severity: i32, msg: &[u8]) {
    let log = ((*s.host).get_extension)(s.host, b"clap.log\0".as_ptr().cast()) as *const clap_host_log;
    if !log.is_null() {
        ((*log).log)(s.host, severity, msg.as_ptr().cast());
    }
}
#[repr(C)]
pub struct clap_ostream {
    ctx: *mut c_void,
    write: unsafe extern "C" fn(*const clap_ostream, *const c_void, u64) -> i64,
}
#[repr(C)]
pub struct clap_istream {
    ctx: *mut c_void,
    read: unsafe extern "C" fn(*const clap_istream, *mut c_void, u64) -> i64,
}
#[repr(C)]
pub struct clap_plugin_state {
    save: unsafe extern "C" fn(*const clap_plugin, *const clap_ostream) -> bool,
    load: unsafe extern "C" fn(*const clap_plugin, *const clap_istream) -> bool,
}

// ---- the plugin's state ------------------------------------------------------------------------------------------------
/** A voice's note: playing a key (>= 0), free, released, or stolen (its next note waits for the top of a block). */
const FREE: i32 = -1;
const RELEASE: i32 = -2;
const LEGATO: i32 = -3;
#[derive(Clone, Copy)]
struct Voice {
    dsp: u32,
    cur: i32,
    next_key: i32,
    next_vel: f64,
    date: u32,
    level: f64,
    stolen: bool,
    /** The MIDI channel its note came on (0..15) — what CC 120/123 let go. */
    chan: i32,
}
const SILENT: Voice = Voice { dsp: 0, cur: FREE, next_key: -1, next_vel: 0.0, date: 0, level: 0.0, stolen: false, chan: 0 };
/** What the page did, for the host to hear at the next process or flush: a value (5), a gesture's begin (7) or end (8). */
#[derive(Clone, Copy)]
struct Pending {
    kind: u16,
    index: usize,
    value: f64,
}
const MAX_PENDING: usize = 64;
const MOVED_WORDS: usize = (MAX_PARAMS + 63) / 64;
/** The MIDI clock the host's transport gives the patch: whether a control listens to it, the samples until its next tick,
 *  and what the last tick left the controls at. */
/** An instrument's "effect" module runs once over the block, after the voices: what changes its controls while the
 *  voices play (an event, the transport's sync) waits here with its sample, and the effect is cut there — each change
 *  on its sample, as a voice's. Unchanged, the effect plays as in one piece (Faust computes on, sample by sample). */
/// As many as a block may bring (the host of this package takes at most 1024 events a block, host.ts EVENTS): at 256,
/// the 257th change of one block went to the effect at once — on the wrong sample, and nothing said it. A host that
/// sends more than this in one block still gets that: the change at once rather than lost.
const EFFECT_QUEUE: usize = 1024;
/** The voices are being played (the effect's changes wait), and the sample they have reached. */

/** One plugin instance — everything that is its own (a DAW makes several of one module: the wclap-bridge keeps one
 *  instance of the module and asks its factory for each). Its clap_plugin first: the pointer a host holds is the
 *  instance's (plugin_data points here too). What is the module's (the config, the descriptor, the samples) stays global. */
#[repr(C)]
struct Inst {
    plugin: clap_plugin,
    host: *const clap_host,
    voices: [Voice; MAX_VOICES],
    effect: u32,
    values: [f64; MAX_PARAMS],
    date: u32,
    max_frames: usize,
    in_: [u32; MAX_CH], // the host's input (an effect), as doubles
    temp: [u32; MAX_CH], // one voice's block
    mix: [u32; MAX_CH], // the voices summed (an effect: its output) — the "effect" module's input
    out: [u32; MAX_CH], // the "effect" module's output
    in_ptrs: [u32; MAX_CH],
    temp_ptrs: [u32; MAX_CH],
    mix_ptrs: [u32; MAX_CH],
    out_ptrs: [u32; MAX_CH],
    playing: bool,
    sample_rate: f64,
    /** What the page did, for the host to hear at the next process or flush. */
    pending: [Pending; MAX_PENDING],
    /** The controls MIDI moved in this block (a ctrl, the pitch wheel, a key): told the host at its end (moved_told). */
    moved: [u64; MOVED_WORDS],
    pending_n: usize,
    /** The MIDI clock the host's transport gives the patch: whether a control listens to it, the samples until its next
     *  tick, and what the last tick left the controls at. */
    has_clock: bool,
    clock_wait: f64,
    clock_state: bool,
    /** An instrument's effect: its changes while the voices play, each with its sample (see EFFECT_QUEUE). */
    effect_changes: [(usize, i32, f64); EFFECT_QUEUE],
    effect_changes_n: usize,
    /** The voices are being played (the effect's changes wait), and the sample they have reached. */
    in_voices: bool,
    voices_at: usize,
    transport_bpm: f64,
    transport_beat: f64,
    /** The song position (`[midi:songpos]`): whether a control listens; the samples played since activate, the first
     *  of this block; where and at which beat the host's transport last said where it is. */
    has_songpos: bool,
    samples: f64,
    pos_at: f64,
    pos_beat: f64,
    pos_known: bool,
    /** The place of the next tick of the clock, in ticks (24 a quarter, whole: exact) — `[midi:songpos]` becomes it ÷ 6
     *  at that tick. */
    next_tick: f64,
    told: [u8; TOLD_HEAD + MAX_PARAMS * 12],
    /** Whether it may tell the host to stop calling it (CLAP_PROCESS_SLEEP), set at init (see `may_sleep`), and the
     *  samples it has been quiet for: no input, no voice sounding. */
    sleeps: bool,
    quiet_for: f64,
    /** Its page's size now (clap.gui set_size, or a resize the host took); 0: the size it was built with. */
    gui_w: u32,
    gui_h: u32,
}
/** The instance a host's plugin pointer is. */
unsafe fn inst<'a>(p: *const clap_plugin) -> &'a mut Inst {
    &mut *(p as *mut Inst)
}

static FEATURE_INSTRUMENT: &[u8] = b"instrument\0";
static FEATURE_SYNTH: &[u8] = b"synthesizer\0";
static FEATURE_EFFECT: &[u8] = b"audio-effect\0";
static mut FEATURES: [*const c_char; 3] = [ptr::null(), ptr::null(), ptr::null()];
static EMPTY: &[u8] = b"\0";
static STEREO: &[u8] = b"stereo\0";
static MONO: &[u8] = b"mono\0";

static mut DESCRIPTOR: clap_plugin_descriptor = clap_plugin_descriptor {
    clap_version: VERSION,
    id: ptr::null(),
    name: ptr::null(),
    vendor: ptr::null(),
    url: ptr::null(),
    manual_url: ptr::null(),
    support_url: ptr::null(),
    version: ptr::null(),
    description: ptr::null(),
    features: ptr::null(),
};
/** Each instance's functions (its desc set as the factory makes it). */
const PLUGIN_FNS: clap_plugin = clap_plugin {
    desc: ptr::null(),
    plugin_data: ptr::null_mut(),
    init: plugin_init,
    destroy: plugin_destroy,
    activate: plugin_activate,
    deactivate: plugin_nothing,
    start_processing: plugin_true,
    stop_processing: plugin_nothing,
    reset: plugin_reset,
    process: plugin_process,
    get_extension: plugin_get_extension,
    on_main_thread: plugin_nothing,
};

unsafe fn streq(a: *const c_char, b: &[u8]) -> bool {
    if a.is_null() {
        return false;
    }
    let mut i = 0;
    while i < b.len() {
        if *a.add(i) as u8 != b[i] {
            return false;
        }
        i += 1;
    }
    true
}
unsafe fn copy_text(to: *mut c_char, cap: usize, from: *const u8, len: usize) {
    let mut i = 0;
    while i + 1 < cap && i < len {
        let c = ptr::read_volatile(from.add(i));
        if c == 0 {
            break;
        }
        *to.add(i) = c as c_char;
        i += 1;
    }
    *to.add(i) = 0;
}

unsafe fn set_all(s: &mut Inst, index: u32, value: f64) {
    if index == NONE {
        return;
    }
    let mut v = 0;
    while v < voices() {
        voice_set(s.voices[v].dsp, index as i32, value);
        v += 1;
    }
}
unsafe fn is_output(i: usize) -> bool {
    cfg_u32(param(i) + 88) & PARAM_OUTPUT != 0
}
unsafe fn apply(s: &mut Inst, id: usize, value: f64) {
    // (an output is the patch's to tell: a host, the page, a state or a controller sets none)
    if is_output(id) {
        return;
    }
    let at = param(id);
    s.values[id] = value;
    if cfg_u32(at) == 0 {
        set_all(s, cfg_u32(at + 4), value);
    } else if s.in_voices && s.effect_changes_n < EFFECT_QUEUE {
        s.effect_changes[s.effect_changes_n] = (s.voices_at, cfg_u32(at + 4) as i32, value);
        s.effect_changes_n += 1;
    } else {
        effect_set(s.effect, cfg_u32(at + 4) as i32, value);
    }
}

// ---- samples: faustwasm's soundfiles, made from the segment the build carried (faustwasm-webclap samples.ts) ------------------
const MAX_SOUNDFILES: usize = 16;
/** faustwasm's Soundfile.MAX_SOUNDFILE_PARTS, and what it gives a part it has no file for. */
const SF_PARTS: usize = 256;
const SF_EMPTY_FRAMES: usize = 1024;
const SF_EMPTY_RATE: i64 = 44100;
/** Each soundfile: its zone in the "faust" module's DSP, and its structure. */
static mut SOUNDFILES: [(u32, u32); MAX_SOUNDFILES] = [(0, 0); MAX_SOUNDFILES];
static mut N_SOUNDFILES: usize = 0;
/** The soundfiles are the module's (read only): made by the first instance, every voice of every instance points at them. */
static mut SOUNDFILES_MADE: bool = false;

unsafe fn rd(at: usize) -> u32 {
    ptr::read_unaligned(at as *const u32)
}
/** The samples' segment: where it begins and where it ends (0, 0 without). */
unsafe fn samples_span() -> (usize, usize) {
    let at = cfg_u32(308) as usize;
    (at, at + cfg_u32(312) as usize)
}
/** faustwasm's Soundfile for each soundfile of the segment (lengths, rates and offsets as wide as a sample - i64 with
 *  -double, i32 else -, the samples S): one
 *  buffer a channel holding the parts one after another, then the parts it has no file for (1024 silent frames each). */
unsafe fn make_soundfiles() -> bool {
    let (base, end) = samples_span();
    if end == base || SOUNDFILES_MADE {
        return true;
    }
    let n = (rd(base) as usize).min(MAX_SOUNDFILES);
    let mut k = 0;
    while k < n {
        let e = base + 4 + k * 16;
        let parts = (rd(e + 4) as usize).min(SF_PARTS);
        let chans = (rd(e + 8) as usize).max(1);
        let table = base + rd(e + 12) as usize;
        let mut total = (SF_PARTS - parts) * SF_EMPTY_FRAMES;
        let mut p = 0;
        while p < parts {
            total += rd(table + p * 16) as usize;
            p += 1;
        }
        let head = malloc(28) as usize;
        let lengths = malloc(SF_PARTS * SB) as usize;
        let rates = malloc(SF_PARTS * SB) as usize;
        let offsets = malloc(SF_PARTS * SB) as usize;
        let buffers = malloc(chans * 4) as usize;
        if head == 0 || lengths == 0 || rates == 0 || offsets == 0 || buffers == 0 {
            return false;
        }
        let mut c = 0;
        while c < chans {
            let Some(bytes) = total.checked_mul(SB) else { return false };
            let b = malloc(bytes) as usize;
            if b == 0 {
                return false;
            }
            ptr::write_unaligned((buffers + c * 4) as *mut u32, b as u32);
            c += 1;
        }
        // (24: faustwasm's flag of a double soundfile)
        for (off, v) in [(0, buffers), (4, lengths), (8, rates), (12, offsets), (16, chans), (20, parts), (24, (SB == 8) as usize)] {
            ptr::write_unaligned((head + off) as *mut u32, v as u32);
        }
        let mut offset = 0usize;
        let mut p = 0;
        while p < SF_PARTS {
            let (frames, rate) = if p < parts {
                let t = table + p * 16;
                let (frames, from) = (rd(t) as usize, base + rd(t + 12) as usize);
                let mut c = 0;
                while c < (rd(t + 8) as usize).min(chans) {
                    let to = rd(buffers + c * 4) as usize + offset * SB;
                    let mut i = 0;
                    while i < frames {
                        let x = ptr::read_unaligned((from + (c * frames + i) * 4) as *const f32);
                        ptr::write_unaligned((to + i * SB) as *mut S, x as S);
                        i += 1;
                    }
                    c += 1;
                }
                (frames, rd(t + 4) as I)
            } else {
                (SF_EMPTY_FRAMES, SF_EMPTY_RATE as I)
            };
            ptr::write_unaligned((lengths + p * SB) as *mut I, frames as I);
            ptr::write_unaligned((rates + p * SB) as *mut I, rate);
            ptr::write_unaligned((offsets + p * SB) as *mut I, offset as I);
            offset += frames;
            p += 1;
        }
        SOUNDFILES[k] = (rd(e), head as u32);
        k += 1;
    }
    N_SOUNDFILES = n;
    SOUNDFILES_MADE = true;
    true
}

unsafe fn start(s: &mut Inst, sample_rate: i32, fresh: bool) {
    s.quiet_for = 0.0;
    let mut v = 0;
    while v < voices() {
        voice_init(s.voices[v].dsp, sample_rate);
        let dsp = s.voices[v].dsp;
        s.voices[v] = Voice { dsp, ..SILENT };
        // (its soundfiles after its init, as faustwasm gives them — all voices the same)
        let mut k = 0;
        while k < N_SOUNDFILES {
            ptr::write_unaligned((dsp + SOUNDFILES[k].0) as *mut u32, SOUNDFILES[k].1);
            k += 1;
        }
        v += 1;
    }
    effect_init(s.effect, sample_rate);
    let mut i = 0;
    while i < params() {
        apply(s, i, if fresh { cfg_f64(param(i) + 24) } else { s.values[i] });
        i += 1;
    }
}

unsafe extern "C" fn plugin_init(p: *const clap_plugin) -> bool {
    let s = inst(p);
    let size = cfg_u32(12) as usize;
    let mut v = 0;
    while v < voices() {
        s.voices[v].dsp = malloc(size) as u32;
        if s.voices[v].dsp == 0 {
            say(s, LOG_ERROR, b"faustwasm-webclap: init: no memory for a voice (the module's memory maximum is reached)\0");
            return false;
        }
        v += 1;
    }
    s.effect = malloc(cfg_u32(16) as usize) as u32;
    if s.effect == 0 {
        say(s, LOG_ERROR, b"faustwasm-webclap: init: no memory for the effect (the module's memory maximum is reached)\0");
        return false;
    }
    if !make_soundfiles() {
        say(s, LOG_ERROR, b"faustwasm-webclap: init: no memory for the samples (the module's memory maximum is reached)\0");
        return false;
    }
    s.has_clock = sync_controls(s, SYNC_CLOCK, None);
    s.has_songpos = sync_controls(s, SYNC_SONGPOS, None);
    s.sleeps = may_sleep(s);
    start(s, 48000, true);
    true
}
unsafe extern "C" fn plugin_activate(p: *const clap_plugin, sample_rate: f64, _min: u32, max: u32) -> bool {
    let s = inst(p);
    s.sample_rate = sample_rate;
    if max as usize > s.max_frames {
        s.max_frames = max as usize;
        let mut c = 0;
        while c < MAX_CH {
            // (the smaller ones it had go back)
            for b in [s.in_[c], s.temp[c], s.mix[c], s.out[c]] {
                free(b as *mut c_void);
            }
            s.in_[c] = malloc(SB * s.max_frames) as u32;
            s.temp[c] = malloc(SB * s.max_frames) as u32;
            s.mix[c] = malloc(SB * s.max_frames) as u32;
            s.out[c] = malloc(SB * s.max_frames) as u32;
            if s.in_[c] == 0 || s.temp[c] == 0 || s.mix[c] == 0 || s.out[c] == 0 {
                // (the memory's maximum reached: a later activate makes them again)
                s.max_frames = 0;
                say(s, LOG_ERROR, b"faustwasm-webclap: activate: no memory for the audio buffers (the module's memory maximum is reached; fewer frames may fit)\0");
                return false;
            }
            c += 1;
        }
    }
    start(s, sample_rate as i32, false);
    true
}
unsafe extern "C" fn plugin_nothing(_p: *const clap_plugin) {}
/** The instance gone: what it took goes back — its voices, its effect, its buffers, itself (the soundfiles are the
 *  module's). */
unsafe extern "C" fn plugin_destroy(p: *const clap_plugin) {
    let s = inst(p);
    let mut v = 0;
    while v < MAX_VOICES {
        free(s.voices[v].dsp as *mut c_void);
        v += 1;
    }
    free(s.effect as *mut c_void);
    let mut c = 0;
    while c < MAX_CH {
        for b in [s.in_[c], s.temp[c], s.mix[c], s.out[c]] {
            free(b as *mut c_void);
        }
        c += 1;
    }
    free(p as *mut c_void);
}
unsafe extern "C" fn plugin_true(_p: *const clap_plugin) -> bool {
    true
}
/** clap plugin.h: "Clears all buffers, performs a full reset of the processing state (filters, oscillators, envelopes,
 *  lfo, ...) and kills all voices. The parameter's value remain unchanged." — the voices and the effect initialised again
 *  (Faust's init: its delays, counters and soundfile reads from the start), the params at their values, and what this
 *  adapter keeps of the transport as a new instance has it: not playing, no song position, no clock — so the next play
 *  is a start again (`[midi:start]`, fwsync's reset). It only let the voices go, and a host that stopped calling process
 *  while its transport stopped (a plugin kept between plays) got one that still thought it played: no start, every
 *  counter where it was (26.11.). */
unsafe extern "C" fn plugin_reset(p: *const clap_plugin) {
    let s = inst(p);
    // (the controls the transport plays are this adapter's, not the host's: back where a new instance has them — and a
    // `[midi:key N]` held: in a patch without voices that control is the voice, and a reset kills the voices; no
    // note-off follows a reset to let it go. `[midi:keyon]`/`[midi:keyoff]` hold a velocity, not a sounding key.)
    let mut i = 0;
    while i < params() {
        let flags = cfg_u32(param(i) + 88);
        let held_key = (flags >> 24) & 3 == KEY && (flags >> 8) & 0xFF != 0;
        if flags & (SYNC_START | SYNC_STOP | SYNC_CLOCK | SYNC_SONGPOS) != 0 || held_key {
            s.values[i] = cfg_f64(param(i) + 24);
        }
        i += 1;
    }
    start(s, s.sample_rate as i32, false);
    s.playing = false;
    s.clock_wait = 0.0;
    s.clock_state = false;
    s.effect_changes_n = 0;
    s.in_voices = false;
    s.voices_at = 0;
    s.samples = 0.0;
    s.pos_at = 0.0;
    s.pos_beat = 0.0;
    s.pos_known = false;
    s.next_tick = 0.0;
    s.moved = [0; MOVED_WORDS];
}

// ---- notes: faustwasm's poly-dsp ---------------------------------------------------------------------------------------
unsafe fn set_one(dsp: u32, off: usize, value: f64) {
    let index = cfg_u32(off);
    if index != NONE {
        voice_set(dsp, index as i32, value);
    }
}
/** A note started on a voice: its freq, gate, gain, key and velocity (MIDI 0..127) — as faustwasm's keyOn. */
unsafe fn key_on(s: &mut Inst, v: usize, key: i32, velocity: f64) {
    let dsp = s.voices[v].dsp;
    set_one(dsp, 36, cfg_f64(CFG_FREQ + 8 * (key.clamp(0, 127) as usize)));
    set_one(dsp, 44, 1.0);
    set_one(dsp, 40, velocity);
    set_one(dsp, 56, key as f64);
    set_one(dsp, 60, velocity * 127.0);
    s.voices[v].cur = key;
}
unsafe fn alloc(s: &mut Inst, v: usize, state: i32) -> usize {
    s.voices[v].date = s.date;
    s.date += 1;
    s.voices[v].cur = state;
    v
}
unsafe fn free_voice(s: &mut Inst) -> usize {
    let mut v = 0;
    while v < voices() {
        if s.voices[v].cur == FREE {
            return alloc(s, v, 0);
        }
        v += 1;
    }
    // none free: the oldest released one, else the oldest playing one — stolen, its note at the top of the next block
    let (mut release, mut playing) = (usize::MAX, usize::MAX);
    let (mut oldest_release, mut oldest_playing) = (u32::MAX, u32::MAX);
    v = 0;
    while v < voices() {
        if s.voices[v].cur == RELEASE {
            if s.voices[v].date < oldest_release {
                oldest_release = s.voices[v].date;
                release = v;
            }
        } else if s.voices[v].date < oldest_playing {
            oldest_playing = s.voices[v].date;
            playing = v;
        }
        v += 1;
    }
    alloc(s, if release != usize::MAX { release } else { playing }, LEGATO)
}
unsafe fn note_on(s: &mut Inst, key: i32, velocity: f64, chan: i32) {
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
unsafe fn end_notes(s: &mut Inst, key: i32, chan: i32, choke: bool, velocity: f64) {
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

unsafe fn note_off(s: &mut Inst, key: i32, chan: i32) {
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

// ---- MIDI onto the patch's controls, as faustwasm maps them (FaustBaseWebAudioDsp.ctrlChange / pitchWheel) -------------
// A param's flags (config +88): bit 0 stepped, bit 1 `[midi:pitchwheel]`, bits 2, 3, 4 `[midi:start]`, `[midi:stop]`, `[midi:clock]`, bit 5 its values have names, bits 8..15 its ctrl's or key's number + 1 (0:
// none), bits 16..23 its channel (0: any, else 1..16), bits 24..25 which: 0 `[midi:ctrl N]`, 1 `[midi:key N]`,
// 2 `[midi:keyon N]`, 3 `[midi:keyoff N]`. A value laid linearly onto the param's range (faustwasm's remap).
const PITCHWHEEL: u32 = 2;
const CTRL: u32 = 0;
const KEY: u32 = 1;
const KEY_ON: u32 = 2;
const KEY_OFF: u32 = 3;
/** The patch's channel (`[midichannel:N]`, config 316): 0 hears every channel, else only N (1..16) — faustwasm's
 *  acceptMidiStatus, for notes and every channel message. */
unsafe fn hears_channel(chan: i32) -> bool {
    let c = cfg_u32(316);
    c == 0 || c as i32 == chan + 1
}
/** A note onto the controls bound to its key (a patch without voices — faustwasm's keyOn / keyOff of its base dsp):
 *  `key` and `keyon` take the note-on's velocity, `keyoff` the note-off's, `key` falls to 0 as the note ends.
 *  `velocity` 0..1 (MIDI's / 127). */
unsafe fn key_controls(s: &mut Inst, chan: i32, key: i32, on: bool, velocity: f64) {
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
unsafe fn control_change(s: &mut Inst, chan: i32, ctrl: u32, value: f64) {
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
unsafe fn pitch_wheel(s: &mut Inst, chan: i32, wheel: f64) {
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
unsafe fn hears_midi() -> bool {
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
unsafe fn note(s: &mut Inst, key: i32, chan: i32, on: bool, velocity: f64) {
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
unsafe fn take_transport(s: &mut Inst, t: *const clap_event_transport) {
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
unsafe fn song_position(s: &mut Inst, started: bool) {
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

unsafe fn take_event(s: &mut Inst, h: *const clap_event_header) {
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
        _ => {}
    }
}

// ---- sound ---------------------------------------------------------------------------------------------------------------
unsafe fn pointers(ptrs: *mut [u32; MAX_CH], bufs: &[u32; MAX_CH], at: usize) {
    let mut c = 0;
    while c < MAX_CH {
        (*ptrs)[c] = bufs[c] + (SB * at) as u32;
        c += 1;
    }
}
/** One voice's `n` frames (in TEMP from `from`) added into the mix at `at` — their RMS over the channels (faustwasm's
 *  mixCheckVoice). */
unsafe fn mix_in(s: &mut Inst, n: usize, from: usize, at: usize) -> f64 {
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
unsafe fn render_stolen(s: &mut Inst, frames: usize) {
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
unsafe fn voices_into_mix(s: &mut Inst, n: usize, at: usize) {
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
unsafe fn effect_into_mix(s: &mut Inst, n: usize, at: usize) {
    if n == 0 {
        return;
    }
    pointers(ptr::addr_of_mut!(s.in_ptrs), &s.in_, at);
    pointers(ptr::addr_of_mut!(s.mix_ptrs), &s.mix, at);
    voice_compute(s.voices[0].dsp, n as i32, ptr::addr_of!(s.in_ptrs) as u32, ptr::addr_of!(s.mix_ptrs) as u32);
}
unsafe fn slice(s: &mut Inst, n: usize, at: usize) {
    if n == 0 {
        return;
    }
    if instrument() {
        voices_into_mix(s, n, at)
    } else {
        effect_into_mix(s, n, at)
    }
}

// ---- the transport: Faust's MIDI sync controls, played by the host's transport (faust/gui/MidiUI.h) ---------------------
// `[midi:start]` is 1 when the transport begins, `[midi:stop]` 0 when it ends (one checkbox often carries both), and
// `[midi:clock]` toggles on every tick of a MIDI clock — 24 a quarter note at the host's tempo, the first as it begins.
const SYNC_START: u32 = 1 << 2;
const SYNC_STOP: u32 = 1 << 3;
const SYNC_CLOCK: u32 = 1 << 4;
/** `[midi:songpos]`: the song position, in sixteenths — the place of the clock's last tick (MIDI's Song Position Pointer
 *  sets it, each tick adds a sixth: what a MIDI receiver counts itself; a patch sees a value, a jump as a jump). */
const SYNC_SONGPOS: u32 = 1 << 6;
/** The controls with this sync bit set to `value` (None: only asked) — whether there is one. */
unsafe fn sync_controls(s: &mut Inst, bit: u32, value: Option<f64>) -> bool {
    let mut any = false;
    let mut i = 0;
    while i < params() {
        if cfg_u32(param(i) + 88) & bit != 0 {
            if let Some(v) = value {
                apply(s, i, v);
            }
            any = true;
        }
        i += 1;
    }
    any
}
unsafe fn transport_changed(s: &mut Inst, playing: bool) {
    if playing {
        sync_controls(s, SYNC_START, Some(1.0));
        s.clock_wait = 0.0;
        s.clock_state = false;
    } else {
        sync_controls(s, SYNC_STOP, Some(0.0));
    }
}
/** The patch from `at` up to `to`, cut at each tick of the clock that falls between (a patch that has no clock control
 *  is not cut). */
unsafe fn run_to(s: &mut Inst, to: usize, at: &mut usize) {
    let clocked = s.playing && s.has_clock && s.transport_bpm >= 1.0;
    let period = s.sample_rate * 60.0 / (s.transport_bpm * 24.0);
    while clocked {
        let tick = *at + libm::ceil(s.clock_wait) as usize;
        if tick >= to {
            break;
        }
        slice(s, tick - *at, *at);
        s.clock_wait += period - (tick - *at) as f64;
        *at = tick;
        s.voices_at = tick;
        s.clock_state = !s.clock_state;
        if s.has_songpos {
            let at_tick = s.next_tick;
            sync_controls(s, SYNC_SONGPOS, Some(at_tick / 6.0));
            s.next_tick = at_tick + 1.0;
        }
        sync_controls(s, SYNC_CLOCK, Some(s.clock_state as u8 as f64));
    }
    if clocked {
        s.clock_wait -= (to - *at) as f64;
    }
    slice(s, to - *at, *at);
    *at = to;
}

unsafe extern "C" fn plugin_process(p: *const clap_plugin, process: *const clap_process) -> i32 {
    let s = inst(p);
    let pr = &*process;
    let frames = (pr.frames_count as usize).min(s.max_frames);
    // an instrument's effect: its changes from here on wait for their sample (the effect is played after the voices)
    s.in_voices = instrument();
    s.voices_at = 0;
    s.effect_changes_n = 0;
    if !pr.transport.is_null() {
        take_transport(s, pr.transport);
    }
    // the host's input as the patch's samples (an effect's); none: silence
    let fin = faust_in();
    let mut silent_in = true;
    let mut c = 0;
    while c < fin {
        let to = s.in_[c] as *mut S;
        let have = pr.audio_inputs_count > 0 && c < (*pr.audio_inputs).channel_count as usize;
        let from = if have { *(*pr.audio_inputs).data32.add(c) } else { ptr::null_mut() };
        let mut i = 0;
        while i < frames {
            // (a subnormal input flushed to 0: WebAssembly has no flush-to-zero mode, and a patch that computes on one is
            // many times slower - the validator's process-audio-denormals, measured 26.11.)
            let x: S = if from.is_null() { 0.0 } else { from_host(*from.add(i)) };
            silent_in &= x == 0.0;
            *to.add(i) = x;
            i += 1;
        }
        c += 1;
    }
    pointers(ptr::addr_of_mut!(s.in_ptrs), &s.in_, 0);
    c = 0;
    while c < faust_out() {
        ptr::write_bytes(s.mix[c] as *mut S, 0, frames);
        c += 1;
    }
    if instrument() {
        let mut v = 0;
        while v < voices() {
            s.voices[v].level = 0.0;
            v += 1;
        }
        render_stolen(s, frames);
    }
    // the patch, slice by slice between the events — each event on its sample
    let mut at = 0usize;
    if !pr.in_events.is_null() {
        let n = ((*pr.in_events).size)(pr.in_events);
        let mut i = 0;
        while i < n {
            let h = ((*pr.in_events).get)(pr.in_events, i);
            if !h.is_null() {
                let t = ((*h).time as usize).min(frames);
                if t > at {
                    run_to(s, t, &mut at);
                }
                s.voices_at = at;
                take_event(s, h);
            }
            i += 1;
        }
    }
    run_to(s, frames, &mut at);
    if instrument() {
        // a released voice quieter than STOP_LEVEL over the block is free again
        let mut v = 0;
        while v < voices() {
            if s.voices[v].cur == RELEASE && s.voices[v].level < STOP_LEVEL {
                s.voices[v].cur = FREE;
            }
            v += 1;
        }
    }
    s.in_voices = false;
    // what the page did, applied and told to the host
    push_pending(s, pr.out_events);
    // what MIDI moved, told the host — at the block's last sample, after what the page told at its first
    moved_told(s, pr.out_events, frames.saturating_sub(1) as u32);
    // the "effect" module over the block, cut where one of its controls changed while the voices played
    let mut from = 0usize;
    let mut k = 0usize;
    while k <= s.effect_changes_n {
        let to = if k < s.effect_changes_n { s.effect_changes[k].0.min(frames) } else { frames };
        if to > from {
            pointers(ptr::addr_of_mut!(s.mix_ptrs), &s.mix, from);
            pointers(ptr::addr_of_mut!(s.out_ptrs), &s.out, from);
            effect_compute(s.effect, (to - from) as i32, ptr::addr_of!(s.mix_ptrs) as u32, ptr::addr_of!(s.out_ptrs) as u32);
            from = to;
        }
        if k < s.effect_changes_n {
            let (_, index, value) = s.effect_changes[k];
            effect_set(s.effect, index, value);
        }
        k += 1;
    }
    s.effect_changes_n = 0;
    if pr.audio_outputs_count > 0 {
        let b = &mut *pr.audio_outputs;
        let oc = out_channels();
        // (a channel the same value all through the block — silence, mostly — is said constant: constant_mask,
        // audio-buffer.h — a host may skip reading it)
        let mut constant = 0u64;
        let mut c = 0;
        while c < b.channel_count as usize {
            let from = s.out[c.min(oc - 1)] as *const S;
            let to = *b.data32.add(c);
            let mut same = true;
            let mut i = 0;
            while i < frames {
                *to.add(i) = to_host(*from.add(i) as f64);
                same &= *to.add(i) == *to;
                i += 1;
            }
            if same && c < 64 {
                constant |= 1 << c;
            }
            c += 1;
        }
        b.constant_mask = constant;
    }
    read_outputs(s);
    s.samples += frames as f64;
    // quiet: no input and (an instrument) no voice sounding; quiet for longer than the tail, it may sleep
    let mut quiet = silent_in;
    if instrument() {
        let mut v = 0;
        while v < voices() {
            quiet &= s.voices[v].cur == FREE;
            v += 1;
        }
    }
    s.quiet_for = if quiet { s.quiet_for + frames as f64 } else { 0.0 };
    if s.sleeps && s.quiet_for > cfg_f64(288) * s.sample_rate {
        4 // CLAP_PROCESS_SLEEP: until the next event or a change of its input
    } else {
        1 // CLAP_PROCESS_CONTINUE
    }
}

/** Whether the plugin may ever sleep (process.h CLAP_PROCESS_SLEEP — the host calls it again on the next event or a
 *  change of its input): its tail measured and finite, so it knows when it has rung out (an endless one — a drone, a
 *  generator — never sleeps); and nothing sounds without an event or input: no control played by the transport (the
 *  sync tags: it plays while the transport runs, no event needed) and none held by a key (`[midi:key N]` holds its value
 *  while the key is down, between two events). */
unsafe fn may_sleep(s: &mut Inst) -> bool {
    cfg_f64(288) >= 0.0 && !sync_controls(s, SYNC_START | SYNC_STOP | SYNC_CLOCK | SYNC_SONGPOS, None) && named_key(0).is_none()
}

/** The bargraphs as they stand after the block — what the page is told (tell_page); no event to the host: a bargraph
 *  is no CLAP param (params.h: the host is the controller of the params; CLAP has no meters). */
unsafe fn read_outputs(s: &mut Inst) {
    let mut i = 0;
    while i < params() {
        if is_output(i) {
            let at = param(i);
            let index = cfg_u32(at + 4) as i32;
            let v = if cfg_u32(at) == 1 { effect_get(s.effect, index) } else { voice_get(s.voices[0].dsp, index) };
            s.values[i] = v;
        }
        i += 1;
    }
}

/** A host's sample as the patch's: a subnormal one 0 — WebAssembly has no flush-to-zero mode, and a patch computing
 *  on one is many times slower (clap-validator's process-audio-denormals). Far below anything heard. */
fn from_host(x: f32) -> S {
    if x != 0.0 && x.abs() < f32::MIN_POSITIVE { 0.0 } else { x as S }
}
/** A sample for the host: as f32, and 0 where f32 would make it subnormal — a value such as 1e-38 is subnormal only as
 *  f32 (the double build computes in f64, where -ftz 2 keeps it normal); a host computing on with it may slow down many
 *  times over (clap-validator's process checks). Far below anything heard (about -760 dBFS). */
fn to_host(x: f64) -> f32 {
    let y = x as f32;
    if y != 0.0 && y.abs() < f32::MIN_POSITIVE { 0.0 } else { y }
}

// ---- extensions ----------------------------------------------------------------------------------------------------------
unsafe extern "C" fn ports_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    if is_input { (faust_in() > 0 && !instrument()) as u32 } else { 1 }
}
unsafe extern "C" fn ports_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_audio_port_info) -> bool {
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
static AUDIO_PORTS: clap_plugin_audio_ports = clap_plugin_audio_ports { count: ports_count, get: ports_get };

unsafe extern "C" fn notes_count(_p: *const clap_plugin, is_input: bool) -> u32 {
    (is_input && (instrument() || hears_midi())) as u32
}
unsafe extern "C" fn notes_get(_p: *const clap_plugin, index: u32, is_input: bool, info: *mut clap_note_port_info) -> bool {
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
static NOTE_PORTS: clap_plugin_note_ports = clap_plugin_note_ports { count: notes_count, get: notes_get };

const PARAM_NAMED: u32 = 1 << 5;
/** A bargraph: an output of the patch — told the page, no CLAP param. */
const PARAM_OUTPUT: u32 = 1 << 7;
/** Faust's `[hidden:1]`: CLAP_PARAM_IS_HIDDEN, a host shows it to no one. */
const PARAM_HIDDEN: u32 = 1 << 26;
unsafe fn menus() -> usize {
    (cfg_u32(48) as usize).min((CFG_LEN - CFG_PARAMS) / CFG_MENU)
}
unsafe fn menu(k: usize) -> usize {
    cfg_u32(52) as usize + k * CFG_MENU
}
/** The named value of param `i` nearest to `value` — its entry's place; usize::MAX when the param has none. */
unsafe fn menu_nearest(i: usize, value: f64) -> usize {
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
unsafe fn text_is(text: *const c_char, name: *const u8, cap: usize) -> bool {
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
unsafe fn controls() -> usize {
    let mut n = 0;
    let mut i = 0;
    while i < params() {
        n += !is_output(i) as usize;
        i += 1;
    }
    n
}
/** The config's place of the `k`th control (CLAP's param index `k`), whatever order the bargraphs lie in. */
unsafe fn control_at(k: usize) -> usize {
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
unsafe extern "C" fn params_count(_p: *const clap_plugin) -> u32 {
    controls() as u32
}
unsafe extern "C" fn params_info(_p: *const clap_plugin, index: u32, info: *mut clap_param_info) -> bool {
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
unsafe extern "C" fn params_value(p: *const clap_plugin, id: u32, out: *mut f64) -> bool {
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
unsafe extern "C" fn params_to_text(_p: *const clap_plugin, id: u32, value: f64, out: *mut c_char, cap: u32) -> bool {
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
fn format_number(buf: &mut [u8; 64], value: f64, decimals: usize) -> usize {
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
unsafe extern "C" fn params_from_text(_p: *const clap_plugin, id: u32, text: *const c_char, out: *mut f64) -> bool {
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
unsafe extern "C" fn params_flush(p: *const clap_plugin, events: *const clap_input_events, out: *const clap_output_events) {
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
unsafe fn apply_moved(s: &mut Inst, i: usize, value: f64) {
    let before = s.values[i];
    apply(s, i, value);
    // (one it leaves where it was is no change to tell)
    if s.values[i] != before {
        s.moved[i / 64] |= 1 << (i % 64);
    }
}
/** The controls MIDI moved in the block, each told the host once with the value it was left at. */
unsafe fn moved_told(s: &mut Inst, out: *const clap_output_events, time: u32) {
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
unsafe fn push_pending(s: &mut Inst, out: *const clap_output_events) {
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
static PARAMS: clap_plugin_params = clap_plugin_params {
    count: params_count,
    get_info: params_info,
    get_value: params_value,
    value_to_text: params_to_text,
    text_to_value: params_from_text,
    flush: params_flush,
};

// the state: "FCS1", how many controls, each its CLAP id and its value — the controls where the hand left them, found
// again by their id when the patch changed (a control added, removed or moved keeps or drops its own value)
unsafe extern "C" fn state_save(p: *const clap_plugin, stream: *const clap_ostream) -> bool {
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
unsafe fn write_all(stream: *const clap_ostream, from: *const u8, len: usize) -> bool {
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
unsafe fn read_all(stream: *const clap_istream, to: *mut u8, len: usize) -> bool {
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
unsafe extern "C" fn state_load(p: *const clap_plugin, stream: *const clap_istream) -> bool {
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
static STATE: clap_plugin_state = clap_plugin_state { save: state_save, load: state_load };

// latency: none — every sample out belongs to the sample in
unsafe extern "C" fn latency_get(_p: *const clap_plugin) -> u32 {
    0
}
static LATENCY: clap_plugin_latency = clap_plugin_latency { get: latency_get };

/** How long it sounds on after its input or its last note ends, in samples — measured when it was built; endless when
 *  it may never fall silent (a feedback the patch keeps up). */
unsafe extern "C" fn tail_get(p: *const clap_plugin) -> u32 {
    let s = inst(p);
    let seconds = cfg_f64(288);
    if !(seconds >= 0.0) {
        return u32::MAX;
    }
    let samples = libm::ceil(seconds * s.sample_rate);
    if samples >= u32::MAX as f64 { u32::MAX } else { samples as u32 }
}
static TAIL: clap_plugin_tail = clap_plugin_tail { get: tail_get };

// voice-info (ext/voice-info.h): an instrument's voices, all of them usable — what a host's polyphonic modulation follows
// (one voice: the host maps its modulation globally). Overlapping notes are not claimed: a note's end finds its voice by
// channel and key, not by note_id.
#[repr(C)]
pub struct clap_voice_info {
    voice_count: u32,
    voice_capacity: u32,
    flags: u64,
}
#[repr(C)]
pub struct clap_plugin_voice_info {
    get: unsafe extern "C" fn(*const clap_plugin, *mut clap_voice_info) -> bool,
}
unsafe extern "C" fn voice_info_get(_p: *const clap_plugin, info: *mut clap_voice_info) -> bool {
    let n = voices() as u32;
    *info = clap_voice_info { voice_count: n, voice_capacity: n, flags: 0 };
    true
}
static VOICE_INFO: clap_plugin_voice_info = clap_plugin_voice_info { get: voice_info_get };

// note-name (ext/note-name.h): a patch without voices names the keys its controls are bound to (`[midi:key N]`,
// `[midi:keyon N]`, `[midi:keyoff N]`) by the control's label — a drum patch shows "kick" where a host showed C1. A key
// bound twice (its keyon and its keyoff) is named once, by the first of them in the params' order.
#[repr(C)]
pub struct clap_note_name {
    name: [c_char; 256],
    port: i16,
    key: i16,
    channel: i16,
}
#[repr(C)]
pub struct clap_plugin_note_name {
    count: unsafe extern "C" fn(*const clap_plugin) -> u32,
    get: unsafe extern "C" fn(*const clap_plugin, u32, *mut clap_note_name) -> bool,
}
/** The key and channel (flags' bits 8..15 key + 1, 16..23 channel 0 any / 1..16) a param is bound to by a key tag. */
unsafe fn key_binding(i: usize) -> Option<(u32, u32)> {
    let flags = cfg_u32(param(i) + 88);
    let (n, ch, which) = ((flags >> 8) & 0xFF, (flags >> 16) & 0xFF, (flags >> 24) & 3);
    if which != CTRL && n != 0 { Some((n - 1, ch)) } else { None }
}
/** The `k`-th named key: the param that names it; None past the last. */
unsafe fn named_key(k: u32) -> Option<usize> {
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
unsafe extern "C" fn note_name_count(_p: *const clap_plugin) -> u32 {
    let mut n = 0;
    while named_key(n).is_some() {
        n += 1;
    }
    n
}
unsafe extern "C" fn note_name_get(_p: *const clap_plugin, index: u32, out: *mut clap_note_name) -> bool {
    let Some(i) = named_key(index) else { return false };
    let (key, ch) = key_binding(i).unwrap();
    copy_text((*out).name.as_mut_ptr(), 256, cfg(param(i) + 40), 32);
    (*out).port = 0;
    (*out).key = key as i16;
    (*out).channel = if ch == 0 { -1 } else { ch as i16 - 1 };
    true
}
static NOTE_NAME: clap_plugin_note_name = clap_plugin_note_name { count: note_name_count, get: note_name_get };

// remote-controls (ext/remote-controls.h, "clap.remote-controls/2"): pages of 8 for a hardware controller, from Faust's
// groups — each group with controls a page in the params' order (more than 8: "name 1", "name 2" …), named by its last
// group, its section the group above it; controls outside any group are the plugin's own page, named as the plugin.
// Not on a page: a [hidden:1] control (a bargraph is no param at all).
#[repr(C)]
pub struct clap_remote_controls_page {
    section_name: [c_char; 256],
    page_id: u32,
    page_name: [c_char; 256],
    param_ids: [u32; 8],
    is_for_preset: bool,
}
#[repr(C)]
pub struct clap_plugin_remote_controls {
    count: unsafe extern "C" fn(*const clap_plugin) -> u32,
    get: unsafe extern "C" fn(*const clap_plugin, u32, *mut clap_remote_controls_page) -> bool,
}
const GROUP_LEN: usize = 64;
unsafe fn on_a_page(i: usize) -> bool {
    cfg_u32(param(i) + 88) & (PARAM_OUTPUT | PARAM_HIDDEN) == 0
}
/** The groups a param lies in (`a/b`, config +96), its length. */
unsafe fn group_of(i: usize) -> (*const u8, usize) {
    let g = cfg(param(i) + 96);
    let mut n = 0;
    while n < GROUP_LEN && ptr::read_volatile(g.add(n)) != 0 {
        n += 1;
    }
    (g, n)
}
unsafe fn same_group(i: usize, j: usize) -> bool {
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
unsafe fn group_size(i: usize) -> usize {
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
unsafe fn page_at(k: u32) -> Option<(usize, usize, usize)> {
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
unsafe extern "C" fn remote_controls_count(_p: *const clap_plugin) -> u32 {
    let mut n = 0;
    while page_at(n).is_some() {
        n += 1;
    }
    n
}
/** `from`'s `len` bytes into `to` (cap with its NUL), after `at` bytes already there; where it ended. */
unsafe fn put_text(to: *mut c_char, cap: usize, at: usize, from: *const u8, len: usize) -> usize {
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
unsafe extern "C" fn remote_controls_get(_p: *const clap_plugin, index: u32, page: *mut clap_remote_controls_page) -> bool {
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
static REMOTE_CONTROLS: clap_plugin_remote_controls = clap_plugin_remote_controls { count: remote_controls_count, get: remote_controls_get };

// ---- the page: clap.gui with the webview API, clap.webview/3 (only when the package carries one) -----------------------
static WEBVIEW_API: &[u8] = b"webview\0";
static PAGE: &[u8] = b"index.html";
unsafe extern "C" fn gui_api(_p: *const clap_plugin, api: *const c_char, _floating: bool) -> bool {
    streq(api, WEBVIEW_API)
}
unsafe extern "C" fn gui_preferred(_p: *const clap_plugin, api: *mut *const c_char, floating: *mut bool) -> bool {
    if !api.is_null() {
        *api = WEBVIEW_API.as_ptr().cast();
    }
    if !floating.is_null() {
        *floating = false;
    }
    true
}
unsafe extern "C" fn gui_true(_p: *const clap_plugin) -> bool {
    true
}
unsafe extern "C" fn gui_create(_p: *const clap_plugin, api: *const c_char, _floating: bool) -> bool {
    streq(api, WEBVIEW_API)
}
unsafe extern "C" fn gui_scale(_p: *const clap_plugin, _scale: f64) -> bool {
    false
}
/** The smallest page (clap.gui adjust_size, set_size, a resize the page asks for): a row of controls and its title. */
const GUI_MIN_W: u32 = 240;
const GUI_MIN_H: u32 = 120;
/** Its page's size now: what the host set or took, else what it was built with (the layout's size). */
unsafe extern "C" fn gui_size(p: *const clap_plugin, w: *mut u32, h: *mut u32) -> bool {
    if w.is_null() || h.is_null() {
        return false;
    }
    let s = inst(p);
    *w = if s.gui_w > 0 { s.gui_w } else { cfg_u32(296) };
    *h = if s.gui_h > 0 { s.gui_h } else { cfg_u32(300) };
    true
}
/** clap_gui_resize_hints: resizable both ways, no aspect ratio kept (the page lays itself out at any size). */
unsafe extern "C" fn gui_hints(_p: *const clap_plugin, hints: *mut c_void) -> bool {
    if hints.is_null() {
        return false;
    }
    let h = hints as *mut u8;
    *h = 1; // can_resize_horizontally
    *h.add(1) = 1; // can_resize_vertically
    *h.add(2) = 0; // preserve_aspect_ratio
    ptr::write_unaligned(h.add(4) as *mut u32, 0); // aspect_ratio_width
    ptr::write_unaligned(h.add(8) as *mut u32, 0); // aspect_ratio_height
    true
}
/** The nearest size it takes: at least the smallest. */
unsafe extern "C" fn gui_adjust(_p: *const clap_plugin, w: *mut u32, h: *mut u32) -> bool {
    if w.is_null() || h.is_null() {
        return false;
    }
    *w = (*w).max(GUI_MIN_W);
    *h = (*h).max(GUI_MIN_H);
    true
}
unsafe extern "C" fn gui_set_size(p: *const clap_plugin, w: u32, h: u32) -> bool {
    if w < GUI_MIN_W || h < GUI_MIN_H {
        return false;
    }
    let s = inst(p);
    s.gui_w = w;
    s.gui_h = h;
    true
}
/** The page asks for a size (its content's): the host asked to resize (clap.gui request_resize, host side) — taken, it
 *  is the size now (gui.h: the host need not call set_size). False: the host has no gui extension or refused. */
unsafe fn page_resize(s: &mut Inst, w: u32, h: u32) -> bool {
    let (w, h) = (w.max(GUI_MIN_W), h.max(GUI_MIN_H));
    if s.host.is_null() {
        return false;
    }
    let gui = ((*s.host).get_extension)(s.host, b"clap.gui\0".as_ptr().cast()) as *const clap_host_gui;
    if gui.is_null() || !((*gui).request_resize)(s.host, w, h) {
        return false;
    }
    s.gui_w = w;
    s.gui_h = h;
    true
}
unsafe extern "C" fn gui_window(_p: *const clap_plugin, _window: *const c_void) -> bool {
    true
}
unsafe extern "C" fn gui_title(_p: *const clap_plugin, _title: *const c_char) {}
static GUI: clap_plugin_gui = clap_plugin_gui {
    is_api_supported: gui_api,
    get_preferred_api: gui_preferred,
    create: gui_create,
    destroy: plugin_nothing,
    set_scale: gui_scale,
    get_size: gui_size,
    can_resize: gui_true,
    get_resize_hints: gui_hints,
    adjust_size: gui_adjust,
    set_size: gui_set_size,
    set_parent: gui_window,
    set_transient: gui_window,
    suggest_title: gui_title,
    show: gui_true,
    hide: gui_true,
};

/** Where the host found the plugin (clap_entry.init): its bundle's folder, as the host's file system names it. */
static mut BUNDLE: [u8; 1024] = [0; 1024];

/** The page: `index.html` beside `module.wasm` in the bundle, as a `file:` URI under the path the host gave at init — a
 *  host maps such a URI to wherever it keeps the bundle's files (clap.webview/3). Returns the length of the URI with its
 *  NUL, written as far as there is room; 0 when the host gave no path (a module without a bundle has no page). */
unsafe extern "C" fn webview_uri(_p: *const clap_plugin, uri: *mut c_char, cap: u32) -> i32 {
    if BUNDLE[0] == 0 {
        return 0;
    }
    let mut buf = [0u8; 1100];
    let mut n = 0;
    for &c in b"file://" {
        buf[n] = c;
        n += 1;
    }
    if BUNDLE[0] != b'/' {
        buf[n] = b'/';
        n += 1;
    }
    let mut i = 0;
    while BUNDLE[i] != 0 {
        buf[n] = BUNDLE[i];
        n += 1;
        i += 1;
    }
    if buf[n - 1] != b'/' {
        buf[n] = b'/';
        n += 1;
    }
    for &c in PAGE {
        buf[n] = c;
        n += 1;
    }
    if !uri.is_null() && cap > 0 {
        copy_text(uri, cap as usize, buf.as_ptr(), n);
    }
    n as i32 + 1
}
unsafe extern "C" fn webview_resource(_p: *const clap_plugin, _path: *const c_char, _mime: *mut c_char, _cap: u32, _stream: *const clap_ostream) -> bool {
    false
}
// ---- what the page is told: the host's transport, the params, the bargraphs -------------------------------------------

/** What the page is told when it asks (a message of kind 0), little endian: 0 kind u8 (1) | 1 playing u8 | 2 params u16 |
 *  4 unused u32 | 8 tempo f64 | 16 the song's beat f64 | 24 for each param — the controls, then the bargraphs (as the
 *  last block left them, read_outputs) —: its id u32, its value f64. */
const TOLD_HEAD: usize = 24;
/** What the page is told when it asks where it is (a message of kind 2): 0 kind u8 (2), then the host's own name
 *  (clap_host.name, UTF-8, at most 127 bytes) — a page may look at home in the host it is shown in. */
unsafe fn tell_host(s: &mut Inst) -> bool {
    if s.host.is_null() {
        return false;
    }
    let view = ((*s.host).get_extension)(s.host, b"clap.webview/3\0".as_ptr().cast()) as *const clap_host_webview;
    if view.is_null() {
        return false;
    }
    let mut told = [0u8; 128];
    told[0] = 2;
    let mut n = 1;
    let name = (*s.host).name as *const u8;
    while !name.is_null() && n < told.len() && *name.add(n - 1) != 0 {
        told[n] = *name.add(n - 1);
        n += 1;
    }
    ((*view).send)(s.host, told.as_ptr().cast(), n as u32)
}
unsafe fn tell_page(s: &mut Inst) -> bool {
    if s.host.is_null() {
        return false;
    }
    let view = ((*s.host).get_extension)(s.host, b"clap.webview/3\0".as_ptr().cast()) as *const clap_host_webview;
    if view.is_null() {
        return false;
    }
    let n = params();
    let (playing, bpm, beat) = (s.playing, s.transport_bpm, s.transport_beat);
    s.told[0] = 1;
    s.told[1] = playing as u8;
    s.told[2..4].copy_from_slice(&(n as u16).to_le_bytes());
    s.told[8..16].copy_from_slice(&bpm.to_le_bytes());
    s.told[16..24].copy_from_slice(&beat.to_le_bytes());
    let mut i = 0;
    while i < n {
        let at = TOLD_HEAD + i * 12;
        let value = s.values[i];
        s.told[at..at + 4].copy_from_slice(&param_id(i).to_le_bytes());
        s.told[at + 4..at + 12].copy_from_slice(&value.to_le_bytes());
        i += 1;
    }
    ((*view).send)(s.host, s.told.as_ptr().cast(), (TOLD_HEAD + n * 12) as u32)
}

/** A message from the page, one of fixed layout (little endian): [kind u8] — 3 [width u32][height u32]: the size it asks
 *  for (page_resize); 2: which host this is (tell_host), 0: how
 *  things stand (answered at once, by
 *  the host's clap.webview send: tell_page) — or [kind u8][param id u32] and, for a value, [value f64]: kind 5 the
 *  value, 7 a gesture begins, 8 it ends (CLAP's own event numbers). Queued — applied on the audio side at the next
 *  process or flush, where the host hears of it too. */
unsafe extern "C" fn webview_receive(p: *const clap_plugin, buffer: *const c_void, size: u32) -> bool {
    let s = inst(p);
    let b = buffer as *const u8;
    if !b.is_null() && size >= 1 && *b == 0 {
        return tell_page(s);
    }
    if !b.is_null() && size >= 1 && *b == 2 {
        return tell_host(s);
    }
    if !b.is_null() && size >= 9 && *b == 3 {
        let w = u32::from_le_bytes([*b.add(1), *b.add(2), *b.add(3), *b.add(4)]);
        let h = u32::from_le_bytes([*b.add(5), *b.add(6), *b.add(7), *b.add(8)]);
        return page_resize(s, w, h);
    }
    if b.is_null() || size < 5 {
        say(s, LOG_WARNING, b"faustwasm-webclap: page: a message too short to read - dropped\0");
        return false;
    }
    if s.pending_n >= MAX_PENDING {
        say(s, LOG_WARNING, b"faustwasm-webclap: page: too many changes before the host's next process or flush - dropped\0");
        return false;
    }
    let kind = *b as u16;
    let id = u32::from_le_bytes([*b.add(1), *b.add(2), *b.add(3), *b.add(4)]);
    let index = index_of(id);
    if index == usize::MAX {
        say(s, LOG_WARNING, b"faustwasm-webclap: page: a param id this plugin does not have - dropped\0");
        return false;
    }
    let value = if kind == EV_PARAM_VALUE {
        if size < 13 {
            say(s, LOG_WARNING, b"faustwasm-webclap: page: a value message without its value - dropped\0");
            return false;
        }
        let mut v = [0u8; 8];
        let mut i = 0;
        while i < 8 {
            v[i] = *b.add(5 + i);
            i += 1;
        }
        let x = f64::from_le_bytes(v);
        let (lo, hi) = (cfg_f64(param(index) + 8), cfg_f64(param(index) + 16));
        if x < lo { lo } else if x > hi { hi } else { x }
    } else if kind == EV_PARAM_GESTURE_BEGIN || kind == EV_PARAM_GESTURE_END {
        0.0
    } else {
        say(s, LOG_WARNING, b"faustwasm-webclap: page: a message of a kind this plugin does not know - dropped\0");
        return false;
    };
    // a value right after a value of the same param takes its place: a drag of any length is its begin, one value, its
    // end — the queue never fills under a hand and the end is never lost (a host blocks its automation of a param while
    // the plugin's gesture on it is open)
    if kind == EV_PARAM_VALUE && s.pending_n > 0 {
        let last = &mut s.pending[s.pending_n - 1];
        if last.kind == EV_PARAM_VALUE && last.index == index {
            last.value = value;
            request_flush(s);
            return true;
        }
    }
    s.pending[s.pending_n] = Pending { kind, index, value };
    s.pending_n += 1;
    request_flush(s);
    true
}

/** Ask the host to call params.flush soon (clap.params request_flush): what the page did reaches it even while it does not
 *  process (a stopped transport, a sleeping device). */
unsafe fn request_flush(s: &mut Inst) {
    if s.host.is_null() {
        return;
    }
    let params = ((*s.host).get_extension)(s.host, b"clap.params\0".as_ptr().cast()) as *const clap_host_params;
    if !params.is_null() {
        ((*params).request_flush)(s.host);
    }
}
/** Tell the host every value may have changed (clap.params rescan, CLAP_PARAM_RESCAN_VALUES): after a state was loaded. */
unsafe fn rescan_values(s: &mut Inst) {
    if s.host.is_null() {
        return;
    }
    let params = ((*s.host).get_extension)(s.host, b"clap.params\0".as_ptr().cast()) as *const clap_host_params;
    if !params.is_null() {
        ((*params).rescan)(s.host, 1 << 0);
    }
}
static WEBVIEW: clap_plugin_webview = clap_plugin_webview { get_uri: webview_uri, get_resource: webview_resource, receive: webview_receive };

unsafe extern "C" fn plugin_get_extension(_p: *const clap_plugin, id: *const c_char) -> *const c_void {
    if streq(id, b"clap.audio-ports\0") {
        return ptr::addr_of!(AUDIO_PORTS).cast();
    }
    if streq(id, b"clap.note-ports\0") && (instrument() || hears_midi()) {
        return ptr::addr_of!(NOTE_PORTS).cast();
    }
    if streq(id, b"clap.params\0") {
        return ptr::addr_of!(PARAMS).cast();
    }
    if streq(id, b"clap.state\0") {
        return ptr::addr_of!(STATE).cast();
    }
    if streq(id, b"clap.latency\0") {
        return ptr::addr_of!(LATENCY).cast();
    }
    if streq(id, b"clap.tail\0") {
        return ptr::addr_of!(TAIL).cast();
    }
    if instrument() && streq(id, b"clap.voice-info\0") {
        return ptr::addr_of!(VOICE_INFO).cast();
    }
    if !instrument() && streq(id, b"clap.note-name\0") && named_key(0).is_some() {
        return ptr::addr_of!(NOTE_NAME).cast();
    }
    if streq(id, b"clap.remote-controls/2\0") && page_at(0).is_some() {
        return ptr::addr_of!(REMOTE_CONTROLS).cast();
    }
    if has_ui() && streq(id, b"clap.gui\0") {
        return ptr::addr_of!(GUI).cast();
    }
    if has_ui() && streq(id, b"clap.webview/3\0") {
        return ptr::addr_of!(WEBVIEW).cast();
    }
    // its own presets loaded by a host (ext/preset-load.h; the draft id as hosts of CLAP 1.1 ask for it)
    if presets() > 0 && (streq(id, b"clap.preset-load/2\0") || streq(id, b"clap.preset-load.draft/2\0")) {
        return ptr::addr_of!(PRESET_LOAD).cast();
    }
    ptr::null()
}

// ---- factory and entry ---------------------------------------------------------------------------------------------------
unsafe extern "C" fn factory_count(_f: *const clap_plugin_factory) -> u32 {
    1
}
unsafe extern "C" fn factory_descriptor(_f: *const clap_plugin_factory, index: u32) -> *const clap_plugin_descriptor {
    if index == 0 { ptr::addr_of!(DESCRIPTOR) } else { ptr::null() }
}
/** A new instance for each call — a host makes as many of the plugin as it has tracks of it. */
unsafe extern "C" fn factory_create(_f: *const clap_plugin_factory, host: *const c_void, id: *const c_char) -> *const clap_plugin {
    let mine = cfg(68);
    let mut i = 0;
    loop {
        let c = ptr::read_volatile(mine.add(i));
        if c != *id.add(i) as u8 {
            return ptr::null();
        }
        if c == 0 {
            break;
        }
        i += 1;
    }
    let at = malloc(core::mem::size_of::<Inst>()) as *mut Inst;
    if at.is_null() {
        return ptr::null();
    }
    // (all of it written at once: its functions, its voices free, the rate and tempo a host starts from)
    at.write(Inst {
        plugin: clap_plugin { desc: ptr::addr_of!(DESCRIPTOR), plugin_data: at.cast(), ..PLUGIN_FNS },
        host: host as *const clap_host,
        voices: [SILENT; MAX_VOICES],
        effect: 0,
        values: [0.0; MAX_PARAMS],
        date: 0,
        max_frames: 0,
        in_: [0; MAX_CH],
        temp: [0; MAX_CH],
        mix: [0; MAX_CH],
        out: [0; MAX_CH],
        in_ptrs: [0; MAX_CH],
        temp_ptrs: [0; MAX_CH],
        mix_ptrs: [0; MAX_CH],
        out_ptrs: [0; MAX_CH],
        playing: false,
        sample_rate: 48000.0,
        pending: [Pending { kind: 0, index: 0, value: 0.0 }; MAX_PENDING],
        moved: [0; MOVED_WORDS],
        pending_n: 0,
        has_clock: false,
        clock_wait: 0.0,
        clock_state: false,
        effect_changes: [(0, 0, 0.0); EFFECT_QUEUE],
        effect_changes_n: 0,
        in_voices: false,
        voices_at: 0,
        transport_bpm: 120.0,
        transport_beat: 0.0,
        has_songpos: false,
        samples: 0.0,
        pos_at: 0.0,
        pos_beat: 0.0,
        pos_known: false,
        next_tick: 0.0,
        told: [0; TOLD_HEAD + MAX_PARAMS * 12],
        sleeps: false,
        quiet_for: 0.0,
        gui_w: 0,
        gui_h: 0,
    });
    ptr::addr_of!((*at).plugin)
}
static FACTORY: clap_plugin_factory = clap_plugin_factory {
    get_plugin_count: factory_count,
    get_plugin_descriptor: factory_descriptor,
    create_plugin: factory_create,
};

// ---- presets (factory/preset-discovery.h, ext/preset-load.h) --------------------------------------------------------------
// The plugin's own presets, written in the config: 276 presets u32 | 280 their table u32 (from the block's start):
// presets × { 0 name[32], 32 a value f64 for each param, in the params' order (a bargraph's unused) }. A host finds them
// through the preset-discovery factory — one provider, its presets "in the plugin" (CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN,
// no path), each its number as its load key — and loads one through clap.preset-load: the values set as a state's are.
const PRESET_NAME: usize = 32;
const LOCATION_PLUGIN: u32 = 1;
const PRESET_IS_FACTORY_CONTENT: u32 = 1 << 0;
unsafe fn presets() -> usize {
    let n = cfg_u32(276) as usize;
    let at = cfg_u32(280) as usize;
    // (a table that would reach past the block is none)
    if n == 0 || at < CFG_PARAMS || at + n * (PRESET_NAME + params() * 8) > CFG_LEN { 0 } else { n }
}
unsafe fn preset_at(k: usize) -> usize {
    cfg_u32(280) as usize + k * (PRESET_NAME + params() * 8)
}

#[repr(C)]
pub struct clap_preset_discovery_provider_descriptor {
    clap_version: clap_version,
    id: *const c_char,
    name: *const c_char,
    vendor: *const c_char,
}
#[repr(C)]
pub struct clap_preset_discovery_location {
    flags: u32,
    name: *const c_char,
    kind: u32,
    location: *const c_char,
}
#[repr(C)]
pub struct clap_preset_discovery_indexer {
    clap_version: clap_version,
    name: *const c_char,
    vendor: *const c_char,
    url: *const c_char,
    version: *const c_char,
    indexer_data: *mut c_void,
    declare_filetype: unsafe extern "C" fn(*const clap_preset_discovery_indexer, *const c_void) -> bool,
    declare_location: unsafe extern "C" fn(*const clap_preset_discovery_indexer, *const clap_preset_discovery_location) -> bool,
    declare_soundpack: unsafe extern "C" fn(*const clap_preset_discovery_indexer, *const c_void) -> bool,
    get_extension: unsafe extern "C" fn(*const clap_preset_discovery_indexer, *const c_char) -> *const c_void,
}
#[repr(C)]
pub struct clap_universal_plugin_id {
    abi: *const c_char,
    id: *const c_char,
}
#[repr(C)]
pub struct clap_preset_discovery_metadata_receiver {
    receiver_data: *mut c_void,
    on_error: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, i32, *const c_char),
    begin_preset: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char, *const c_char) -> bool,
    add_plugin_id: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const clap_universal_plugin_id),
    set_soundpack_id: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char),
    set_flags: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, u32),
    add_creator: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char),
    set_description: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char),
    set_timestamps: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, u64, u64),
    add_feature: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char),
    add_extra_info: unsafe extern "C" fn(*const clap_preset_discovery_metadata_receiver, *const c_char, *const c_char),
}
#[repr(C)]
pub struct clap_preset_discovery_provider {
    desc: *const clap_preset_discovery_provider_descriptor,
    provider_data: *mut c_void,
    init: unsafe extern "C" fn(*const clap_preset_discovery_provider) -> bool,
    destroy: unsafe extern "C" fn(*const clap_preset_discovery_provider),
    get_metadata: unsafe extern "C" fn(*const clap_preset_discovery_provider, u32, *const c_char, *const clap_preset_discovery_metadata_receiver) -> bool,
    get_extension: unsafe extern "C" fn(*const clap_preset_discovery_provider, *const c_char) -> *const c_void,
}
#[repr(C)]
pub struct clap_preset_discovery_factory {
    count: unsafe extern "C" fn(*const clap_preset_discovery_factory) -> u32,
    get_descriptor: unsafe extern "C" fn(*const clap_preset_discovery_factory, u32) -> *const clap_preset_discovery_provider_descriptor,
    create: unsafe extern "C" fn(*const clap_preset_discovery_factory, *const clap_preset_discovery_indexer, *const c_char) -> *const clap_preset_discovery_provider,
}
#[repr(C)]
pub struct clap_plugin_preset_load {
    from_location: unsafe extern "C" fn(*const clap_plugin, u32, *const c_char, *const c_char) -> bool,
}
#[repr(C)]
pub struct clap_host_preset_load {
    on_error: unsafe extern "C" fn(*const clap_host, u32, *const c_char, *const c_char, i32, *const c_char),
    loaded: unsafe extern "C" fn(*const clap_host, u32, *const c_char, *const c_char),
}

/** The provider's id: the plugin's, ".presets" after it (written at entry init). */
static mut PROVIDER_ID: [u8; 80] = [0; 80];
static mut PROVIDER_DESC: clap_preset_discovery_provider_descriptor =
    clap_preset_discovery_provider_descriptor { clap_version: VERSION, id: ptr::null(), name: ptr::null(), vendor: ptr::null() };
/** The one provider: the indexer it tells its location (one at a time — a host crawls a factory's providers in turn). */
static mut PROVIDER: clap_preset_discovery_provider = clap_preset_discovery_provider {
    desc: ptr::null(),
    provider_data: ptr::null_mut(),
    init: provider_init,
    destroy: provider_destroy,
    get_metadata: provider_metadata,
    get_extension: provider_extension,
};
static mut INDEXER: *const clap_preset_discovery_indexer = ptr::null();
/** A preset's number as text: its load key. */
static mut PRESET_KEY: [u8; 12] = [0; 12];
const CLAP_ABI: &[u8] = b"clap\0";

unsafe extern "C" fn presets_count(_f: *const clap_preset_discovery_factory) -> u32 {
    1
}
unsafe extern "C" fn presets_descriptor(_f: *const clap_preset_discovery_factory, index: u32) -> *const clap_preset_discovery_provider_descriptor {
    if index == 0 { ptr::addr_of!(PROVIDER_DESC) } else { ptr::null() }
}
unsafe extern "C" fn presets_create(_f: *const clap_preset_discovery_factory, indexer: *const clap_preset_discovery_indexer, id: *const c_char) -> *const clap_preset_discovery_provider {
    // (its id to its end, the NUL included: the buffer after it is none of the id)
    let own = &*ptr::addr_of!(PROVIDER_ID);
    let end = own.iter().position(|&c| c == 0).unwrap_or(own.len() - 1);
    if indexer.is_null() || !streq(id, &own[..=end]) {
        return ptr::null();
    }
    INDEXER = indexer;
    PROVIDER.desc = ptr::addr_of!(PROVIDER_DESC);
    ptr::addr_of!(PROVIDER)
}
unsafe extern "C" fn provider_init(_p: *const clap_preset_discovery_provider) -> bool {
    if INDEXER.is_null() {
        return false;
    }
    // its presets lie in the plugin: no path, the plugin's name, factory content
    let location = clap_preset_discovery_location { flags: PRESET_IS_FACTORY_CONTENT, name: cfg(132).cast(), kind: LOCATION_PLUGIN, location: ptr::null() };
    ((*INDEXER).declare_location)(INDEXER, &location)
}
unsafe extern "C" fn provider_destroy(_p: *const clap_preset_discovery_provider) {
    INDEXER = ptr::null();
}
/** A number as decimal text into PRESET_KEY, NUL-terminated. */
unsafe fn key_of(n: usize) -> *const c_char {
    let mut digits = [0u8; 10];
    let mut k = 0;
    let mut v = n;
    loop {
        digits[k] = b'0' + (v % 10) as u8;
        k += 1;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    let key = &mut *ptr::addr_of_mut!(PRESET_KEY);
    let mut i = 0;
    while i < k {
        key[i] = digits[k - 1 - i];
        i += 1;
    }
    key[k] = 0;
    key.as_ptr().cast()
}
/** A load key as the preset's number, or none. */
unsafe fn preset_of(key: *const c_char) -> Option<usize> {
    if key.is_null() {
        return None;
    }
    let mut n: usize = 0;
    let mut i = 0;
    loop {
        let c = *key.add(i) as u8;
        if c == 0 {
            break;
        }
        if !c.is_ascii_digit() || i > 8 {
            return None;
        }
        n = n * 10 + (c - b'0') as usize;
        i += 1;
    }
    if i > 0 && n < presets() { Some(n) } else { None }
}
unsafe extern "C" fn provider_metadata(_p: *const clap_preset_discovery_provider, kind: u32, location: *const c_char, receiver: *const clap_preset_discovery_metadata_receiver) -> bool {
    if kind != LOCATION_PLUGIN || !location.is_null() || receiver.is_null() {
        return false;
    }
    let plugin = clap_universal_plugin_id { abi: CLAP_ABI.as_ptr().cast(), id: cfg(68).cast() };
    let mut k = 0;
    while k < presets() {
        if !((*receiver).begin_preset)(receiver, cfg(preset_at(k)).cast(), key_of(k)) {
            break;
        }
        ((*receiver).add_plugin_id)(receiver, &plugin);
        ((*receiver).set_flags)(receiver, PRESET_IS_FACTORY_CONTENT);
        k += 1;
    }
    true
}
unsafe extern "C" fn provider_extension(_p: *const clap_preset_discovery_provider, _id: *const c_char) -> *const c_void {
    ptr::null()
}
static PRESET_FACTORY: clap_preset_discovery_factory = clap_preset_discovery_factory { count: presets_count, get_descriptor: presets_descriptor, create: presets_create };

/** clap.preset-load: one of its own presets (in the plugin, by its number) — its values set as a state's are, the host
 *  told (rescan, then loaded); anything else is said to the host and refused. */
unsafe extern "C" fn preset_load(p: *const clap_plugin, kind: u32, location: *const c_char, key: *const c_char) -> bool {
    let s = inst(p);
    let host = if s.host.is_null() { ptr::null() } else { ((*s.host).get_extension)(s.host, b"clap.preset-load/2\0".as_ptr().cast()) as *const clap_host_preset_load };
    let k = if kind == LOCATION_PLUGIN && location.is_null() { preset_of(key) } else { None };
    let Some(k) = k else {
        if !host.is_null() {
            ((*host).on_error)(s.host, kind, location, key, 0, b"faustwasm-webclap: no such preset of this plugin\0".as_ptr().cast());
        }
        return false;
    };
    let at = preset_at(k) + PRESET_NAME;
    let mut i = 0;
    while i < params() {
        // (what the transport plays — [midi:start], clock … — is the transport's: a preset leaves it as it stands)
        if !is_output(i) && cfg_u32(param(i) + 88) & (SYNC_START | SYNC_STOP | SYNC_CLOCK | SYNC_SONGPOS) == 0 {
            apply(s, i, cfg_f64(at + i * 8));
        }
        i += 1;
    }
    rescan_values(s);
    if !host.is_null() {
        ((*host).loaded)(s.host, kind, location, key);
    }
    true
}
static PRESET_LOAD: clap_plugin_preset_load = clap_plugin_preset_load { from_location: preset_load };

unsafe extern "C" fn entry_init(path: *const c_char) -> bool {
    if !path.is_null() {
        copy_text(ptr::addr_of_mut!(BUNDLE).cast(), 1024, path.cast(), 1023);
    }
    // an instrument: a patch with voices (a synthesizer), or one that takes no sound in — as faust2clap tells a host
    if instrument() {
        FEATURES[0] = FEATURE_INSTRUMENT.as_ptr().cast();
        FEATURES[1] = FEATURE_SYNTH.as_ptr().cast();
    } else if faust_in() == 0 {
        FEATURES[0] = FEATURE_INSTRUMENT.as_ptr().cast();
    } else {
        FEATURES[0] = FEATURE_EFFECT.as_ptr().cast();
    }
    DESCRIPTOR.id = cfg(68).cast();
    DESCRIPTOR.name = cfg(132).cast();
    DESCRIPTOR.vendor = cfg(196).cast();
    DESCRIPTOR.url = EMPTY.as_ptr().cast();
    DESCRIPTOR.manual_url = EMPTY.as_ptr().cast();
    DESCRIPTOR.support_url = EMPTY.as_ptr().cast();
    DESCRIPTOR.version = cfg(260).cast();
    DESCRIPTOR.description = EMPTY.as_ptr().cast();
    DESCRIPTOR.features = ptr::addr_of!(FEATURES).cast();
    // its presets' provider: the plugin's id with ".presets" after it, its name and vendor
    let pid = ptr::addr_of_mut!(PROVIDER_ID).cast::<c_char>();
    copy_text(pid, 64, cfg(68), 63);
    let mut n = 0;
    while *pid.add(n) != 0 {
        n += 1;
    }
    copy_text(pid.add(n), 80 - n, b".presets\0".as_ptr(), 9);
    PROVIDER_DESC.id = pid;
    PROVIDER_DESC.name = cfg(132).cast();
    PROVIDER_DESC.vendor = cfg(196).cast();
    true
}
unsafe extern "C" fn entry_deinit() {}
unsafe extern "C" fn entry_factory(id: *const c_char) -> *const c_void {
    if streq(id, b"clap.plugin-factory\0") {
        ptr::addr_of!(FACTORY).cast()
    } else if presets() > 0 && streq(id, b"clap.preset-discovery-factory/2\0") {
        // (a plugin without presets offers no factory: a host has nothing to crawl)
        ptr::addr_of!(PRESET_FACTORY).cast()
    } else {
        ptr::null()
    }
}

#[no_mangle]
pub static clap_entry: clap_plugin_entry = clap_plugin_entry {
    clap_version: VERSION,
    init: entry_init,
    deinit: entry_deinit,
    get_factory: entry_factory,
};
