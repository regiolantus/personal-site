/**
 * Where a photo was taken, pinned on the small map in its caption panel.
 * Use a public landmark or neighbourhood, not an exact private spot.
 * Coordinates are decimal degrees: north and east positive, south and west negative.
 */
export interface Place {
  /** label under the map, e.g. "Shinkyō Bridge, Nikkō". */
  name: string;
  lat: number;
  lng: number;
  /** map zoom, 3 (country) to 18 (street). default 13. */
  zoom?: number;
}

/**
 * One photo. Only `file` and `alt` are required. The caption panel shows
 * whichever of title, story and place are filled in; a photo with none of
 * them opens full width with no panel.
 */
export interface Photo {
  file: string;
  /** describes the image for screen readers. */
  alt: string;
  /** heading in the caption panel, usually the place, e.g. "Mt Fuji". */
  title?: string;
  /** a sentence or a few under the title. a blank line starts a new paragraph. */
  story?: string;
  place?: Place;
}

export interface Trip {
  title: string;
  photos: Photo[];
}

/** photos hosted in OCI object storage; `file` is appended to this. */
export const imageBase =
  "https://objectstorage.us-ashburn-1.oraclecloud.com/p/RIpYpZV2PujeWPqmtOLxisuovgB42EoJVzFu1zB-xi48ry1msq4toZR9nx5PQWvt/n/idado588nmhj/b/regiolantus.github.io/o/images%2F";

const untitled = (...files: string[]): Photo[] => files.map((file) => ({ file, alt: "" }));

export const trips: Trip[] = [
  {
    title: "Japan 2023",
    // coordinates are approximate public landmarks; adjust freely.
    photos: [
      {
        file: "IMG_4339.jpeg", alt: "Mt Fuji", title: "Mt Fuji",
        // taken from the Chureito Pagoda viewpoint, looking across Fujiyoshida at the mountain.
        place: { name: "Chureito Pagoda, Fujiyoshida", lat: 35.5012, lng: 138.8013, zoom: 13 },
      },
      {
        file: "IMG_4174.jpeg", alt: "Top of Sasuke Inari Shrine", title: "Top of Sasuke Inari Shrine",
        place: { name: "Sasuke Inari Shrine, Kamakura", lat: 35.3196, lng: 139.542, zoom: 14 },
      },
      // yabukanzou is a flower, so no pin until you add where it was taken.
      { file: "IMG_4638.jpeg", alt: "Yabukanzou", title: "Yabukanzou" },
      {
        file: "IMG_4326.jpeg", alt: "Oshino Hakkai Garden", title: "Oshino Hakkai Garden",
        place: { name: "Oshino Hakkai, Yamanashi", lat: 35.46, lng: 138.8327, zoom: 14 },
      },
      {
        file: "IMG_4173.jpeg", alt: "Bottom of Sasuke Inari Shrine", title: "Bottom of Sasuke Inari Shrine",
        place: { name: "Sasuke Inari Shrine, Kamakura", lat: 35.3196, lng: 139.542, zoom: 14 },
      },
      {
        file: "IMG_4614.jpeg", alt: "Shinkyō Bridge", title: "Shinkyō Bridge",
        place: { name: "Shinkyō Bridge, Nikkō", lat: 36.7536, lng: 139.6036, zoom: 14 },
      },
      {
        file: "IMG_3231.jpeg", alt: "Akihabara", title: "Akihabara",
        place: { name: "Akihabara, Tokyo", lat: 35.6984, lng: 139.7731, zoom: 14 },
      },
      {
        file: "IMG_5873.jpeg", alt: "Shinjuku Gyoen", title: "Shinjuku Gyoen",
        place: { name: "Shinjuku Gyoen, Tokyo", lat: 35.6852, lng: 139.7101, zoom: 14 },
      },
      {
        file: "IMG_5913.jpeg", alt: "Tokyo Tower", title: "Tokyo Tower",
        place: { name: "Tokyo Tower, Tokyo", lat: 35.6586, lng: 139.7454, zoom: 14 },
      },
    ],
  },
  {
    title: "Singapore 2023",
    photos: untitled(
      "IMG_5339.jpeg", "IMG_5308.jpeg", "IMG_5264.jpeg",
      "IMG_5309.jpeg", "IMG_5338.jpeg", "IMG_5253.jpeg",
      "IMG_5337.jpeg", "IMG_5349.jpeg", "IMG_5327.jpeg",
    ),
  },
  {
    title: "Cali 2023",
    photos: untitled(
      "IMG_7801.jpeg", "IMG_8168.jpeg", "IMG_7894.jpeg",
      "IMG_8008.jpeg", "IMG_8014.jpeg", "IMG_7955.jpeg",
      "IMG_7840.jpeg", "IMG_7953.jpeg", "IMG_8174.jpeg",
    ),
  },
  {
    title: "Boston 2024",
    photos: untitled(
      "IMG_0813.jpeg", "IMG_0545.jpeg", "IMG_0950.jpeg",
      "IMG_0938.jpeg", "IMG_0538.jpeg", "IMG_0818.jpeg",
      "IMG_0911.jpeg", "IMG_0874.jpeg", "IMG_0581.jpeg",
    ),
  },
];
