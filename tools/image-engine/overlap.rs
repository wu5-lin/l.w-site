// rustc tools/image-engine/overlap.rs --target wasm32-unknown-unknown --crate-type cdylib -O -C target-feature=+simd128 -C panic=abort -C strip=symbols -o src/lib/overlap.wasm
#![no_std]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

const MAX: usize = 32767;
const ROW: usize = 32;
static mut INPUT: [u8; MAX * ROW * 2] = [0; MAX * ROW * 2];

#[no_mangle]
pub extern "C" fn buffer() -> *mut u8 {
    core::ptr::addr_of_mut!(INPUT).cast()
}

// Sum absolute differences of two 32-byte row signatures, widening before addition.
#[inline(always)]
unsafe fn same(a: *const u8, b: *const u8) -> bool {
    let diff = |x, y| u8x16_sub(u8x16_max(x, y), u8x16_min(x, y));
    let lo = diff(v128_load(a.cast()), v128_load(b.cast()));
    let hi = diff(v128_load(a.add(16).cast()), v128_load(b.add(16).cast()));
    let pairs = i16x8_add(
        u16x8_extadd_pairwise_u8x16(lo),
        u16x8_extadd_pairwise_u8x16(hi),
    );
    let q = i32x4_extadd_pairwise_i16x8(pairs);
    i32x4_extract_lane::<0>(q)
        + i32x4_extract_lane::<1>(q)
        + i32x4_extract_lane::<2>(q)
        + i32x4_extract_lane::<3>(q)
        <= 256
}

// JS supplies consecutive a/b rows in INPUT. All loads stay inside the checked heights.
#[no_mangle]
pub extern "C" fn overlap(ah: usize, bh: usize) -> u32 {
    if ah > MAX || bh > MAX || ah < 25 || bh < 24 {
        return 0;
    }
    let mut detail = [0u8; MAX];
    let mut best = 7;
    let mut cut = 0;
    unsafe {
        let a = buffer();
        let b = a.add(ah * ROW);
        for y in 1..ah {
            let row = a.add(y * ROW);
            detail[y] = (!same(row, row.sub(ROW)) && (y >= bh || !same(row, b.add(y * ROW)))) as u8;
        }
        for shift in 1..=ah - 24 {
            let (mut len, mut score, mut gap) = (0, 0, 0);
            for y in shift..ah.min(bh + shift) {
                if same(a.add(y * ROW), b.add((y - shift) * ROW)) {
                    gap = 0;
                    len += 1;
                    score += detail[y] as usize;
                    if len >= 24 && score > best {
                        best = score;
                        cut = ((y + 1) << 16) | (y + 1 - shift);
                    }
                } else {
                    gap += 1;
                    if gap > 2 {
                        len = 0;
                        score = 0;
                    }
                }
            }
        }
    }
    cut as u32
}
