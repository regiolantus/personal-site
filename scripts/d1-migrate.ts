// applies migrations/*.sql to the D1 db bound as DB in cloudflare.config.ts
// `cf d1 migrations apply` needs a db id, so read it from config: extra args pass through, e.g. --local
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import config from "../cloudflare.config.ts";

const db = config.worker.env.DB;
if (!db.id) {
  console.error("cloudflare.config.ts has no D1 binding named DB with an id.");
  process.exit(1);
}

// run local cf CLI with this node binary 
const cfPackageJson = createRequire(import.meta.url).resolve("cf/package.json");
const cf = path.join(path.dirname(cfPackageJson), "bin", "cf");
execFileSync(process.execPath, [cf, "d1", "migrations", "apply", db.id, ...process.argv.slice(2)], {
  stdio: "inherit",
});
