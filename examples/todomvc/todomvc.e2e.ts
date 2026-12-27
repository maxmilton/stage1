// What only a browser shows of TodoMVC: autofocus, the stylesheet hiding what it should (a browser
// focuses no hidden control), a real double-click and blur, localStorage across a reload and across
// tabs, and the route in the history. Typing is key by key.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

/** The app, with `titles` added from the keyboard. */
const opened = async (page: Page, ...titles: string[]) => {
  await page.goto(gallery("todomvc/"));
  const newTodo = page.getByRole("textbox", { name: "New todo" });
  /* oxlint-disable no-await-in-loop -- each todo is typed after the one before */
  for (const title of titles) {
    await newTodo.click();
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
  }
  /* oxlint-enable no-await-in-loop */
  const rows = page.getByRole("list", { name: "Todos" }).getByRole("listitem");
  return {
    newTodo,
    /** The titles shown. */
    todos: rows.locator("label"),
    title: (title: string) => rows.getByText(title, { exact: true }),
    /** The field that edits the todo titled `title`. */
    field: (title: string) =>
      rows
        .filter({ has: page.getByText(title, { exact: true }) })
        .getByRole("textbox", { name: "Edit" }),
    filter: (name: string) => page.getByRole("link", { name, exact: true }),
  };
};

/** Waits for a rendering update: a browser blurs a field it hid then. */
const rendered = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

test.describe("todomvc", () => {
  test("clicking the cross inside Delete removes its todo", async ({ page }) => {
    const { todos } = await opened(page, "a", "b");
    await page.getByRole("button", { name: "Delete a" }).locator("svg").click();
    await expect(todos).toHaveText(["b"]);
  });

  test("the new todo's field has the focus on load", async ({ page }) => {
    const { newTodo } = await opened(page);
    await expect(newTodo).toBeFocused();
  });

  test("with no todos, Mark all as complete and the filters are not shown", async ({ page }) => {
    await opened(page);
    await expect(page.getByRole("checkbox", { name: "Mark all as complete" })).toBeHidden();
    await expect(page.getByRole("link", { name: "All" })).toBeHidden();
  });

  test("todos and what is completed survive a reload", async ({ page }) => {
    const { todos } = await opened(page, "buy some cheese", "feed the cat");
    await page.getByRole("checkbox", { name: "buy some cheese" }).check();
    await page.reload();
    await expect(todos).toHaveText(["buy some cheese", "feed the cat"]);
    await expect(page.getByRole("checkbox", { name: "buy some cheese" })).toBeChecked();
  });

  test("the filter survives a reload", async ({ page }) => {
    const { todos, filter } = await opened(page, "buy some cheese", "feed the cat");
    await page.getByRole("checkbox", { name: "buy some cheese" }).check();
    await filter("Active").click();
    await page.reload();
    await expect(todos).toHaveText(["feed the cat"]);
  });

  test("Back returns to the filter before", async ({ page }) => {
    const { todos, filter } = await opened(page, "a", "b", "c");
    await page.getByRole("checkbox", { name: "b" }).check();
    await filter("All").click();
    await filter("Active").click();
    await filter("Completed").click();
    await expect(todos).toHaveText(["b"]);
    await page.goBack();
    await expect(todos).toHaveText(["a", "c"]);
    await page.goBack();
    await expect(todos).toHaveText(["a", "b", "c"]);
  });

  test("todos added in two tabs show in both, neither overwriting the other", async ({
    context,
    page,
  }) => {
    const { todos } = await opened(page);
    const second = await context.newPage();
    const other = await opened(second);
    await page.keyboard.type("from the first tab");
    await page.keyboard.press("Enter");
    await expect(other.todos).toHaveText(["from the first tab"]);
    await other.newTodo.click();
    await second.keyboard.type("from the second tab");
    await second.keyboard.press("Enter");
    await expect(todos).toHaveText(["from the first tab", "from the second tab"]);
    await expect(other.todos).toHaveText(["from the first tab", "from the second tab"]);
  });

  test("a double-click on a todo focuses its edit field", async ({ page }) => {
    const { title, field } = await opened(page, "a", "b");
    await title("b").dblclick();
    await expect(field("b")).toBeFocused();
  });

  for (const way of ["Enter", "Space", "click"]) {
    test(`Edit, chosen by ${way}, starts an edit that Enter saves`, async ({ page }) => {
      const { todos } = await opened(page, "a", "b", "c");
      const edit = page.getByRole("button", { name: "Edit b" });
      await (way === "click" ? edit.click() : edit.press(way));
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("bee");
      await page.keyboard.press("Enter");
      await expect(todos).toHaveText(["a", "bee", "c"]);
    });
  }

  test("Enter in an edit gives the focus to the todo's Edit", async ({ page }) => {
    const { title } = await opened(page, "a", "b", "c");
    await title("b").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("bee");
    await page.keyboard.press("Enter");
    await rendered(page);
    await expect(page.getByRole("button", { name: "Edit bee" })).toBeFocused();
  });

  test("Escape gives the focus to the todo's Edit, and no blur saves the edit", async ({
    page,
  }) => {
    const { todos, title } = await opened(page, "a", "b", "c");
    await title("b").dblclick();
    await page.keyboard.type("ee");
    await page.keyboard.press("Escape");
    await rendered(page);
    await expect(page.getByRole("button", { name: "Edit b" })).toBeFocused();
    await expect(todos).toHaveText(["a", "b", "c"]);
  });

  test("while it is edited, a todo's other controls are hidden", async ({ page }) => {
    const { title } = await opened(page, "a", "b");
    await title("b").dblclick();
    await expect(page.getByRole("checkbox", { name: "b" })).toBeHidden();
  });

  test("a click elsewhere saves an edit", async ({ page }) => {
    const { todos, title } = await opened(page, "a", "feed the cat", "c");
    await title("feed the cat").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("buy some sausages");
    await page.getByRole("heading", { name: "todos" }).click();
    await expect(todos).toHaveText(["a", "buy some sausages", "c"]);
  });

  test("after Back from another page, the checks show the todos", async ({ context, page }) => {
    // A browser restores checks before pageshow: from then on, what the page shows is settled
    await page.addInitScript(() => {
      window.addEventListener("pageshow", () => {
        document.documentElement.dataset["shown"] = "";
      });
    });
    await opened(page, "buy some cheese");
    await page.getByRole("checkbox", { name: "buy some cheese" }).check();
    await page.goto(gallery());
    // Reopened elsewhere while this page was left: a restored check would disagree
    const second = await context.newPage();
    await opened(second);
    await second.getByRole("checkbox", { name: "buy some cheese" }).uncheck();
    await page.goBack();
    await expect(page.locator("html[data-shown]")).toBeAttached();
    await expect(page.getByRole("checkbox", { name: "buy some cheese" })).not.toBeChecked();
  });

  test("Back to a route that hides a todo being edited saves the edit", async ({ page }) => {
    // Chromium fires the field's blur as its row goes, inside the list's pass; Firefox fires none
    const { todos, title, filter } = await opened(page, "a", "b");
    await page.getByRole("checkbox", { name: "b" }).check();
    await filter("Active").click();
    await filter("Completed").click();
    await title("b").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("bee");
    await page.goBack();
    await expect(todos).toHaveText(["a"]);
    await filter("All").click();
    await expect(todos).toHaveText(["a", "bee"]);
  });
});
