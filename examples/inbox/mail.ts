// The mail, without the DOM. Three states, kept apart: what the server confirmed (a task), what is
// being sent (the outbox, a signal of one record per send), and what the list shows (a computed
// over both). So nothing is ever rolled back: a send that ends takes its record with it.
//
// Each send is a scope under the mail's root, not under what shows it. It owns its undo timer and
// its request, and Undo, Discard, and Retry each end it by disposing it.
//
// Read next: inbox.ts (the page), pane.ts, composer.ts, and fake.ts (the fake server).
//
//   const mail = new Mail(server, hold, () => crypto.randomUUID()); // under the app's root
//   mail.send({ to, subject, body });
//   dispose(mail.root); // aborts the list's load and every send

import {
  abortable,
  type Computed,
  computed,
  defer,
  dispose,
  get,
  noop,
  owner,
  type ReadonlyTask,
  reloadable,
  type Scope,
  scope,
  set,
  signal,
  type Source,
  task,
  TaskStatus,
  when,
  within,
} from "stage1";

/** The sender the server lists for the account's own messages. */
export const ME = "me";

/** A message as the list shows it. */
export interface Summary {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
}

export interface Message extends Summary {
  readonly to: string;
  readonly body: string;
}

/** A message as the composer gives it. */
export type Draft = Pick<Message, "to" | "subject" | "body">;

/** Held for the undo window; on its way; failed; sent (the server has it, the list may not yet). */
export type SendState = "held" | "sending" | "failed" | "sent";

/** A send's record in the outbox. */
export interface Outgoing extends Summary {
  readonly state: SendState;
  readonly message: Message;
}

/** A row's item: a listed message, or a send the list does not have yet. */
export type Item = Summary | Outgoing;

/** The server. Each call rejects with `abort.reason` once `abort` aborts. */
export interface Server {
  /** The account's messages, newest first. */
  readonly list: (abort: AbortSignal) => Promise<readonly Summary[]>;
  readonly message: (id: string, abort: AbortSignal) => Promise<Message>;
  /** Stores `message`: a list asked after it resolves lists it. */
  readonly send: (message: Message, abort: AbortSignal) => Promise<void>;
}

/** The undo window: calls `start` when it ends, unless the function it returns is called first. */
export type Hold = (start: () => void) => () => void;

/** A landing of the list, numbered by the load that asked for it. */
interface Listing {
  readonly at: number;
  readonly messages: readonly Summary[];
}

const NONE: readonly never[] = [];
const EMPTY: Listing = { at: 0, messages: NONE };

export class Mail {
  public readonly server: Server;
  /** Owns the list's load and every send: disposing it aborts them. */
  public readonly root: Scope = scope(noop);
  /** The server's list and its load's state. */
  public readonly listing: ReadonlyTask<Listing, Listing>;
  /** The listed messages, after the outbox's that the list does not have. */
  public readonly shown: Source<readonly Item[]>;
  /** Whether a send is held or on its way. */
  public readonly sending: Source<boolean>;
  readonly #hold: Hold;
  readonly #newId: () => string;
  readonly #outbox = signal<readonly Outgoing[]>(NONE);
  readonly #sends = new Map<string, Scope>();
  readonly #reload: () => void;
  // Each pending or error record keeps the last listing: only a new one changes this
  readonly #listed: Computed<Listing>;
  /** List loads asked for so far. */
  #asked = 0;

  public constructor(server: Server, hold: Hold, newId: () => string) {
    this.server = server;
    this.#hold = hold;
    this.#newId = newId;
    const load = reloadable(() => {
      const at = ++this.#asked;
      return abortable((abort) => server.list(abort).then((messages) => ({ at, messages })));
    });
    this.#reload = load.reload;
    this.listing = within(this.root, () => task(load, EMPTY))!;
    this.#listed = computed(() => get(this.listing).value);
    // The outbox stays visible until the loaded list contains its message id
    this.shown = computed(() => {
      const { messages } = get(this.#listed);
      const unlisted = get(this.#outbox).filter(
        (record) => !messages.some(({ id }) => id === record.id),
      );
      return [...unlisted, ...messages];
    });
    this.sending = computed(() =>
      get(this.#outbox).some(({ state }) => state === "held" || state === "sending"),
    );
  }

  /** Loads the list again, unless a load is on its way: a press then joins it. */
  public refresh(): void {
    if (this.listing.v.status !== TaskStatus.Pending) this.#reload();
  }

  /** Sends `draft` as a new message once the undo window ends. */
  public send(draft: Draft): void {
    this.#open({ ...draft, id: this.#newId(), from: ME }, true);
  }

  /** Ends the send of message `id`: Undo while it is held, Discard once it failed. */
  public cancel(id: string): void {
    const send = this.#sends.get(id);
    if (send) dispose(send);
  }

  /** Sends a failed message again at once, in its place. */
  public retry({ message }: Outgoing): void {
    const failed = this.#sends.get(message.id);
    this.#open(message, false);
    if (failed) dispose(failed);
  }

  #open(message: Message, held: boolean): void {
    const { id, from, subject } = message;
    within(this.root, () =>
      scope(() => {
        // An observer can undo the send as soon as it appears in the outbox.
        const self = owner() as Scope;
        this.#sends.set(id, self);
        const move = (state: SendState): void => {
          this.#put({ id, from, subject, state, message });
        };
        defer(() => {
          // A retry has taken its place
          if (this.#sends.get(id) !== self) return;
          this.#sends.delete(id);
          set(
            this.#outbox,
            this.#outbox.v.filter((record) => record.id !== id),
          );
        });
        const start = (): void => {
          // Publishing "sending" can synchronously sign out and dispose this scope. `within` skips
          // the request if that happened.
          move("sending");
          within(self, () => {
            abortable(
              (abort) => this.server.send(message, abort),
              () => {
                // The loads asked so far may answer without it
                const asked = this.#asked;
                move("sent");
                within(self, () => {
                  when(
                    () => get(this.#listed).at > asked,
                    () => {
                      dispose(self);
                    },
                  );
                });
              },
              () => {
                move("failed");
              },
            );
          });
        };
        if (held) {
          move("held");
          // Skip the undo timer if a subscriber cancelled this send before `move` returned.
          if (this.#sends.get(id) === self) defer(this.#hold(start));
        } else {
          start();
        }
      }),
    );
  }

  /** Publishes `record` in place of its send's last one, or first. */
  #put(record: Outgoing): void {
    const outbox = this.#outbox.v;
    const at = outbox.findIndex(({ id }) => id === record.id);
    set(this.#outbox, at === -1 ? [record, ...outbox] : outbox.with(at, record));
  }
}
