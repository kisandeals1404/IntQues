/* IntQues service worker — served at /sw.js (PwaController) so its scope is the whole site.
 *
 * Deliberately conservative:
 *  - Pages: network-first. Only flashcard pages are kept for offline use (the deck you opened last
 *    keeps working on a train with no signal); every other page is never cached, so account, exam,
 *    payment and admin HTML never sit in the cache. With no network and no cached copy, /offline.
 *  - Same-origin static CSS/JS/fonts/images: stale-while-revalidate. Cross-origin requests (CDNs, Google
 *    Fonts) are left to the browser: a fetch() from here is checked against the page CSP's connect-src,
 *    which doesn't list those hosts, so intercepting them blocked Font Awesome and Inter outright. Their
 *    no-cors responses are opaque and were never cached anyway.
 *  - Never touches non-GET requests or /api/ — answers, payments and exam submits always hit the server.
 */
const VERSION = 'iq-v3'; // v3: also clears saved pages on the sign-out POST
const PAGES = VERSION + '-pages';
const ASSETS = VERSION + '-assets';
const OFFLINE_URL = '/offline';
const MAX_PAGES = 30;
// Asset URLs carry ?v=<release>, so every deploy adds new entries — keep only the newest ones.
const MAX_ASSETS = 150;
const OFFLINE_PAGE_PATTERN = /^\/(flashcards\/(topics|study|review)|my-courses\/flashcards\/)/;


self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(PAGES).then((c) => c.add(new Request(OFFLINE_URL, { cache: 'reload' }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
            .then(() => self.clients.claim()));
});

async function trim(cacheName, max, keep) {
    const cache = await caches.open(cacheName);
    const keys = (await cache.keys()).filter((r) => !keep || !keep(r));
    for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function handlePage(request, url) {
    // Saved pages carry the signed-in user's name — drop them when the account changes hands.
    // A deleted account lands on /?notice=account-deleted rather than /logout.
    if (url.pathname === '/logout' || url.pathname === '/login'
            || url.searchParams.get('notice') === 'account-deleted') {
        await trim(PAGES, 0, (r) => r.url.endsWith(OFFLINE_URL));
    }
    const cacheable = OFFLINE_PAGE_PATTERN.test(url.pathname);
    try {
        const response = await fetch(request);
        if (cacheable && response.ok && response.type === 'basic') {
            const cache = await caches.open(PAGES);
            await cache.put(request, response.clone());
            trim(PAGES, MAX_PAGES, (r) => r.url.endsWith(OFFLINE_URL));
        }
        return response;
    } catch (e) {
        const cache = await caches.open(PAGES);
        return (cacheable && await cache.match(request)) || await cache.match(OFFLINE_URL) || Response.error();
    }
}

async function handleAsset(request) {
    const cache = await caches.open(ASSETS);
    const cached = await cache.match(request);
    const network = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone()).then(() => trim(ASSETS, MAX_ASSETS));
        return response;
    }).catch(() => cached);
    return cached || network;
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    const url = new URL(request.url);
    const sameOrigin = url.origin === self.location.origin;
    // Signing out is a POST (csrf.js / the "Sign out?" page), which the GET-only path below never saw:
    // the saved flashcard pages, with the old account's name and Pro topics, outlived the sign-out.
    if (request.method === 'POST' && sameOrigin && url.pathname === '/logout') {
        event.waitUntil(trim(PAGES, 0, (r) => r.url.endsWith(OFFLINE_URL)));
        return;
    }
    if (request.method !== 'GET') return;

    if (request.mode === 'navigate' && sameOrigin) {
        event.respondWith(handlePage(request, url));
        return;
    }
    if (sameOrigin && url.pathname.startsWith('/api/')) return;
    const isAsset = ['style', 'script', 'font', 'image'].includes(request.destination);
    if (isAsset && sameOrigin) {
        event.respondWith(handleAsset(request));
    }
});
