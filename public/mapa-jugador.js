
import { supabase } from './supabase-config.js';

const $ = selector => document.querySelector(selector);

let map = null;
let markers = [];
let complexes = [];
let courts = [];
let initialized = false;

const defaultCenter = [-32.8895, -68.8458];

// =========================================================
// UTILIDADES
// =========================================================

function esc(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));
}

function money(value) {
    return new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency: 'ARS',
        maximumFractionDigits: 0
    }).format(Number(value) || 0);
}

// =========================================================
// FILTRAR COMPLEJOS
// =========================================================

function filtered() {
    const query = ($('#searchInput')?.value || '')
        .trim()
        .toLowerCase();

    const type = $('#typeFilter')?.value || '';

    return complexes.filter(complex => {
        const complexCourts = courts.filter(court =>
            String(court.complex_id) === String(complex.id) &&
            (!type || court.type === type)
        );

        if (type && complexCourts.length === 0) {
            return false;
        }

        const searchText = [
            complex.name,
            complex.city,
            complex.address
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

        const courtMatches = complexCourts.some(court =>
            `${court.name || ''} ${court.type || ''}`
                .toLowerCase()
                .includes(query)
        );

        return (
            !query ||
            searchText.includes(query) ||
            courtMatches
        );
    });
}

// =========================================================
// LIMPIAR MARCADORES
// =========================================================

function clearMarkers() {
    markers.forEach(marker => {
        if (map) {
            map.removeLayer(marker);
        }
    });

    markers = [];
}

// =========================================================
// POPUP DEL COMPLEJO
// =========================================================

function createPopup(complex, availableCourts) {
    const rows = availableCourts.map(court => `
        <div style="
            padding:10px 0;
            border-top:1px solid #e5e5e5;
        ">
            <b>${esc(court.name || 'Cancha')}</b>

            <div style="font-size:12px;color:#666;margin-top:4px">
                ${esc(court.type || 'Sin modalidad')}
            </div>

            <div style="margin-top:5px;font-weight:700">
                ${money(court.price)} / turno
            </div>

            <div style="font-size:12px;color:#777;margin-top:3px">
                ${Number(court.duration_minutes) || 0} min
            </div>
        </div>
    `).join('');

    return `
        <div style="
            min-width:220px;
            max-width:290px;
            font-family:Arial,sans-serif;
            color:#182018;
        ">
            <h3 style="margin:0 0 8px;font-size:17px">
                ${esc(complex.name || 'Complejo')}
            </h3>

            <p style="
                margin:0 0 10px;
                font-size:12px;
                color:#666;
                line-height:1.5;
            ">
                ⌖ ${esc(complex.address || 'Dirección pendiente')},
                ${esc(complex.city || '')}
            </p>

            ${rows || '<p>Este complejo todavía no tiene canchas publicadas.</p>'}

            ${
                complex.description
                    ? `<p style="font-size:12px;line-height:1.5;color:#666">
                        ${esc(complex.description)}
                    </p>`
                    : ''
            }

            ${availableCourts.length ? `<button
                type="button"
                class="btn primary"
                data-map-action="courts"
                style="width:100%;margin-top:10px"
            >
                Ver canchas y horarios
            </button>` : ''}
        </div>
    `;
}

// =========================================================
// CREAR MARCADOR
// =========================================================

function createMarker(complex) {
    if (
        complex.latitude == null ||
        complex.longitude == null
    ) {
        return null;
    }

    const lat = Number(complex.latitude);
    const lng = Number(complex.longitude);

    if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 || lat > 90 ||
        lng < -180 || lng > 180
    ) {
        return null;
    }

    const selectedType = $('#typeFilter')?.value || '';

    const availableCourts = courts.filter(court =>
        String(court.complex_id) === String(complex.id) &&
        (!selectedType || court.type === selectedType)
    );

    // Marcador personalizado, igual al estilo del mapa público.
    const icon = L.divIcon({
        className: 'cancha-x-marker-wrapper',

        html: `
            <div style="
                width:38px;
                height:38px;
                border-radius:50% 50% 50% 0;
                background:#c5ff43;
                border:3px solid #11170c;
                transform:rotate(-45deg);
                box-shadow:0 4px 12px rgba(0,0,0,.35);
                display:flex;
                align-items:center;
                justify-content:center;
                box-sizing:border-box;
            ">
                <span style="
                    transform:rotate(45deg);
                    color:#11170c;
                    font-weight:800;
                    font-size:13px;
                ">
                    ${availableCourts.length}
                </span>
            </div>
        `,

        iconSize: [38, 38],
        iconAnchor: [19, 38],
        popupAnchor: [0, -38]
    });

    const marker = L.marker([lat, lng], {
        icon,
        title: complex.name || 'Complejo deportivo'
    });

    marker.bindPopup(createPopup(complex, availableCourts), {
        maxWidth: 320,
        maxHeight: 200
    });

    marker.on('popupopen', event => {
        const popupElement = event.popup.getElement();
        popupElement?.querySelector('.leaflet-popup-content')?.setAttribute('tabindex', '0');

        popupElement
            ?.querySelector('[data-map-action="courts"]')
            ?.addEventListener('click', () => {
                const search = $('#searchInput');

                if (search) {
                    search.value = complex.name || '';
                    search.dispatchEvent(
                        new Event('input', { bubbles: true })
                    );
                }

                $('#courtResults')?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start'
                });

               map.closePopup(event.popup);
            });
    });

    marker.addTo(map);
    markers.push(marker);

    return marker;
}

// =========================================================
// DIBUJAR MAPA Y ACTUALIZAR MARCADORES
// =========================================================

function draw() {
    if (!map) {
        return;
    }

    map.invalidateSize({ animate: false });
    clearMarkers();

    const list = filtered();
    const bounds = [];

    list.forEach(complex => {
        const marker = createMarker(complex);

        if (marker) {
            bounds.push([
                Number(complex.latitude),
                Number(complex.longitude)
            ]);
        }
    });

    if (bounds.length === 1) {
        map.setView(bounds[0], 15, {
            animate: false
        });
    } else if (bounds.length > 1) {
        map.fitBounds(bounds, {
            padding: [35, 35],
            maxZoom: 15,
            animate: false
        });
    } else {
        map.setView(defaultCenter, 13, {
            animate: false
        });
    }

    const mapNode = $('#playerMap');

    if (mapNode) {
        mapNode.setAttribute(
            'title',
            bounds.length
                ? `${bounds.length} complejo(s) ubicados en el mapa`
                : 'No hay complejos con coordenadas para los filtros actuales'
        );
    }
}

// =========================================================
// CARGAR DATOS DE SUPABASE
// =========================================================

async function refresh() {
    const refreshButton = $('#playerMapRefresh');

    if (refreshButton) {
        refreshButton.disabled = true;
    }

    try {
        const [complexesResult, courtsResult] = await Promise.all([
            supabase
                .from('complexes')
                .select(
                    'id,name,city,address,latitude,longitude,active,phone,description'
                )
                .eq('active', true),

            supabase
                .from('courts')
                .select(
                    'id,complex_id,name,type,price,duration_minutes,active'
                )
                .eq('active', true)
        ]);

        if (complexesResult.error || courtsResult.error) {
            throw complexesResult.error || courtsResult.error;
        }

        complexes = complexesResult.data || [];
        courts = courtsResult.data || [];

        draw();

        console.log(
            `[MAPA JUGADOR] ${complexes.length} complejos y ` +
            `${courts.length} canchas cargados.`
        );

    } catch (error) {
        console.error('[MAPA JUGADOR]', error);

        const mapNode = $('#playerMap');

        if (mapNode && !map) {
            mapNode.innerHTML = `
                <div class="empty">
                    <b>No se pudo cargar el mapa</b>
                    ${esc(error.message || 'Error desconocido')}
                </div>
            `;
        }
    } finally {
        if (refreshButton) {
            refreshButton.disabled = false;
        }
    }
}

// =========================================================
// INICIALIZAR LEAFLET
// =========================================================

async function init() {
    if (initialized) {
        return;
    }

    initialized = true;

    try {
        if (typeof L === 'undefined') {
            throw new Error(
                'Leaflet no está cargado. Revisá los scripts de panel-jugador.html.'
            );
        }

        const container = $('#playerMap');

        if (!container) {
            throw new Error(
                'No se encontró el contenedor #playerMap.'
            );
        }

        map = L.map(container, {
            zoomControl: true,
            attributionControl: true
        }).setView(defaultCenter, 13);

        L.tileLayer(
            'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright" ' +
                    'target="_blank" rel="noopener noreferrer">' +
                    'OpenStreetMap</a> contributors'
            }
        ).addTo(map);

        $('#playerMapRefresh')?.addEventListener('click', refresh);

        $('#searchInput')?.addEventListener('input', draw);
        $('#typeFilter')?.addEventListener('change', draw);

        await refresh();

        requestAnimationFrame(() => {
            map?.invalidateSize();
        });

        // Recalcular el tamaño si el mapa estaba oculto
        // al abrir o cambiar de sección del panel.
        window.addEventListener('resize', () => {
            map?.invalidateSize({ animate: false });
        });

        console.log(
            '[MAPA JUGADOR] Leaflet + OpenStreetMap inicializado correctamente.'
        );

    } catch (error) {
        console.error('[MAPA JUGADOR]', error);

        const container = $('#playerMap');

        if (container && !map) {
            container.innerHTML = `
                <div class="empty">
                    <b>No se pudo inicializar el mapa</b>
                    ${esc(error.message || 'Error desconocido')}
                </div>
            `;
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}
