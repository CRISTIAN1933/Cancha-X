
import { supabase } from './supabase-config.js';
import { currentUser } from './firebase-config.js';

const $ = s => document.querySelector(s);

const defaultCenter = [-32.8895, -68.8458];

let map = null;
let pickerMap = null;
let overviewMarkers = [];
let pickerMarker = null;
let pickerPosition = null;
let pickerInitialized = false;
let ownerMapInitialized = false;
let searchTimeout = null;

function escapeHtml(s = '') {
    return String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

function validCoords(lat, lng) {
    return Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 && lat <= 90 &&
        lng >= -180 && lng <= 180;
}

function makeIcon(active = true) {
    return L.divIcon({
        className: 'cancha-x-marker-wrapper',
        html: `
            <div style="
                width:24px;
                height:24px;
                border-radius:50%;
                background:${active ? '#c5ff43' : '#929a8a'};
                border:3px solid #14200b;
                box-shadow:0 3px 9px rgba(0,0,0,.3);
            "></div>
        `,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

// =========================================================
// MAPA DE MIS COMPLEJOS
// =========================================================

async function loadOwnerMap() {
    if (!map) return;

    const user = await currentUser();
    if (!user) return;

    const { data, error } = await supabase
        .from('complexes')
        .select('id,name,city,address,phone,description,active,latitude,longitude')
        .eq('owner_id', user.uid);

    if (error) {
        console.error('[MAPA PROPIETARIO]', error.message);
        return;
    }

    overviewMarkers.forEach(marker => map.removeLayer(marker));
    overviewMarkers = [];

    const bounds = [];

    (data || []).forEach(complex => {
        if (complex.latitude == null || complex.longitude == null) return;

        const lat = Number(complex.latitude);
        const lng = Number(complex.longitude);

        if (!validCoords(lat, lng)) return;

        const marker = L.marker([lat, lng], {
            icon: makeIcon(complex.active),
            title: complex.name || 'Complejo'
        }).addTo(map);

        marker.bindPopup(`
            <div style="min-width:190px;color:#182018">
                <h3 style="margin:0 0 8px">
                    ${escapeHtml(complex.name || 'Complejo')}
                </h3>
                <p style="margin:4px 0">
                    ${escapeHtml(complex.address || 'Sin dirección')},
                    ${escapeHtml(complex.city || '')}
                </p>
                <p style="margin:4px 0">
                    ${complex.active ? 'Activo' : 'Pausado'}
                </p>
                <button
                    type="button"
                    class="btn small"
                    data-map-edit-complex="${escapeHtml(complex.id)}"
                >Editar complejo</button>
            </div>
        `, { maxHeight: 200 });

        marker.on('popupopen', event => {
            const popupElement = event.popup.getElement();
            popupElement?.querySelector('.leaflet-popup-content')?.setAttribute('tabindex', '0');
            const button = popupElement?.querySelector('[data-map-edit-complex]');

            button?.addEventListener('click', () => {
                const editButton = document.querySelector(
                    `[data-edit-complex="${CSS.escape(String(complex.id))}"]`
                );

                if (editButton) {
                    editButton.click();
                } else {
                    alert('No se encontró el botón para editar este complejo.');
                }
            });
        });

        overviewMarkers.push(marker);
        bounds.push([lat, lng]);
    });

    if (bounds.length === 1) {
        map.setView(bounds[0], 14);
    } else if (bounds.length > 1) {
        map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
    } else {
        map.setView(defaultCenter, 11);
    }

    requestAnimationFrame(() => map?.invalidateSize());
}

function initOwnerMap() {
    if (map || !$('#ownerComplexMap')) return;

    map = L.map('ownerComplexMap', {
        zoomControl: true
    }).setView(defaultCenter, 11);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
    }).addTo(map);
}

// =========================================================
// MAPA PARA ELEGIR LA UBICACIÓN DEL COMPLEJO
// =========================================================


function updateCoordinates(lat, lng, moveMap = true) {
    if (!validCoords(lat, lng) || !pickerMap) return;

    pickerPosition = { lat, lng };

    // Guardar las coordenadas en los campos ocultos.
    $('#complexLatitude').value = String(lat);
    $('#complexLongitude').value = String(lng);

    // Mostrar las coordenadas también en el campo de búsqueda.
    $('#complexMapSearch').value =
        `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    // Actualizar el texto informativo.
    $('#complexCoordinates').textContent =
        `Ubicación seleccionada: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    // Crear o mover el marcador.
    if (pickerMarker) {
        pickerMarker.setLatLng([lat, lng]);
    } else {
        pickerMarker = L.marker([lat, lng], {
            draggable: true,
            icon: makeIcon(true),
            title: 'Ubicación del complejo'
        }).addTo(pickerMap);

        // Si el usuario arrastra el marcador, actualizar las coordenadas.
        pickerMarker.on('dragend', event => {
            const position = event.target.getLatLng();

            updateCoordinates(
                position.lat,
                position.lng,
                false
            );
        });
    }

    if (moveMap) {
        pickerMap.setView(
            [lat, lng],
            Math.max(pickerMap.getZoom(), 15)
        );
    }
}

function clearPickerSelection() {
    if (pickerMarker && pickerMap) {
        pickerMap.removeLayer(pickerMarker);
    }

    pickerMarker = null;
    pickerPosition = null;

    $('#complexLatitude').value = '';
    $('#complexLongitude').value = '';
    $('#complexMapSearch').value = '';

    $('#complexCoordinates').textContent =
        'Todavía no seleccionaste un punto.';
}


function initPickerMap() {
    if (pickerInitialized || !$('#complexPickerMap')) return;

    pickerMap = L.map('complexPickerMap', {
        zoomControl: true
    }).setView(defaultCenter, 12);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
    }).addTo(pickerMap);

    pickerMap.on('click', event => {
        updateCoordinates(event.latlng.lat, event.latlng.lng);
    });

    pickerInitialized = true;

    const latValue = $('#complexLatitude').value;
    const lngValue = $('#complexLongitude').value;

    if (latValue !== '' && lngValue !== '') {
        const lat = Number(latValue);
        const lng = Number(lngValue);

        if (validCoords(lat, lng)) {
            updateCoordinates(lat, lng);
        }
    }

    requestAnimationFrame(() => pickerMap?.invalidateSize());
}

// =========================================================
// BUSCAR DIRECCIÓN CON NOMINATIM / OPENSTREETMAP
// =========================================================

async function geocodeAddress() {
    const address =
        $('#complexMapSearch').value.trim() ||
        [
            $('#complexAddress').value.trim(),
            $('#complexCity').value.trim()
        ].filter(Boolean).join(', ');

    if (!address) {
        alert('Escribí una dirección y una ciudad para buscar.');
        return;
    }

    const button = $('#complexGeocode');
    if (button) button.disabled = true;

    try {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('limit', '1');
        url.searchParams.set('q', address);

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error('El servicio de búsqueda no está disponible.');
        }

        const results = await response.json();

        if (!results.length) {
            alert('No se encontró la dirección. Probá agregando calle, número, ciudad y provincia.');
            return;
        }

        const lat = Number(results[0].lat);
        const lng = Number(results[0].lon);

        if (!validCoords(lat, lng)) {
            alert('La búsqueda devolvió coordenadas inválidas.');
            return;
        }

        updateCoordinates(lat, lng);
    } catch (error) {
        console.error('[GEOCODIFICACIÓN]', error);
        alert(error.message || 'No se pudo buscar la dirección.');
    } finally {
        if (button) button.disabled = false;
    }
}

// =========================================================
// USAR UBICACIÓN ACTUAL
// =========================================================

function useCurrentLocation() {
    if (!navigator.geolocation) {
        alert('Tu navegador no permite obtener la ubicación.');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        position => {
            updateCoordinates(
                position.coords.latitude,
                position.coords.longitude
            );
        },
        () => {
            alert(
                'No se pudo obtener tu ubicación. Permití el acceso o seleccioná el punto manualmente.'
            );
        },
        {
            enableHighAccuracy: true,
            timeout: 10000
        }
    );
}

// =========================================================
// INICIALIZACIÓN Y EVENTOS
// =========================================================

async function init() {
    try {
        if (typeof L === 'undefined') {
            throw new Error('Leaflet no está cargado en el HTML del propietario.');
        }

        initOwnerMap();
        await loadOwnerMap();
// Actualizar el mapa general después de crear o editar un complejo.
window.addEventListener('complexes:updated', () => {
    loadOwnerMap();
});

// Cargar la ubicación guardada de un complejo al editarlo.
window.addEventListener('complex-picker:load', event => {
    const { lat, lng } = event.detail || {};

    if (!validCoords(lat, lng)) return;

    initPickerMap();

    const showPosition = () => {
        if (!pickerMap) return;

        updateCoordinates(lat, lng);

        requestAnimationFrame(() => {
            pickerMap.invalidateSize();
            pickerMap.setView([lat, lng], 15);
        });
    };

    if (pickerMap) {
        showPosition();
    } else {
        requestAnimationFrame(showPosition);
    }
});

// Limpiar la selección cuando se crea un complejo nuevo.
window.addEventListener('complex-picker:clear', () => {
    clearPickerSelection();
});
        $('#ownerMapRefresh')?.addEventListener('click', loadOwnerMap);
        $('#complexGeocode')?.addEventListener('click', geocodeAddress);
        $('#complexUseLocation')?.addEventListener('click', useCurrentLocation);

        $('#complexMapSearch')?.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                geocodeAddress();
            }
        });

        // Cuando se abre el formulario, Leaflet debe recalcular el tamaño.
        const complexModal = $('#complexModal');

        if (complexModal) {
            new MutationObserver(() => {
                if (!complexModal.classList.contains('open')) return;

                initPickerMap();

requestAnimationFrame(() => {
    if (!pickerMap) return;

    pickerMap.invalidateSize();

    const latValue = $('#complexLatitude').value;
    const lngValue = $('#complexLongitude').value;

    if (latValue !== '' && lngValue !== '') {
        const lat = Number(latValue);
        const lng = Number(lngValue);

        if (validCoords(lat, lng)) {
            updateCoordinates(lat, lng);
        }
    }
});
            }).observe(complexModal, {
                attributes: true,
                attributeFilter: ['class']
            });
        }

        // Al cambiar de sección, recalcular el mapa del propietario.
        const complexesView = $('#view-complexes');

        if (complexesView) {
            new MutationObserver(() => {
                if (!complexesView.classList.contains('hidden')) {
                    requestAnimationFrame(() => {
                        map?.invalidateSize();
                        loadOwnerMap();
                    });
                }
            }).observe(complexesView, {
                attributes: true,
                attributeFilter: ['class']
            });
        }

 
        console.log('[MAPA PROPIETARIO] Leaflet inicializado correctamente.');
    } catch (error) {
        console.error('[MAPA PROPIETARIO]', error);

        for (const selector of ['#ownerComplexMap', '#complexPickerMap']) {
            const element = $(selector);

            if (element) {
                element.innerHTML = `
                    <div class="empty">
                        <b>No se pudo cargar el mapa</b>
                        ${escapeHtml(error.message || 'Error desconocido')}
                    </div>
                `;
            }
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
