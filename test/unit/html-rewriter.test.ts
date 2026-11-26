// Characterization: HTMLRewriter behaviour compile() relies on, so a Bun
// upgrade that changes it fails here rather than in a compiled template.

import { describe, expect, test } from "bun:test";

const elementsIn = (html: string) => {
  const tags: string[] = [];
  new HTMLRewriter()
    .on("*", {
      element(element) {
        tags.push(element.tagName);
      },
    })
    .transform(html);
  return tags;
};

const textChunksIn = (html: string) => {
  const chunks: [text: string, last: boolean][] = [];
  new HTMLRewriter()
    .onDocument({
      text(chunk) {
        chunks.push([chunk.text, chunk.lastInTextNode]);
      },
    })
    .transform(html);
  return chunks;
};

describe("HTMLRewriter", () => {
  test("reports attribute values undecoded", () => {
    expect.assertions(1);
    const values: string[] = [];
    new HTMLRewriter()
      .on("*", {
        element(element) {
          for (const [, value] of element.attributes) values.push(value);
        },
      })
      .transform(/* html */ '<i title="&lt;/p&gt;"></i>');
    expect(values).toEqual(["&lt;/p&gt;"]);
  });

  test("reports SVG CDATA as text", () => {
    expect.assertions(1);
    expect(textChunksIn(/* html */ "<svg><![CDATA[a </p> b]]></svg>")).toEqual([
      ["a </p> b", false],
      ["", true],
    ]);
  });

  test("splits a text node at a bare < and ends it with an empty chunk", () => {
    expect.assertions(1);
    expect(textChunksIn(/* html */ "<b>a < b</b>")).toEqual([
      ["a ", false],
      ["<", false],
      [" b", false],
      ["", true],
    ]);
  });

  test("parses <style> in SVG as markup", () => {
    expect.assertions(1);
    expect(elementsIn(/* html */ "<svg><style><b>x</b></style></svg>")).toEqual([
      "svg",
      "style",
      "b",
    ]);
  });

  test("parses <style> in HTML as text", () => {
    expect.assertions(1);
    expect(elementsIn(/* html */ "<style><b>x</b></style>")).toEqual(["style"]);
  });

  test("passes an end tag with no open element through unreported", () => {
    expect.assertions(2);
    const ends: string[] = [];
    const html = new HTMLRewriter()
      .on("*", {
        element(element) {
          element.onEndTag((end) => {
            ends.push(end.name);
          });
        },
      })
      .transform(/* html */ "<div></p></div>");
    expect(ends).toEqual(["div"]);
    expect(html).toBe(/* html */ "<div></p></div>");
  });

  test("keeps only the last end tag handler registered on an element", () => {
    expect.assertions(1);
    const calls: string[] = [];
    new HTMLRewriter()
      .on("*", {
        element(element) {
          element.onEndTag(() => {
            calls.push("first");
          });
          element.onEndTag(() => {
            calls.push("second");
          });
        },
      })
      .transform(/* html */ "<div></div>");
    expect(calls).toEqual(["second"]);
  });
});
