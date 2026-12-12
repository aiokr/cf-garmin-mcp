import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { wrangler } from "./storage-common.mjs";

const target = process.argv.slice(2);
if (target.length !== 1 || !["--local", "--remote"].includes(target[0])) {
  console.error(
    "Usage: pnpm owner:recover --local|--remote < protected-password.json",
  );
  process.exit(1);
}
const input = JSON.parse(readFileSync(0, "utf8"));
if (
  typeof input.password !== "string" ||
  input.password.length < 8 ||
  input.password.length > 128
)
  throw new Error("Password must contain 8–128 characters.");
const hash = await hashPassword(input.password);
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
mkdirSync(new URL("../.wrangler/", import.meta.url), { recursive: true });
const file = new URL(
  `../.wrangler/recover-${randomUUID()}.sql`,
  import.meta.url,
);
// End sessions before replacing the password. Run while the instance is under
// maintenance; no HTTP recovery endpoint or reusable recovery token is exposed.
writeFileSync(
  file,
  `DELETE FROM session WHERE "userId" = (SELECT owner_user_id FROM instance_state WHERE id=1);\nUPDATE account SET password=${quote(hash)}, "updatedAt"=${Date.now()} WHERE "providerId"='credential' AND "userId"=(SELECT owner_user_id FROM instance_state WHERE id=1);\n`,
  { mode: 0o600, flag: "wx" },
);
try {
  console.log(
    wrangler(["d1", "execute", "DB", "--file", fileURLToPath(file)], {
      target: target[0],
    }),
  );
} finally {
  unlinkSync(file);
}
