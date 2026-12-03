// The version check's scripts, as script text: checks.ts evaluates them in bun (-e), node (-e) and
// pages (page.evaluate), where each defines one global function.
//
// TIER_JS `tier()`: the Smi-safe gate. 1e7 adds (`& 0xfffff`: no intermediate leaves V8's 31-bit
// Smi range) as one loop (OSR) and as 1000 calls, best of 20; `wrapMs` times 1e7 adds as 1000
// calls whose `| 0` sum leaves the Smi range (Chrome 158's TurboFan ~36 ms, its Turbolev ~2,
// Maglev ~38, Sparkplug ~66: a compiler witness, recorded, never a gate). With
// --allow-natives-syntax it adds %IsEfficiencyModeEnabled (V8 defers TurboFan ×3 in it); in Bun,
// bun:jsc numberOfDFGCompiles of the call-tiered `add` (DFG or FTL). Without natives (timed pages)
// those are undefined and only the times count.
//
// CAPS_JS `caps()` (V8, natives): the top tier a function reaches BY CALLS. 40 bursts of 5000
// calls of `stage1Work` (200k: past TurboFan's 16000 invocations and Maglev's 400), yielding 20 ms
// between bursts so concurrent compiles install; a single hot loop would only get OSR code, which a
// function's status ignores. Then %ActiveTierIs{Ignition,Sparkplug,Maglev,Turbofan} (Turbolev code
// counts as Turbofan) and %GetOptimizationStatus (recorded raw: its bit layout changed in V8 14).
// The trace launch runs it too: `stage1Leaf` inlined into `stage1Work` is what the compiler traces
// must name.
//
// SINK_JS `sink()` (Firefox and WebKit engines' gate pages only, so Chromium's checks cost the
// same): 1e7 iterations each building a two-field object literal that only feeds an `& 0xfffff`
// sum, best of 8, ms. JSC's FTL removes the allocation (escape analysis), lower tiers cannot:
// WebKit 2388 runs it ~6.3 ms, with FTL off ~31 (its Smi-safe loop still ~4.3: the gate alone
// misses it), with DFG off ~130; Firefox 1572 ~6.4.

export const TIER_JS = String.raw`function tier() {
  const add = (count, from) => {
    let sum = from;
    for (let index = 0; index < count; index++) sum = (sum + index) & 0xfffff;
    return sum;
  };
  let loop = Infinity;
  let calls = Infinity;
  let sum = 0;
  for (let run = 0; run < 20; run++) {
    const t0 = performance.now();
    for (let index = 0; index < 1e7; index++) sum = (sum + index) & 0xfffff;
    const t1 = performance.now();
    for (let repeat = 0; repeat < 1000; repeat++) sum = add(10_000, sum);
    loop = Math.min(loop, t1 - t0);
    calls = Math.min(calls, performance.now() - t1);
  }
  // Call-tiered like add: the slow TurboFan path shows in call-tiered code
  const addOr = (count, from) => {
    let total = from;
    for (let index = 0; index < count; index++) total = (total + index) | 0;
    return total;
  };
  let wrap = Infinity;
  let wrapped = 0;
  for (let run = 0; run < 5; run++) {
    const t0 = performance.now();
    for (let repeat = 0; repeat < 1000; repeat++) wrapped = addOr(10_000, wrapped);
    wrap = Math.min(wrap, performance.now() - t0);
  }
  sum = (sum + (wrapped & 0xfffff)) & 0xfffff;
  let efficiency;
  try {
    efficiency = new Function("return %IsEfficiencyModeEnabled()")();
  } catch {}
  let step = Infinity;
  for (let last = performance.now(), end = last + 10; last < end;) {
    const now = performance.now();
    if (now > last) step = Math.min(step, now - last);
    last = now;
  }
  const out = {
    quantumUs: step * 1000,
    loopMs: Math.round(loop * 100) / 100,
    callsMs: Math.round(calls * 100) / 100,
    wrapMs: Math.round(wrap * 100) / 100,
    sum,
    efficiency,
  };
  if (typeof Bun !== "undefined") out.dfg = require("bun:jsc").numberOfDFGCompiles(add);
  return out;
}`;

export const CAPS_JS = String.raw`async function caps() {
  let sum = 0;
  function stage1Leaf(o) {
    return o.a + o.b;
  }
  function stage1Work(n) {
    for (let index = 0; index < 64; index++) sum = (sum + stage1Leaf({ a: (index + n) & 7, b: 1 })) & 0xfffff;
    return sum;
  }
  for (let burst = 0; burst < 40; burst++) {
    for (let call = 0; call < 5000; call++) stage1Work(call);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const native = (code) => {
    try {
      return new Function("f", "return " + code)(stage1Work);
    } catch {
      return undefined;
    }
  };
  const active = ["Ignition", "Sparkplug", "Maglev", "Turbofan"].filter(
    (name) => native("%ActiveTierIs" + name + "(f)") === true,
  );
  return {
    status: native("%GetOptimizationStatus(f)"),
    active: active.length === 1 ? active[0].toLowerCase() : undefined,
    sum,
  };
}`;

export const SINK_JS = String.raw`function sink() {
  const loop = (count) => {
    let sum = 0;
    for (let index = 0; index < count; index++) {
      const pair = { a: index, b: index + 1 };
      sum = (sum + pair.a + pair.b) & 0xfffff;
    }
    return sum;
  };
  let best = Infinity;
  let sum = 0;
  for (let run = 0; run < 8; run++) {
    const t0 = performance.now();
    sum = (sum + loop(1e7)) & 0xfffff;
    best = Math.min(best, performance.now() - t0);
  }
  globalThis.benchSink = sum;
  return Math.round(best * 100) / 100;
}`;
