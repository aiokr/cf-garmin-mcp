import type {
  ProviderStatus,
  SecondaryStatus,
} from "../../../../../packages/shared/src";
import type { Env } from "../../env";

// Fixed hosts only. Never accept a client-supplied Garmin upstream URL.
export const GARMIN_HOSTS = {
  CN: {
    sso: "https://sso.garmin.cn",
    di: "https://diauth.garmin.cn",
    connect: "https://connectapi.garmin.cn",
  },
  GLOBAL: {
    sso: "https://sso.garmin.com",
    di: "https://diauth.garmin.com",
    connect: "https://connectapi.garmin.com",
  },
} as const;

export async function uploadSettings(env: Env, userId: string) {
  const saved = await env.DB.prepare(
    "SELECT activities, health FROM secondary_upload_settings WHERE user_id=?",
  )
    .bind(userId)
    .first<{ activities: number | null; health: number | null }>();
  return {
    activities: saved?.activities !== 0,
    health:
      saved?.health == null
        ? env.GARMIN_SYNC_WELLNESS === "true"
        : Boolean(saved.health),
  };
}

export async function secondaryStatus(
  env: Env,
  userId: string,
): Promise<SecondaryStatus> {
  const region = env.GARMIN_SECONDARY_REGION;
  const email = env.GARMIN_SECONDARY_EMAIL?.trim();
  const domain = email?.match(/^[^@\s]+@([^@\s]+)$/)?.[1];
  return {
    region: region === "CN" || region === "GLOBAL" ? region : null,
    maskedEmail: email ? (domain ? email[0] + "***@" + domain : "***") : null,
    uploads: await uploadSettings(env, userId),
    secretConfigured: Boolean(env.GARMIN_SECONDARY_PASSWORD),
  };
}

export function providerStatus(env: Env): ProviderStatus {
  const mode =
    env.GARMIN_AUTH_MODE === "personal_api" ||
    env.GARMIN_AUTH_MODE === "credentials"
      ? env.GARMIN_AUTH_MODE
      : null;
  const region =
    env.GARMIN_REGION === "CN" || env.GARMIN_REGION === "GLOBAL"
      ? env.GARMIN_REGION
      : null;
  let code: string | null = null;
  if (!mode || !region) code = "INVALID_PROVIDER_CONFIGURATION";
  else if (mode === "personal_api") {
    if (env.GARMIN_EMAIL || env.GARMIN_PASSWORD)
      code = "CONFLICTING_PROVIDER_CREDENTIALS";
    else if (!env.GARMIN_PERSONAL_API_KEY)
      code = "MISSING_PROVIDER_CREDENTIALS";
  } else {
    if (env.GARMIN_PERSONAL_API_KEY) code = "CONFLICTING_PROVIDER_CREDENTIALS";
    else if (!env.GARMIN_EMAIL || !env.GARMIN_PASSWORD)
      code = "MISSING_PROVIDER_CREDENTIALS";
  }
  return {
    mode,
    region,
    configured: !code,
    status: code ? "configuration_error" : "not_connected",
    code,
  };
}
