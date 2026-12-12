export interface Photo {
  file: string;
  alt: string;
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
    photos: [
      { file: "IMG_4339.jpeg", alt: "Mt Fuji" },
      { file: "IMG_4174.jpeg", alt: "Top of Sasuke Inari Shrine" },
      { file: "IMG_4638.jpeg", alt: "Yabukanzou" },
      { file: "IMG_4326.jpeg", alt: "Oshino Hakkai Garden" },
      { file: "IMG_4173.jpeg", alt: "Bottom of Sasuke Inari Shrine" },
      { file: "IMG_4614.jpeg", alt: "Shinkyō Bridge" },
      { file: "IMG_3231.jpeg", alt: "Akihabara" },
      { file: "IMG_5873.jpeg", alt: "Shinjuku Gyoen" },
      { file: "IMG_5913.jpeg", alt: "Tokyo Tower" },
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
