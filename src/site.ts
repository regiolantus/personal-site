export const siteTitle = "regiolantus";
/** the name the owner's comments go under, and that private messages are addressed to. */
export const ownerName = "Regi";
/**
 * names only the signed-in owner may comment as, compared lowercase with
 * everything but letters and digits removed ("Regi!", "r e g i" both match).
 */
export const reservedNames = ["regi", "regiolantus"];
/** the owner's discord user id: their messages in rambling threads show as the owner's. */
export const ownerDiscordId = "210357721097175041";
/** where the site is served in production. */
export const siteUrl = "https://regiolantus.com";
/** the address before the domain. it still answers, and its pages send visitors to siteUrl. */
export const oldHost = "site.regiolantus.workers.dev";

/**
 * how the worker names itself to the apis it calls, in the form listenbrainz
 * requires ("app/version ( contact-url )"); requests without one may be blocked.
 */
export const userAgent = `regiolantus-personal-site/1.0 ( ${siteUrl} )`;
/** shown under the title in search results and link previews (discord, slack...). */
export const siteDescription =
  "This is Regi's personal site, where I share what I've been up to recently.";

/** link preview image, 1200x630. source and rebuild steps: scripts/og-image.html. */
export const siteImage = {
  // discord caches preview images by url: bump ?v whenever og.jpg changes
  path: "/assets/images/og.jpg?v=2",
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
