import { supabase } from './supabase-config.js';

const $ = selector => document.querySelector(selector);
const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const localDateTime = value => new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires'
}).format(new Date(value));

let complexes = [], courts = [], currentHours = [], requestId = 0;
const blockSelection = new Map();
function message(text, type = 'error') {
    $('#scheduleMessage').textContent = text;
    $('#scheduleMessage').className = `message show ${type}`;
}

const hhmm = value => (value || '').slice(0, 5);
const invalidRange = 'La hora Hasta debe ser posterior a Desde. No se admiten horarios que crucen la medianoche; usá 24:00 para cerrar al final del día.';

function selectedBlockComplexes() {
    return complexes.filter(complex => blockSelection.has(complex.id));
}

function renderBlockComplexes(selectedId) {
    for (const id of blockSelection.keys()) {
        if (!complexes.some(complex => complex.id === id)) blockSelection.delete(id);
    }
    if (!blockSelection.size && selectedId && complexes.some(complex => complex.id === selectedId)) {
        blockSelection.set(selectedId, { all: true, courts: new Set() });
    }
    $('#blockComplexes').innerHTML = complexes.length > 1
        ? `<label class="check-row"><input type="checkbox" id="blockAllComplexes"> <strong>Todos mis complejos</strong></label>` : '';
    $('#blockComplexes').innerHTML += complexes.map(complex =>
        `<label class="check-row"><input type="checkbox" data-block-complex value="${esc(complex.id)}"${blockSelection.has(complex.id) ? ' checked' : ''}> ${esc(complex.name)}</label>`).join('');
    syncBlockCourts();
}

function syncBlockCourts() {
    const selected = selectedBlockComplexes();
    $('#blockCourtSelections').innerHTML = selected.length ? selected.map(complex => {
        const selection = blockSelection.get(complex.id);
        const complexCourts = courts.filter(court => court.complex_id === complex.id);
        return `<fieldset class="block-target-card">
            <legend>${esc(complex.name)}</legend>
            <label class="check-row"><input type="checkbox" data-block-all="${esc(complex.id)}"${selection.all ? ' checked' : ''}> Bloquear todo el complejo</label>
            ${complexCourts.length
                ? `<div class="block-court-list">${complexCourts.map(court =>
                    `<label class="check-row"><input type="checkbox" data-block-court="${esc(complex.id)}" value="${esc(court.id)}"${selection.courts.has(court.id) ? ' checked' : ''}${selection.all ? ' disabled' : ''}> ${esc(court.name)}</label>`).join('')}</div>`
                : '<p class="muted small-text">Este complejo todavía no tiene canchas. Solo se puede bloquear el complejo completo.</p>'}
        </fieldset>`;
    }).join('') : '<p class="muted small-text">Seleccioná uno o más complejos para elegir sus canchas.</p>';
    const all = $('#blockAllComplexes');
    if (all) {
        all.checked = complexes.length > 0 && selected.length === complexes.length;
        all.indeterminate = selected.length > 0 && selected.length < complexes.length;
    }
}

export function updateSchedules(nextComplexes, nextCourts) {
    complexes = nextComplexes;
    courts = nextCourts;
    const availableCourtIds = new Set(courts.map(court => court.id));
    for (const selection of blockSelection.values()) {
        for (const courtId of selection.courts) {
            if (!availableCourtIds.has(courtId)) selection.courts.delete(courtId);
        }
    }
    const select = $('#scheduleComplex');
    const previous = select.value;
    select.innerHTML = complexes.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    if (complexes.some(c => c.id === previous)) select.value = previous;
    refresh();
}

async function refresh() {
    const id = $('#scheduleComplex').value;
    const currentRequest = ++requestId;
    renderBlockComplexes(id);
    $('#blockForm').hidden = !id;
    if (!id) {
        $('#scheduleComplexes').innerHTML = '<div class="empty">Creá un complejo para configurar sus horarios.</div>';
        $('#blockList').innerHTML = '';
        return;
    }
    $('#scheduleComplexes').textContent = 'Cargando horarios…';
    $('#blockList').textContent = 'Cargando bloqueos…';
    const [hours, blocks] = await Promise.all([
        supabase.from('opening_hours').select('*').eq('complex_id', id),
        supabase.from('availability_blocks').select('*').in('complex_id', complexes.map(c => c.id)).order('starts_at')
    ]);
    if (currentRequest !== requestId) return;
    if (hours.error || blocks.error) {
        message((hours.error || blocks.error).message);
        $('#scheduleComplexes').textContent = 'No se pudieron cargar los horarios.';
        $('#blockList').textContent = 'No se pudieron cargar los bloqueos.';
        return;
    }
    currentHours = hours.data;
    $('#scheduleComplexes').innerHTML = `<form id="scheduleForm" novalidate><div class="list">${days.map((name, day) => {
        const row = currentHours.find(h => h.weekday === day);
        return `<div class="list-row schedule-day" data-day="${day}">
            <label class="schedule-open"><input name="enabled-${day}" type="checkbox"${row ? ' checked' : ''}> <strong>${name}</strong></label>
            <label>Desde <input name="open-${day}" type="text" inputmode="numeric" placeholder="08:00" value="${esc(hhmm(row?.opens_at))}"${row ? '' : ' disabled'}></label>
            <label>Hasta <input name="close-${day}" type="text" inputmode="numeric" placeholder="23:00" value="${esc(hhmm(row?.closes_at))}"${row ? '' : ' disabled'}></label>
        </div>`;
    }).join('')}</div><div class="form-actions"><button class="btn primary" type="submit">Guardar todos los cambios</button></div></form>`;
    $('#blockList').innerHTML = blocks.data.map(block => {
        const court = courts.find(c => c.id === block.court_id);
        const complex = complexes.find(c => c.id === block.complex_id);
        const now = Date.now();
        const status = new Date(block.ends_at).getTime() <= now ? 'Finalizado'
            : new Date(block.starts_at).getTime() > now ? 'Programado' : 'En curso';
        const target = block.court_id ? (court?.name || 'Cancha no disponible') : 'Todo el complejo';
        return `<div class="list-row block-row"><div class="list-content">
            <strong>${esc(complex?.name || 'Complejo no disponible')} · ${esc(target)}</strong>
            <small>Desde: ${esc(localDateTime(block.starts_at))} · Hasta: ${esc(localDateTime(block.ends_at))}</small>
            <small>Motivo: ${esc(block.reason || 'Sin motivo indicado')} · ${status}</small></div>
            <button class="btn small danger" type="button" data-delete-block="${esc(block.id)}" aria-label="Eliminar bloqueo de ${esc(complex?.name || 'complejo')}">Eliminar bloqueo</button></div>`;
    }).join('') || '<p class="muted small-text">Sin bloqueos cargados.</p>';
}

export function initializeSchedules() {
    $('#scheduleComplex').addEventListener('change', () => {
        blockSelection.clear();
        refresh();
    });
    $('#blockComplexes').addEventListener('change', event => {
        if (event.target.id === 'blockAllComplexes') {
            blockSelection.clear();
            if (event.target.checked) {
                complexes.forEach(complex => blockSelection.set(complex.id, { all: true, courts: new Set() }));
            }
        } else if (event.target.matches('input[data-block-complex]')) {
            if (event.target.checked) {
                blockSelection.set(event.target.value, { all: true, courts: new Set() });
            } else {
                blockSelection.delete(event.target.value);
            }
        }
        syncBlockCourts();
    });
    $('#blockCourtSelections').addEventListener('change', event => {
        const allComplexes = event.target.dataset.blockAll;
        if (allComplexes) {
            const selection = blockSelection.get(allComplexes);
            if (selection) {
                selection.all = event.target.checked;
                selection.courts.clear();
            }
        } else {
            const complexId = event.target.dataset.blockCourt;
            const selection = blockSelection.get(complexId);
            if (selection) {
                selection.all = false;
                if (event.target.checked) selection.courts.add(event.target.value);
                else selection.courts.delete(event.target.value);
            }
        }
        syncBlockCourts();
    });
    $('#scheduleComplexes').addEventListener('change', event => {
        const toggle = event.target.closest('input[type="checkbox"][name^="enabled-"]');
        if (!toggle) return;
        const day = toggle.name.split('-')[1], form = toggle.form;
        for (const field of ['open', 'close']) {
            const input = form.elements[`${field}-${day}`];
            input.disabled = !toggle.checked;
            if (toggle.checked && !input.value) input.value = field === 'open' ? '08:00' : '23:00';
        }
    });
    $('#scheduleComplexes').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.target, complexId = $('#scheduleComplex').value;
        const timePattern = /^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/;
        const upserts = [], removals = [];
        for (let day = 0; day < 7; day++) {
            const existing = currentHours.find(h => h.weekday === day);
            if (!form.elements[`enabled-${day}`].checked) {
                if (existing) removals.push(day);
                continue;
            }
            const opensAt = form.elements[`open-${day}`].value.trim(), closesAt = form.elements[`close-${day}`].value.trim();
            if (!timePattern.test(opensAt) || opensAt === '24:00' || !timePattern.test(closesAt)) {
                return message(`${days[day]}: usá el formato HH:MM (por ejemplo 08:00 y 23:00).`);
            }
            if (opensAt >= closesAt) return message(`${days[day]}: ${invalidRange}`);
            if (!existing || hhmm(existing.opens_at) !== opensAt || hhmm(existing.closes_at) !== closesAt) {
                upserts.push({ complex_id: complexId, weekday: day, opens_at: opensAt, closes_at: closesAt });
            }
        }
        if (!upserts.length && !removals.length) return message('No hay cambios para guardar.', 'success');
        if (upserts.length) {
            const { error } = await supabase.from('opening_hours').upsert(upserts);
            if (error) {
                await refresh();
                return message(error.code === '23514' && error.message.includes('opening_hours_check') ? invalidRange : error.message);
            }
        }
        if (removals.length) {
            const { error } = await supabase.from('opening_hours').delete().eq('complex_id', complexId).in('weekday', removals);
            if (error) {
                await refresh();
                return message('Se guardaron los horarios modificados, pero no se pudieron cerrar algunos días: ' + error.message);
            }
        }
        message('Todos los cambios de horarios se guardaron.', 'success');
        await refresh();
    });
    $('#blockForm').addEventListener('submit', async event => {
        event.preventDefault();
        const selected = selectedBlockComplexes();
        if (!selected.length) return message('Elegí al menos un complejo para bloquear.');
        const selections = [];
        for (const complex of selected) {
            const selection = blockSelection.get(complex.id);
            if (!selection.all && !selection.courts.size) {
                return message(`Elegí "Todo el complejo" o al menos una cancha para ${complex.name}.`);
            }
            selections.push({
                complex_id: complex.id,
                all_courts: selection.all,
                court_ids: selection.all ? [] : [...selection.courts]
            });
        }
        const starts = $('#blockStart').value, ends = $('#blockEnd').value;
        if (!starts || !ends || new Date(starts) >= new Date(ends)) {
            return message('La fecha y hora de Hasta debe ser posterior a Desde.');
        }
        const button = event.target.querySelector('button[type="submit"], button:not([type])');
        button.disabled = true;
        try {
            const { error } = await supabase.rpc('create_availability_blocks_by_court', {
                p_selections: selections,
                p_starts_local: starts,
                p_ends_local: ends,
                p_reason: $('#blockReason').value.trim()
            });
            if (error) throw error;
            event.target.reset();
            blockSelection.clear();
            renderBlockComplexes($('#scheduleComplex').value);
            message(`Bloqueos guardados para ${selected.length} complejo${selected.length === 1 ? '' : 's'}.`, 'success');
            await refresh();
        } catch (error) {
            message(error.message || 'No se pudieron guardar los bloqueos.');
        } finally {
            button.disabled = false;
        }
    });
    $('#blockList').addEventListener('click', async event => {
        const button = event.target.closest('[data-delete-block]');
        if (!button || !confirm('¿Eliminar este bloqueo?')) return;
        button.disabled = true;
        try {
            const { data, error } = await supabase.from('availability_blocks').delete().eq('id', button.dataset.deleteBlock).select('id').maybeSingle();
            if (error) throw error;
            if (!data) throw new Error('No se encontró el bloqueo o no tenés permiso para eliminarlo.');
            message('Bloqueo eliminado.', 'success');
            await refresh();
        } catch (error) {
            message(error.message);
        } finally {
            button.disabled = false;
        }
    });
}
