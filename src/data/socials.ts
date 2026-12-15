export interface Social {
  title: string;
  url: string;
  /** font awesome classes, e.g. "fa-brands fa-github". */
  icon?: string;
  /**
   * inline svg for a brand font awesome lacks, drawn in currentColor. the
   * viewBox's height maps to 1em with the logo centered in it, so pad it
   * until the logo looks as heavy as the font icons; its width follows.
   */
  svg?: { viewBox: string; path: string };
}

// simple icons' anilist logo (CC0), https://simpleicons.org/?q=anilist
// the solid block letters span the logo's whole 24-unit width, so at full
// size they read bigger than every font icon; 3 units of padding above and
// below shrink them to about the last.fm glyph's size.
const ANILIST_SVG = {
  viewBox: "0 -3 24 30",
  path: "M24 17.53v2.421c0 .71-.391 1.101-1.1 1.101h-5l-.057-.165L11.84 3.736c.106-.502.46-.788 1.053-.788h2.422c.71 0 1.1.391 1.1 1.1v12.38H22.9c.71 0 1.1.392 1.1 1.101zM11.034 2.947l6.337 18.104h-4.918l-1.052-3.131H6.019l-1.077 3.131H0L6.361 2.948h4.673zm-.66 10.96-1.69-5.014-1.541 5.015h3.23z",
};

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
  { title: "AniList", url: "https://anilist.co/user/regiolantus", svg: ANILIST_SVG },
];
