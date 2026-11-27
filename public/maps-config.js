
export const GOOGLE_MAPS_API_KEY = 'AIzaSyDSLQtNdyL5ShrQ86qUx_DwVEV-f3lVchQ';

let mapsPromise;

export function loadGoogleMaps() {
  if (window.google?.maps) {
    return Promise.resolve(window.google.maps);
  }

  if (mapsPromise) {
    return mapsPromise;
  }

  mapsPromise = new Promise((resolve, reject) => {
    if (
      !GOOGLE_MAPS_API_KEY ||
      GOOGLE_MAPS_API_KEY === 'AIzaSyDSLQtNdyL5ShrQ86qUx_DwVEV-f3lVchQ'
    ) {
      reject(
        new Error(
          'Falta configurar GOOGLE_MAPS_API_KEY en maps-config.js.'
        )
      );
      return;
    }

    const callbackName = '__canchaXGoogleMapsReady';

    window[callbackName] = () => {
      delete window[callbackName];
      resolve(window.google.maps);
    };

    const script = document.createElement('script');

    script.src =
      `https://maps.googleapis.com/maps/api/js` +
      `?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}` +
      `&callback=${callbackName}` +
      `&libraries=places` +
      `&loading=async` +
      `&v=weekly`;

    script.async = true;
    script.defer = true;

    script.onerror = () => {
      mapsPromise = null;

      reject(
        new Error(
          'Google Maps no pudo cargarse. Revisá la clave, las APIs habilitadas y las restricciones.'
        )
      );
    };

    document.head.appendChild(script);
  });

  return mapsPromise;
}
