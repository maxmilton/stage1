// Templates with refs that are easy to misread: each with the DOM interface of its root and of every
// ref, in template order. They are checked against the types compile() infers, against the keys it
// finds, and in browsers against the nodes.

export const REF_CASES = [
  // The parser lowercases tags and an element's key
  [
    /* html */ "<P @Root>@text</P>",
    "HTMLParagraphElement",
    { root: "HTMLParagraphElement", text: "Text" },
  ],
  [
    /* html */ "<p @root/><!-- @end --></p>",
    "HTMLParagraphElement",
    { root: "HTMLParagraphElement", end: "Comment" },
  ],
  // A "<" that starts no tag is text
  [/* html */ "<", "Text", {}],
  [/* html */ "<3", "Text", {}],
  [/* html */ "<p>a < b<!-- @end --></p>", "HTMLParagraphElement", { end: "Comment" }],
  [/* html */ "<p>a <3 b<b @bold></b> <1</p>", "HTMLParagraphElement", { bold: "HTMLElement" }],
  // Quoted values hold no refs, with either quote inside the other
  [
    /* html */ `<a title="it's > @no <b @no>" @link data-x='"> @no'>@text<i class='> @no'></i></a>`,
    "HTMLAnchorElement",
    { link: "HTMLAnchorElement", text: "Text" },
  ],
  // Nor do values without quotes; a marker needs no space after a quoted one
  [
    /* html */ '<p><a href=me@home\n@link\tclass=x></a><i title="x"@end></i></p>',
    "HTMLParagraphElement",
    { link: "HTMLAnchorElement", end: "HTMLElement" },
  ],
  // Elements that hold text only, whatever it looks like
  [/* html */ "<textarea>@text", "HTMLTextAreaElement", { text: "Text" }],
  [
    /* html */ "<div><textarea></textareaextra><input @ghost></TEXTAREA><button @real></button></div>",
    "HTMLDivElement",
    { real: "HTMLButtonElement" },
  ],
  [
    /* html */ "<div><title>@first</TITLE ><title>@second</title></div>",
    "HTMLDivElement",
    { first: "Text", second: "Text" },
  ],
  [
    /* html */ `<div><script>const x = "</scripted><input @ghost>";</script><i @real></i></div>`,
    "HTMLDivElement",
    { real: "HTMLElement" },
  ],
  [
    /* html */ "<p><textarea @area><b @no></b></textarea><textarea>@text</textarea><title><b @no></b></title><iframe @frame><b @no></b></iframe><i @after></i></p>",
    "HTMLParagraphElement",
    {
      area: "HTMLTextAreaElement",
      text: "Text",
      frame: "HTMLIFrameElement",
      after: "HTMLElement",
    },
  ],
  [
    /* html */ "<div><style @css>@media print { a > b { } }</style><script>'<b @no>'</script><i @after></i></div>",
    "HTMLDivElement",
    { css: "HTMLStyleElement", after: "HTMLElement" },
  ],
  // Tags that HTML and SVG both have
  [
    /* html */ "<svg @root><a @link><title @name>@text<b @bold></b></title></a><style @css>@media print { }</style><linearGradient @fill /></svg>",
    "SVGSVGElement",
    {
      root: "SVGSVGElement",
      link: "SVGAElement",
      name: "SVGTitleElement",
      text: "Text",
      bold: "HTMLElement",
      css: "SVGStyleElement",
      fill: "SVGLinearGradientElement",
    },
  ],
  // In and out of SVG and MathML, with a self-closed element and a space in an end tag
  [
    /* html */ "<div><SVG><foreignObject><a @in></a></foreignobject><a @svg></a></svg><a @out></a></div>",
    "HTMLDivElement",
    { in: "HTMLAnchorElement", svg: "SVGAElement", out: "HTMLAnchorElement" },
  ],
  [
    /* html */ "<p><svg><a @closed /><foreignObject @foreign><a @html></a></foreignObject><a @svg></a></svg\n><a @after></a></p>",
    "HTMLParagraphElement",
    {
      closed: "SVGAElement",
      foreign: "SVGForeignObjectElement",
      html: "HTMLAnchorElement",
      svg: "SVGAElement",
      after: "HTMLAnchorElement",
    },
  ],
  [
    /* html */ "<p><svg/><math @math><mi @name><b @html></b></mi><mo @closed /></math><a @after></a></p>",
    "HTMLParagraphElement",
    {
      math: "MathMLElement",
      name: "MathMLElement",
      html: "HTMLElement",
      closed: "MathMLElement",
      after: "HTMLAnchorElement",
    },
  ],
  [
    /* html */ "<svg><style @css /><svg @inner></svg><a @link></a></svg>",
    "SVGSVGElement",
    { css: "SVGStyleElement", inner: "SVGSVGElement", link: "SVGAElement" },
  ],
  // SVG straight inside MathML
  [
    /* html */ "<math><annotation-xml><svg @svg><a @link></a></svg></annotation-xml></math>",
    "MathMLElement",
    { svg: "SVGSVGElement", link: "SVGAElement" },
  ],
  // Roots: after a comment, which is removed, or a ref of their own
  [
    /* html */ "\n<!-- <p> --><!-- b --><ul @root></ul>",
    "HTMLUListElement",
    { root: "HTMLUListElement" },
  ],
  [/* html */ "<!-- @root -->", "Comment", { root: "Comment" }],
  [/* html */ " @root ", "Text", { root: "Text" }],
  [/* html */ "<x-y @root></x-y>", "HTMLElement", { root: "HTMLElement" }],
] as const;
