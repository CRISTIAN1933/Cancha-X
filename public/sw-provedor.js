
const CACHE_NAME = 'canchax-v2';

const APP_FILES = [
    '/',
    '/manifest-provedor.json',
    '/manifest-usuario.json',
    '/192.png',
    '/512.png'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(APP_FILES))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key.startsWith('canchax-') && key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);

    // No interceptar servicios externos, como Supabase.
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(event.request).catch(async () => {
            const cached = await caches.match(event.request);

            if (cached) return cached;

            if (event.request.mode === 'navigate') {
                return (await caches.match('/')) ||
                    Response.error();
            }

            return Response.error();
        })
    );
});
