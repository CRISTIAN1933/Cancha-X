import { supabase } from './supabase-config.js';
import { currentUser } from './firebase-config.js';

// URL del Worker de Cloudflare (ver cloudflare-worker/LEEME.md) y URL pública del bucket R2.
export const IMAGE_API_URL = 'https://cancha-x-imagenes.canchax.workers.dev';
export const IMAGE_PUBLIC_URL = 'https://pub-d89c604edd9846429824a4b272222dcd.r2.dev';
export const imagesConfigured = !IMAGE_API_URL.includes('TU-SUBDOMINIO');

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 1600;

export const imageUrl = key => `${IMAGE_PUBLIC_URL}/${String(key).split('/').map(encodeURIComponent).join('/')}`;

export async function loadImages() {
    const { data, error } = await supabase.from('catalog_images').select('id,complex_id,court_id,storage_key,updated_at');
    const result = { complex: {}, court: {}, error };
    for (const row of data || []) {
        if (row.complex_id) result.complex[row.complex_id] = row;
        if (row.court_id) result.court[row.court_id] = row;
    }
    return result;
}

async function toUploadBlob(file) {
    if (!ALLOWED_TYPES.includes(file.type)) throw new Error('Elegí una imagen JPG, PNG o WebP.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size > MAX_BYTES) throw new Error('La imagen es demasiado pesada. Elegí una de hasta 5 MB.');
    return blob;
}

async function authHeader() {
    const user = await currentUser();
    if (!user) throw new Error('Tu sesión venció. Iniciá sesión nuevamente.');
    return { user, headers: { authorization: `Bearer ${await user.getIdToken()}` } };
}

async function deleteObject(key) {
    try {
        const { headers } = await authHeader();
        const response = await fetch(`${IMAGE_API_URL}/image?key=${encodeURIComponent(key)}`, { method: 'DELETE', headers });
        return response.ok;
    } catch {
        return false;
    }
}

export async function deleteObjects(keys) {
    const results = await Promise.all(keys.filter(Boolean).map(deleteObject));
    return results.every(Boolean);
}

// Sube la imagen a R2 y guarda o reemplaza sus datos en Supabase.
export async function saveImage(kind, entityId, file, existing) {
    if (!imagesConfigured) throw new Error('Falta configurar IMAGE_API_URL en imagenes.js.');
    const column = kind === 'complex' ? 'complex_id' : 'court_id';
    const current = await supabase.from('catalog_images')
        .select('id,complex_id,court_id,storage_key,updated_at').eq(column, entityId).maybeSingle();
    if (current.error) throw new Error('No se pudo consultar la foto actual: ' + current.error.message);
    existing = current.data;
    const blob = await toUploadBlob(file);
    const { user, headers } = await authHeader();
    const response = await fetch(`${IMAGE_API_URL}/upload?kind=${kind}&id=${encodeURIComponent(entityId)}`, {
        method: 'PUT', headers: { ...headers, 'content-type': blob.type }, body: blob
    });
    const uploaded = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(uploaded.error || 'No se pudo subir la imagen.');
    const fields = { storage_key: uploaded.key, content_type: uploaded.contentType, size_bytes: uploaded.size };
    const query = existing
        ? supabase.from('catalog_images').update(fields).eq('id', existing.id)
        : supabase.from('catalog_images').insert({ ...fields, owner_id: user.uid, [column]: entityId });
    const { data, error } = await query.select('id,complex_id,court_id,storage_key,updated_at').single();
    if (error) {
        if (error.code === '23505') {
            if (!await deleteObject(uploaded.key)) console.error('No se pudo eliminar la imagen temporal:', uploaded.key);
            throw new Error('Ya se guardó una foto para este elemento desde otra operación. Revisá la foto actual y volvé a intentar.');
        }
        throw new Error('No se pudo confirmar el guardado de la foto: ' + error.message + '. Revisá la foto actual antes de reintentar.');
    }
    if (existing && !await deleteObject(existing.storage_key)) {
        console.error('No se pudo eliminar la foto anterior de R2:', existing.storage_key);
        return { ...data, cleanupError: true };
    }
    return data;
}

export async function removeImage(existing) {
    const { error } = await supabase.from('catalog_images').delete().eq('id', existing.id);
    if (error) throw new Error('No se pudo eliminar la imagen: ' + error.message);
    if (!await deleteObject(existing.storage_key)) {
        console.error('No se pudo eliminar la foto de R2:', existing.storage_key);
        return { cleanupError: true };
    }
}
