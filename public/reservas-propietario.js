import { supabase } from './supabase-config.js';

const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const zone = 'America/Argentina/Buenos_Aires';
const show = (element, text, type = 'error') => {
    element.textContent = text;
    element.className = text ? `message show ${type}` : 'message';
};

export async function initializeOwnerBookingTools(user, getCourts, onCreated) {
    const form = $('#manualBookingForm');
    const court = $('#manualCourt');
    const date = $('#manualDate');
    const time = $('#manualTime');
    const message = $('#manualBookingMessage');
    const paymentMessage = $('#paymentSettingsMessage');
    const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const part = name => dateParts.find(item => item.type === name).value;
    date.value = date.min = `${part('year')}-${part('month')}-${part('day')}`;
    let request = 0, saving = false;

    async function refreshTimes() {
        const current = ++request;
        time.innerHTML = '<option value="">Consultando horarios…</option>';
        if (!court.value || !date.value) { time.innerHTML = '<option value="">Elegí cancha y fecha</option>'; return; }
        const { data, error } = await supabase.rpc('manual_available_slots', { p_court_id: court.value, p_date: date.value });
        if (current !== request) return;
        if (error) { time.innerHTML = '<option value="">Error al consultar horarios</option>'; show(message, error.message); return; }
        const formatter = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: zone });
        time.innerHTML = '<option value="">Elegí un horario</option>' + data.map(slot =>
            `<option value="${escapeHtml(slot.starts_at)}">${escapeHtml(formatter.format(new Date(slot.starts_at)))}</option>`).join('');
        show(message, data.length ? '' : 'No hay horarios disponibles para esta fecha.');
    }

    function refreshCourts() {
        const previous = court.value;
        const courts = getCourts().filter(item => item.active && item.complexes?.active && item.complexes?.name);
        court.innerHTML = '<option value="">Elegí una cancha</option>' + courts.map(item =>
            `<option value="${escapeHtml(item.id)}">${escapeHtml(item.complexes.name)} · ${escapeHtml(item.name)}</option>`).join('');
        if (courts.some(item => item.id === previous)) court.value = previous;
        refreshTimes();
    }
    court.addEventListener('change', refreshTimes);
    date.addEventListener('change', refreshTimes);
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        saving = true;
        form.querySelector('button[type="submit"]').disabled = true;
        let created = false;
        try {
            const { error } = await supabase.rpc('create_manual_booking', {
                p_court_id: court.value, p_starts_at: time.value,
                p_name: $('#manualName').value.trim(), p_phone: $('#manualPhone').value.trim()
            });
            if (error) throw error;
            created = true;
            $('#manualName').value = ''; $('#manualPhone').value = '';
            await onCreated();
            show(message, 'Reserva manual registrada.', 'success');
        } catch (error) {
            if (created) show(message, 'La reserva se registró, pero no se pudo actualizar la lista: ' + error.message);
            else {
                await refreshTimes();
                show(message, error.code === '23P01' ? 'El horario ya fue reservado. Elegí otro.' : error.message);
            }
        } finally {
            saving = false;
            form.querySelector('button[type="submit"]').disabled = false;
        }
    });

    const paymentForm = $('#paymentSettingsForm');
    const paymentAccounts = $('#paymentAccounts');
    const paymentSave = paymentForm.querySelector('button[type="submit"]');
    function renumberAccounts() {
        paymentAccounts.querySelectorAll('.payment-account-option').forEach((option, index) => {
            const number = index + 1;
            option.querySelector('legend').textContent = `Opción ${number}`;
            const account = option.querySelector('.payment-account-input');
            const recipient = option.querySelector('.payment-recipient-input');
            account.id = `paymentAccount${number}`;
            recipient.id = `paymentRecipient${number}`;
            option.querySelector('.payment-account-label').htmlFor = account.id;
            option.querySelector('.payment-recipient-label').htmlFor = recipient.id;
            option.querySelector('.remove-payment-account').setAttribute('aria-label', `Quitar opción ${number}`);
        });
    }
    function addAccount(account = '', recipient = '') {
        const option = document.createElement('fieldset');
        option.className = 'payment-account-option';
        option.innerHTML = `<legend></legend>
            <div class="field"><label class="payment-account-label">Alias, CBU o CVU</label>
            <input class="payment-account-input" maxlength="100" value="${escapeHtml(account)}"></div>
            <div class="field"><label class="payment-recipient-label">Nombre completo del titular</label>
            <input class="payment-recipient-input" maxlength="120" value="${escapeHtml(recipient)}"></div>
            <button type="button" class="btn small danger remove-payment-account">Quitar opción</button>`;
        option.querySelector('.remove-payment-account').addEventListener('click', () => {
            option.remove();
            renumberAccounts();
        });
        paymentAccounts.appendChild(option);
        renumberAccounts();
    }
    $('#addPaymentAccount').addEventListener('click', () => {
        addAccount();
        paymentAccounts.lastElementChild.querySelector('.payment-account-input').focus();
    });

    async function loadPaymentSettings() {
        paymentSave.disabled = true;
        const { data, error } = await supabase.from('owner_payment_details')
            .select('transfer_options,payment_link').eq('owner_id', user.uid).maybeSingle();
        if (error) { show(paymentMessage, 'No se pudieron cargar los datos de pago: ' + error.message); return; }
        paymentAccounts.replaceChildren();
        const options = data?.transfer_options || [];
        for (const option of options) addAccount(option.account, option.recipient);
        if (!options.length) addAccount();
        $('#paymentLink').value = data?.payment_link || '';
        paymentSave.disabled = false;
    }
    paymentForm.addEventListener('submit', async event => {
        event.preventDefault();
        const options = [];
        for (const [index, option] of [...paymentAccounts.querySelectorAll('.payment-account-option')].entries()) {
            const account = option.querySelector('.payment-account-input').value.trim();
            const recipient = option.querySelector('.payment-recipient-input').value.trim();
            if (!account && !recipient) continue;
            if (!account || !recipient) { show(paymentMessage, `Completá el alias, CBU o CVU y el titular de la opción ${index + 1}.`); return; }
            options.push({ account, recipient });
        }
        let link = $('#paymentLink').value.trim();
        if (link) {
            let valid = false;
            try {
                const url = new URL(link);
                valid = url.protocol === 'https:' && !url.username && !url.password &&
                    (url.hostname === 'mpago.la' || /(^|\.)mercadopago\.(com(\.[a-z]{2})?|[a-z]{2})$/i.test(url.hostname));
                if (valid) link = url.href;
            } catch (error) { valid = false; }
            if (!valid) { show(paymentMessage, 'Ingresá un enlace HTTPS válido de Mercado Pago o mpago.la.'); return; }
        }
        const button = event.currentTarget.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
            const { error } = await supabase.from('owner_payment_details').upsert({
                owner_id: user.uid, transfer_account: options[0]?.account || '',
                recipient_name: options[0]?.recipient || '', transfer_options: options, payment_link: link
            }, { onConflict: 'owner_id' });
            if (error) throw error;
            show(paymentMessage, 'Datos de pago guardados.', 'success');
        } catch (error) { show(paymentMessage, 'No se pudieron guardar los datos: ' + error.message); }
        finally { button.disabled = false; }
    });
    await loadPaymentSettings();
    return { refreshCourts };
}
