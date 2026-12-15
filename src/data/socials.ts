export interface Social {
  title: string;
  url: string;
  /** font awesome classes, e.g. "fa-brands fa-github". */
  icon?: string;
  /** image path under public/, used when no font awesome icon. */
  image?: string;
}

/** album ratings and reviews; linked from the socials and the /music page. */
export const AOTY_PROFILE = "https://www.albumoftheyear.org/user/regiolantus/";

export const socials: Social[] = [
  { title: "Discord", url: "https://discord.com/users/210357721097175041", icon: "fa-brands fa-discord" },
  { title: "GitHub", url: "https://github.com/regiolantus", icon: "fa-brands fa-github" },
  { title: "YouTube", url: "https://youtube.com/@regiolantus", icon: "fa-brands fa-youtube" },
  { title: "Soundcloud", url: "https://soundcloud.com/regiolantus", icon: "fa-brands fa-soundcloud" },
  { title: "Last.fm", url: "https://www.last.fm/user/regiolantus", icon: "fa-brands fa-lastfm" },
  // font awesome has no aoty logo; a record stands in.
  { title: "Album of the Year", url: AOTY_PROFILE, icon: "fa-solid fa-record-vinyl" },
  { title: "Steam", url: "https://steamcommunity.com/id/slimekrewregi/", icon: "fa-brands fa-steam" },
  { title: "TikTok", url: "https://www.tiktok.com/@regiolantus", icon: "fa-brands fa-tiktok" },
  { title: "AniList", url: "https://anilist.co/user/regiolantus", image: "/assets/images/anilist_logo.png" },
];
