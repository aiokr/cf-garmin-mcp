import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const accountPattern = /^[a-f0-9]{32}$/i;

// Use Wrangler's public CLI so OAuth refresh and OS keychain handling stay with
// Wrangler. Capture JSON in memory; never forward tokens or child-process errors.
export async function readWranglerJson(args, env, exec = execFileAsync) {
  try {
    const { stdout } = await exec(
      process.execPath,
      [
        fileURLToPath(
          new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
        ),
        ...args,
      ],
      {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: {
          ...env,
          WRANGLER_SEND_METRICS: "false",
          WRANGLER_WRITE_LOGS: "false",
          WRANGLER_LOG: "error",
          WRANGLER_LOG_SANITIZE: "true",
        },
        timeout: 45_000,
        maxBuffer: 1024 * 1024,
      },
    );
    return JSON.parse(stdout);
  } catch {
    throw new Error(
      "Could not read Wrangler authentication. Run `pnpm exec wrangler whoami` to check your login/network, or `pnpm exec wrangler login` to sign in again.",
    );
  }
}

export async function resolveDeployAuth({
  config,
  env = process.env,
  runWrangler = (args) => readWranglerJson(args, env),
}) {
  let accountId = env.CLOUDFLARE_ACCOUNT_ID || config.account_id;
  let apiToken = env.CLOUDFLARE_API_TOKEN;
  if (accountId && !accountPattern.test(accountId))
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID / account_id must be a 32-character account ID.",
    );
  if (config.account_id && accountId !== config.account_id)
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID does not match the configured account_id.",
    );

  // A build must use its own explicitly configured identity, never machine-local
  // OAuth credentials. Local CLI deploys may reuse `wrangler login` instead.
  const ci = [env.CI, env.WORKERS_CI, env.WRANGLER_CI_OVERRIDE_NAME].some(
    (value) => value && value !== "false" && value !== "0",
  );
  if (ci && (!accountId || !apiToken))
    throw new Error(
      "CI deployment requires CLOUDFLARE_ACCOUNT_ID (or account_id in wrangler.local.jsonc) and CLOUDFLARE_API_TOKEN with D1 Write, Workers R2 Storage Write and Workers Scripts Write permissions.",
    );

  if (!accountId) {
    const identity = await runWrangler(["whoami", "--json"]);
    if (
      identity?.loggedIn !== true ||
      !Array.isArray(identity.accounts) ||
      !identity.accounts.every((account) =>
        accountPattern.test(account?.id || ""),
      )
    )
      throw new Error(
        "Wrangler did not return an authenticated account. Run `pnpm exec wrangler login`, then retry.",
      );
    const accounts = [
      ...new Set(identity.accounts.map((account) => account.id)),
    ];
    if (accounts.length !== 1)
      throw new Error(
        "Wrangler has zero or multiple available accounts. Run `pnpm exec wrangler whoami` and set CLOUDFLARE_ACCOUNT_ID or account_id in wrangler.local.jsonc to the intended account before deploying.",
      );
    accountId = accounts[0];
  }
  if (!apiToken) {
    const credentials = await runWrangler(["auth", "token", "--json"]);
    if (
      !["oauth", "api_token"].includes(credentials?.type) ||
      typeof credentials.token !== "string" ||
      !credentials.token.trim()
    )
      throw new Error(
        "Wrangler did not return a supported OAuth/API token. Use `pnpm exec wrangler login` or set CLOUDFLARE_API_TOKEN; global API key authentication is not supported by this deployment script.",
      );
    apiToken = credentials.token;
  }
  return { accountId, apiToken };
}
