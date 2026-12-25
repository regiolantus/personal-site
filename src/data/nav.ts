export interface NavItem {
  title: string;
  url: string;
}

export const nav: NavItem[] = [
  { title: "Home", url: "/" },
  { title: "About", url: "/about" },
  { title: "Photos", url: "/photos" },
  { title: "Ramblings", url: "/ramblings" },
  { title: "Music", url: "/music" },
  { title: "Study", url: "/study" },
  { title: "Messages", url: "/messages" },
];
