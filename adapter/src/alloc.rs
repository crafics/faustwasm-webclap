// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! Malloc and free.
#![allow(unused_imports)]

use crate::*;

// The module's memory is the plugins' and the host's: each instance takes its voices, its effect and its buffers here, and
// a host its own bits (the wclap-bridge its arenas, a test host its structs) — and gives them back. Each block carries a
// 16-byte head: its size class, or its size. Small blocks (head included, up to 64 KiB) come in powers of two and go back
// to their class's list: malloc and free take the same few steps whatever was freed before (none of it is called while a
// block plays — init, activate and destroy are the main thread's). Large ones (a long delay, a sample) keep their size;
// a freed one is taken again by a request that fits it at least half-full, so a plugin made again finds its blocks.
extern "C" {
    static __heap_base: u8;
}
pub(crate) static mut BRK: usize = 0;
pub(crate) const HEAD: usize = 16;
pub(crate) const SMALL_CLASSES: usize = 17; // 1 << 16 = 64 KiB
/** The freed small blocks of each class (2^k bytes, head included): each points to the next in its first word. */
pub(crate) static mut SMALL_FREE: [usize; SMALL_CLASSES] = [0; SMALL_CLASSES];
/** The freed large blocks: each points to the next in its first word (its size is in its head). */
pub(crate) static mut LARGE_FREE: usize = 0;
/** A head's mark for a large block (its size is the rest); a small one's head holds its class. */
pub(crate) const LARGE: usize = 1 << 31;

pub(crate) unsafe fn grow_to(size: usize) -> usize {
    if BRK == 0 {
        // (above the config's tables and the samples' segment: the build puts them past the heap's start)
        BRK = (ptr::addr_of!(__heap_base) as usize).max(samples_span().1).max(tables_span().1);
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
