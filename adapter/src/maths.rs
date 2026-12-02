// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! The maths the Faust modules import from "env" (the merge names this module "env").
#![allow(unused_imports)]

use crate::*;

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
pub(crate) fn js_round(x: f64) -> f64 {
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
