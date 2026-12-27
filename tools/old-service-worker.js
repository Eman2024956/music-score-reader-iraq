// A Vite/PWA app that once ran on this port leaves its service worker in the browser. It then keeps answering "/" with that app's
// saved page, which can't find its files here (404 for main.tsx, @react-refresh, manifest.webmanifest, ...).
// Browsers ask the server for a newer version of the worker when such a page opens: this one removes itself and reloads the page.
// Only the worker goes. Saved data (localStorage: private marks, seats) stays.

/* global console, module */
const PATHS = ["/sw.js", "/dev-sw.js", "/service-worker.js"]; // vite-plugin-pwa: build and dev, and the usual name of others

const WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
    await self.clients.claim();
    const pages = await self.clients.matchAll({ type: "window" });
    await self.registration.unregister();
    for (const page of pages) {
        page.navigate(page.url).catch(() => undefined);
    }
})()));
`;

function removeOldServiceWorkers(app) {
    app.get(PATHS, (req, res) => {
        console.log(`[old service worker] ${req.path}: sent the one that removes itself`);
        res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
        res.end(WORKER);
    });
}

module.exports = { removeOldServiceWorkers };
