// A small offline fixture. Story titles and comments are illustrative.
export const stories = [
  {
    id: 1,
    title: "What makes SQLite useful for small services?",
    url: "https://sqlite.org/whentouse.html",
    points: 62,
    comments: [
      "A single-file database makes local development pleasantly simple.",
      "The key trade-off for us was concurrent writers.",
    ],
  },
  {
    id: 2,
    title: "The Zig language reference",
    url: "https://ziglang.org/documentation/master/",
    points: 105,
    comments: [
      "The examples of comptime evaluation make the model concrete.",
      "The packed-struct examples are worth reading.",
    ],
  },
  {
    id: 3,
    title: "A field guide to modern web performance",
    url: "https://web.dev/learn/performance/",
    points: 29,
    comments: ["I start by measuring how much code a page fetches before the first interaction."],
  },
] as const;
