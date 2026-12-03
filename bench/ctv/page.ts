// These scripts run on M69 too: use classic scripts, no globalThis until the shim, no new syntax.
// Local HTTP supplies the isolation headers which M94+ understands. No CDP dependency.

import type { Row } from "../tool/hosts/globals.ts";
import { rowProblem } from "../tool/suite.ts";

export interface Payload {
  error?: string;
  rows?: Row[];
  ua?: string;
  cpus?: number;
  gc?: string;
  isolated?: string;
  quantumUs?: number;
  sink?: number;
  initial?: number;
  optimized?: number;
  turbo?: boolean | null;
}

const HEAD = `<!doctype html><meta charset=utf-8><pre id="result"></pre><script>
window.globalThis=window;
window.benchEngine="chromium";
window.benchHeap=function(){return performance.memory.usedJSHeapSize};
function report(result){var xhr=new XMLHttpRequest();xhr.open("POST","/result",false);xhr.setRequestHeader("Content-Type","application/json");xhr.send(JSON.stringify(result))}
window.onerror=function(message,source,line,column){report({error:String(message)+" at "+line+":"+column})};
window.benchReport=function(rows,error){report({rows:rows,error:error,ua:navigator.userAgent,cpus:navigator.hardwareConcurrency,gc:typeof gc,isolated:String(window.crossOriginIsolated)})};
</script>`;

export const BENCH_PAGE = `${HEAD}<script src="/bundle.js"></script>`;

export const GATE_PAGE = `${HEAD}<script>
var quantum=Infinity,last=performance.now(),end=last+40;
while(last<end){var now=performance.now();if(now>last){quantum=Math.min(quantum,now-last);last=now}}
function ctvTierProbe(n){var sum=0;for(var i=0;i<100;i++)sum=(sum+i+n)&1048575;return sum}
var optimizationStatus=function(f){try{return new Function("f","return %GetOptimizationStatus(f)")(f)}catch(e){return null}};
var initial=optimizationStatus(ctvTierProbe),sink=0,burst=0;
function nextBurst(){
  for(var i=0;i<5000;i++)sink=(sink+ctvTierProbe(i))&1048575;
  if(++burst<40){setTimeout(nextBurst,20);return}
  var optimized=optimizationStatus(ctvTierProbe);
  var turbo=null;try{turbo=new Function("f","return %ActiveTierIsTurbofan(f)")(ctvTierProbe)}catch(e){};
  report({quantumUs:quantum*1000,sink:sink,initial:initial,optimized:optimized,turbo:turbo,ua:navigator.userAgent,cpus:navigator.hardwareConcurrency,gc:typeof gc,isolated:String(window.crossOriginIsolated)});
}
nextBurst();
</script>`;

/** The executable reports the full build; modern user agents reduce patch numbers. */
export const identityProblem = (
  version: string,
  expected: string,
  payload: Payload,
): string | undefined => {
  const actual = /\d+\.\d+\.\d+\.\d+/u.exec(version)?.[0];
  if (actual !== expected) return `Expected ${expected}, got ${version}`;
  if (!payload.ua?.includes(`Chrome/${expected.split(".")[0]}.`)) return "Wrong page browser";
  if (payload.gc !== "function") return "No exposed GC";
  return undefined;
};

/** In the witnessed M69/M94 builds status bit 16 means optimized. Modern V8 uses the tier native. */
export const gateProblem = (major: number, payload: Payload): string | undefined => {
  // oxlint-disable-next-line no-bitwise -- historical V8 status is a bitfield
  const legacyOptimized = ((payload.optimized ?? 0) & 16) !== 0;
  // oxlint-disable-next-line oxclippy/bool-comparison -- require boolean true at the result boundary
  const optimized = major === 69 || major === 94 ? legacyOptimized : payload.turbo === true;
  if (!optimized) return "Probe did not reach the optimizing compiler";
  const { quantumUs } = payload;
  if (typeof quantumUs !== "number" || !Number.isFinite(quantumUs) || quantumUs <= 0)
    return "Invalid timer quantum";
  if (major !== 69 && payload.isolated !== "true") return "Page not cross-origin isolated";
  if (payload.sink !== 332_032) return "Wrong gate result";
  return undefined;
};

/** All rows must match the full-size workload before a cell can enter a record. */
export const timingRows = (
  rows: unknown,
  cases: readonly string[],
  expected: Readonly<Record<string, number>>,
): [name: string, ops: number, samples: number[]][] => {
  const problem = rowProblem(rows, cases, false, expected);
  if (problem) throw new Error(problem);
  const valid = rows as [string, number, number[]][];
  for (const [name, , samples] of valid) {
    if (samples.length !== 7) throw new Error(`Expected seven samples for ${name}`);
  }
  return valid;
};
