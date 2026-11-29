import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const localConfigName = "wrangler.local.jsonc";

// Both files live at the project root so Wrangler resolves asset, entrypoint and
// migration paths identically. Never write instance values back to the template.
export function ensureDeploymentConfig(root = projectRoot) {
  const path = resolve(root, localConfigName);
  if (!existsSync(path)) {
    try {
      writeFileSync(path, readFileSync(resolve(root, "wrangler.jsonc")), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  return path;
}

export function configPathForTarget(target, root = projectRoot) {
  if (target === "--local") return resolve(root, "wrangler.jsonc");
  if (target !== "--remote")
    throw new Error("Specify --local or --remote explicitly");
  const path = resolve(root, localConfigName);
  if (!existsSync(path))
    throw new Error(
      "Missing wrangler.local.jsonc. Run `pnpm deploy:config` to create your instance configuration, then `pnpm deploy:prepare` before remote operations.",
    );
  return path;
}

if (import.meta.main) {
  ensureDeploymentConfig();
  console.log(
    "Instance configuration ready: wrangler.local.jsonc (ignored by Git). Existing settings preserved.",
  );
}
