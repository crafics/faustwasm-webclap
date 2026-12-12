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
/** A page (ext/remote-controls.h): the first control of its group, its controls (`members[start..start + len]`), which
 *  page of its group it is and how many the group has. */
#[derive(Clone, Copy)]
pub(crate) struct Page {
    pub(crate) first: u32,
    pub(crate) start: u32,
    pub(crate) len: u32,
    pub(crate) part: u32,
    pub(crate) of: u32,
}
/** Two params' groups in an order of their own: equal where the groups are one. */
unsafe fn group_cmp(i: usize, j: usize) -> core::cmp::Ordering {
    let ((a, n), (b, m)) = (group_of(i), group_of(j));
    let mut k = 0;
    while k < n && k < m {
        let (x, y) = (ptr::read_volatile(a.add(k)), ptr::read_volatile(b.add(k)));
        if x != y {
            return x.cmp(&y);
        }
        k += 1;
    }
    n.cmp(&m)
}
/** The pages, found once (make_index): the controls on a page sorted by their group — each group's in the params'
 *  order —, the groups in the order of their first control, a page each 8 of a group. Each host's question is then an
 *  entry read (found anew for each, a plugin of thousands of controls and groups took minutes: review 2026-12-12).
 *  None: no room. */
pub(crate) unsafe fn make_pages() -> Option<(&'static [u32], &'static [Page])> {
    let n = params();
    let (mut on, mut i) = (0, 0);
    while i < n {
        on += on_a_page(i) as usize;
        i += 1;
    }
    let members = zeroed::<u32>(on)?;
    let (mut k, mut i) = (0, 0);
    while i < n {
        if on_a_page(i) {
            members[k] = i as u32;
            k += 1;
        }
        i += 1;
    }
    members.sort_unstable_by(|&a, &b| group_cmp(a as usize, b as usize).then(a.cmp(&b)));
    // the groups: the runs of one group — (where it starts, how many)
    let starts = |k: usize| k == 0 || group_cmp(members[k - 1] as usize, members[k] as usize).is_ne();
    let (mut runs, mut k) = (0, 0);
    while k < on {
        runs += starts(k) as usize;
        k += 1;
    }
    let groups = zeroed::<(u32, u32)>(runs)?;
    let (mut r, mut k) = (0, 0);
    while k < on {
        if starts(k) {
            groups[r] = (k as u32, 0);
            r += 1;
        }
        groups[r - 1].1 += 1;
        k += 1;
    }
    // (in the order of their first control: a run's first, its smallest place)
    groups.sort_unstable_by_key(|g| members[g.0 as usize]);
    let (mut count, mut g) = (0, 0);
    while g < runs {
        count += (groups[g].1 as usize).div_ceil(8);
        g += 1;
    }
    let pages = zeroed::<Page>(count)?;
    let (mut p, mut g) = (0, 0);
    while g < runs {
        let (start, len) = groups[g];
        let of = len.div_ceil(8);
        let mut part = 0;
        while part < of {
            pages[p] = Page { first: members[start as usize], start: start + part * 8, len: (len - part * 8).min(8), part, of };
            p += 1;
            part += 1;
        }
        g += 1;
    }
    Some((members, pages))
}
pub(crate) unsafe extern "C" fn remote_controls_count(_p: *const clap_plugin) -> u32 {
    crate::index().pages.len() as u32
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
    let Some(&Page { first, start, len, part, of: pages }) = crate::index().pages.get(index as usize) else { return false };
    let (first, part, pages) = (first as usize, part as usize, pages as usize);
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
        // " 1", " 2" … (a usize: at most 20 digits)
        let mut digits = [b' '; 21];
        let (mut d, mut v) = (1, part + 1);
        let mut rev = [0u8; 20];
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
    let members = crate::index().members;
    let mut slot = 0;
    while slot < len as usize {
        (*page).param_ids[slot] = param_id(members[start as usize + slot] as usize);
        slot += 1;
    }
    true
}
pub(crate) static REMOTE_CONTROLS: clap_plugin_remote_controls = clap_plugin_remote_controls { count: remote_controls_count, get: remote_controls_get };
