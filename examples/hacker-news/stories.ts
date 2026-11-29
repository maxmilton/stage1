// Offline catalogue with illustrative stories and comments. The story links point to real articles.
export const users = {
  ada: "Builds tools for working with data.",
  grace: "Works on compilers and developer tools.",
  linus: "Writes about the performance of web applications.",
};

export interface Story {
  readonly id: number;
  readonly title: string;
  readonly url: string;
  readonly points: number;
  readonly author: keyof typeof users;
  readonly comments: readonly { author: keyof typeof users; text: string }[];
}

export const stories: readonly Story[] = [
  {
    id: 1,
    title: "What makes SQLite useful for small services?",
    url: "https://sqlite.org/whentouse.html",
    points: 62,
    author: "ada",
    comments: [
      {
        author: "grace",
        text: "A single-file database makes local development pleasantly simple.",
      },
      { author: "linus", text: "The key trade-off for us was concurrent writers." },
    ],
  },
  {
    id: 2,
    title: "The Zig language reference",
    url: "https://ziglang.org/documentation/master/",
    points: 105,
    author: "grace",
    comments: [
      { author: "ada", text: "The examples of comptime evaluation make the model concrete." },
      { author: "linus", text: "The packed-struct examples are worth reading." },
    ],
  },
  {
    id: 3,
    title: "A field guide to modern web performance",
    url: "https://web.dev/learn/performance/",
    points: 29,
    author: "linus",
    comments: [
      {
        author: "ada",
        text: "I start by measuring how much code a page fetches before the first interaction.",
      },
    ],
  },
  {
    id: 4,
    title: "A practical introduction to Web Components",
    url: "https://developer.mozilla.org/en-US/docs/Web/API/Web_components",
    points: 24,
    author: "linus",
    comments: [],
  },
  {
    id: 5,
    title: "The DuckDB execution format",
    url: "https://duckdb.org/docs/stable/internals/vector",
    points: 18,
    author: "ada",
    comments: [],
  },
  {
    id: 6,
    title: "What an incremental parser keeps",
    url: "https://tree-sitter.github.io/tree-sitter/using-parsers/",
    points: 11,
    author: "grace",
    comments: [],
  },
];
