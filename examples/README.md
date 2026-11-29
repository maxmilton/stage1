# Examples

Run `bun install` from the repository root, then `bun start` in any example directory. Run `bun test` from the repository root to exercise the examples' behavioural tests.

- [Load a profile once](async-once/): Load once and ignore late results on disposal.
- [Paginated catalogue](pagination/): Native accessors over signals and batched page changes.
- [Dependent requests](dependent-requests/): Dependent asynchronous loads with task and keyed lists.
- [Switch profiles](async-profile/): Cancellable keyed loads and refresh.
- [Search a catalogue](async-search/): Manual cancellation and retained results.
- [Select a list row](list-selection/): Keyed selection independent of reconciliation.
- [Optimistic todos](optimistic-todos/): Optimistic writes with rollback and reload.
- [Debounced username validation](debounced-validation/): Timer-based asynchronous checks and cleanup.
- [One-shot readiness gate](one-shot-condition/): A one-shot subscription in the lite tier.
- [Deterministic disposal](disposable/): Deterministic disposal with using.
