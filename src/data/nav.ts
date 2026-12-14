export interface NavItem {
  title: string;
  url: string;
}

export const nav: NavItem[] = [
  { title: "Home", url: "/" },
  { title: "About", url: "/about" },
  { title: "Photos", url: "/photos" },
  { title: "Music", url: "/music" },
  { title: "Random Stuff", url: "/random-stuff" },
];
