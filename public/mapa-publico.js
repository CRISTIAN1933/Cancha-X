// =========================================================
// MAPA PÚBLICO — CANCHAX
// Leaflet + OpenStreetMap + Supabase
// =========================================================

import { supabase } from './supabase-config.js';
import { imageUrl } from './imagenes.js';
import { initializeImageViewer } from './visor-imagen.js';
initializeImageViewer();

const $ = s => document.querySelector(s);

let map = null;
let markers = [];
let complexes = [];
let courts = [];
let publicImages = [];
let imageError = '';

const defaultCenter = [-32.8895, -68.8458];

// =========================================================
// UTILIDADES
// =========================================================

function esc(s = '') {
    return String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

function money(n) {
    return new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency: 'ARS',
        maximumFractionDigits: 0
    }).format(Number(n) || 0);
}

function showComplexDetail(id) {
    const complex = complexes.find(item => String(item.id) === String(id));
    if (!complex) return;
    const section = $('#homeComplexDetail');
    const photo = publicImages.find(item => item.complex_id === complex.id);
    const complexCourts = courts.filter(court => court.complex_id === complex.id);
    const picture = (row, label) => row
        ? `<img src="${esc(imageUrl(row.storage_key))}" alt="${esc(label)}" data-view-image role="button" tabindex="0">`
        : '<div class="home-detail-placeholder">Sin foto</div>';
    section.innerHTML = `
        <div class="home-detail-heading"><div><span class="kicker">Complejo seleccionado</span>
            <h3>${esc(complex.name)}</h3><p>⌖ ${esc(complex.address)}, ${esc(complex.city)}</p>
            ${complex.description ? `<p>${esc(complex.description)}</p>` : ''}
        </div><div class="home-detail-complex-photo">${picture(photo, 'Foto de ' + complex.name)}</div></div>
        <h4>Canchas del complejo</h4>
        ${imageError ? '<p class="home-detail-error">No se pudieron cargar las fotos. Revisá la migración de imágenes públicas.</p>' : ''}
        <div class="home-detail-courts">${complexCourts.map(court => {
            const courtPhoto = publicImages.find(item => item.court_id === court.id);
            return `<article class="home-detail-court">
                <div class="home-detail-court-photo">${picture(courtPhoto, 'Foto de ' + court.name)}</div>
                <div><h5>${esc(court.name)}</h5><p>${esc(court.type)} · ${Number(court.duration_minutes)} min</p>
                    <strong>${money(court.price)} / turno</strong></div></article>`;
        }).join('') || '<p>Este complejo todavía no tiene canchas publicadas.</p>'}</div>
        ${complexCourts.length ? `<a class="btn btn-primary" href="iniciar-sesion.html?complejo=${encodeURIComponent(complex.name || '')}">Reservar ↗</a>` : ''}
    `;
    section.hidden = false;
}

// =========================================================
// PRECIO MÍNIMO
// =========================================================

function minPrice(id) {
    const selectedType = $('#homeMapType')?.value || '';

    const prices = courts
        .filter(c =>
            c.complex_id === id &&
            (!selectedType || c.type === selectedType)
        )
        .map(c => Number(c.price));

    return prices.length ? Math.min(...prices) : Infinity;
}

// =========================================================
// FILTRAR COMPLEJOS
// =========================================================

function filtered() {

    const q = ($('#homeMapSearch')?.value || '')
        .trim()
        .toLowerCase();

    const type = $('#homeMapType')?.value || '';
    const sort = $('#homeMapSort')?.value || 'name';

    let list = complexes.filter(complex => {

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
                .includes(q)
        );

        const matchesSearch =
            !q ||
            searchText.includes(q) ||
            courtMatches;

        return matchesSearch;
    });

    if (sort === 'price') {

        list.sort((a, b) =>
            minPrice(a.id) - minPrice(b.id)
        );

    } else {

        list.sort((a, b) =>
            String(a.name || '')
                .localeCompare(
                    String(b.name || ''),
                    'es'
                )
        );
    }

    return list;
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
// CREAR POPUP
// =========================================================

function createPopup(complex, complexCourts) {

    const rows = complexCourts
        .map(court => `
            <div style="
                padding:10px 0;
                border-top:1px solid #e5e5e5;
            ">
                <div style="
                    font-weight:700;
                    margin-bottom:4px;
                ">
                    ${esc(court.name)}
                </div>

                <div style="
                    font-size:12px;
                    color:#666;
                ">
                    ${esc(court.type)}
                </div>

                <div style="
                    margin-top:5px;
                    font-weight:700;
                ">
                    ${money(court.price)} / turno
                </div>

                <div style="
                    font-size:12px;
                    color:#777;
                    margin-top:2px;
                ">
                    ${Number(court.duration_minutes) || 0} min
                </div>
            </div>
        `)
        .join('');

    return `
        <div style="
            min-width:230px;
            max-width:300px;
            font-family:Arial,sans-serif;
            color:#182018;
        ">

            <h3 style="
                margin:0 0 7px;
                font-size:17px;
                line-height:1.2;
            ">
                ${esc(complex.name)}
            </h3>

            <p style="
                margin:0 0 12px;
                font-size:12px;
                color:#666;
                line-height:1.45;
            ">
                ⌖ ${esc(complex.address)}, ${esc(complex.city)}
            </p>

            ${rows || '<p>Este complejo todavía no tiene canchas publicadas.</p>'}

            ${
                complex.description
                    ? `
                        <p style="
                            margin:12px 0;
                            font-size:12px;
                            line-height:1.5;
                            color:#666;
                        ">
                            ${esc(complex.description)}
                        </p>
                    `
                    : ''
            }

            ${complexCourts.length ? `<a
                href="iniciar-sesion.html"
                style="
                    display:block;
                    margin-top:13px;
                    padding:10px 12px;
                    background:#c5ff43;
                    color:#11170c;
                    text-align:center;
                    border-radius:8px;
                    text-decoration:none;
                    font-weight:700;
                    font-size:12px;
                "
            >
                Iniciar sesión para reservar
            </a>` : ''}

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
        !Number.isFinite(lng)
    ) {
        return null;
    }

    const selectedType =
        $('#homeMapType')?.value || '';

    const complexCourts = courts.filter(court =>
        court.complex_id === complex.id &&
        (!selectedType || court.type === selectedType)
    );

    // -----------------------------------------------------
    // Icono personalizado
    // -----------------------------------------------------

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
            ">
                <span style="
                    transform:rotate(45deg);
                    color:#11170c;
                    font-weight:800;
                    font-size:13px;
                ">
                    ${complexCourts.length}
                </span>
            </div>
        `,

        iconSize: [38, 38],
        iconAnchor: [19, 38],
        popupAnchor: [0, -38]
    });

    const marker = L.marker(
        [lat, lng],
        {
            icon,
            title: complex.name
        }
    );

    marker.bindPopup(
        createPopup(complex, complexCourts),
        {
            maxWidth: 320,
            maxHeight: 200
        }
    );
    marker.on('popupopen', event => {
        event.popup.getElement()?.querySelector('.leaflet-popup-content')?.setAttribute('tabindex', '0');
    });
    marker.on('click', () => showComplexDetail(complex.id));

    marker.addTo(map);

    markers.push(marker);

    return marker;
}

// =========================================================
// DIBUJAR MAPA
// =========================================================


function draw() {
    if (!map) {
        return;
    }

    // Actualizar el tamaño del mapa y limpiar marcadores anteriores.
    map.invalidateSize({ animate: false });
    clearMarkers();

    const list = filtered();
    const bounds = [];
    const mapped = [];

    // -----------------------------------------------------
    // Crear marcadores únicamente para ubicaciones válidas
    // -----------------------------------------------------

    list.forEach(complex => {
        if (
            complex.latitude == null ||
            complex.longitude == null
        ) {
            return;
        }

        const lat = Number(complex.latitude);
        const lng = Number(complex.longitude);

        if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            lat < -90 ||
            lat > 90 ||
            lng < -180 ||
            lng > 180
        ) {
            return;
        }

        const marker = createMarker(complex);

        if (marker) {
            mapped.push({
                complex,
                marker,
                lat,
                lng
            });

            bounds.push([lat, lng]);
        }
    });

    // -----------------------------------------------------
    // Ajustar cámara: el mapa nunca desaparece
    // -----------------------------------------------------

    if (bounds.length === 1) {
        map.setView(bounds[0], 15, {
            animate: false
        });
    } else if (bounds.length > 1) {
        map.fitBounds(bounds, {
            padding: [40, 40],
            maxZoom: 15,
            animate: false
        });
    } else {
        // Aunque no existan complejos, mostrar el mapa base.
        map.setView(defaultCenter, 13, {
            animate: false
        });
    }

    // -----------------------------------------------------
    // Lista lateral de complejos
    // -----------------------------------------------------

    const results = $('#homeMapResults');

    if (results) {
        results.innerHTML = list.map(complex => {
            const selectedType = $('#homeMapType')?.value || '';

            const complexCourts = courts.filter(court =>
                String(court.complex_id) === String(complex.id) &&
                (!selectedType || court.type === selectedType)
            );

            const prices = complexCourts
                .map(court => Number(court.price))
                .filter(price => Number.isFinite(price) && price >= 0);

            const lowestPrice = prices.length
                ? Math.min(...prices)
                : null;

            const hasCoordinates =
                complex.latitude != null &&
                complex.longitude != null &&
                Number.isFinite(Number(complex.latitude)) &&
                Number.isFinite(Number(complex.longitude)) &&
                Number(complex.latitude) >= -90 &&
                Number(complex.latitude) <= 90 &&
                Number(complex.longitude) >= -180 &&
                Number(complex.longitude) <= 180;

 return `
    <article
        class="map-result"
        data-complex-id="${esc(complex.id)}"
        tabindex="0"
        aria-label="Ver ubicación de ${esc(complex.name || 'Complejo')}"
    >
        <div class="map-result-top">
            <div class="map-result-title-group">
                <h3>${esc(complex.name || 'Complejo sin nombre')}</h3>

                <p class="map-result-location">
                    <span class="map-result-location-icon">⌖</span>
                    <span>
                        ${esc(complex.address || 'Dirección pendiente')}
                        ${complex.city ? `, ${esc(complex.city)}` : ''}
                    </span>
                </p>
            </div>

            <span class="map-result-count">
                ⚽ ${complexCourts.length}
                ${complexCourts.length === 1 ? 'cancha' : 'canchas'}
            </span>
        </div>

        <div class="map-result-divider"></div>

        <div class="map-result-courts-label">
            Modalidades y canchas
        </div>

        ${
            complexCourts.length
                ? `
                    <div class="map-result-courts" tabindex="0" aria-label="Canchas del complejo">
                        ${complexCourts.map(court => `
                            <span class="map-result-court">
                                ${esc(court.name || 'Cancha')}
                                · ${esc(court.type || 'Sin modalidad')}
                            </span>
                        `).join('')}
                    </div>
                `
                : `
                    <div class="map-result-no-courts">
                        Este complejo todavía no tiene canchas publicadas.
                    </div>
                `
        }

        <div class="map-result-bottom">
            <div>
                <div class="map-result-price-label">
                    Precio más bajo por turno
                </div>

                <div class="map-result-price">
                    ${
                        lowestPrice !== null
                            ? `${money(lowestPrice)} <small>/ turno</small>`
                            : 'Consultar'
                    }
                </div>

                <div class="map-result-status ${hasCoordinates ? '' : 'pending'}">
                    <span class="map-result-status-dot"></span>
                    ${
                        hasCoordinates
                            ? 'Ubicación en el mapa'
                            : 'Ubicación pendiente'
                    }
                </div>
            </div>

${complexCourts.length ? `<a
    class="map-result-action"
    href="iniciar-sesion.html?complejo=${encodeURIComponent(complex.name || '')}"
>
    Reservar ↗
</a>` : ''}
        </div>
    </article>
`;
}).join('') || `
    <div class="map-results-empty">
        <div class="map-results-empty-icon">⌕</div>
        <b>No encontramos complejos</b>
        <p>
            Probá con otra ubicación o cambiá la modalidad
            para descubrir más canchas.
        </p>
    </div>
`;
    }

    // -----------------------------------------------------
    // Seleccionar un complejo desde la lista
    // -----------------------------------------------------

if (results) {
    results.querySelectorAll('.map-result').forEach(article => {
        article.addEventListener('click', event => {
            if (event.target.closest('a')) {
                return;
            }

            const id = article.dataset.complexId;
            showComplexDetail(id);

            const item = mapped.find(entry =>
                String(entry.complex.id) === String(id)
            );

            if (!item) {
                return;
            }

            map.setView(
                [item.lat, item.lng],
                16,
                { animate: true }
            );

            item.marker.openPopup();
        });

        // NUEVO: permitir seleccionar la tarjeta con el teclado.
        article.addEventListener('keydown', event => {
            if (event.target.closest('a, .map-result-courts')) {
                return;
            }

            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                article.click();
            }
        });
    });
}

    // -----------------------------------------------------
    // Estado del mapa
    // -----------------------------------------------------

    const status = $('#homeMapStatus');

    if (status) {
        status.textContent =
            `${list.length} complejo(s) encontrados · ` +
            `${mapped.length} con ubicación en el mapa.`;
    }
}

// =========================================================
// INICIALIZAR LEAFLET
// =========================================================


async function init() {
    try {
        // -------------------------------------------------
        // Comprobar Leaflet
        // -------------------------------------------------

        if (typeof L === 'undefined') {
            throw new Error(
                'Leaflet no está cargado. Revisá que leaflet.js esté incluido en index.html.'
            );
        }

        const container = $('#homeMap');

        if (!container) {
            throw new Error(
                'No se encontró el elemento #homeMap.'
            );
        }

        // -------------------------------------------------
        // Crear el mapa primero, independientemente de los datos
        // -------------------------------------------------

        map = L.map(container, {
            zoomControl: true,
            attributionControl: true
        }).setView(defaultCenter, 13);

        // -------------------------------------------------
        // Cargar OpenStreetMap
        // -------------------------------------------------

        L.tileLayer(
            'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright" ' +
                    'target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
            }
        ).addTo(map);

        // Asegurar que Leaflet calcule correctamente el área visible.
        requestAnimationFrame(() => {
            if (map) {
                map.invalidateSize();
            }
        });

        // -------------------------------------------------
        // Cargar complejos y canchas
        // -------------------------------------------------

        const [cx, ct, photos] = await Promise.all([
            supabase
                .from('public_complexes')
                .select(
                    'id,name,city,address,latitude,longitude,description,active'
                )
                .eq('active', true),

            supabase
                .from('public_courts')
                .select(
                    'id,complex_id,name,type,price,duration_minutes,active'
                )
                .eq('active', true),
            supabase.from('public_catalog_images').select('complex_id,court_id,storage_key')
        ]);

        // -------------------------------------------------
        // Errores de Supabase
        // -------------------------------------------------

        if (cx.error || ct.error) {
            throw new Error(
                `${(cx.error || ct.error).message} ` +
                'Revisá las políticas de lectura pública de migracion-supabase.sql.'
            );
        }

        complexes = cx.data || [];
        courts = ct.data || [];
        if (photos.error) {
            imageError = photos.error.message;
            console.error('No se pudieron cargar las imágenes públicas:', photos.error);
        } else {
            publicImages = photos.data || [];
        }

        // -------------------------------------------------
        // Dibujar el mapa, aunque las listas estén vacías
        // -------------------------------------------------

        draw();

        // -------------------------------------------------
        // Filtros
        // -------------------------------------------------


        // -------------------------------------------------
        // FILTROS EN TIEMPO REAL
        // -------------------------------------------------

        const search = $('#homeMapSearch');
        const type = $('#homeMapType');
        const sort = $('#homeMapSort');

        // Buscar automáticamente mientras se escribe.
        if (search) {
            search.addEventListener('input', () => {
                draw();
            });
        }

        // Aplicar la modalidad inmediatamente al seleccionarla.
        if (type) {
            type.addEventListener('change', () => {
                draw();
            });
        }

        // Reordenar los resultados al cambiar el criterio.
        if (sort) {
            sort.addEventListener('change', () => {
                draw();
            });
        }


        // Corregir el tamaño después de cargar los datos.
        requestAnimationFrame(() => {
            if (map) {
                map.invalidateSize();
            }
        });

        console.log(
            '[MAPA] Leaflet + OpenStreetMap inicializado correctamente.'
        );

    } catch (e) {
        console.error('[MAPA]', e);

        // No borrar ni destruir el mapa si ya fue creado.
        const results = $('#homeMapResults');

        if (results) {
            results.innerHTML = `
                <div class="empty">
                    <b>No se pudieron cargar los complejos</b>
                    ${esc(e.message || 'Error desconocido')}
                </div>
            `;
        }

        const status = $('#homeMapStatus');

        if (status) {
            status.textContent =
                map
                    ? 'El mapa está disponible, pero no se pudieron cargar los complejos.'
                    : 'No se pudo inicializar el mapa. Revisá la configuración de Leaflet.';
        }

        // Si Leaflet llegó a inicializarse, mantener una vista válida.
        if (map) {
            map.setView(defaultCenter, 13, {
                animate: false
            });

            requestAnimationFrame(() => {
                if (map) {
                    map.invalidateSize();
                }
            });
        }
    }
}


// =========================================================
// INICIAR
// =========================================================

if (document.readyState === 'loading') {

    document.addEventListener(
        'DOMContentLoaded',
        init
    );

} else {

    init();
}