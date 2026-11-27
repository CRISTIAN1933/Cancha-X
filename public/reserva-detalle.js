import { supabase } from './supabase-config.js';
import { isRealtimeAvailable, subscribeChanges } from './tiempo-real.js';
import { renderReceipts } from './pagos.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

export function initializeBookingDetails(user, getBooking, isOwner) {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.id = 'bookingDetailModal';
    modal.innerHTML = `
        <div class="modal-box booking-detail-box" role="dialog" aria-modal="true" aria-labelledby="bookingDetailTitle">
            <div class="modal-head">
                <div>
                    <span class="booking-detail-eyebrow">Tu reserva</span>
                    <h2 id="bookingDetailTitle">Detalle de la reserva</h2>
                </div>
                <button class="icon-btn" type="button" data-booking-detail-close aria-label="Cerrar">✕</button>
            </div>
            <div id="bookingDetailInfo" class="booking-summary"></div>
            <section id="bookingDetailReceipts" class="booking-team" hidden></section>
            <section id="bookingDetailTeam" class="booking-team" hidden></section>
            <section class="booking-conversation" aria-labelledby="bookingConversationTitle">
                <div class="booking-section-head">
                    <div>
                        <h3 id="bookingConversationTitle">Conversación</h3>
                        <p>Solo el jugador y el propietario pueden ver estos mensajes.</p>
                    </div>
                    <span class="booking-private">Privada</span>
                </div>
                <div id="bookingDetailMessage" class="message" role="status" aria-live="polite"></div>
                <div id="bookingDetailConnection" class="message" role="status" aria-live="polite"></div>
                <div id="bookingDetailMessages" class="booking-messages" tabindex="0" aria-label="Mensajes de la reserva"></div>
                <form id="bookingDetailForm">
                    <div class="field">
                        <label for="bookingDetailText">Escribir mensaje</label>
                        <textarea id="bookingDetailText" rows="3" maxlength="2000" placeholder="Escribí tu mensaje acá…" required></textarea>
                    </div>
                    <div class="form-actions">
                        <button class="btn small" type="button" id="bookingDetailRefresh">Actualizar mensajes</button>
                        <button class="btn primary" type="submit">Enviar mensaje</button>
                    </div>
                </form>
            </section>
        </div>`;
    document.body.appendChild(modal);

    const find = selector => modal.querySelector(selector);
    const status = find('#bookingDetailMessage');
    const messages = find('#bookingDetailMessages');
    const form = find('#bookingDetailForm');
    const text = find('#bookingDetailText');
    const sendButton = form.querySelector('[type="submit"]');
    let activeBooking = null;
    let refreshTimer = null;
    let messageChannel = null;
    let messageChannelNumber = 0;
    let requestId = 0;

    function showStatus(message, type = 'error') {
        status.textContent = message;
        status.className = message ? `message show ${type}` : 'message';
    }

    function isCurrent(booking) {
        return modal.classList.contains('open') && activeBooking === booking;
    }

    async function refreshMessages(booking, showLoading = false) {
        const request = ++requestId;
        if (showLoading) messages.textContent = 'Cargando mensajes…';
        try {
            const { data, error } = await supabase.from('booking_messages')
                .select('id,sender_id,body,created_at')
                .eq('booking_id', booking.id)
                .order('created_at', { ascending: true })
                .order('id', { ascending: true });
            if (!isCurrent(booking) || request !== requestId) return;
            if (error) throw error;
            const note = booking.note
                ? `<div class="booking-message booking-message-note"><div class="booking-message-meta"><strong>Nota inicial del jugador</strong></div><p>${escapeHtml(booking.note)}</p></div>`
                : '';
            const rows = data.map(item => {
                const own = item.sender_id === user.uid;
                const author = own ? 'Vos' : (isOwner ? 'Jugador' : 'Propietario');
                const date = new Intl.DateTimeFormat('es-AR', {
                    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires'
                }).format(new Date(item.created_at));
                return `<div class="booking-message${own ? ' booking-message-own' : ''}"><div class="booking-message-meta"><strong>${author}</strong><small>${escapeHtml(date)}</small></div><p>${escapeHtml(item.body)}</p></div>`;
            }).join('');
            const previousScroll = messages.scrollTop;
            const nearBottom = messages.scrollHeight - messages.clientHeight - previousScroll < 40;
            messages.innerHTML = note + rows || '<p class="booking-messages-empty">Todavía no hay mensajes. Iniciá la conversación cuando quieras.</p>';
            messages.scrollTop = showLoading || nearBottom ? messages.scrollHeight : previousScroll;
            showStatus('');
        } catch (error) {
            if (!isCurrent(booking) || request !== requestId) return;
            showStatus('No se pudieron cargar los mensajes: ' + error.message);
        }
    }

    async function loadTeam(booking) {
        const section = find('#bookingDetailTeam');
        section.hidden = !isOwner;
        if (!isOwner) return;
        if (!booking.team_id) {
            section.innerHTML = '<h3>Equipo</h3><p class="booking-team-empty">El jugador no seleccionó un equipo.</p>';
            return;
        }
        section.innerHTML = '<h3>Equipo</h3><p class="booking-team-empty">Cargando equipo…</p>';
        try {
            const { data, error } = await supabase.from('teams')
                .select('name,category,shirt_color,members,notes').eq('id', booking.team_id).maybeSingle();
            if (!isCurrent(booking)) return;
            if (error) throw error;
            if (!data) {
                section.innerHTML = '<h3>Equipo</h3><p class="booking-team-empty">El equipo ya no está disponible.</p>';
                return;
            }
            const members = Array.isArray(data.members) ? data.members : [];
            section.innerHTML = `<div class="booking-team-heading"><div><h3>Equipo</h3>
                <p class="booking-team-name">${escapeHtml(data.name)}</p></div>
                <span class="booking-team-category">${escapeHtml(data.category || 'Sin categoría')}</span></div>
                <p class="booking-team-color"><span>Camiseta</span> ${escapeHtml(data.shirt_color || 'Sin definir')}</p>
                <div class="booking-team-members"><strong>Integrantes (${members.length})</strong>
                <div class="team-members">${members.length ? members.map(member => `<span class="member-chip">${escapeHtml(member)}</span>`).join('') : '<span class="muted small-text">Sin integrantes</span>'}</div></div>
                ${data.notes ? `<div class="booking-team-notes"><strong>Notas del equipo</strong><p>${escapeHtml(data.notes)}</p></div>` : ''}`;
        } catch (error) {
            if (!isCurrent(booking)) return;
            section.innerHTML = `<h3>Equipo</h3><p class="booking-team-error">${escapeHtml('No se pudo cargar el equipo: ' + error.message)}</p>`;
        }
    }

    function open(booking) {
        booking = { ...booking };
        activeBooking = booking;
        requestId++;
        clearInterval(refreshTimer);
        if (messageChannel) {
            supabase.removeChannel(messageChannel);
            messageChannel = null;
        }
        form.reset();
        sendButton.disabled = false;
        text.disabled = false;
        showStatus('');
        const formatDate = value => new Intl.DateTimeFormat('es-AR', {
            dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires'
        }).format(new Date(value));
        const price = new Intl.NumberFormat('es-AR', {
            style: 'currency', currency: 'ARS', maximumFractionDigits: 0
        }).format(Number(booking.price));
        const statusClass = booking.status === 'pendiente' ? 'pending' : booking.status === 'cancelada' ? 'cancel' : '';
        find('#bookingDetailInfo').innerHTML = `<div class="booking-summary-top">
                <div><span class="booking-summary-label">Complejo y cancha</span>
                    <strong>${escapeHtml(booking.courts?.complexes?.name || 'Complejo')}</strong>
                    <span class="booking-summary-court">${escapeHtml(booking.courts?.name || 'Cancha')}</span></div>
                <span class="pill ${statusClass}">${escapeHtml(booking.status)}</span>
            </div>
            <div class="booking-summary-grid">
                <div><span class="booking-summary-label">Desde</span><strong>${escapeHtml(formatDate(booking.starts_at))}</strong></div>
                <div><span class="booking-summary-label">Hasta</span><strong>${escapeHtml(formatDate(booking.ends_at))}</strong></div>
                <div><span class="booking-summary-label">Precio</span><strong class="booking-summary-price">${escapeHtml(price)}</strong></div>
            </div>`;
        modal.classList.add('open');
        const receipts = find('#bookingDetailReceipts');
        receipts.hidden = !isOwner;
        if (isOwner) renderReceipts(booking.id, receipts, () => isCurrent(booking));
        find('.booking-conversation').hidden = !!booking.is_manual;
        if (booking.is_manual) {
            find('#bookingDetailTeam').hidden = true;
            return;
        }
        loadTeam(booking);
        refreshMessages(booking, true);
        const connectionError = () => {
            if (!isCurrent(booking)) return;
            const connection = find('#bookingDetailConnection');
            connection.textContent = 'Conexión en vivo no disponible. Actualización automática cada 10 segundos.';
            connection.className = 'message show error';
        };
        function connectMessages() {
            if (!isCurrent(booking) || messageChannel) return;
            if (!isRealtimeAvailable()) {
                find('#bookingDetailConnection').textContent = 'Actualización automática cada 10 segundos.';
                find('#bookingDetailConnection').className = 'message show info';
                return;
            }
            try {
                messageChannel = subscribeChanges(`mensajes-${booking.id}-${++messageChannelNumber}`, 'booking_messages',
                    `booking_id=eq.${booking.id}`,
                    () => { if (isCurrent(booking)) refreshMessages(booking); },
                    () => {
                        if (!isCurrent(booking)) return;
                        find('#bookingDetailConnection').className = 'message';
                        find('#bookingDetailConnection').textContent = '';
                        refreshMessages(booking);
                    }, connectionError);
            } catch (error) {
                console.error('No se pudo iniciar el tiempo real de mensajes:', error);
                connectionError();
            }
        }
        connectMessages();
        refreshTimer = setInterval(() => {
            if (isCurrent(booking)) { connectMessages(); refreshMessages(booking); }
        }, 10000);
        text.focus();
    }

    document.addEventListener('click', event => {
        const button = event.target.closest('[data-booking-detail]');
        if (!button) return;
        const booking = getBooking(button.dataset.bookingDetail);
        if (booking) open(booking);
    });
    document.addEventListener('bookings:updated', () => {
        if (!activeBooking) return;
        const latest = getBooking(activeBooking.id);
        if (!latest) return;
        activeBooking.status = latest.status;
        const pill = find('#bookingDetailInfo .pill');
        pill.textContent = latest.status;
        pill.className = `pill ${latest.status === 'pendiente' ? 'pending' : latest.status === 'cancelada' ? 'cancel' : ''}`;
    });
    find('[data-booking-detail-close]').addEventListener('click', () => modal.classList.remove('open'));
    find('#bookingDetailRefresh').addEventListener('click', () => {
        if (activeBooking) refreshMessages(activeBooking);
    });
    new MutationObserver(() => {
        if (!modal.classList.contains('open')) {
            clearInterval(refreshTimer);
            if (messageChannel) {
                supabase.removeChannel(messageChannel);
                messageChannel = null;
            }
            activeBooking = null;
            requestId++;
        }
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const booking = activeBooking;
        const body = text.value.trim();
        if (!booking || !body) {
            showStatus('Escribí un mensaje antes de enviarlo.');
            return;
        }
        sendButton.disabled = true;
        text.disabled = true;
        showStatus('');
        try {
            const { error } = await supabase.from('booking_messages').insert({ booking_id: booking.id, body });
            if (error) throw error;
            if (!isCurrent(booking)) return;
            text.value = '';
            await refreshMessages(booking);
        } catch (error) {
            if (isCurrent(booking)) showStatus('No se pudo enviar el mensaje: ' + error.message);
            else {
                const globalStatus = document.querySelector('#globalMessage');
                globalStatus.textContent = 'No se pudo enviar el mensaje de la reserva: ' + error.message;
                globalStatus.className = 'message show error';
            }
        } finally {
            if (isCurrent(booking)) {
                sendButton.disabled = false;
                text.disabled = false;
            }
        }
    });
}
