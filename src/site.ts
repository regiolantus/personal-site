export const siteTitle = "regiolantus";
/** shown under the title in search results and link previews (discord, slack...). */
export const siteDescription =
  "The personal website of Regiolantus (Regi): who I am, photos from my travels, and live stats on the music, anime, code and languages I've been into lately.";

/** link preview image, 1200x630. source and rebuild steps: scripts/og-image.html. */
export const siteImage = {
  path: "/assets/images/og.jpg",
  width: 1200,
  height: 630,
  alt: "regiolantus, my corner of the internet: a paper note over an illustrated tree, sky and stone steps",
};

/** cloudflare's always-pass turnstile test key, for local dev (npm run dev). */
// pairs with test secret 1x0000000000000000000000000000000AA in .dev.vars.
// see https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";

/** production turnstile site key (public). */
const TURNSTILE_SITE_KEY = "0x4AAAAAAGr0UBkodggBun_b";

export const turnstileSiteKey = import.meta.env.DEV ? TURNSTILE_TEST_SITE_KEY : TURNSTILE_SITE_KEY;
