import { unzipSync } from "fflate";
import type { Env } from "../../env";
import {
  credentialFingerprint,
  open,
  seal,
  sha256,
  type EncryptionContext,
} from "../../lib/crypto";
import { ServiceError } from "../../lib/errors";
import { extractActivityFile } from "../../services/activity-file";
import { login, refresh, NATIVE_HEADERS, type Tokens } from "./auth";
import { identity } from "./client";
import { GARMIN_HOSTS } from "./config";
import { upstream, jsonBody } from "./http";

export function secondaryEnabled(env: Env) {
  return (
    env.GARMIN_AUTH_MODE === "credentials" &&
    !!(
      env.GARMIN_SECONDARY_REGION ||
      env.GARMIN_SECONDARY_EMAIL ||
      env.GARMIN_SECONDARY_PASSWORD
    )
  );
}

type Session = { tokens: Tokens; profileId: string };
type Cached = { fingerprint: string; encrypted: string };

export async function secondarySession(
  env: Env,
  storage: DurableObjectStorage,
  context: EncryptionContext,
  primaryId: string,
  verify = false,
): Promise<{ region: "CN" | "GLOBAL"; session: Session }> {
  const region = env.GARMIN_SECONDARY_REGION;
  if (
    !secondaryEnabled(env) ||
    (region !== "GLOBAL" && region !== "CN") ||
    !env.GARMIN_SECONDARY_EMAIL ||
    !env.GARMIN_SECONDARY_PASSWORD
  )
    throw new ServiceError("SECONDARY_CONFIGURATION_INVALID", 409);
  const target: Env = {
    ...env,
    GARMIN_REGION: region,
    GARMIN_AUTH_MODE: "credentials",
    GARMIN_EMAIL: env.GARMIN_SECONDARY_EMAIL,
    GARMIN_PASSWORD: env.GARMIN_SECONDARY_PASSWORD,
    GARMIN_PERSONAL_API_KEY: undefined,
  };
  const fingerprint = await credentialFingerprint(target);
  const scope = { ...context, region, purpose: "secondary:" + fingerprint };
  const cached = await storage.get<Cached>("secondary");
  let session: Session | undefined;
  if (!verify && cached?.fingerprint === fingerprint) {
    session = await open<Session>(target, scope, cached.encrypted).catch(
      () => undefined,
    );
  }
  if (!session || session.tokens.expiresAt < Date.now() + 60000) {
    const result = session
      ? await refresh(target, session.tokens)
      : await login(target);
    if (result.status !== "ok")
      throw new ServiceError("SECONDARY_MFA_REQUIRED", 409);
    const profile = await identity(target, result.tokens);
    if (session && session.profileId !== profile.id)
      throw new ServiceError("SECONDARY_ACCOUNT_CHANGED", 409);
    if (region === context.region && profile.id === primaryId)
      throw new ServiceError("SECONDARY_SAME_ACCOUNT", 409);
    session = { tokens: result.tokens, profileId: profile.id };
    await storage.put("secondary", {
      fingerprint,
      encrypted: await seal(target, scope, session),
    });
  }
  if (region === context.region && session.profileId === primaryId)
    throw new ServiceError("SECONDARY_SAME_ACCOUNT", 409);
  return { region, session };
}

export type UploadCounts = { uploaded: number; skipped: number };

export async function mirrorActivity(
  env: Env,
  storage: DurableObjectStorage,
  context: EncryptionContext,
  primaryId: string,
  id: string,
  download: () => Promise<Uint8Array<ArrayBuffer>>,
  counts: UploadCounts,
) {
  const { region, session } = await secondarySession(
    env,
    storage,
    context,
    primaryId,
  );
  const receipt =
    "uploaded:" +
    (await sha256(
      JSON.stringify([
        region,
        session.profileId,
        context.region,
        primaryId,
        id,
      ]),
    ));
  if (await storage.get(receipt)) {
    counts.skipped++;
    return;
  }
  const { bytes, format } = extractActivityFile(
    await download(),
    Number(env.MAX_FIT_BYTES) || 16777216,
  );
  if (
    format === "fit" &&
    new TextDecoder().decode(bytes.subarray(8, 12)) !== ".FIT"
  )
    throw new ServiceError("SECONDARY_INVALID_FILE", 422);
  if (
    format === "gpx" &&
    !/<gpx[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)))
  )
    throw new ServiceError("SECONDARY_INVALID_FILE", 422);
  counts[await uploadFile(storage, region, session, bytes, format, false)]++;
  await storage.put(receipt, true);
}

async function uploadFile(
  storage: DurableObjectStorage,
  region: "CN" | "GLOBAL",
  session: Session,
  bytes: Uint8Array<ArrayBuffer>,
  format: "fit" | "gpx",
  wellness: boolean,
): Promise<keyof UploadCounts> {
  const body = new FormData();
  body.append(
    wellness ? "userfile" : "file",
    new Blob([bytes], { type: "application/octet-stream" }),
    (wellness ? "wellness." : "activity.") + format,
  );
  const response = await upstream(
    GARMIN_HOSTS[region].connect + "/upload-service/upload/." + format,
    {
      method: "POST",
      body,
      headers: {
        ...NATIVE_HEADERS,
        Authorization: "Bearer " + session.tokens.accessToken,
        NK: "NT",
      },
    },
    0,
    async (response) => {
      await response.body?.cancel();
      await storage.delete("secondary");
      return new ServiceError("SECONDARY_UNAUTHORIZED", 401);
    },
    wellness ? [409, 419] : [409],
  );
  if (response.status === 419) {
    await response.body?.cancel();
    throw new ServiceError("SECONDARY_DEVICE_INACTIVE", 419);
  }
  if (response.status === 409 || (wellness && response.status === 204)) {
    await response.body?.cancel();
    return response.status === 409 ? "skipped" : "uploaded";
  }
  const data = await jsonBody<{
    detailedImportResult?: { successes?: unknown[]; failures?: unknown[] };
  }>(response);
  if (
    data?.detailedImportResult?.failures?.length ||
    (!wellness && !data?.detailedImportResult?.successes?.length)
  )
    throw new ServiceError("SECONDARY_IMPORT_FAILED", 502);
  return "uploaded";
}

export async function mirrorWellness(
  env: Env,
  storage: DurableObjectStorage,
  context: EncryptionContext,
  primaryId: string,
  download: () => Promise<Uint8Array<ArrayBuffer>>,
  counts: UploadCounts,
) {
  if (!secondaryEnabled(env))
    throw new ServiceError("SECONDARY_WELLNESS_DISABLED", 409);
  const archive = await download();
  if (!archive.length) return;
  const limit = Math.min(Number(env.MAX_FIT_BYTES) || 16777216, 33554432);
  let total = 0;
  let count = 0;
  const files = unzipSync(archive, {
    filter(entry) {
      if (!/\.fit$/i.test(entry.name)) return false;
      total += entry.originalSize;
      if (
        ++count > 128 ||
        total > limit ||
        entry.originalSize > 200 * Math.max(entry.size, 1)
      )
        throw new ServiceError("SECONDARY_WELLNESS_TOO_LARGE", 413);
      return true;
    },
  });
  if (!count) return;
  const { region, session } = await secondarySession(
    env,
    storage,
    context,
    primaryId,
  );
  // A day's archive grows as the watch syncs. Deduplicate individual FIT payloads.
  for (const file of Object.values(files)) {
    const bytes = new Uint8Array(file);
    if (new TextDecoder().decode(bytes.subarray(8, 12)) !== ".FIT")
      throw new ServiceError("SECONDARY_INVALID_FILE", 422);
    const receipt =
      "wellness:" +
      (await sha256(
        JSON.stringify([
          region,
          session.profileId,
          context.region,
          primaryId,
          await sha256(bytes),
        ]),
      ));
    if (await storage.get(receipt)) {
      counts.skipped++;
      continue;
    }
    counts[await uploadFile(storage, region, session, bytes, "fit", true)]++;
    await storage.put(receipt, true);
  }
}
