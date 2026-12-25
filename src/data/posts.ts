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
  /** language of the title's chinese or japanese words. chinese needs it, to stay out of the japanese font. */
  titleLang?: string;
  /** a sentence or a few under the title. a blank line starts a new paragraph. */
  story?: string;
  place?: Place;
}

/** what a post is about; each kind gets its own group on the contents page. */
export type Kind = "trips" | "kitchen" | "pets" | "odds";

/** the contents page lists kinds in this order; a kind with no posts is left out. */
export const kinds: { id: Kind; label: string }[] = [
  { id: "trips", label: "Trips" },
  { id: "kitchen", label: "Kitchen" },
  { id: "pets", label: "Pets" },
  { id: "odds", label: "Odds and ends" },
];

/**
 * One post on /photos: a trip, a dish, a pet, anything with a story. Holds
 * one photo or a dozen. `story` sits under the title on the open page (a
 * blank line starts a new paragraph); each photo keeps its own title, story
 * and place for the viewer. Leave `story` out until there is one to tell.
 */
export interface Post {
  kind: Kind;
  title: string;
  /** shown beside the title unless the title already says it ("Japan 2023"). */
  year: number;
  story?: string;
  /** which photo (0-based) is the cover in the contents and the big print. default 0. */
  cover?: number;
  /** URL fragment, e.g. "japan-2023". default: made from the title. set it to keep an old link working after a rename. */
  slug?: string;
  photos: Photo[];
}

/** photos hosted in OCI object storage; `file` is appended to this. */
export const imageBase =
  "https://objectstorage.us-ashburn-1.oraclecloud.com/p/RIpYpZV2PujeWPqmtOLxisuovgB42EoJVzFu1zB-xi48ry1msq4toZR9nx5PQWvt/n/idado588nmhj/b/regiolantus.github.io/o/images%2F";

const untitled = (...files: string[]): Photo[] => files.map((file) => ({ file, alt: "" }));

// newest year first on the page; posts from the same year keep this order.
export const posts: Post[] = [
  {
    kind: "trips",
    title: "Japan 2023",
    year: 2023,
    // coordinates are approximate public landmarks; adjust freely.
    photos: [
      {
        file: "IMG_4339.jpeg", alt: "Mt Fuji", title: "View of Mt Fuji from Chureito Pagoda",
        // taken from the Chureito Pagoda viewpoint, looking across Fujiyoshida at the mountain.
        story: "This five story pagoda is pretty well known as a viewing site of Mount Fuji, and for good reason: this view is incredible. I would have loved to see this during another season too. Maybe in a future visit!",
        place: { name: "Chureito Pagoda, Fujiyoshida", lat: 35.5012, lng: 138.8013, zoom: 13 },
      },
      {
        file: "IMG_4174.jpeg", alt: "Top of Sasuke Inari Shrine", title: "Top of Sasuke Inari Shrine",
        story: "(Not pictured) behind this stone Torii thousands of fox statues (kitsune) line the shrine grounds watching over worshippers.",
        place: { name: "Sasuke Inari Shrine, Kamakura", lat: 35.3196, lng: 139.542, zoom: 14 },
      },
      // yabukanzou is a flower, so no pin until you add where it was taken.
      { 
        file: "IMG_4638.jpeg", alt: "Yabukanzou", title: "Yabukanzou",
        story: "This orange flower blooms between July and August. There were a lot of these in Nikkō when I visited, and this was a particularly striking one I photographed.",
        place: { name: "Nikkō Botanical Gardens, Nikkō", lat: 36.7498, lng: 139.5864, zoom: 14 },
      },
      
      {
        file: "IMG_4326.jpeg", alt: "Oshino Hakkai Garden", title: "Oshino Hakkai Garden",
        story: "Oshino Hakkai (literally Eight Seas in Oshino) are eight springs formed from aquifer water from Mount Fuji.",
        place: { name: "Oshino Hakkai, Yamanashi", lat: 35.46, lng: 138.8327, zoom: 14 },
      },
      {
        file: "IMG_4173.jpeg", alt: "Bottom of Sasuke Inari Shrine", title: "Bottom of Sasuke Inari Shrine",
        story: "Sasuke Inari Shrine is a shrine dedicated to Inari, a deity associated with household well being.",
        place: { name: "Sasuke Inari Shrine, Kamakura", lat: 35.3196, lng: 139.542, zoom: 14 },
      },
      {
        file: "IMG_4614.jpeg", alt: "Shinkyō Bridge", title: "Shinkyō Bridge",
        story: "Shinkyō Bridge (神橋) meaning \"sacred bridge\" is a part of the Futarasan Shinto shrine. If you're in the area, I would definitely recommend grabbing a bite at yuba ryōri Aburagen, about a minute walk away, which is a specialty of Nikkō prefecture.",
        place: { name: "Shinkyō Bridge, Nikkō", lat: 36.7536, lng: 139.6036, zoom: 14 },
      },
      {
        file: "IMG_3231.jpeg", alt: "Akihabara", title: "Akihabara",
        story: "This particularly cloudy day was near the beginning of my trip. The arcade games are pretty addicting! I really miss playing Ongeki, it was super fun.",
        place: { name: "Akihabara, Tokyo", lat: 35.6997, lng: 139.7715, zoom: 14 },
      },
      {
        file: "IMG_5873.jpeg", alt: "Shinjuku Gyoen", title: "Shinjuku Gyoen",
        story: "A particularly strong memory resonated with me of an elderly man painting the surrounding scenery at this park with Docomo Tower rising above the summer foliage. The park itself was very nice, a getaway from the urban hustle and bustle of Tokyo. I've never watched this Shinkai movie but apparently Garden of Words took place here.",
        place: { name: "Shinjuku Gyoen, Tokyo", lat: 35.6852, lng: 139.7101, zoom: 14 },
      },
      {
        file: "IMG_5913.jpeg", alt: "Tokyo Tower", title: "View of Tokyo Tower at Night",
        // taken from a distance; the pin marks where the photo was taken, not the tower itself.
        story: "The last stop I went to with my research advisor before heading home.",
        place: { name: "Tokyo Tower, Tokyo", lat: 35.7101, lng: 139.8036, zoom: 14 },
      },
    ],
  },
  {
    kind: "trips",
    title: "Singapore 2023",
    year: 2023,
    // coordinates are approximate public landmarks; adjust freely.
    photos: [
      {
        file: "IMG_5339.jpeg", alt: "Sri Mariamman Temple", title: "Sri Mariamman Temple",
        place: { name: "Sri Mariamman Temple, Chinatown", lat: 1.2826, lng: 103.8452, zoom: 16 },
      },
      {
        file: "IMG_5308.jpeg", alt: "8 Smith Street", title: "8 Smith Street",
        place: { name: "Smith Street, Chinatown", lat: 1.2823, lng: 103.8438, zoom: 16 },
      },
      {
        file: "IMG_5264.jpeg", alt: "Yue Hwa Chinese Products", title: "Yue Hwa Chinese Products in Chinatown",
        place: { name: "Yue Hwa, Eu Tong Sen Street", lat: 1.2846, lng: 103.8445, zoom: 16 },
      },
      {
        file: "IMG_5309.jpeg", alt: "Singapore skyline", title: "Skyline View from Buddha Tooth Relic Temple",
        place: { name: "Buddha Tooth Relic Temple, Chinatown", lat: 1.2815, lng: 103.8443, zoom: 15 },
      },
      {
        file: "IMG_5338.jpeg", alt: "Ann Siang Hill", title: "Ann Siang Hill",
        place: { name: "Ann Siang Hill, Chinatown", lat: 1.2808, lng: 103.8466, zoom: 16 },
      },
      {
        file: "IMG_5253.jpeg", alt: "Western Singapore", title: "View of Western Singapore from RELC International Hotel",
        // pinned at the hotel, where the photo was taken from.
        place: { name: "RELC International Hotel, Orange Grove Road", lat: 1.3117, lng: 103.827, zoom: 13 },
      },
      {
        file: "IMG_5337.jpeg", alt: "Club Street", title: "Club Street Chinatown",
        place: { name: "Club Street, Chinatown", lat: 1.2814, lng: 103.8471, zoom: 16 },
      },
      {
        file: "IMG_5349.jpeg", alt: "View from People's Park Complex", title: "View from People's Park Complex",
        place: { name: "People's Park Complex, Chinatown", lat: 1.2842, lng: 103.8429, zoom: 15 },
      },
      {
        file: "IMG_5327.jpeg", alt: "Buddha Tooth Relic Temple", title: "Buddha Tooth Relic Temple",
        place: { name: "Buddha Tooth Relic Temple, Chinatown", lat: 1.2815, lng: 103.8443, zoom: 16 },
      },
    ],
  },
  {
    kind: "trips",
    title: "Cali 2023",
    year: 2023,
    photos: untitled(
      "IMG_7801.jpeg", "IMG_8168.jpeg", "IMG_7894.jpeg",
      "IMG_8008.jpeg", "IMG_8014.jpeg", "IMG_7955.jpeg",
      "IMG_7840.jpeg", "IMG_7953.jpeg", "IMG_8174.jpeg",
    ),
  },
  {
    kind: "trips",
    title: "Boston 2024",
    year: 2024,
    photos: untitled(
      "IMG_0813.jpeg", "IMG_0545.jpeg", "IMG_0950.jpeg",
      "IMG_0938.jpeg", "IMG_0538.jpeg", "IMG_0818.jpeg",
      "IMG_0911.jpeg", "IMG_0874.jpeg", "IMG_0581.jpeg",
    ),
  },
  {
    kind: "kitchen",
    title: "Dishes",
    // photos span 2022 to 2026; year is the newest.
    year: 2026,
    photos: [
      { file: "20260311_194532.jpeg", alt: "A bowl of jambalaya", title: "Jambalaya" },
      { file: "67055896212__74CDD32A-300B-498A-AA45-529F1177C448.jpeg", alt: "A plate of chicken tikka", title: "Chicken tikka" },
      { file: "IMG_0350.jpeg", alt: "Sichuan fish poached in chili oil", title: "水煮鱼 (water-boiled fish)", titleLang: "zh-Hans" },
      { file: "IMG_0927.jpeg", alt: "A bowl of wonton soup", title: "Wonton soup" },
      { file: "IMG_4870.jpeg", alt: "Moqueca, a Brazilian seafood stew", title: "Moqueca (Brazilian seafood stew)" },
      { file: "IMG_6100.jpeg", alt: "Braised pork over rice", title: "卤肉饭 (braised pork rice)", titleLang: "zh-Hans" },
      { file: "IMG_6196.jpeg", alt: "A bowl of soy sauce ramen", title: "醤油ラーメン (soy sauce ramen)", titleLang: "ja" },
    ],
  },
];

/** URL fragment for a post on /photos, e.g. "japan-2023"; the About page links to trips by it. */
export const postSlug = (post: Post): string =>
  post.slug ?? post.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** the post's photos with its cover first: the big print, then the rest in order. */
export const coverFirst = (post: Post): Photo[] => {
  const i = Math.min(Math.max(post.cover ?? 0, 0), post.photos.length - 1);
  return [post.photos[i], ...post.photos.filter((_, j) => j !== i)];
};

/** a few towns the post's photos were taken in ("Chureito Pagoda, Fujiyoshida" -> "Fujiyoshida"), for its contents row. */
export const placesOf = (post: Post, max = 3): string[] => {
  const towns = post.photos.flatMap((p) => (p.place ? [p.place.name.split(",").pop()!.trim()] : []));
  return [...new Set(towns)].slice(0, max);
};

/** newest year first; within a year, the order in `posts`. */
export const byNewest = (list: Post[]): Post[] =>
  list.map((post, i) => ({ post, i })).sort((a, b) => b.post.year - a.post.year || a.i - b.i).map((x) => x.post);
