// Mount the counter defined in counter.ts into the page's <main> element.
import { Counter } from "./counter.ts";

Counter(document.querySelector("main")!);
