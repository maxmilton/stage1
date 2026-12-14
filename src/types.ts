/** Ref keys must be lowercase; browsers lowercase element attribute names. */
export type Refs<T = Record<string, Node>> = {
  [K in keyof T as K | Lowercase<K & string>]: string extends K
    ? Node
    : K extends Lowercase<K & string>
      ? Node
      : never;
};

/** Carries ref types for inference; optional so raw metadata is accepted, absent at runtime. */
export interface InferRefs<out R> {
  readonly "~refs"?: R | undefined;
}

/** Carries the type of a template's root for inference, as {@link InferRefs} does its refs. */
export interface InferRoot<out R> {
  readonly "~root"?: R | undefined;
}

/**
 * Opaque type-level stand-in, identified by the ref key, for its runtime index (a number)
 * into {@link FlatRefs}.
 */
type RefIndex<K extends string> = `@${K}`;

export type RefKeys<T> = { readonly [K in keyof T as K & string]: RefIndex<K & string> };

export type FlatRefs<T> = Node[] & { [K in keyof T & string as RefIndex<K>]: T[K] };

/** What `collect` returns for a compiled template: `RefsOf<typeof meta>`. */
export type RefsOf<Meta extends { p: InferRefs<unknown> }> = Meta extends {
  p: InferRefs<infer R>;
}
  ? FlatRefs<R>
  : never;
