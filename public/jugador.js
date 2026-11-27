import { supabase, supabaseConfigured } from './supabase-config.js';
import { firebaseAuth, currentUser, signOut, refreshEmailVerification } from './firebase-config.js';
import { initializeBookingDetails } from './reserva-detalle.js';
import { loadImages, imageUrl } from './imagenes.js';
import { watchBookings, showToast } from './tiempo-real.js';
import { initializeImageViewer } from './visor-imagen.js';
import { initializePlayerPayments } from './pagos.js';
import { initializePasswordChange } from './cambiar-contrasena.js';
initializeImageViewer();
const openPayment = initializePlayerPayments();
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)]; let user = null, profile = null, complexes = [], courts = [], bookings = [], teams = [], images = { complex: {}, court: {} }, selectedTeam = null, selectedCourt = null, courtRequest = 0, timeRequest = 0;
const zone = 'America/Argentina/Buenos_Aires';
function todayInZone() { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()); const value = type => parts.find(p => p.type === type).value; return `${value('year')}-${value('month')}-${value('day')}` }
const titles = { explore: ['Encontrá tu próxima cancha', 'Elegí dónde jugar. El próximo partido está más cerca.'], mybookings: ['Mis reservas', 'Consultá tus turnos y el estado de cada solicitud.'], team: ['Mi equipo', 'Organizá a tus compañeros antes del próximo partido.'], profile: ['Mi perfil', 'Administrá tu información personal.'] }; function msg(el, text, type = 'error') { el.textContent = text; el.className = `message show ${type}` } function money(n) { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Number(n) || 0) } function datefmt(s) { return s ? new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(s)) : '—' } function esc(s = '') { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) } function empty(a, b = '') { return `<div class="empty"><b>${esc(a)}</b>${esc(b)}</div>` } function go(view) { $$('[id^="view-"]').forEach(x => x.classList.add('hidden')); $(`#view-${view}`)?.classList.remove('hidden'); $$('[data-view]').forEach(x => x.classList.toggle('active', x.dataset.view === view)); $('#pageTitle').textContent = titles[view][0]; $('#pageSub').textContent = titles[view][1]; if (view === 'mybookings') renderBookings(); if (view === 'team') renderTeams(); if (view === 'explore') renderCourts() }
let savingBooking = false, highlightedBookingId = null, highlightTimer = null;
function openModal(id) { $(`#${id}`).classList.add('open') } function closeModal(id) { if (id === 'bookingModal' && savingBooking) return; $(`#${id}`).classList.remove('open') } async function logout() { try { await signOut(firebaseAuth); location.href = 'iniciar-sesion.html' } catch (error) { msg($('#globalMessage'), error.message) } }
async function auth() { if (!supabaseConfigured) { alert('Configurá SUPABASE_URL y SUPABASE_ANON_KEY en supabase-config.js.'); location.href = 'iniciar-sesion.html'; return false } try { user = await currentUser() } catch (error) { msg($('#globalMessage'), error.message); return false } if (!user) { location.href = 'iniciar-sesion.html'; return false }
try { if (!await refreshEmailVerification(user)) { await signOut(firebaseAuth); location.replace('iniciar-sesion.html?verificar=1'); return false } } catch (error) { msg($('#globalMessage'), 'No se pudo comprobar la confirmación del correo: ' + error.message); return false }
const result = await supabase.from('profiles').select('full_name,phone,account_type').eq('id', user.uid).maybeSingle();
if (result.error) { msg($('#globalMessage'), 'No se pudo cargar el perfil: ' + result.error.message); return false }
if (!result.data) { msg($('#globalMessage'), 'No se encontró un perfil accesible para esta cuenta. Contactá al administrador para revisar el perfil y sus permisos.'); return false }
profile = result.data;
if (profile.account_type !== 'jugador') { location.href = 'panel-propietario.html'; return false }
const name = profile.full_name || user.email?.split('@')[0] || 'Jugador'; $('#userName').textContent = name; $('#avatar').textContent = name[0].toUpperCase(); $('#profileName').value =
    profile.full_name || '';

$('#profilePhone').value =
    profile.phone || '';

$('#profileEmail').value =
    user.email || ''; $('#dateFilter').value = todayInZone(); $('#dateFilter').min = todayInZone(); $('#bookingDate').min = todayInZone(); return true }
async function loadAll() { const [cx, ct, bk, tm] = await Promise.all([supabase.from('complexes').select('*').eq('active', true).order('name'), supabase.from('courts').select('*,complexes!inner(id,name,city,address,active,phone,description)').eq('active', true).order('name'), supabase.from('bookings').select('*,courts(name,type,complex_id,complexes(name,city,address))').eq('customer_id', user.uid).order('starts_at', { ascending: false }), supabase.from('teams').select('*').eq('captain_id', user.uid).order('created_at', { ascending: false })]); if (cx.error || ct.error || bk.error || tm.error) { const e = cx.error || ct.error || bk.error || tm.error; msg($('#globalMessage'), e.message + ' Si todavía no creaste las tablas, ejecutá schema.sql y después migracion-supabase.sql.'); return } complexes = cx.data || []; courts = (ct.data || []).filter(c => c.complexes?.active); bookings = bk.data || []; teams = tm.data || []; images = await loadImages(); renderAll() }
function renderAll() { const active = bookings.filter(b => b.status !== 'cancelada' && new Date(b.starts_at) >= new Date()); $('#statComplexes').textContent = complexes.length; $('#statCourts').textContent = courts.length; $('#statBookings').textContent = active.length; $('#statTeams').textContent = teams.length; renderCourts(); renderBookings(); renderTeams() }
async function renderCourts() {
    const request = ++courtRequest, q = ($('#searchInput')?.value || '').toLowerCase(), type = $('#typeFilter')?.value || '', date = $('#dateFilter')?.value || '';
    const candidates = courts.filter(c => (!type || c.type === type) && ((c.name + ' ' + c.type + ' ' + (c.complexes?.name || '') + ' ' + (c.complexes?.city || '') + ' ' + (c.complexes?.address || '')).toLowerCase().includes(q)));
    $('#statCourts').textContent = '—';
    if (!date) { $('#courtResults').innerHTML = empty('Elegí una fecha', 'La disponibilidad se consulta por día.'); return }
    $('#courtResults').innerHTML = empty('Consultando disponibilidad…');
    const results = await Promise.all(candidates.map(c => supabase.rpc('available_slots', { p_court_id: c.id, p_date: date })));
    if (request !== courtRequest) return;
    const failed = results.find(r => r.error);
    if (failed) { msg($('#globalMessage'), 'No se pudo consultar la disponibilidad: ' + failed.error.message); $('#courtResults').innerHTML = empty('No se pudo consultar la disponibilidad.'); return }
    $('#statCourts').textContent = results.filter(result => result.data.length > 0).length;
    $('#courtResults').innerHTML = candidates.map((c, i) => {
        const available = results[i].data.length > 0;
        const courtPhoto = images.court[c.id], complexPhoto = images.complex[c.complex_id];
        const banner = courtPhoto || complexPhoto;
        const bannerHtml = banner
            ? `<img src="${esc(imageUrl(banner.storage_key))}" alt="${esc(courtPhoto ? 'Foto de ' + c.name : 'Foto de ' + (c.complexes?.name || 'el complejo'))}" loading="lazy" data-view-image role="button" tabindex="0">${courtPhoto && complexPhoto ? `<img class="banner-complex" src="${esc(imageUrl(complexPhoto.storage_key))}" alt="Foto de ${esc(c.complexes?.name || 'el complejo')}" loading="lazy" data-view-image role="button" tabindex="0">` : ''}`
            : '⚽';
        return `<article class="complex-card"><div class="complex-banner ${banner ? 'has-image' : ''}">${bannerHtml}</div><div class="complex-body"><div class="complex-meta"><span class="pill">${esc(c.type)}</span><span class="price">${money(c.price)} <span class="muted" style="font-size:10px">/ turno</span></span></div><h3>${esc(c.complexes?.name || 'Complejo')}</h3><p>⚽ ${esc(c.name)} · ${esc(c.surface || 'Superficie no indicada')}<br>⌖ ${esc(c.complexes?.address || '')}, ${esc(c.complexes?.city || '')}<br>◷ Turnos de ${c.duration_minutes} minutos${c.details ? ' · ' + esc(c.details) : ''}</p><div class="court-foot"><span class="muted small-text">${available ? 'Hay horarios disponibles' : 'Sin horarios disponibles para esta fecha'}</span><button class="btn primary small" data-book-court="${esc(c.id)}">${available ? 'Reservar ↗' : 'Ver otra fecha ↗'}</button></div></div></article>`;
    }).join('') || empty('No encontramos canchas', 'Probá otra búsqueda o cambiá la modalidad.');
}
function renderBookings() { const list = [...bookings].sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at)); $('#myBookingRows').innerHTML = list.map(b => `<tr data-booking-row="${esc(b.id)}" tabindex="-1"${b.id === highlightedBookingId ? ' class="booking-row-highlight"' : ''}><td>${datefmt(b.starts_at)}<span class="muted">Hasta ${datefmt(b.ends_at)}</span></td><td>${esc(b.courts?.name || 'Cancha')}<span class="muted">${esc(b.courts?.complexes?.name || 'Complejo')}</span></td><td>${esc(b.courts?.complexes?.address || '')}<span class="muted">${esc(b.courts?.complexes?.city || '')}</span></td><td>${money(b.price)}<span class="muted">${b.payment_status === 'pagado' ? (b.has_receipt ? 'Pagado · comprobante adjunto' : 'Pagado · marcado por el propietario') : 'Todavía no pagado'}</span></td><td><span class="pill ${b.status === 'pendiente' ? 'pending' : b.status === 'cancelada' ? 'cancel' : ''}">${esc(b.status)}</span></td><td><button class="btn small" data-booking-detail="${esc(b.id)}">Mensajes</button> ${b.status !== 'cancelada' && b.payment_status !== 'pagado' ? `<button class="btn small" data-pay-booking="${esc(b.id)}">Pagar / adjuntar comprobante</button>` : ''} ${b.status !== 'cancelada' && new Date(b.starts_at) > new Date() ? `<button class="btn small danger" data-cancel-booking="${b.id}">Cancelar</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="6">${empty('Todavía no reservaste', 'Explorá las canchas y elegí un horario.')}</td></tr>` }
async function jumpToBooking(id) {
    if (document.querySelector('.modal.open, dialog[open]')) {
        alert('Cerrá la ventana abierta para ir a la reserva.');
        return false;
    }
    if (!bookings.some(booking => booking.id === id)) await loadAll();
    if (!bookings.some(booking => booking.id === id)) {
        msg($('#globalMessage'), 'No se encontró la reserva. Es posible que ya no esté disponible; actualizá el panel.');
        return false;
    }
    clearTimeout(highlightTimer);
    highlightedBookingId = id;
    go('mybookings');
    const row = [...$('#myBookingRows').querySelectorAll('[data-booking-row]')].find(item => item.dataset.bookingRow === id);
    if (!row) {
        highlightedBookingId = null;
        msg($('#globalMessage'), 'No se encontró la reserva en la lista. Actualizá la página.');
        return false;
    }
    row.focus({ preventScroll: true });
    row.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
    highlightTimer = setTimeout(() => {
        highlightedBookingId = null;
        $('#myBookingRows .booking-row-highlight')?.classList.remove('booking-row-highlight');
    }, 4000);
    return true;
}
function renderTeams() { $('#teamList').innerHTML = teams.map(t => `<div class="list-row"><div class="list-icon">♟</div><div class="list-content"><strong>${esc(t.name)}</strong><small>${esc(t.category || 'Fútbol')} · ${Array.isArray(t.members) ? t.members.length : 0} integrantes · ${esc(t.shirt_color || 'Color sin definir')}</small></div><button class="btn small" data-select-team="${t.id}">Ver</button><button class="btn small" data-edit-team="${t.id}">Editar</button></div>`).join('') || empty('Todavía no tenés un equipo', 'Creá uno para guardar los nombres y organizar tus partidos.'); if (selectedTeam && !teams.some(t => t.id === selectedTeam)) selectedTeam = null; if (selectedTeam) renderTeamDetail(selectedTeam); else $('#teamDetail').innerHTML = empty('Elegí un equipo', 'Seleccioná uno para ver sus datos.') }
function renderTeamDetail(id) { const t = teams.find(x => x.id === id); if (!t) return; selectedTeam = id; $('#teamDetail').innerHTML = `<div class="list-icon" style="margin-bottom:14px">♟</div><h2 style="font:700 21px 'Space Grotesk';margin:0 0 7px">${esc(t.name)}</h2><p class="muted small-text">${esc(t.category || 'Fútbol')} · Camiseta: ${esc(t.shirt_color || 'Sin definir')}</p><div class="divider"></div><strong style="font-size:12px">Integrantes (${(t.members || []).length})</strong><div class="team-members" style="margin-top:10px">${(t.members || []).map(m => `<span class="member-chip">${esc(m)}</span>`).join('') || '<span class="muted small-text">Todavía no cargaste integrantes.</span>'}</div>${t.notes ? `<div class="divider"></div><p class="muted small-text">${esc(t.notes)}</p>` : ''}<div class="form-actions"><button class="btn small" data-edit-team="${t.id}">Editar equipo</button><button class="btn small danger" data-delete-team="${t.id}">Eliminar</button></div>` }
function openBooking(id) { selectedCourt = courts.find(c => c.id === id); if (!selectedCourt) return; $('#bookingForm').reset(); $('#bookingCourtId').value = id; const min = todayInZone(); $('#bookingDate').min = min; $('#bookingDate').value = $('#dateFilter').value >= min ? $('#dateFilter').value : min; $('#bookingInfo').innerHTML = `${(images.court[id] || images.complex[selectedCourt.complex_id]) ? `<img class="booking-photo" src="${esc(imageUrl((images.court[id] || images.complex[selectedCourt.complex_id]).storage_key))}" alt="Foto de ${esc(images.court[id] ? selectedCourt.name : selectedCourt.complexes?.name || 'el complejo')}" data-view-image role="button" tabindex="0">` : ''}<strong>${esc(selectedCourt.complexes?.name || 'Complejo')} · ${esc(selectedCourt.name)}</strong><br>${esc(selectedCourt.type)} · ${selectedCourt.duration_minutes} minutos · <b>${money(selectedCourt.price)}</b><br><span class="muted">${esc(selectedCourt.complexes?.address || '')}, ${esc(selectedCourt.complexes?.city || '')}</span>`; $('#bookingTeam').innerHTML = '<option value="">Sin equipo asignado</option>' + teams.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join(''); $('#bookingMessage').className = 'message'; openModal('bookingModal'); fillTimes() }
// =====================================================
// ABRIR EL COMPLEJO SOLICITADO DESDE LA URL
// =====================================================

async function abrirComplejoSolicitado() {
    const parametros = new URLSearchParams(window.location.search);
    const nombreSolicitado = parametros.get('complejo');

    // No hacer nada si no se eligió un complejo previamente.
    if (!nombreSolicitado) {
        return;
    }

    const normalizar = texto =>
        String(texto || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim()
            .toLocaleLowerCase('es');

    // Buscar una cancha perteneciente al complejo solicitado.
    const canchaEncontrada = courts.find(court =>
        normalizar(court.complexes?.name) === normalizar(nombreSolicitado)
    );

    if (!canchaEncontrada) {
        msg(
            $('#globalMessage'),
            `No encontramos canchas disponibles para "${nombreSolicitado}". Podés buscar el complejo manualmente.`
        );

        // Quitar el parámetro para evitar repetir la búsqueda al recargar.
        parametros.delete('complejo');

        const nuevaURL =
            window.location.pathname +
            (parametros.toString() ? `?${parametros.toString()}` : '') +
            window.location.hash;

        window.history.replaceState({}, '', nuevaURL);
        return;
    }

    // Mostrar el complejo en los resultados.
    $('#searchInput').value = nombreSolicitado;
    $('#typeFilter').value = '';

    renderCourts();

    // Abrir directamente la ventana para reservar su primera cancha.
    openBooking(canchaEncontrada.id);

    // Ya se abrió: quitar el parámetro de la URL.
    parametros.delete('complejo');

    const nuevaURL =
        window.location.pathname +
        (parametros.toString() ? `?${parametros.toString()}` : '') +
        window.location.hash;

    window.history.replaceState({}, '', nuevaURL);
}
async function fillTimes() {
    const request = ++timeRequest, select = $('#bookingTime'), date = $('#bookingDate').value;
    select.innerHTML = '<option value="">Consultando horarios…</option>';
    if (!date || !selectedCourt) { select.innerHTML = '<option value="">Elegí una fecha</option>'; return }
    const { data, error } = await supabase.rpc('available_slots', { p_court_id: selectedCourt.id, p_date: date });
    if (request !== timeRequest) return;
    if (error) { select.innerHTML = '<option value="">No se pudieron cargar horarios</option>'; msg($('#bookingMessage'), error.message); return }
    const format = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone });
    select.innerHTML = '<option value="">Elegí horario</option>' + data.map(s => `<option value="${esc(s.starts_at)}">${esc(format.format(new Date(s.starts_at)))}</option>`).join('');
    if (!data.length) msg($('#bookingMessage'), 'No hay horarios disponibles para esta fecha.');
    else $('#bookingMessage').className = 'message';
}
function editTeam(id) { const t = teams.find(x => x.id === id); if (!t) return; $('#teamForm').reset(); $('#teamId').value = t.id; $('#teamNameInput').value = t.name; $('#teamCategory').value = t.category || 'Fútbol 5'; $('#teamColor').value = t.shirt_color || ''; $('#teamMembers').value = (t.members || []).join('\n'); $('#teamNotes').value = t.notes || ''; $('#teamModalTitle').textContent = 'Editar equipo'; $('#teamMessage').className = 'message'; openModal('teamModal') }
$('#searchInput').addEventListener('input', renderCourts); $('#typeFilter').addEventListener('change', renderCourts); $('#dateFilter').addEventListener('change', renderCourts); $('#refreshBtn').addEventListener('click', loadAll); $$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view))); $('#logout').addEventListener('click', logout); $('#mobileLogout').addEventListener('click', logout); $('#settingsLogout').addEventListener('click', logout); $$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close))); $('#newTeam').addEventListener('click', () => { $('#teamForm').reset(); $('#teamId').value = ''; $('#teamModalTitle').textContent = 'Crear equipo'; $('#teamMessage').className = 'message'; openModal('teamModal') }); $('#bookingDate').addEventListener('change', fillTimes);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const modal = $$('.modal.open').pop(); if (modal) closeModal(modal.id) } });
document.addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.bookCourt) openBooking(b.dataset.bookCourt); if (b.dataset.selectTeam) renderTeamDetail(b.dataset.selectTeam); if (b.dataset.editTeam) editTeam(b.dataset.editTeam); if (b.dataset.deleteTeam) { const t = teams.find(x => x.id === b.dataset.deleteTeam); if (t && confirm(`¿Eliminar el equipo ${t.name}?`)) { const { error } = await supabase.from('teams').delete().eq('id', t.id).eq('captain_id', user.uid); if (error) msg($('#globalMessage'), error.message); else { if (selectedTeam === t.id) selectedTeam = null; await loadAll() } } } if (b.dataset.cancelBooking) { if (confirm('¿Querés cancelar esta reserva?')) { const { error } = await supabase.from('bookings').update({ status: 'cancelada' }).eq('id', b.dataset.cancelBooking).eq('customer_id', user.uid); if (error) msg($('#globalMessage'), error.message); else { msg($('#globalMessage'), 'Reserva cancelada.', 'success'); await loadAll() } } } });
$('#bookingForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!selectedCourt || savingBooking) return;
    const time = $('#bookingTime').value;
    if (!$('#bookingDate').value || !time) { msg($('#bookingMessage'), 'Elegí una fecha y un horario.'); return }
    const start = new Date(time);
    if (start <= new Date()) { msg($('#bookingMessage'), 'Elegí un horario futuro.'); return }
    const payNow = $('#bookingPaymentChoice').value === 'now';
    const row = { court_id: selectedCourt.id, complex_id: selectedCourt.complex_id, owner_id: selectedCourt.owner_id,
        customer_id: user.uid, customer_name: profile.full_name, customer_email: user.email, team_id: $('#bookingTeam').value || null,
        starts_at: start.toISOString(), ends_at: new Date(start.getTime() + Number(selectedCourt.duration_minutes) * 60000).toISOString(),
        price: Number(selectedCourt.price), status: 'pendiente', note: $('#bookingNote').value.trim() };
    savingBooking = true;
    const submit = $('#bookingForm button[type="submit"], #bookingForm button:not([type])');
    submit.disabled = true;
    let created = false;
    try {
        const { data, error } = await supabase.from('bookings').insert(row).select('id,owner_id').single();
        if (error) throw error;
        created = true;
        savingBooking = false;
        closeModal('bookingModal');
        showToast('Acabás de hacer una reserva. El complejo deberá confirmarla.', () => jumpToBooking(data.id));
        msg($('#globalMessage'), '¡Solicitud enviada! El complejo deberá confirmar el turno.', 'success');
        await loadAll(); go('mybookings');
        if (payNow) await openPayment(data);
    } catch (error) {
        const text = error.code === '23P01' ? 'Ese horario acaba de ser reservado por otra persona. Elegí otro.' : error.message;
        if (created) msg($('#globalMessage'), 'La reserva se creó, pero no se pudo completar la actualización: ' + text);
        else msg($('#bookingMessage'), text);
    } finally { savingBooking = false; submit.disabled = false; }
});
document.addEventListener('click', event => {
    const button = event.target.closest('[data-pay-booking]');
    if (!button) return;
    const booking = bookings.find(item => item.id === button.dataset.payBooking);
    if (booking) openPayment(booking);
});
document.addEventListener('payment:submitted', async () => {
    msg($('#globalMessage'), 'Comprobante enviado. La reserva se marcó como pagada.', 'success');
    await loadAll();
});
$('#teamForm').addEventListener('submit', async e => { e.preventDefault(); const id = $('#teamId').value; const row = { captain_id: user.uid, name: $('#teamNameInput').value.trim(), category: $('#teamCategory').value, shirt_color: $('#teamColor').value.trim(), members: $('#teamMembers').value.split('\n').map(x => x.trim()).filter(Boolean), notes: $('#teamNotes').value.trim() }; const res = id ? await supabase.from('teams').update(row).eq('id', id).eq('captain_id', user.uid) : await supabase.from('teams').insert(row); if (res.error) { msg($('#teamMessage'), res.error.message); return } closeModal('teamModal'); await loadAll(); msg($('#globalMessage'), id ? 'Equipo actualizado.' : 'Equipo creado.', 'success') });

$('#profileForm').addEventListener('submit', async e => {
    e.preventDefault();

    const name = $('#profileName').value.trim();
    const phone = $('#profilePhone').value.trim();

    // Evitar guardar valores vacíos o un número demasiado largo.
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

    // Actualizar los datos visibles del panel.
    $('#userName').textContent = name || 'Jugador';
    $('#avatar').textContent = (name[0] || 'J').toUpperCase();

    profile = data;

    msg(
        $('#globalMessage'),
        'Perfil actualizado correctamente.',
        'success'
    );
});

if (await auth()) {
    initializePasswordChange(user);
    initializeBookingDetails(user, id => bookings.find(b => b.id === id), false);
    await loadAll();
    await watchBookings(user, false, () => bookings, data => {
        bookings = data;
        $('#statBookings').textContent = bookings.filter(b => b.status !== 'cancelada' && new Date(b.starts_at) >= new Date()).length;
        renderBookings();
        renderCourts();
        document.dispatchEvent(new Event('bookings:updated'));
    }, text => msg($('#globalMessage'), text), (text, fallback) => {
        if (text) msg($('#realtimeStatus'), text, fallback ? 'info' : 'error');
        else { $('#realtimeStatus').textContent = ''; $('#realtimeStatus').className = 'message'; }
    }, jumpToBooking);
    await abrirComplejoSolicitado();
}
