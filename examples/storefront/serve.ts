// Serve both pages at the paths their links use. Running `bun ./index.html ./cart.html` would
// serve the cart at /cart, but the shop links to /cart.html.
// oxlint-disable no-console -- a script for `bun start`
import cart from "./cart.html";
import shop from "./index.html";

const server = Bun.serve({ routes: { "/": shop, "/cart.html": cart } });
console.info(`Tea shop: ${server.url.href}`);
