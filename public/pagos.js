import { supabase } from './supabase-config.js';
import { currentUser } from './firebase-config.js';
import { IMAGE_API_URL, imageUrl } from './imagenes.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

export async function uploadReceipt(bookingId, file) {
    if (!file || !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw new Error('Elegí un comprobante PDF, JPG, PNG o WebP.');
    if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('El comprobante debe pesar hasta 5 MB.');
    const user = await currentUser();
    if (!user) throw new Error('Tu sesión venció. Iniciá sesión nuevamente.');
    const headers = { authorization: `Bearer ${await user.getIdToken()}` };
    const response = await fetch(`${IMAGE_API_URL}/receipt?booking=${encodeURIComponent(bookingId)}`, {
        method: 'PUT', headers: { ...headers, 'content-type': file.type }, body: file
    });
    const uploaded = await response.json();
    if (!response.ok) throw new Error(uploaded.error || 'No se pudo subir el comprobante.');
    const { error } = await supabase.from('payment_receipts').insert({
        booking_id: bookingId, storage_key: uploaded.key, content_type: uploaded.contentType, size_bytes: uploaded.size
    });
    if (error) {
        const cleanup = await fetch(`${IMAGE_API_URL}/receipt?key=${encodeURIComponent(uploaded.key)}`, {
            method: 'DELETE', headers
        });
        if (!cleanup.ok) throw new Error('No se pudo registrar el comprobante ni eliminar el archivo subido. Contactá al administrador.');
        throw new Error('No se pudo registrar el comprobante: ' + error.message);
    }
}

export function initializePlayerPayments() {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="paymentTitle">
        <div class="modal-head"><h2 id="paymentTitle">Informar pago</h2>
        <button type="button" class="icon-btn" data-payment-close aria-label="Cerrar">✕</button></div>
        <div id="paymentMessage" class="message" role="status" aria-live="polite"></div>
        <div id="paymentDetails" class="notice"></div>
        <p class="muted small-text">El comprobante se guarda en un almacenamiento público: quien obtenga su enlace podrá verlo. Al adjuntarlo, la reserva se marca como pagada, pero CanchaX no verifica la transferencia.</p>
        <form id="receiptForm"><div class="field"><label for="receiptFile">Comprobante obligatorio (PDF o imagen, hasta 5 MB)</label>
        <input type="file" id="receiptFile" accept="application/pdf,image/jpeg,image/png,image/webp" required></div>
        <div class="form-actions"><button type="button" class="btn" data-payment-close>Más tarde</button>
        <button class="btn primary" type="submit">Se realizó el pago · Adjuntar comprobante</button></div></form></div>`;
    document.body.appendChild(modal);
    const form = modal.querySelector('#receiptForm');
    const message = modal.querySelector('#paymentMessage');
    const details = modal.querySelector('#paymentDetails');
    let activeBooking = null, loading = false, generation = 0, transferOptions = [];
    const show = text => { message.textContent = text; message.className = text ? 'message show error' : 'message'; };
    const close = () => { if (!loading) { generation++; modal.classList.remove('open'); activeBooking = null; } };
    window.addEventListener('beforeunload', event => {
        if (loading) { event.preventDefault(); event.returnValue = ''; }
    });
    modal.querySelectorAll('[data-payment-close]').forEach(button => button.addEventListener('click', close));
    details.addEventListener('click', async event => {
        const button = event.target.closest('[data-copy-account]');
        if (!button) return;
        const option = transferOptions[Number(button.dataset.copyAccount)];
        if (!option) { show('No se encontró la opción de transferencia.'); return; }
        try {
            if (!navigator.clipboard?.writeText) throw new Error('Portapapeles no disponible');
            await navigator.clipboard.writeText(option.account);
            message.textContent = 'Alias, CBU o CVU copiado.';
            message.className = 'message show success';
        } catch (error) {
            show('No se pudo copiar. Seleccioná el dato y copialo manualmente.');
        }
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && modal.classList.contains('open')) { event.stopImmediatePropagation(); close(); } }, true);
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (loading || !activeBooking) return;
        loading = true;
        modal.querySelectorAll('button, input').forEach(element => { element.disabled = true; });
        show('');
        try {
            await uploadReceipt(activeBooking.id, modal.querySelector('#receiptFile').files[0]);
            modal.classList.remove('open');
            activeBooking = null;
            document.dispatchEvent(new CustomEvent('payment:submitted'));
        } catch (error) {
            show(error.message + ' La reserva ya está creada; podés volver a intentar.');
        } finally {
            loading = false;
            modal.querySelectorAll('button, input').forEach(element => { element.disabled = false; });
        }
    });
    return async booking => {
        if (loading) return;
        activeBooking = booking;
        const request = ++generation;
        form.reset(); show('');
        details.textContent = 'Cargando datos de pago…';
        modal.classList.add('open');
        const { data, error } = await supabase.from('owner_payment_details')
            .select('transfer_options,payment_link').eq('owner_id', booking.owner_id).maybeSingle();
        if (request !== generation) return;
        if (error) { details.textContent = 'No se pudieron cargar los datos de pago: ' + error.message; return; }
        let link = '';
        if (data?.payment_link) {
            try {
                const url = new URL(data.payment_link);
                if (url.protocol === 'https:' && !url.username && !url.password &&
                    (url.hostname === 'mpago.la' || /(^|\.)mercadopago\.(com(\.[a-z]{2})?|[a-z]{2})$/i.test(url.hostname)))
                    link = `<p><a href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">Abrir enlace de Mercado Pago ↗</a></p>`;
            } catch (error) { console.error('Enlace de pago inválido:', error); }
        }
        transferOptions = data?.transfer_options || [];
        details.innerHTML = (transferOptions.length
            ? `<strong>Elegí una opción para transferir:</strong>${transferOptions.map((option, index) =>
                `<div class="payment-transfer-option"><strong>Opción ${index + 1}</strong><br>
                Alias, CBU o CVU: <strong>${escapeHtml(option.account)}</strong><br>
                Titular: ${escapeHtml(option.recipient)}<br>
                <button type="button" class="btn small" data-copy-account="${index}">Copiar alias, CBU o CVU</button></div>`).join('')}`
            : 'El propietario no configuró datos de transferencia.') + link;
    };
}

export async function renderReceipts(bookingId, element, isCurrent = () => true) {
    element.textContent = 'Cargando comprobantes…';
    const { data, error } = await supabase.from('payment_receipts')
        .select('storage_key,created_at').eq('booking_id', bookingId).order('created_at', { ascending: false });
    if (!isCurrent()) return;
    if (error) { element.textContent = 'No se pudieron cargar los comprobantes: ' + error.message; return; }
    element.innerHTML = data.length ? `<strong>Comprobantes informados:</strong><ul>${data.map(row =>
        `<li><a href="${escapeHtml(imageUrl(row.storage_key))}" target="_blank" rel="noopener noreferrer">Ver o descargar · ${escapeHtml(new Date(row.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }))}</a></li>`).join('')}</ul>`
        : 'No se adjuntaron comprobantes.';
}
