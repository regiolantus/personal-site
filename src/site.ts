export const siteTitle = "regiolantus";
export const siteDescription = "Personal site";
/** where the site is served in production. */
export const siteUrl = "https://site.regiolantus.workers.dev";

/**
 * how the worker names itself to the apis it calls, in the form listenbrainz
 * requires ("app/version ( contact-url )"); requests without one may be blocked.
 */
export const userAgent = `regiolantus-personal-site/1.0 ( ${siteUrl} )`;

/** cloudflare's always-pass turnstile test key, for local dev (npm run dev). */
// pairs with test secret 1x0000000000000000000000000000000AA in .dev.vars.
// see https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";

/** production turnstile site key (public). */
const TURNSTILE_SITE_KEY = "0x4AAAAAAGr0UBkodggBun_b";

export const turnstileSiteKey = import.meta.env.DEV ? TURNSTILE_TEST_SITE_KEY : TURNSTILE_SITE_KEY;
