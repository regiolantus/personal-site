// small leaflet map for the photo caption panel. loaded on demand by photos.ts,
// so leaflet only downloads when someone opens a photo that has a place.
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// standard openstreetmap tiles: free, no api key. photos.css darkens them to match the site.
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

// pin drawn in the site's accent orange, anchored at its tip.
const PIN = `<svg viewBox="0 0 28 36" width="28" height="36" aria-hidden="true">
  <path d="M14 1C7.4 1 2 6.3 2 12.9 2 21.6 14 35 14 35s12-13.4 12-22.1C26 6.3 20.6 1 14 1z"
        fill="#eb743b" stroke="#fff" stroke-width="2"/>
  <circle cx="14" cy="13" r="4.5" fill="#fff"/>
</svg>`;

export interface PhotoMap {
  show(lat: number, lng: number, zoom: number, label: string): void;
}

export function createPhotoMap(el: HTMLElement): PhotoMap {
  const map = L.map(el, {
    scrollWheelZoom: false,
    // one-finger drags on phones keep scrolling the page instead of panning.
    dragging: !L.Browser.mobile,
    zoomSnap: 0.5,
    zoomControl: false,
  });
  // site icons instead of leaflet's text "+" and "-" glyphs.
  L.control
    .zoom({
      zoomInText: '<i class="fa-solid fa-plus" aria-hidden="true"></i>',
      zoomOutText: '<i class="fa-solid fa-minus" aria-hidden="true"></i>',
    })
    .addTo(map);
  map.attributionControl.setPrefix(
    '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>',
  );
  L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);

  const icon = L.divIcon({ className: "photo-pin", html: PIN, iconSize: [28, 36], iconAnchor: [14, 35] });
  const marker = L.marker([0, 0], { icon, interactive: false, keyboard: false }).addTo(map);

  return {
    show(lat, lng, zoom, label) {
      el.setAttribute("aria-label", `Map showing ${label}`);
      // the panel was hidden until now, so leaflet must re-measure first.
      map.invalidateSize({ animate: false });
      map.setView([lat, lng], zoom, { animate: false });
      marker.setLatLng([lat, lng]);
    },
  };
}
