// renders the real .astro components with astro's container api (which needs
// astro's own vite setup, hence this separate project) and keeps their markup
// in test/client/fixtures, where the browser-script tests mount it.
import { fileURLToPath } from "node:url";
import { getViteConfig } from "astro/config";

// the cloudflare adapter may warn "Missing required secrets" for secrets absent
// from .dev.vars; rendering needs none of them, so the warning is harmless here.
export default getViteConfig(
  {
    test: {
      name: "components",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      include: ["test/components/**/*.test.ts"],
      environment: "node",
    },
  },
  { logLevel: "error" }
);
