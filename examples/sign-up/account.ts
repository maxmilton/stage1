// Shared form types and rules. HTML can check field shape, but this module checks that passwords
// match and that the server's answer belongs to the username currently in the field.

export interface Account {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

export interface Server {
  /** Whether `name` is free, or a rejection (an abort included). */
  readonly check: (name: string, abort: AbortSignal) => Promise<"free" | "taken">;
  /** Makes the account unless its name is taken by now, or rejects (an abort included). */
  readonly signUp: (account: Account, abort: AbortSignal) => Promise<"created" | "taken">;
}

/** The server's answer for `name`: "unknown" when the check failed. */
export interface Answer {
  readonly name: string;
  readonly verdict: "free" | "taken" | "unknown";
}

/** "" with no name to check; "checking" until an answer for the name lands. */
export type Availability = "" | "checking" | Answer["verdict"];

/** Whether `name` ("" for none) is free, by `answer`: one for another name says nothing about it. */
export const availability = (name: string, answer: Answer | undefined): Availability => {
  if (name === "") return "";
  return answer?.name === name ? answer.verdict : "checking";
};

/** Whether `confirmation` repeats `password`. An empty one is left to `required`. */
export const confirms = (password: string, confirmation: string): boolean =>
  confirmation === "" || confirmation === password;
