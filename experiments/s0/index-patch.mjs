// S0 counter-experiment: the bargraphs and the sync controls found once (at init), not searched among all the controls
// in every block. Applied to adapter/src by node; asserts each replacement (run once, on the unchanged sources).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../adapter/src');
const patch = (file, from, to) => {
  const f = path.join(src, file);
  const s = readFileSync(f, 'utf8');
  if (s.split(from).length !== 2) throw new Error(`${file}: not once: ${from.slice(0, 60)}`);
  writeFileSync(f, s.replace(from, to));
};
patch(
  'config.rs',
  'pub(crate) const MAX_CH: usize = 8;\n',
  `pub(crate) const MAX_CH: usize = 8;
/** (S0) the bargraphs' places and the sync controls' places, found once */
pub(crate) static mut OUTS: [u32; MAX_PARAMS] = [0; MAX_PARAMS];
pub(crate) static mut N_OUTS: usize = 0;
pub(crate) static mut SYNCS: [u32; 64] = [0; 64];
pub(crate) static mut N_SYNCS: usize = 0;
pub(crate) unsafe fn index_params() {
    N_OUTS = 0;
    N_SYNCS = 0;
    let mut i = 0;
    while i < params() {
        if is_output(i) {
            OUTS[N_OUTS] = i as u32;
            N_OUTS += 1;
        }
        if cfg_u32(param(i) + 88) & (SYNC_START | SYNC_STOP | SYNC_CLOCK | SYNC_SONGPOS) != 0 && N_SYNCS < 64 {
            SYNCS[N_SYNCS] = i as u32;
            N_SYNCS += 1;
        }
        i += 1;
    }
}
`,
);
patch('samples.rs', '    let s = inst(p);\n    let size = cfg_u32(12) as usize;', '    let s = inst(p);\n    index_params();\n    let size = cfg_u32(12) as usize;');
patch(
  'transport.rs',
  `    let mut any = false;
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
    any`,
  `    let mut any = false;
    let mut k = 0;
    while k < N_SYNCS {
        let i = SYNCS[k] as usize;
        if cfg_u32(param(i) + 88) & bit != 0 {
            if let Some(v) = value {
                apply(s, i, v);
            }
            any = true;
        }
        k += 1;
    }
    any`,
);
patch(
  'transport.rs',
  `    let mut i = 0;
    while i < params() {
        if is_output(i) {
            s.values[i] = output_value(s, i);
        }
        i += 1;
    }`,
  `    let mut k = 0;
    while k < N_OUTS {
        let i = OUTS[k] as usize;
        s.values[i] = output_value(s, i);
        k += 1;
    }`,
);
patch(
  'midi.rs',
  `pub(crate) unsafe fn send_notes(s: &mut Inst, out: *const clap_output_events, time: u32) {
    let mut i = 0;
    while i < params() {
        if let Some((key, channel, which)) = sent_key(i) {`,
  `pub(crate) unsafe fn send_notes(s: &mut Inst, out: *const clap_output_events, time: u32) {
    let mut k = 0;
    while k < N_OUTS {
        let i = OUTS[k] as usize;
        k += 1;
        if let Some((key, channel, which)) = sent_key(i) {`,
);
patch(
  'midi.rs',
  `                ((*out).try_push)(out, ptr::addr_of!(e).cast());
            }
        }
        i += 1;
    }
}
/** The patch's channel`,
  `                ((*out).try_push)(out, ptr::addr_of!(e).cast());
            }
        }
    }
}
/** The patch's channel`,
);
console.log('patched');
