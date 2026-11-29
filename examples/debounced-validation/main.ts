import { Validate } from "./debounced-validation.ts";

const input = document.querySelector<HTMLInputElement>("#username")!;
Validate(
  input,
  (text) => {
    if (text.length < 3) return "At least 3 characters";
    if (text.toLowerCase() === "ada") return "Username taken";
    return "";
  },
  400,
);
