import {
  context,
  defer,
  dispose,
  inject,
  listen,
  provide,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  sub,
  within,
} from "stage1";

const themeKey = context<Signal<string>>();
const theme = signal("Slate");
const portal = document.querySelector<HTMLDivElement>("#portal")!;
const template = document.querySelector<HTMLTemplateElement>("#dialog")!;
const lifetime = document.querySelector<HTMLOutputElement>("#lifetime")!;
let opened: Scope | undefined;

function switchTheme(): void {
  set(theme, theme.v === "Slate" ? "Amber" : "Slate");
}

function mountDialog(): Scope {
  return scope(() => {
    const inherited = inject(themeKey);
    if (!inherited) throw new Error("Dialog theme was not provided");

    const dialog = template.content.querySelector("dialog")!.cloneNode(true) as HTMLDialogElement;
    const themeButton = dialog.querySelector<HTMLButtonElement>("#dialog-theme")!;
    defer(listen(themeButton, "click", switchTheme));
    const output = dialog.querySelector("output")!;
    portal.append(dialog);
    defer(() => {
      dialog.remove();
      opened = undefined;
      lifetime.value = "Dialog scope disposed";
    });
    defer(
      listen(dialog, "close", () => {
        if (opened) dispose(opened);
      }),
    );
    sub(inherited, (value) => {
      output.value = value;
    });
    dialog.showModal();
    lifetime.value = "Dialog scope active";
  });
}

const app = scope(() => {
  provide(themeKey, theme);
});
document.querySelector<HTMLButtonElement>("#open")!.onclick = () => {
  opened ??= within(app, mountDialog);
};
document.querySelector<HTMLButtonElement>("#theme")!.onclick = switchTheme;
