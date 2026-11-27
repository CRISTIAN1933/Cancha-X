const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const crypto = require('node:crypto');
globalThis.crypto = crypto.webcrypto;

async function loadWorker() {
    const source = await readFile(join(__dirname, '..', 'src', 'index.js'), 'utf8');
    return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).default;
}

test('la cola conserva errores y reintenta comprobantes registrados y sin registrar', async () => {
    const worker = await loadWorker();
    const id = '11111111-1111-4111-8111-111111111111';
    const prefix = `receipts/player/${id}/`;
    let jobs = [{ booking_id: id, object_keys: [prefix + 'registered.pdf'], object_prefixes: [prefix],
        created_at: new Date(Date.now() - 7200000).toISOString() }];
    let fail = true, acknowledged = 0;
    const deleted = [];
    const originalFetch = globalThis.fetch;
    try {
        globalThis.fetch = async (url, options) => {
            assert.equal(options.headers.authorization, 'Bearer secret');
            if (url.includes('/rpc/enqueue_expired_bookings')) return Response.json(0);
            if (url.includes('booking_cleanup_queue?select=')) return Response.json(jobs);
            if (url.includes('booking_cleanup_queue?booking_id=')) {
                acknowledged++;
                jobs = [];
                return new Response(null, { status: 204 });
            }
            throw new Error('Solicitud inesperada');
        };
        const env = { SUPABASE_URL: 'https://test.invalid', SUPABASE_SERVICE_ROLE_KEY: 'secret', BUCKET: {
            delete: async keys => { deleted.push(keys); if (fail) throw new Error('R2 no disponible'); },
            list: async ({ prefix: requested }) => {
                assert.equal(requested, prefix);
                return { objects: [{ key: prefix + 'unregistered.pdf' }], truncated: false };
            }
        } };
        await assert.rejects(() => worker.scheduled({}, env), /pendientes/);
        assert.equal(acknowledged, 0);
        fail = false;
        await worker.scheduled({}, env);
        assert.equal(acknowledged, 1);
        assert(deleted.some(keys => keys.includes(prefix + 'registered.pdf')));
        assert(deleted.some(keys => keys.includes(prefix + 'unregistered.pdf')));
        jobs = [{ booking_id: id, object_keys: ['images/owner/private'], object_prefixes: [prefix],
            created_at: new Date(0).toISOString() }];
        await assert.rejects(() => worker.scheduled({}, env), /pendientes/);
        assert.equal(acknowledged, 1);
        await assert.rejects(() => worker.scheduled({}, { ...env, SUPABASE_SERVICE_ROLE_KEY: '' }), /Falta el secreto/);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('comprobantes respetan los 7 días y se elimina una subida que vence en curso', async () => {
    const worker = await loadWorker();
    const id = '11111111-1111-4111-8111-111111111111';
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = pair.publicKey.export({ format: 'jwk' });
    jwk.kid = 'test';
    jwk.alg = 'RS256';
    const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({ alg: 'RS256', kid: 'test' })}.${b64({
        iss: 'https://securetoken.google.com/cancha-x', aud: 'cancha-x', sub: 'player',
        email_verified: true, iat: now, exp: now + 3600
    })}`;
    const token = unsigned + '.' + crypto.sign('RSA-SHA256', Buffer.from(unsigned), pair.privateKey).toString('base64url');
    let lookups = 0, uploaded = 0, removed = 0;
    const originalFetch = globalThis.fetch;
    const originalNow = Date.now;
    try {
        globalThis.fetch = async url => {
            if (url.includes('googleapis.com')) return Response.json({ keys: [jwk] });
            if (url.includes('/bookings?')) {
                lookups++;
                return Response.json(lookups < 3 ? [{ id, ends_at: new Date(Date.now() + 3600000).toISOString() }] : []);
            }
            throw new Error('Solicitud inesperada');
        };
        const env = { SUPABASE_URL: 'https://test.invalid', SUPABASE_ANON_KEY: 'publica',
            FIREBASE_PROJECT_ID: 'cancha-x', ALLOWED_ORIGINS: 'http://localhost:3000', BUCKET: {
                put: async () => { uploaded++; }, delete: async () => { removed++; }
            } };
        const response = await worker.fetch(new Request(`https://test.invalid/receipt?booking=${id}`, {
            method: 'PUT', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/pdf' },
            body: Buffer.from('%PDF-1234567890')
        }), env);
        assert.equal(response.status, 409);
        assert.equal(uploaded, 1);
        assert.equal(removed, 1);

        const fixedNow = Date.now();
        Date.now = () => fixedNow;
        let endedAt;
        globalThis.fetch = async url => {
            if (url.includes('googleapis.com')) return Response.json({ keys: [jwk] });
            if (url.includes('/bookings?')) return Response.json([{ id, ends_at: new Date(endedAt).toISOString() }]);
            throw new Error('Solicitud inesperada');
        };
        const upload = () => worker.fetch(new Request(`https://test.invalid/receipt?booking=${id}`, {
            method: 'PUT', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/pdf' },
            body: Buffer.from('%PDF-1234567890')
        }), env);
        endedAt = fixedNow - 6 * 24 * 60 * 60 * 1000;
        assert.equal((await upload()).status, 201);
        endedAt = fixedNow - 7 * 24 * 60 * 60 * 1000 + 1;
        assert.equal((await upload()).status, 201);
        endedAt--;
        assert.equal((await upload()).status, 403);
    } finally {
        globalThis.fetch = originalFetch;
        Date.now = originalNow;
    }
});
