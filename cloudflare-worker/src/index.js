const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const TABLES = { complex: 'complexes', court: 'courts' };
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const b64 = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = (body, status, cors) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', ...cors }
});

function corsHeaders(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowed = env.ALLOWED_ORIGINS.split(',').map(item => item.trim());
    return allowed.includes(origin) ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '86400',
        vary: 'origin'
    } : { vary: 'origin' };
}

async function verifyFirebaseToken(token, projectId) {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) throw new Error('Token inválido.');
    const head = JSON.parse(new TextDecoder().decode(b64(header)));
    const claims = JSON.parse(new TextDecoder().decode(b64(payload)));
    if (head.alg !== 'RS256' || !head.kid) throw new Error('Token inválido.');
    const response = await fetch(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
    const jwk = (await response.json()).keys.find(key => key.kid === head.kid);
    if (!jwk) throw new Error('Clave de firma desconocida.');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(signature), new TextEncoder().encode(`${header}.${payload}`));
    const now = Math.floor(Date.now() / 1000);
    if (!valid || claims.iss !== `https://securetoken.google.com/${projectId}` || claims.aud !== projectId
        || claims.exp <= now || claims.iat > now + 60 || !UID.test(claims.sub || '')) throw new Error('Token inválido o vencido.');
    if (claims.email_verified !== true) throw new Error('Confirmá tu correo electrónico antes de usar este servicio.');
    return claims.sub;
}

// La propiedad se comprueba con la propia sesión del usuario, bajo las políticas RLS.
async function ownsEntity(env, token, uid, kind, id) {
    const url = `${env.SUPABASE_URL}/rest/v1/${TABLES[kind]}?id=eq.${id}&owner_id=eq.${uid}&select=id`;
    const response = await fetch(url, { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` } });
    if (!response.ok) return false;
    return (await response.json()).length === 1;
}

function detectType(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to));
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
    return null;
}

async function ownsBooking(env, token, uid, id) {
    const url = `${env.SUPABASE_URL}/rest/v1/bookings?id=eq.${id}&customer_id=eq.${uid}&status=neq.cancelada&select=id,ends_at`;
    const response = await fetch(url, { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error('No se pudo verificar la reserva.');
    const rows = await response.json();
    return rows.length === 1 && Number.isFinite(Date.parse(rows[0].ends_at))
        && Date.parse(rows[0].ends_at) > Date.now() - 7 * 24 * 60 * 60 * 1000;
}

async function adminRequest(env, path, options = {}) {
    if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Falta el secreto SUPABASE_SERVICE_ROLE_KEY.');
    const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
        ...options,
        headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            'content-type': 'application/json',
            ...options.headers
        }
    });
    if (!response.ok) throw new Error(`Supabase rechazó la limpieza (${response.status}).`);
    return response;
}

async function cleanReservationFiles(env, job) {
    if (!UUID.test(job.booking_id) || !Array.isArray(job.object_keys) || !Array.isArray(job.object_prefixes))
        throw new Error('Entrada de limpieza inválida.');
    const prefixes = job.object_prefixes;
    const validPrefix = prefix => /^receipts\/[A-Za-z0-9_-]{1,128}\/[0-9a-f-]{36}\/$/i.test(prefix)
        && prefix.endsWith(`/${job.booking_id}/`);
    if (prefixes.some(prefix => typeof prefix !== 'string' || !validPrefix(prefix)))
        throw new Error('Prefijo de comprobante inválido.');
    if (job.object_keys.some(key => typeof key !== 'string'
        || !prefixes.some(prefix => key.startsWith(prefix)) || key.includes('..')))
        throw new Error('Ruta de comprobante inválida.');
    for (let offset = 0; offset < job.object_keys.length; offset += 1000)
        await env.BUCKET.delete(job.object_keys.slice(offset, offset + 1000));
    for (const prefix of prefixes) {
        let cursor;
        do {
            const page = await env.BUCKET.list({ prefix, cursor });
            if (page.objects.length) await env.BUCKET.delete(page.objects.map(object => object.key));
            cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
    }
}

async function cleanupExpiredReservations(env) {
    let queued = 0;
    for (let batch = 0; batch < 10; batch++) {
        const response = await adminRequest(env, 'rpc/enqueue_expired_bookings', {
            method: 'POST', body: JSON.stringify({ p_limit: 50 })
        });
        const count = await response.json();
        if (!Number.isInteger(count) || count < 0 || count > 50)
            throw new Error('Respuesta inválida al preparar la limpieza.');
        queued += count;
        if (count < 50) break;
    }
    const response = await adminRequest(env,
        'booking_cleanup_queue?select=booking_id,object_keys,object_prefixes,created_at&order=created_at.asc&limit=500');
    const jobs = await response.json();
    if (!Array.isArray(jobs)) throw new Error('Respuesta inválida de la cola de limpieza.');
    let failed = 0, completed = 0;
    for (const job of jobs) {
        try {
            await cleanReservationFiles(env, job);
            // Repetir el barrido durante una hora permite recoger subidas que estaban en curso.
            if (!Number.isFinite(Date.parse(job.created_at))) throw new Error('Fecha de limpieza inválida.');
            if (Date.parse(job.created_at) <= Date.now() - 60 * 60 * 1000) {
                await adminRequest(env, `booking_cleanup_queue?booking_id=eq.${job.booking_id}`, { method: 'DELETE' });
                completed++;
            }
        } catch (error) {
            failed++;
            console.error('Falló la limpieza de una reserva; se reintentará:', error.message);
        }
    }
    console.log(`Limpieza: ${queued} reservas preparadas, ${completed} colas finalizadas, ${failed} fallos.`);
    if (failed) throw new Error(`La limpieza dejó ${failed} trabajos pendientes.`);
}

export default {
    async scheduled(_event, env) {
        await cleanupExpiredReservations(env);
    },
    async fetch(request, env) {
        const cors = corsHeaders(request, env);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
        const url = new URL(request.url);
        const token = (request.headers.get('authorization') || '').replace(/^Bearer /i, '');
        let uid;
        try { uid = await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID); }
        catch (error) { return json({ error: error.message }, 401, cors); }

        if (request.method === 'PUT' && url.pathname === '/receipt') {
            const id = url.searchParams.get('booking') || '';
            if (!UUID.test(id)) return json({ error: 'Reserva inválida.' }, 400, cors);
            try {
                if (!await ownsBooking(env, token, uid, id)) return json({ error: 'No tenés permiso sobre esta reserva.' }, 403, cors);
            } catch (error) { return json({ error: error.message }, 503, cors); }
            if (Number(request.headers.get('content-length') || 0) > MAX_BYTES)
                return json({ error: 'El comprobante supera los 5 MB.' }, 413, cors);
            const body = await request.arrayBuffer();
            if (body.byteLength < 12 || body.byteLength > MAX_BYTES)
                return json({ error: 'El comprobante debe pesar hasta 5 MB.' }, 413, cors);
            const bytes = new Uint8Array(body);
            const isPdf = String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
            const contentType = isPdf ? 'application/pdf' : detectType(bytes.slice(0, 12));
            if (!contentType) return json({ error: 'Solo se admiten comprobantes PDF, JPG, PNG o WebP.' }, 415, cors);
            try {
                if (!await ownsBooking(env, token, uid, id))
                    return json({ error: 'El plazo de la reserva terminó; no se puede adjuntar un comprobante.' }, 409, cors);
            } catch (error) { return json({ error: error.message }, 503, cors); }
            const ext = isPdf ? 'pdf' : TYPES[contentType];
            const key = `receipts/${uid}/${id}/${crypto.randomUUID()}.${ext}`;
            await env.BUCKET.put(key, body, { httpMetadata: { contentType, contentDisposition: 'attachment' } });
            try {
                if (!await ownsBooking(env, token, uid, id)) {
                    await env.BUCKET.delete(key);
                    return json({ error: 'El plazo de la reserva terminó; no se puede adjuntar un comprobante.' }, 409, cors);
                }
            } catch (error) {
                await env.BUCKET.delete(key);
                return json({ error: error.message }, 503, cors);
            }
            return json({ key, contentType, size: body.byteLength }, 201, cors);
        }

        if (request.method === 'DELETE' && url.pathname === '/receipt') {
            const key = url.searchParams.get('key') || '';
            if (!key.startsWith(`receipts/${uid}/`) || key.includes('..'))
                return json({ error: 'No tenés permiso sobre este comprobante.' }, 403, cors);
            const lookup = await fetch(`${env.SUPABASE_URL}/rest/v1/payment_receipts?storage_key=eq.${encodeURIComponent(key)}&select=id`,
                { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` } });
            if (!lookup.ok) return json({ error: 'No se pudo verificar el comprobante.' }, 503, cors);
            if ((await lookup.json()).length) return json({ error: 'El comprobante ya está registrado.' }, 409, cors);
            await env.BUCKET.delete(key);
            return json({ deleted: true }, 200, cors);
        }

        if (request.method === 'PUT' && url.pathname === '/upload') {
            const kind = url.searchParams.get('kind'), id = url.searchParams.get('id') || '';
            if (!TABLES[kind] || !UUID.test(id)) return json({ error: 'Parámetros inválidos.' }, 400, cors);
            if (!(await ownsEntity(env, token, uid, kind, id))) return json({ error: 'No tenés permiso sobre este elemento.' }, 403, cors);
            const declared = Number(request.headers.get('content-length') || 0);
            if (declared > MAX_BYTES) return json({ error: 'La imagen supera los 5 MB.' }, 413, cors);
            const body = await request.arrayBuffer();
            if (!body.byteLength || body.byteLength > MAX_BYTES) return json({ error: 'La imagen debe pesar entre 1 byte y 5 MB.' }, 413, cors);
            const contentType = detectType(new Uint8Array(body).slice(0, 12));
            if (!contentType) return json({ error: 'Solo se admiten imágenes JPG, PNG o WebP.' }, 415, cors);
            const key = `images/${uid}/${kind}/${id}/${crypto.randomUUID()}.${TYPES[contentType]}`;
            await env.BUCKET.put(key, body, {
                httpMetadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' }
            });
            return json({ key, contentType, size: body.byteLength }, 201, cors);
        }

        if (request.method === 'DELETE' && url.pathname === '/image') {
            const key = url.searchParams.get('key') || '';
            if (!key.startsWith(`images/${uid}/`) || key.includes('..')) return json({ error: 'No tenés permiso sobre esta imagen.' }, 403, cors);
            await env.BUCKET.delete(key);
            return json({ deleted: true }, 200, cors);
        }

        return json({ error: 'No encontrado.' }, 404, cors);
    }
};
