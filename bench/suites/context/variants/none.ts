// No context: provide registers nothing and inject finds nothing. The floor of the provide and mem
// groups (a scope, an effect re-run, a subscription call without a provider); its lookup cases are n/a.
export const context = (): object => ({});

// oxlint-disable-next-line no-empty-function -- registers nothing
export const provide = (_key: object, _value: unknown): void => {};

export const inject = (_key: object): unknown => undefined;

// ── adapter ──
export const meta = { lookup: false };
