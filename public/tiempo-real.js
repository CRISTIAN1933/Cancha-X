import { supabase } from './supabase-config.js';
import { firebaseAuth, onIdTokenChanged } from './firebase-config.js';

let tokenListenerStarted = false;
let realtimeAvailable = false;

function validRealtimeToken(result) {
    return result?.claims?.role === 'authenticated'
        && Number(result.claims.exp) > Date.now() / 1000
        && typeof result.token === 'string' && result.token.length > 0;
}

export function isRealtimeAvailable() {
    return realtimeAvailable;
}

export async function initializeRealtime(user) {
    if (!tokenListenerStarted) {
        tokenListenerStarted = true;
        onIdTokenChanged(firebaseAuth, async current => {
            try {
                const result = current ? await current.getIdTokenResult() : null;
                realtimeAvailable = validRealtimeToken(result);
                if (realtimeAvailable) await supabase.realtime.setAuth(result.token);
            } catch (error) {
                realtimeAvailable = false;
                console.error('No se pudo actualizar la autenticación de tiempo real:', error);
            }
        });
    }
    let result = await user.getIdTokenResult();
    if (!validRealtimeToken(result)) result = await user.getIdTokenResult(true);
    if (!validRealtimeToken(result)) {
        realtimeAvailable = false;
        console.warn('Tiempo real pendiente: el token de Firebase necesita role=authenticated y una expiración válida.');
        return false;
    }
    await supabase.realtime.setAuth(result.token);
    realtimeAvailable = true;
    return true;
}

export function subscribeChanges(name, table, filter, onChange, onSubscribed, onError) {
    const options = { event: '*', schema: 'public', table };
    if (filter) options.filter = filter;
    return supabase.channel(name)
        .on('postgres_changes', options, onChange)
        .subscribe((status, error) => {
            if (status === 'SUBSCRIBED') onSubscribed();
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                console.error('No se pudo conectar a tiempo real:', error || status);
                onError(status, error);
            }
        });
}

export function showToast(message, onClick) {
    let container = document.querySelector('#toastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.className = 'toast-container';
        container.setAttribute('aria-live', 'polite');
        document.body.appendChild(container);
    }
    const toast = document.createElement(onClick ? 'button' : 'div');
    toast.className = 'toast';
    if (onClick) {
        toast.type = 'button';
        const label = document.createElement('span');
        label.textContent = message;
        const action = document.createElement('strong');
        action.textContent = 'Ver reserva ↗';
        toast.append(label, action);
        toast.addEventListener('click', async () => {
            toast.disabled = true;
            try {
                if (await onClick() !== false) toast.remove();
            } catch (error) {
                console.error('No se pudo abrir la reserva desde el aviso:', error);
                alert('No se pudo abrir la reserva. Intentá nuevamente.');
            } finally { toast.disabled = false; }
        });
    } else toast.textContent = message;
    container.appendChild(toast);
    let timer;
    const resume = () => { clearTimeout(timer); timer = setTimeout(() => toast.remove(), 20000); };
    const pause = () => clearTimeout(timer);
    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', resume);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', resume);
    resume();
}

export async function watchBookings(user, isOwner, getBookings, updateBookings, showError, showConnection, openBooking) {
    let known = new Set(getBookings().map(booking => booking.id));
    let refreshing = false;
    let pending = false;
    const column = isOwner ? 'owner_id' : 'customer_id';
    const selection = isOwner
        ? '*,courts(name,complex_id,complexes(name,city))'
        : '*,courts(name,type,complex_id,complexes(name,city,address))';

    async function refresh() {
        if (refreshing) { pending = true; return; }
        refreshing = true;
        try {
            do {
                pending = false;
                const { data, error } = await supabase.from('bookings').select(selection)
                    .eq(column, user.uid).order('starts_at', { ascending: isOwner });
                if (error) throw error;
                if (isOwner) {
                    for (const booking of data) {
                        if (!known.has(booking.id)) {
                            const court = booking.courts?.name || 'Cancha';
                            showToast(`Tenés una nueva reserva en ${court}.`, () => openBooking(booking.id));
                        }
                    }
                }
                known = new Set(data.map(booking => booking.id));
                if (JSON.stringify(data) !== JSON.stringify(getBookings())) updateBookings(data);
            } while (pending);
        } catch (error) {
            showError('No se pudieron actualizar las reservas: ' + error.message);
        } finally {
            refreshing = false;
        }
    }

    const timer = setInterval(refresh, 10000);
    let channel;
    let messageChannel;
    let retryTimer;
    let stopped = false;
    let messageCursor = null;
    let messagesInitialized = false;
    let messagesRefreshing = false;
    let messagesPending = false;
    let messageErrorReported = false;
    async function refreshMessageNotifications() {
        if (messagesRefreshing) { messagesPending = true; return; }
        messagesRefreshing = true;
        try {
            if (!messagesInitialized) {
                const { data, error } = await supabase.from('booking_messages')
                    .select('id,created_at').order('created_at', { ascending: false })
                    .order('id', { ascending: false }).limit(1);
                if (error) throw error;
                messageCursor = data[0] || null;
                messagesInitialized = true;
            } else {
                do {
                    messagesPending = false;
                    let data;
                    do {
                        let query = supabase.from('booking_messages').select('id,booking_id,sender_id,created_at')
                            .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(200);
                        if (messageCursor) query = query.or(`created_at.gt.${messageCursor.created_at},and(created_at.eq.${messageCursor.created_at},id.gt.${messageCursor.id})`);
                        const result = await query;
                        if (result.error) throw result.error;
                        data = result.data;
                        for (const message of data) {
                            messageCursor = { id: message.id, created_at: message.created_at };
                            if (message.sender_id === user.uid) continue;
                            const booking = getBookings().find(item => item.id === message.booking_id);
                            const place = booking ? ` · ${booking.courts?.complexes?.name || 'Complejo'} / ${booking.courts?.name || 'Cancha'}` : '';
                            const date = booking ? ` · ${new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(booking.starts_at))}` : '';
                            showToast(`Nuevo mensaje del ${isOwner ? 'jugador' : 'propietario'} · reserva ${message.booking_id.slice(0, 8)}${place}${date}.`, () => openBooking(message.booking_id));
                        }
                    } while (data.length === 200 && !stopped);
                } while (messagesPending && !stopped);
            }
            messageErrorReported = false;
        } catch (error) {
            if (!messageErrorReported) showError('No se pudieron consultar los avisos de mensajes: ' + error.message);
            messageErrorReported = true;
        } finally {
            messagesRefreshing = false;
            if (messagesPending && !stopped) {
                messagesPending = false;
                refreshMessageNotifications();
            }
        }
    }
    const messageTimer = setInterval(refreshMessageNotifications, 10000);
    await refreshMessageNotifications();
    async function connect() {
        try {
            const available = await initializeRealtime(user);
            if (stopped) return;
            if (!available) {
                showConnection('Actualización automática cada 10 segundos.', true);
                retryTimer = setTimeout(connect, 60000);
                return;
            }
            channel = subscribeChanges(`reservas-${column}-${user.uid}`, 'bookings',
                `${column}=eq.${user.uid}`, refresh,
                () => { showConnection(''); refresh(); },
                (status, error) => {
                    const detail = typeof error?.message === 'string'
                        ? error.message.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[token omitido]').slice(0, 180)
                        : '';
                    showConnection(`Conexión en vivo no disponible (${status}${detail ? ': ' + detail : ''}). Actualización automática cada 10 segundos.`);
                });
            messageChannel = subscribeChanges(`avisos-mensajes-${column}-${user.uid}`, 'booking_messages', null,
                payload => { if (payload.eventType === 'INSERT') refreshMessageNotifications(); },
                refreshMessageNotifications,
                () => showError('La conexión en vivo de mensajes no está disponible. Los avisos se consultan cada 10 segundos.'));
        } catch (error) {
            console.error('No se pudo iniciar el tiempo real:', error);
            if (!stopped) {
                showConnection('No se pudo iniciar el tiempo real (INIT_ERROR). Las reservas se actualizan cada 10 segundos; se intentará reconectar.');
                retryTimer = setTimeout(connect, 15000);
            }
        }
    }
    await connect();
    window.addEventListener('pageshow', event => { if (event.persisted) { refresh(); refreshMessageNotifications(); } });
    window.addEventListener('pagehide', event => {
        if (event.persisted) return;
        stopped = true;
        clearInterval(timer);
        clearInterval(messageTimer);
        clearTimeout(retryTimer);
        if (channel) supabase.removeChannel(channel);
        if (messageChannel) supabase.removeChannel(messageChannel);
    });
}
