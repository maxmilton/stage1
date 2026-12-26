// `bun start`: the shop's two pages at the paths their links use, each built when it is asked for
// (`bun ./index.html ./cart.html` would serve the cart page at /cart, not /cart.html).
// oxlint-disable no-console -- a script for `bun start`
import cart from "./cart.html";
import shop from "./index.html";

const server = Bun.serve({ routes: { "/": shop, "/cart.html": cart } });
console.info(`Tea shop: ${server.url.href}`);
