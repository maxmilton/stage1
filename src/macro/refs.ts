// What a template's literal type says of its refs and root. Types only, by the rules compile() applies
// to the template itself: in one it rejects for something else, what is read here is unspecified.
//
// This runs for each template in each check, so what it does per tag and per key is kept small. A
// pattern with a union in it is slow to build: the likeliest case comes first, and one with no
// `infer` has a name, so it is built once.

type Space = " " | "\n" | "\r" | "\t" | "\f";

type Trim<Str extends string> = Str extends `${Space}${infer After}`
  ? Trim<After>
  : Str extends `${infer Before}${Space}`
    ? Trim<Before>
    : Str;

/** Whether `Str` is one known text: a record over any other string type needs no key. */
type Known<Str extends string> =
  Partial<Record<Str, unknown>> extends Record<Str, unknown> ? false : true;

type HasWordEnd = `${string}${Space | "/" | "=" | ">"}${string}`;

/** `Str` up to the first space, "/", "=", or ">". */
type Word<Str extends string> = Str extends `${infer Part} ${string}`
  ? Word<Part>
  : Str extends HasWordEnd
    ? Str extends `${infer Part}${Space | "/" | "=" | ">"}${string}`
      ? Word<Part>
      : never
    : Str;

/** A union of the characters in `Str`. */
type Chars<Str extends string, Out = never> = Str extends `${infer Char}${infer Rest}`
  ? Chars<Rest, Out | Char>
  : Out;

type Letter = Chars<"abcdefghijklmnopqrstuvwxyz">;
type KeyChar = Letter | Chars<"0123456789_-">;

/** Whether `Str` is a ref key: a letter, then key characters. Not if an interpolation is in it. */
type IsKey<Str extends string, Next = Letter> = Str extends `${infer Char}${infer Rest}`
  ? Char extends Next
    ? IsKey<Rest, KeyChar | "">
    : false
  : Str extends Next
    ? true
    : false;

type Namespace = "html" | "svg" | "math";

/** Where the scan is: the namespace, the tag whose end leaves it, and the place around that. */
interface Place {
  ns: Namespace;
  tag: string;
  outer: Place;
}

/** Tags that change how what they hold is read: in a namespace, or as text, "raw" if never a ref. */
interface Special {
  html: {
    svg: "svg";
    math: "math";
    iframe: "text";
    textarea: "text";
    title: "text";
    script: "raw";
    style: "raw";
  };
  svg: {
    svg: "svg";
    foreignobject: "html";
    desc: "html";
    title: "html";
    script: "raw";
    style: "raw";
  };
  math: {
    svg: "svg";
    mi: "html";
    mn: "html";
    mo: "html";
    ms: "html";
    mtext: "html";
  };
}

interface HtmlTags extends HTMLElementTagNameMap {
  svg: SVGSVGElement;
  math: MathMLElement;
}

type NodeOf<Tag extends string, Ns extends Namespace> = string extends Tag
  ? Element
  : Ns extends "html"
    ? Lowercase<Tag> extends keyof HtmlTags
      ? HtmlTags[Lowercase<Tag>]
      : HTMLElement
    : Ns extends "svg"
      ? Tag extends keyof SVGElementTagNameMap
        ? SVGElementTagNameMap[Tag]
        : SVGElement
      : Tag extends "svg"
        ? SVGSVGElement
        : MathMLElement;

/** What is wrong with a ref: a key beside the refs', which have no space. */
type Message = `${string} ${string}`;

/** `Out` with the ref `Key`: a record of its node, or of what is wrong. */
type Add<Out, Key extends string, Kind> = Out
  & (IsKey<Key> extends true
    ? Key extends keyof Out
      ? Record<`Duplicate ref key "${Key}"`, never>
      : Record<Key, Kind>
    : Known<Key> extends true
      ? Record<`Invalid ref key "${Key}"`, never>
      : unknown); // An interpolation is in it, so it is left out

/** `Out` with the ref that the text or comment `Str` marks, if any. */
type AddContent<Out, Str extends string, Kind> = Str extends `${string}@${string}`
  ? Trim<Str> extends `@${infer Key}`
    ? Add<Out, Key, Kind>
    : Out
  : Out;

type EndsInSpace = `${string}${Space}`;
type HasMarker = `${string}${Space}@${string}`;

/** `Out` with the ref that `Tag` marks, if any: an "@" after a space. */
type AddElement<Out, Tag extends string, Kind> = Tag extends `${infer Before}@${infer Key}`
  ? Before extends EndsInSpace
    ? Key extends HasMarker
      ? Out & Record<"Multiple ref markers on one element", never>
      : Add<Out, Lowercase<Word<Key>>, Kind>
    : AddElement<Out, Key, Kind>
  : Out;

/** Parts `Str`, after a "<", at the tag's end: `[tag, rest]`, the tag without its quoted values. */
type SplitTag<
  Str extends string,
  Tag extends string = "",
> = Str extends `${infer Head}>${infer Rest}`
  ? Head extends `${infer Before}"${string}`
    ? Unquote<Str, Before extends `${string}'${string}` ? "'" : '"', Tag>
    : Head extends `${string}'${string}`
      ? Unquote<Str, "'", Tag>
      : [`${Tag}${Head}`, Rest]
  : never;

/** Split at the first matching end tag or EOF. A prefix like </scripted> is still text. */
type SplitText<
  Str extends string,
  Name extends string,
  Before extends string = "",
> = Str extends `${infer Content}</${infer Next}`
  ? Next extends `${infer End}>${infer After}`
    ? Lowercase<End> extends Name | `${Name}${Space | "/"}${string}`
      ? [`${Before}${Content}`, After]
      : SplitText<Next, Name, `${Before}${Content}</`>
    : [`${Before}${Str}`, ""]
  : [`${Before}${Str}`, ""];

/** Splits on from after the first value in `Quote`s. */
type Unquote<
  Str extends string,
  Quote extends string,
  Tag extends string,
> = Str extends `${infer Before}${Quote}${string}${Quote}${infer After}`
  ? SplitTag<After, `${Tag}${Before} `>
  : never;

/** The refs that `Str` marks, and what is wrong with any: an intersection of what `Add` adds. */
type Scan<
  Str extends string,
  Out = unknown,
  In extends Place = { ns: "html"; tag: never; outer: never },
> = Str extends `${infer Content}<${infer Next}`
  ? Next extends `/${infer End}>${infer Rest}`
    ? Scan<
        Rest,
        AddContent<Out, Content, Text>,
        In["tag"] extends never ? In : Lowercase<Word<End>> extends In["tag"] ? In["outer"] : In
      >
    : Next extends `!--${infer Inner}-->${infer Rest}`
      ? Scan<Rest, AddContent<AddContent<Out, Content, Text>, Inner, Comment>, In>
      : Next extends `${infer First}${string}`
        ? Lowercase<First> extends Uppercase<First>
          ? Scan<`${Content}‹${Next}`, Out, In> // Not a letter, so no tag: text, with a stand-in for its "<"
          : SplitTag<Next> extends [infer Tag extends string, infer Rest extends string]
            ? Lowercase<Word<Tag>> extends keyof Special[In["ns"]]
              ? Open<
                  Special[In["ns"]][Lowercase<Word<Tag>>],
                  Tag,
                  Rest,
                  AddElement<AddContent<Out, Content, Text>, Tag, NodeOf<Word<Tag>, In["ns"]>>,
                  In
                >
              : Scan<
                  Rest,
                  AddElement<AddContent<Out, Content, Text>, Tag, NodeOf<Word<Tag>, In["ns"]>>,
                  In
                >
            : Out
        : Out
  : AddContent<Out, Str, Text>;

/** Scans on from after the start tag of a special element. */
type Open<
  How,
  Tag extends string,
  Rest extends string,
  Out,
  In extends Place,
> = How extends Namespace
  ? Scan<
      Rest,
      Out,
      Tag extends `${string}/` ? In : { ns: How; tag: Lowercase<Word<Tag>>; outer: In }
    >
  : [In["ns"], Tag] extends ["svg", `${string}/`]
    ? Scan<Rest, Out, In>
    : SplitText<Rest, Lowercase<Word<Tag>>> extends [
          infer Content extends string,
          infer After extends string,
        ]
      ? Scan<After, How extends "text" ? AddContent<Out, Content, Text> : Out, In>
      : never;

/** The refs of `Template`, each with its node's type. `R` if it marks none, or is a `string`. */
export type TemplateRefs<Template extends string, R = object> = keyof Scan<Template> extends never
  ? R
  : { [Key in Exclude<keyof Scan<Template>, Message>]: Scan<Template>[Key] };

/** The type of `Template`'s root node, or `Fallback` if it is unknown. */
export type TemplateRoot<
  Template extends string,
  Fallback = unknown,
> = Template extends `<${infer Next}`
  ? Next extends `!--${infer Inner}-->${infer Rest}`
    ? Trim<Inner> extends `@${string}`
      ? Comment
      : TemplateRoot<Rest, Fallback> // compile() removes a comment that is no ref
    : Next extends `${infer First}${string}`
      ? string extends First
        ? Element
        : Lowercase<First> extends Letter
          ? NodeOf<Word<Next>, "html">
          : Text
      : Text
  : Template extends `${Space}${infer Rest}`
    ? TemplateRoot<Rest, Fallback>
    : Template extends `${infer First}${string}`
      ? string extends First
        ? Fallback
        : Text
      : Fallback;

/** `Template`, or what is wrong with its refs: as the type of a parameter, an error in the editor. */
export type Checked<Template extends string> =
  Extract<keyof Scan<Template>, Message> extends never
    ? Template
    : Extract<keyof Scan<Template>, Message>;
