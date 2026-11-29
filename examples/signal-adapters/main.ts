import { effect } from "@preact/signals-core";
import { set, signal, sub } from "stage1/lite";
import { toObservable, toPreact } from "./adapters.ts";
import { callable, shallowRef, State, tuple, vanillaStore, writable } from "./shapes.ts";

const count = signal(0);
const stageOutput = document.querySelector<HTMLOutputElement>("#stage")!;
const preactOutput = document.querySelector<HTMLOutputElement>("#preact")!;
const observableOutput = document.querySelector<HTMLOutputElement>("#rxjs")!;
const external = document.querySelector<HTMLButtonElement>("#external")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;

sub(count, (value) => {
  stageOutput.value = String(value);
});
function connect(): () => void {
  const foreign = toPreact(count);
  const stop = effect(() => {
    preactOutput.value = String(foreign.value.value);
  });
  const observable = toObservable(count).subscribe((value) => {
    observableOutput.value = String(value);
  });
  external.disabled = false;
  external.onclick = () => {
    foreign.value.value++;
  };
  return () => {
    external.onclick = null;
    external.disabled = true;
    stop();
    foreign.dispose();
    observable.unsubscribe();
  };
}

let disconnect: (() => void) | undefined = connect();
toggle.onclick = () => {
  if (disconnect) {
    disconnect();
    disconnect = undefined;
    toggle.textContent = "Connect adapters";
  } else {
    disconnect = connect();
    toggle.textContent = "Disconnect adapters";
  }
};
document.querySelector<HTMLButtonElement>("#increment")!.onclick = () => {
  set(count, count.v + 1);
};

const alien = callable(count);
const [readSolid, writeSolid] = tuple(count);
const angular = writable(count);
const vue = shallowRef(count);
const state = new State(count);
const zustand = vanillaStore(count);
const writes: Record<string, () => void> = {
  alien: () => {
    alien(alien() + 1);
  },
  solid: () => {
    writeSolid(readSolid() + 1);
  },
  angular: () => {
    angular.update((value) => value + 1);
  },
  vue: () => {
    vue.value++;
  },
  state: () => {
    state.value++;
  },
  zustand: () => {
    zustand.setState(zustand.getState() + 1);
  },
};

const shape = document.querySelector<HTMLSelectElement>("#shape")!;
document.querySelector<HTMLButtonElement>("#increment-shape")!.onclick = () => {
  writes[shape.value]();
};
