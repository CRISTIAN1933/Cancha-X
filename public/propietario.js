import { supabase, supabaseConfigured } from './supabase-config.js';
import { firebaseAuth, currentUser, signOut, refreshEmailVerification } from './firebase-config.js';
import { initializeSchedules, updateSchedules } from './horarios.js';
import { initializeBookingDetails } from './reserva-detalle.js';
import { loadImages, imageUrl, saveImage, removeImage, deleteObjects, imagesConfigured } from './imagenes.js';
import { watchBookings } from './tiempo-real.js';
import { initializeImageViewer } from './visor-imagen.js';
import { initializeOwnerBookingTools } from './reservas-propietario.js';
import { initializePasswordChange } from './cambiar-contrasena.js';
initializeImageViewer();
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)]; let user = null, profile = null, complexes = [], courts = [], bookings = [], images = { complex: {}, court: {} };
const titles = { overview: ['Resumen del complejo', 'Todo lo que pasa en tus canchas, en un solo lugar.'], complexes: ['Mis complejos', 'Administrá las instalaciones que publicás en CanchaX.'], courts: ['Canchas y precios', 'Configurá modalidades, duración, superficie y precio por turno.'], bookings: ['Reservas', 'Revisá turnos, importes y estados de las reservas.'], schedule: ['Horarios', 'Organizá la atención y mantené informada a tu comunidad.'], settings: ['Configuración', 'Administrá tu perfil y la sesión.'] };
const savingForms = { complex: false, court: false };
let ownerBookingTools = null;
let highlightedBookingId = null, highlightTimer = null;
function msg(el, text, type = 'error') { el.textContent = text; el.className = `message show ${type}`; } function hideMsg(el) { el.className = 'message'; el.textContent = ''; } function money(n) { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Number(n) || 0) } function datefmt(s) { if (!s) return '—'; return new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(s)) } function esc(s = '') { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) } function empty(text, sub = '') { return `<div class="empty"><b>${esc(text)}</b>${esc(sub)}</div>` }
function go(view) { $$('[id^="view-"]').forEach(el => el.classList.add('hidden')); $(`#view-${view}`)?.classList.remove('hidden'); $$('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view)); $('#pageTitle').textContent = titles[view][0]; $('#pageSub').textContent = titles[view][1]; $('#quickAdd').classList.toggle('hidden', !['overview', 'complexes'].includes(view)); if (view === 'complexes') renderComplexes(); if (view === 'courts') renderCourts(); if (view === 'bookings') renderBookings(); if (view === 'schedule') renderSchedule(); }
function openModal(id) { $(`#${id}`).classList.add('open') } function closeModal(id, force = false) { if (!force && ((id === 'complexModal' && savingForms.complex) || (id === 'courtModal' && savingForms.court))) return; $(`#${id}`).classList.remove('open') }
async function requireAuth() {
    if (!supabaseConfigured) { alert('Configurá SUPABASE_URL y SUPABASE_ANON_KEY en supabase-config.js.'); location.href = 'iniciar-sesion.html'; return false } try { user = await currentUser() } catch (error) { msg($('#globalMessage'), error.message); return false } if (!user) { location.href = 'iniciar-sesion.html'; return false }
    try { if (!await refreshEmailVerification(user)) { await signOut(firebaseAuth); location.replace('iniciar-sesion.html?verificar=1'); return false } } catch (error) { msg($('#globalMessage'), 'No se pudo comprobar la confirmación del correo: ' + error.message); return false }
    const result = await supabase.from('profiles').select('full_name,phone,account_type').eq('id', user.uid).maybeSingle();
    if (result.error) { msg($('#globalMessage'), 'No se pudo cargar el perfil: ' + result.error.message); return false }
    if (!result.data) { msg($('#globalMessage'), 'No se encontró un perfil accesible para esta cuenta. Contactá al administrador para revisar el perfil y sus permisos.'); return false }
    profile = result.data;
    if (profile.account_type !== 'propietario') { location.href = 'panel-jugador.html'; return false }
    $('#userName').textContent = profile.full_name || user.email?.split('@')[0] || 'Propietario'; $('#avatar').textContent = ($('#userName').textContent[0] || 'P').toUpperCase(); $('#profileName').value =
        profile.full_name || '';

    $('#profilePhone').value =
        profile.phone || '';

    $('#profileEmail').value =
        user.email || ''; return true
}
async function loadAll() { if (!user) return; const [p, c, b] = await Promise.all([supabase.from('complexes').select('*').eq('owner_id', user.uid).order('created_at', { ascending: false }), supabase.from('courts').select('*,complexes(name,city,active)').eq('owner_id', user.uid).order('created_at', { ascending: false }), supabase.from('bookings').select('*,courts(name,complex_id,complexes(name,city))').eq('owner_id', user.uid).order('starts_at', { ascending: true })]); if (p.error || c.error || b.error) { const e = p.error || c.error || b.error; msg($('#globalMessage'), e.message + ' Si las tablas todavía no existen, ejecutá schema.sql y después migracion-supabase.sql.'); return } complexes = p.data || []; courts = c.data || []; bookings = b.data || []; images = await loadImages(); renderAll() }
function bookingDays(startsAt, now) {
    return (Date.parse(`${calendarDateKey(startsAt)}T00:00:00Z`) -
        Date.parse(`${calendarDateKey(now)}T00:00:00Z`)) / 86400000;
}
function dayDescription(days) {
    return days === 0 ? 'Hoy' : days === 1 ? 'Mañana' : `Dentro de ${days} días`;
}
function bookingJumpButton(booking) {
    const label = `Ir a la reserva de ${booking.customer_name || 'jugador'} en ${booking.courts?.name || 'Cancha'}, ${datefmt(booking.starts_at)}`;
    return `<button type="button" class="btn small booking-jump" data-jump-booking="${esc(booking.id)}" aria-label="${esc(label)}" title="Ir a esta reserva"><span aria-hidden="true">↗</span></button>`;
}
function renderBookingOverview() {
    const now = new Date();
    const upcoming = bookings.filter(b => b.status !== 'cancelada' && new Date(b.starts_at) >= now)
        .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    $('#statBookings').textContent = upcoming.length;
    const todayCount = upcoming.filter(b => bookingDays(b.starts_at, now) === 0).length;
    $('#statBookingDetails').innerHTML = `<p>${todayCount ? `Turnos para hoy: ${todayCount}.` : 'No hay turnos para hoy.'}</p>` +
        (upcoming.length ? `<ul>${upcoming.map(b => `<li><strong>${esc(dayDescription(bookingDays(b.starts_at, now)))}</strong>
            <span>${esc(datefmt(b.starts_at))} · ${esc(b.courts?.name || 'Cancha')} · ${esc(b.customer_name || 'Jugador')} · ${esc(b.status)}</span>${bookingJumpButton(b)}</li>`).join('')}</ul>` : '<p>No hay próximas reservas.</p>');
    if (!upcoming.length) {
        $('#overviewBookings').innerHTML = empty('Todavía no hay reservas', 'Cuando alguien reserve una cancha, aparecerá acá.');
        return;
    }
    const days = bookingDays(upcoming[0].starts_at, now);
    const countdown = days === 0 ? 'Tenés una reserva hoy.' :
        days === 1 ? 'Tenés una reserva mañana.' : `Tenés una reserva dentro de ${days} días.`;
    $('#overviewBookings').innerHTML = `<div class="list-row"><div class="list-content"><strong>${countdown}</strong><small>La reserva más próxima aparece primero.</small></div></div>` +
        upcoming.slice(0, 5).map(b => `<div class="list-row"><div class="list-icon">▣</div><div class="list-content"><strong>${esc(b.courts?.name || 'Cancha')}</strong><small>${esc(b.courts?.complexes?.name || 'Complejo')} · ${datefmt(b.starts_at)}</small></div><span class="pill ${b.status === 'pendiente' ? 'pending' : ''}">${esc(b.status)}</span>${bookingJumpButton(b)}</div>`).join('');
}
function renderAll() {
    const activeCourts = courts.filter(c => c.active);
    $('#statComplexes').textContent = complexes.length;
    $('#statCourts').textContent = activeCourts.length;
    $('#statComplexDetails').innerHTML = complexes.length ? `<ul>${complexes.map(c => `<li><strong>${esc(c.name)}</strong>
        <span>${esc(c.city)} · ${c.active ? 'Activo' : 'Pausado'} · ${courts.filter(court => court.complex_id === c.id).length} canchas</span></li>`).join('')}</ul>` : '<p>No hay complejos registrados.</p>';
    $('#statCourtDetails').innerHTML = activeCourts.length ? `<ul>${activeCourts.map(c => `<li><strong>${esc(c.name)}</strong>
        <span>${esc(c.complexes?.name || 'Complejo')} · ${esc(c.type)}${c.complexes?.active === false ? ' · Complejo pausado' : ''}</span></li>`).join('')}</ul>` : '<p>No hay canchas activas.</p>';
    renderBookingOverview(); fillComplexSelects(); renderComplexes(); renderCourts(); renderBookings(); renderSchedule(); ownerBookingTools?.refreshCourts();
}
function fillComplexSelects() { const opts = complexes.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.city)}</option>`).join(''); const filter = $('#courtComplexFilter').value; $('#courtComplexFilter').innerHTML = '<option value="">Todos mis complejos</option>' + opts; $('#courtComplexFilter').value = filter; const selected = $('#courtComplex').value; $('#courtComplex').innerHTML = opts || '<option value="">Primero creá un complejo</option>'; if (complexes.some(c => c.id === selected)) $('#courtComplex').value = selected }
function pictureOf(kind, id, label, fallback) { const row = images[kind][id]; return row ? `<img src="${esc(imageUrl(row.storage_key))}" alt="${esc(label)}" loading="lazy" data-view-image role="button" tabindex="0" aria-label="Ampliar ${esc(label)}">` : fallback }
function renderComplexes() { const q = ($('#complexSearch')?.value || '').toLowerCase(); const list = complexes.filter(c => (c.name + ' ' + c.city + ' ' + c.address).toLowerCase().includes(q)); $('#complexList').innerHTML = list.map(c => { const own = courts.filter(x => x.complex_id === c.id); const thumbs = own.filter(x => images.court[x.id]).map(x => `<figure class="court-thumb">${pictureOf('court', x.id, 'Foto de ' + x.name, '')}<figcaption>${esc(x.name)}</figcaption></figure>`).join(''); return `<article class="complex-card"><div class="complex-banner ${images.complex[c.id] ? 'has-image' : ''}">${pictureOf('complex', c.id, 'Foto de ' + c.name, '⌂')}</div><div class="complex-body"><div class="complex-meta"><span class="pill ${c.active ? '' : 'cancel'}">${c.active ? 'Activo' : 'Pausado'}</span><span class="muted small-text">${own.length} canchas</span></div><h3>${esc(c.name)}</h3><p>⌖ ${esc(c.address)}, ${esc(c.city)}<br>${esc(c.description || 'Sin descripción cargada')}</p>${thumbs ? `<div class="court-thumbs">${thumbs}</div>` : ''}<div class="court-foot"><button class="btn small" data-edit-complex="${c.id}">Editar</button><button class="btn small" data-add-court="${c.id}">＋ Cancha</button><button class="btn small danger" data-delete-complex="${c.id}">Eliminar</button></div></div></article>` }).join('') || empty('No encontramos complejos', 'Agregá tu primer complejo para comenzar.'); }
function renderCourts() { const q = ($('#courtSearch')?.value || '').toLowerCase(), filter = $('#courtComplexFilter')?.value || ''; const list = courts.filter(c => (!filter || c.complex_id === filter) && (c.name + ' ' + c.type + ' ' + (c.complexes?.name || '')).toLowerCase().includes(q)); $('#courtList').innerHTML = list.map(c => `<article class="court-card"><div class="court-visual ${images.court[c.id] ? 'has-image' : ''}">${pictureOf('court', c.id, 'Foto de ' + c.name, '<div class="court-circle"></div>')}</div><div class="court-foot"><span class="pill ${c.active ? '' : 'cancel'}">${c.active ? 'Activa' : 'Pausada'}</span><span class="price">${money(c.price)}</span></div><h3 style="margin-top:12px">${esc(c.name)}</h3><p>${esc(c.type)} · ${esc(c.surface || 'Superficie no indicada')}<br>${esc(c.complexes?.name || 'Complejo')} · ${c.duration_minutes} min por turno<br>${esc(c.details || '')}</p><div class="court-foot"><button class="btn small" data-edit-court="${c.id}">Editar</button><button class="btn small danger" data-delete-court="${c.id}">Eliminar</button></div></article>`).join('') || empty('No hay canchas para mostrar', 'Elegí un complejo y agregá tu primera cancha.') }

// Foto pendiente del formulario: se sube a R2 recién al guardar.
const imageState = { complex: { file: null, remove: false, url: null }, court: { file: null, remove: false, url: null } };
function renderImageField(kind) {
    const state = imageState[kind], existing = images[kind][$(`#${kind}Id`).value];
    if (state.url) { URL.revokeObjectURL(state.url); state.url = null }
    let src = '';
    if (state.file) { state.url = URL.createObjectURL(state.file); src = state.url }
    else if (existing && !state.remove) src = imageUrl(existing.storage_key);
    $(`#${kind}ImagePreview`).innerHTML = src ? `<img src="${esc(src)}" alt="Vista previa de la foto">` : '<span>Sin foto</span>';
    $(`#${kind}ImageRemove`).hidden = !src;
}
function resetImageField(kind) { imageState[kind].file = null; imageState[kind].remove = false; $(`#${kind}ImageInput`).value = ''; renderImageField(kind) }
function setupImageField(kind) {
    $(`#${kind}ImageInput`).addEventListener('change', e => {
        const file = e.target.files[0], box = $(`#${kind}Message`);
        if (!file) return;
        if (!imagesConfigured) { e.target.value = ''; msg(box, 'La subida de fotos todavía no está configurada (IMAGE_API_URL en imagenes.js).'); return }
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { e.target.value = ''; msg(box, 'Elegí una imagen JPG, PNG o WebP.'); return }
        hideMsg(box); imageState[kind].file = file; imageState[kind].remove = false; renderImageField(kind);
    });
    $(`#${kind}ImageRemove`).addEventListener('click', () => { imageState[kind].file = null; imageState[kind].remove = true; $(`#${kind}ImageInput`).value = ''; renderImageField(kind) });
}
async function applyImage(kind, entityId) {
    const state = imageState[kind], existing = images[kind][entityId];
    if (state.file) return saveImage(kind, entityId, state.file, existing);
    if (state.remove && existing) return removeImage(existing);
}
async function runSave(kind, handler, event) {
    event.preventDefault();
    if (savingForms[kind]) return;
    savingForms[kind] = true;
    const form = $(`#${kind}Form`);
    const button = form.querySelector('button:not([type="button"])');
    const close = $(`#${kind}Modal .modal-head [data-close]`);
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Guardando…';
    form.inert = true;
    close.disabled = true;
    try {
        await handler(event);
    } catch (error) {
        msg($(`#${kind}Message`), 'No se pudo completar el guardado: ' + error.message);
    } finally {
        form.inert = false;
        button.disabled = false;
        button.textContent = label;
        close.disabled = false;
        savingForms[kind] = false;
    }
}
function bookingPhone(booking) {
    const phone = (booking.customer_phone || '').trim();
    if (!phone) return '<span class="muted">Celular: No informado</span>';
    const canCall = /^\+?[0-9\s().-]+$/.test(phone) && /\d/.test(phone);
    const number = canCall
        ? `<a class="booking-phone-link" href="tel:${esc(phone.replace(/[^\d+]/g, ''))}">${esc(phone)}</a>`
        : `<span>${esc(phone)}</span>`;
    return `<span class="booking-phone"><span>Celular: ${number}</span>
        <button class="booking-phone-copy" type="button" data-copy-booking-phone="${esc(booking.id)}" aria-label="Copiar número de celular" title="Copiar número de celular">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="11" height="12" rx="2"></rect><path d="M16 8V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1"></path></svg>
        </button></span>
        ${canCall ? '' : '<span class="booking-phone-feedback">Número no válido para llamar.</span>'}
        <span class="booking-phone-feedback" role="status" aria-live="polite"></span>`;
}
function bookingPayment(booking) {
    if (!['no_pagado', 'pagado'].includes(booking.payment_status)) {
        return '<span class="booking-payment-error">Estado no disponible. Revisá la migración de pago.</span>';
    }
    if (typeof booking.has_receipt !== 'boolean') {
        return '<span class="booking-payment-error">No se pudo verificar el comprobante. Ejecutá la migración de pago automático.</span>';
    }
    if (booking.has_receipt) {
        return '<span class="pill">Pagado · comprobante adjunto</span><span class="muted small-text">Estado automático; verificá la transferencia.</span>';
    }
    return `<label class="booking-payment">
        <span class="sr-only">Estado de pago para ${esc(booking.customer_name || 'la reserva')}</span>
        <select data-booking-payment="${esc(booking.id)}">
            <option value="no_pagado"${booking.payment_status === 'no_pagado' ? ' selected' : ''}>Todavía no pagó</option>
            <option value="pagado"${booking.payment_status === 'pagado' ? ' selected' : ''}>Pagado</option>
        </select>
    </label><span class="booking-payment-feedback" role="status" aria-live="polite"></span>`;
}
function renderBookings() {
    renderBookingCalendar();
    const q = ($('#bookingSearch')?.value || '').toLowerCase(), st = $('#bookingStatus')?.value || ''; const list = bookings.filter(b => (!st || b.status === st) && ((b.courts?.name || '') + ' ' + (b.courts?.complexes?.name || '') + ' ' + (b.customer_name || '')).toLowerCase().includes(q)); $('#bookingRows').innerHTML = list.map(b => `<tr data-booking-row="${esc(b.id)}" tabindex="-1"${b.id === highlightedBookingId ? ' class="booking-row-highlight"' : ''}><td>${datefmt(b.starts_at)}<span class="muted">Hasta ${datefmt(b.ends_at)}</span></td><td>${esc(b.courts?.name || 'Cancha')}<span class="muted">${esc(b.courts?.complexes?.name || 'Complejo')}</span></td>   <td>
    ${esc(b.customer_name || 'Jugador')}
    <span class="muted">${esc(b.customer_email || '')}</span>
    ${bookingPhone(b)}
</td><td>${money(b.price)}</td><td><span class="pill ${b.status === 'pendiente' ? 'pending' : b.status === 'cancelada' ? 'cancel' : ''}">${esc(b.status)}</span>${b.is_manual ? '<span class="muted">Reserva manual</span>' : ''}</td><td>${bookingPayment(b)}</td><td><button class="btn small" data-booking-detail="${esc(b.id)}">Ver detalle / comprobantes</button> ${b.status !== 'cancelada' ? `<button class="btn small" data-booking-status="${b.id}" data-status="${b.status === 'confirmada' ? 'pendiente' : 'confirmada'}">${b.status === 'confirmada' ? 'Marcar pendiente' : 'Confirmar'}</button> <button class="btn small danger" data-booking-status="${b.id}" data-status="cancelada">Cancelar</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="7">${empty('No hay reservas', 'Cuando haya turnos reservados, los vas a ver acá.')}</td></tr>`
}
const bookingCalendarZone = 'America/Argentina/Buenos_Aires';
const calendarDateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: bookingCalendarZone, year: 'numeric', month: '2-digit', day: '2-digit' });
function calendarDateKey(value) {
    const parts = calendarDateFormat.formatToParts(new Date(value));
    const part = name => parts.find(item => item.type === name).value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}
let selectedCalendarDay = calendarDateKey(new Date());
let calendarMonth = selectedCalendarDay.slice(0, 7);
function renderBookingCalendar() {
    const [year, month] = calendarMonth.split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1));
    const start = (first.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const grouped = new Map();
    for (const booking of bookings) {
        const key = calendarDateKey(booking.starts_at);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(booking);
    }
    $('#bookingCalendarMonth').textContent = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
    const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    const heading = weekdays.map(day => `<span class="booking-calendar-weekday">${day}</span>`).join('');
    const blanks = '<span aria-hidden="true"></span>'.repeat(start);
    const cells = Array.from({ length: days }, (_, index) => {
        const day = index + 1;
        const key = `${calendarMonth}-${String(day).padStart(2, '0')}`;
        const count = grouped.get(key)?.length || 0;
        return `<button type="button" class="booking-calendar-date${key === selectedCalendarDay ? ' selected' : ''}" data-calendar-day="${key}" aria-pressed="${key === selectedCalendarDay}" aria-label="${day} de ${esc($('#bookingCalendarMonth').textContent)}, ${count} reservas"><span>${day}</span>${count ? `<small>${count} ${count === 1 ? 'reserva' : 'reservas'}</small>` : ''}</button>`;
    }).join('');
    $('#bookingCalendarGrid').innerHTML = heading + blanks + cells;
    const date = new Date(`${selectedCalendarDay}T12:00:00Z`);
    $('#bookingCalendarDayTitle').textContent = `Reservas del ${new Intl.DateTimeFormat('es-AR', { dateStyle: 'full', timeZone: 'UTC' }).format(date)}`;
    const dayBookings = (grouped.get(selectedCalendarDay) || []).slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    $('#bookingCalendarDay').innerHTML = dayBookings.map(b => `<div class="list-row"><div class="list-content"><strong>${esc(datefmt(b.starts_at))} — ${esc(datefmt(b.ends_at))}</strong><small>${esc(b.courts?.complexes?.name || 'Complejo')} · ${esc(b.courts?.name || 'Cancha')} · ${esc(b.customer_name || 'Jugador')} · ${esc(b.status)}</small></div><button type="button" class="btn small" data-booking-detail="${esc(b.id)}">Ver detalle</button></div>`).join('') || empty('No hay reservas para este día.');
}
function moveBookingCalendarMonth(offset) {
    const [year, month] = calendarMonth.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1 + offset, 1));
    calendarMonth = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    selectedCalendarDay = `${calendarMonth}-01`;
    renderBookingCalendar();
}
$('#bookingCalendarPrev').addEventListener('click', () => moveBookingCalendarMonth(-1));
$('#bookingCalendarNext').addEventListener('click', () => moveBookingCalendarMonth(1));
$('#bookingCalendarGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-calendar-day]');
    if (!button) return;
    selectedCalendarDay = button.dataset.calendarDay;
    renderBookingCalendar();
});
function renderSchedule() { updateSchedules(complexes, courts) }

function resetComplexForm() {
    $('#complexForm').reset();
    $('#complexId').value = '';
    $('#complexModalTitle').textContent = 'Registrar complejo';
    hideMsg($('#complexMessage'));
    resetImageField('complex');

    window.dispatchEvent(new Event('complex-picker:clear'));
}
 function resetCourtForm() { $('#courtForm').reset(); $('#courtId').value = ''; $('#courtModalTitle').textContent = 'Agregar cancha'; $('#courtDuration').value = '60'; hideMsg($('#courtMessage')); resetImageField('court'); fillComplexSelects() }

function editComplex(id) {
    const c = complexes.find(x => x.id === id);
    if (!c) return;

    resetComplexForm();

    $('#complexId').value = c.id;
    $('#complexName').value = c.name || '';
    $('#complexCity').value = c.city || '';
    $('#complexAddress').value = c.address || '';
    $('#complexPhone').value = c.phone || '';
    $('#complexDescription').value = c.description || '';
    $('#complexActive').value = String(c.active);

    // Recuperar las coordenadas guardadas en Supabase.
    const hasCoordinates =
        c.latitude != null &&
        c.longitude != null &&
        Number.isFinite(Number(c.latitude)) &&
        Number.isFinite(Number(c.longitude));

    $('#complexLatitude').value = hasCoordinates
        ? String(c.latitude)
        : '';

    $('#complexLongitude').value = hasCoordinates
        ? String(c.longitude)
        : '';

    $('#complexMapSearch').value = hasCoordinates
        ? `${Number(c.latitude).toFixed(6)}, ${Number(c.longitude).toFixed(6)}`
        : '';

    $('#complexCoordinates').textContent = hasCoordinates
        ? `Ubicación guardada: ${Number(c.latitude).toFixed(6)}, ${Number(c.longitude).toFixed(6)}`
        : 'Todavía no seleccionaste un punto.';

    $('#complexModalTitle').textContent = 'Editar complejo';
    renderImageField('complex');

    openModal('complexModal');

    // Pedir al mapa que muestre la ubicación guardada.
    if (hasCoordinates) {
        window.dispatchEvent(new CustomEvent('complex-picker:load', {
            detail: {
                lat: Number(c.latitude),
                lng: Number(c.longitude)
            }
        }));
    }
}

function editCourt(id) { const c = courts.find(x => x.id === id); if (!c) return; resetCourtForm(); $('#courtId').value = c.id; $('#courtComplex').value = c.complex_id; $('#courtName').value = c.name; $('#courtType').value = c.type; $('#courtPrice').value = c.price; $('#courtDuration').value = String(c.duration_minutes); $('#courtSurface').value = c.surface || 'Césped sintético'; $('#courtActive').value = String(c.active); $('#courtDetails').value = c.details || ''; $('#courtModalTitle').textContent = 'Editar cancha'; renderImageField('court'); openModal('courtModal') }

async function saveComplex(e) {
    e.preventDefault();
    hideMsg($('#complexMessage'));

    const id = $('#complexId').value;

    const latitudeValue = $('#complexLatitude').value.trim();
    const longitudeValue = $('#complexLongitude').value.trim();

    const latitude = Number(latitudeValue);
    const longitude = Number(longitudeValue);

    if (
        latitudeValue === '' ||
        longitudeValue === '' ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
    ) {
        msg(
            $('#complexMessage'),
            'Seleccioná la ubicación del complejo haciendo clic en el mapa.'
        );
        return;
    }

    const row = {
        owner_id: user.uid,
        name: $('#complexName').value.trim(),
        city: $('#complexCity').value.trim(),
        address: $('#complexAddress').value.trim(),
        phone: $('#complexPhone').value.trim(),
        description: $('#complexDescription').value.trim(),
        active: $('#complexActive').value === 'true',
        latitude,
        longitude
    };

    const res = id
        ? await supabase
            .from('complexes')
            .update(row)
            .eq('id', id)
            .eq('owner_id', user.uid)
            .select('id')
            .maybeSingle()
        : await supabase
            .from('complexes')
            .insert(row)
            .select('id')
            .single();

    if (res.error || !res.data) {
        msg($('#complexMessage'), res.error?.message || 'No se encontró el complejo para guardar.');
        return;
    }

    $('#complexId').value = res.data.id;
    let imageResult;
    try {
        imageResult = await applyImage('complex', res.data.id);
    } catch (error) {
        const latest = await loadImages();
        if (!latest.error) images = latest;
        msg($('#complexMessage'), 'El complejo se guardó, pero la foto no: ' + error.message);
        return;
    }

    closeModal('complexModal', true);

    // Recargar los datos de los complejos.
    await loadAll();

    // Actualizar los marcadores del mapa general.
    window.dispatchEvent(new Event('complexes:updated'));

    msg(
        $('#globalMessage'),
        imageResult?.cleanupError
            ? 'El complejo y la foto se guardaron, pero no se pudo borrar el archivo anterior de R2.'
            : id ? 'Complejo actualizado correctamente.' : 'Complejo creado correctamente.',
        imageResult?.cleanupError ? 'error' : 'success'
    );
}

async function saveCourt(e) {
    e.preventDefault();
    hideMsg($('#courtMessage'));
    if (!complexes.length) { msg($('#courtMessage'), 'Primero registrá un complejo.'); return }
    const id = $('#courtId').value;
    const row = { owner_id: user.uid, complex_id: $('#courtComplex').value, name: $('#courtName').value.trim(), type: $('#courtType').value, price: Number($('#courtPrice').value), duration_minutes: Number($('#courtDuration').value), surface: $('#courtSurface').value, active: $('#courtActive').value === 'true', details: $('#courtDetails').value.trim() };
    const res = id ? await supabase.from('courts').update(row).eq('id', id).eq('owner_id', user.uid).select('id').maybeSingle() : await supabase.from('courts').insert(row).select('id').single();
    if (res.error || !res.data) { msg($('#courtMessage'), res.error?.message || 'No se encontró la cancha para guardar.'); return }
    $('#courtId').value = res.data.id;
    let imageResult;
    try {
        imageResult = await applyImage('court', res.data.id);
    } catch (error) {
        const latest = await loadImages();
        if (!latest.error) images = latest;
        msg($('#courtMessage'), 'La cancha se guardó, pero la foto no: ' + error.message);
        return;
    }
    closeModal('courtModal', true);
    await loadAll();
    msg($('#globalMessage'), imageResult?.cleanupError
        ? 'La cancha y la foto se guardaron, pero no se pudo borrar el archivo anterior de R2.'
        : id ? 'Cancha actualizada.' : 'Cancha agregada correctamente.', imageResult?.cleanupError ? 'error' : 'success');
}
async function logout() { try { await signOut(firebaseAuth); location.href = 'iniciar-sesion.html' } catch (error) { msg($('#globalMessage'), error.message) } }
const statDetailsModal = $('#statDetailsModal');
const statDetails = {
    complexes: ['Mis complejos', '#statComplexDetails'],
    courts: ['Canchas activas', '#statCourtDetails'],
    bookings: ['Reservas próximas', '#statBookingDetails']
};
$$('[data-stat-open]').forEach(button => button.addEventListener('click', () => {
    const [title, content] = statDetails[button.dataset.statOpen];
    $('#statDetailsTitle').textContent = title;
    statDetailsModal.querySelectorAll('.stat-detail-content').forEach(section => { section.hidden = true; });
    $(content).hidden = false;
    statDetailsModal.showModal();
}));
$('#statDetailsClose').addEventListener('click', () => statDetailsModal.close());
async function jumpToBooking(bookingId, fromToast = false) {
    if (fromToast && document.querySelector('.modal.open, dialog[open]')) {
        alert('Cerrá la ventana abierta para ir a la reserva.');
        return false;
    }
    if (statDetailsModal.open) statDetailsModal.close();
    if (!bookings.some(booking => booking.id === bookingId)) await loadAll();
    if (!bookings.some(booking => booking.id === bookingId)) {
        msg($('#globalMessage'), 'No se encontró la reserva. Es posible que ya no esté disponible; actualizá el panel.');
        return false;
    }
    const hadFilters = $('#bookingSearch').value || $('#bookingStatus').value;
    $('#bookingSearch').value = '';
    $('#bookingStatus').value = '';
    if (hadFilters) msg($('#bookingJumpMessage'), 'Se quitaron los filtros para mostrar la reserva.', 'info');
    else hideMsg($('#bookingJumpMessage'));
    clearTimeout(highlightTimer);
    highlightedBookingId = bookingId;
    go('bookings');
    const row = [...$('#bookingRows').querySelectorAll('[data-booking-row]')].find(item => item.dataset.bookingRow === bookingId);
    if (!row) {
        highlightedBookingId = null;
        msg($('#bookingJumpMessage'), 'No se encontró la reserva en la lista. Actualizá la página.');
        return false;
    }
    row.focus({ preventScroll: true });
    row.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
    highlightTimer = setTimeout(() => {
        highlightedBookingId = null;
        $('#bookingRows .booking-row-highlight')?.classList.remove('booking-row-highlight');
    }, 4000);
    return true;
}
document.addEventListener('click', event => {
    const button = event.target.closest('[data-jump-booking]');
    if (button) jumpToBooking(button.dataset.jumpBooking);
});
$$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view))); $$('[data-goto]').forEach(b => b.addEventListener('click', () => go(b.dataset.goto))); $$('[data-modal]').forEach(b => b.addEventListener('click', () => { if (b.dataset.modal === 'courtModal') resetCourtForm(); if (b.dataset.modal === 'complexModal') resetComplexForm(); openModal(b.dataset.modal) })); $$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close))); $('#quickAdd').addEventListener('click', () => { resetComplexForm(); openModal('complexModal') }); $('#complexForm').addEventListener('submit', e => runSave('complex', saveComplex, e)); $('#courtForm').addEventListener('submit', e => runSave('court', saveCourt, e)); $('#refreshBtn').addEventListener('click', loadAll); $('#complexSearch').addEventListener('input', renderComplexes); $('#courtSearch').addEventListener('input', renderCourts); $('#courtComplexFilter').addEventListener('change', renderCourts); $('#bookingSearch').addEventListener('input', renderBookings); $('#bookingStatus').addEventListener('change', renderBookings); $('#logout').addEventListener('click', logout); $('#mobileLogout').addEventListener('click', logout); $('#settingsLogout').addEventListener('click', logout);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const modal = $$('.modal.open').pop(); if (modal) closeModal(modal.id) } });
$('#bookingRows').addEventListener('change', async event => {
    const select = event.target.closest('[data-booking-payment]');
    if (!select) return;
    const booking = bookings.find(item => item.id === select.dataset.bookingPayment);
    const feedback = select.closest('td').querySelector('[role="status"]');
    if (!booking || !['no_pagado', 'pagado'].includes(select.value)) {
        feedback.textContent = 'No se pudo identificar la reserva o el estado de pago.';
        return;
    }
    const previous = booking.payment_status;
    select.disabled = true;
    feedback.textContent = 'Guardando…';
    try {
        const { data, error } = await supabase.from('bookings')
            .update({ payment_status: select.value }).eq('id', booking.id).eq('owner_id', user.uid)
            .select('id,payment_status').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('No se encontró una reserva accesible para actualizar.');
        booking.payment_status = data.payment_status;
        select.value = data.payment_status;
        feedback.textContent = 'Estado de pago actualizado.';
    } catch (error) {
        select.value = previous;
        feedback.textContent = 'No se pudo guardar el estado de pago: ' + error.message;
    } finally {
        select.disabled = false;
    }
});
$('#bookingRows').addEventListener('click', async event => {
    const button = event.target.closest('[data-copy-booking-phone]');
    if (!button) return;
    const booking = bookings.find(item => item.id === button.dataset.copyBookingPhone);
    const feedback = button.closest('td').querySelector('[role="status"]');
    const phone = booking?.customer_phone?.trim();
    if (!phone) {
        feedback.textContent = 'El número ya no está disponible.';
        return;
    }
    try {
        if (!navigator.clipboard?.writeText) throw new Error('Portapapeles no disponible');
        await navigator.clipboard.writeText(phone);
        feedback.textContent = 'Número copiado.';
    } catch (error) {
        feedback.textContent = 'No se pudo copiar. Seleccioná el número y copialo manualmente.';
    }
});
document.addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.editComplex) editComplex(b.dataset.editComplex); if (b.dataset.addCourt) { resetCourtForm(); $('#courtComplex').value = b.dataset.addCourt; openModal('courtModal') } if (b.dataset.editCourt) editCourt(b.dataset.editCourt); if (b.dataset.deleteComplex) { const c = complexes.find(x => x.id === b.dataset.deleteComplex); if (c && confirm(`¿Eliminar el complejo “${c.name}” y sus canchas? Esta acción no se puede deshacer.`)) { const { error } = await supabase.from('complexes').delete().eq('id', c.id).eq('owner_id', user.uid); if (error) msg($('#globalMessage'), error.message); else { await deleteObjects([images.complex[c.id]?.storage_key, ...courts.filter(x => x.complex_id === c.id).map(x => images.court[x.id]?.storage_key)]); await loadAll() } } } if (b.dataset.deleteCourt) { const c = courts.find(x => x.id === b.dataset.deleteCourt); if (c && confirm(`¿Eliminar la cancha “${c.name}”?`)) { const { error } = await supabase.from('courts').delete().eq('id', c.id).eq('owner_id', user.uid); if (error) msg($('#globalMessage'), error.message); else { await deleteObjects([images.court[c.id]?.storage_key]); await loadAll() } } } if (b.dataset.bookingStatus) { const { error } = await supabase.from('bookings').update({ status: b.dataset.status }).eq('id', b.dataset.bookingStatus).eq('owner_id', user.uid); if (error) msg($('#globalMessage'), error.message); else await loadAll() } });

$('#profileForm').addEventListener('submit', async e => {
    e.preventDefault();

    const name = $('#profileName').value.trim();
    const phone = $('#profilePhone').value.trim();

    if (phone.length > 25) {
        msg(
            $('#globalMessage'),
            'El número de celular no puede superar los 25 caracteres.'
        );
        return;
    }

    const { data, error } = await supabase.from('profiles')
        .update({ full_name: name, phone }).eq('id', user.uid).select('full_name,phone,account_type').single();

    if (error) {
        msg($('#globalMessage'), error.message);
        return;
    }

    profile = data;

    $('#userName').textContent = name || 'Propietario';
    $('#avatar').textContent = (name[0] || 'P').toUpperCase();

    msg(
        $('#globalMessage'),
        'Perfil actualizado correctamente.',
        'success'
    );
});

if (await requireAuth()) {
    initializePasswordChange(user);
    setupImageField('complex'); setupImageField('court'); initializeSchedules();
    initializeBookingDetails(user, id => bookings.find(b => b.id === id), true);
    ownerBookingTools = await initializeOwnerBookingTools(user, () => courts, loadAll);
    await loadAll();
    setInterval(renderBookingOverview, 60000);
    await watchBookings(user, true, () => bookings, data => {
        bookings = data;
        renderBookingOverview();
        renderBookings();
        document.dispatchEvent(new Event('bookings:updated'));
    }, text => msg($('#globalMessage'), text), (text, fallback) => {
        if (text) msg($('#realtimeStatus'), text, fallback ? 'info' : 'error');
        else hideMsg($('#realtimeStatus'));
    }, id => jumpToBooking(id, true));
}
