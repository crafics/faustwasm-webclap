// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Remote controls (ext/remote-controls.h): pages of 8 for a hardware controller.
#![allow(unused_imports)]

use crate::*;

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
