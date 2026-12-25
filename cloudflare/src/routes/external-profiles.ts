import { Hono } from "hono";
import { failed, success } from "../lib/http";
import { ExternalProfileError } from "../lib/external-profile-errors";
import {
  DEFAULT_KIND_PATHS,
  deleteExternalProfile,
  getExternalProfile,
  listExternalProfiles,
  maskProfile,
  syncSourcesFromProfile,
  testExternalProfile,
  upsertExternalProfile,
  type ExternalProfileInput,
} from "../lib/external-profiles";

export const externalProfileRoutes = new Hono<{ Bindings: SubStoreEnv }>();

type JsonMap = Record<string, unknown>;

externalProfileRoutes.get("/external-profiles", async (c) => {
  const profiles = await listExternalProfiles(c.env);
  return success(c, { profiles: profiles.map(maskProfile), defaults: DEFAULT_KIND_PATHS });
});

externalProfileRoutes.post("/external-profiles", async (c) => {
  const input = await c.req.json<JsonMap>().catch(() => ({}));
  try {
    const profile = await upsertExternalProfile(c.env, input as ExternalProfileInput);
    return success(c, maskProfile(profile));
  } catch (error) {
    return errorResponse(c, error);
  }
});

externalProfileRoutes.post("/external-profiles/:id/test", async (c) => {
  const profile = await requireProfile(c, c.req.param("id"));
  if (!profile) return failed(c, "Profile not found", 404);
  try {
    // Optional password override lets users verify credentials before saving a new profile.
    const body = await c.req.json<JsonMap>().catch(() => ({}));
    const candidate = withPasswordOverride(profile, body);
    return success(c, await testExternalProfile(candidate));
  } catch (error) {
    return errorResponse(c, error);
  }
});

externalProfileRoutes.post("/external-profiles/:id/load", async (c) => {
  const profile = await requireProfile(c, c.req.param("id"));
  if (!profile) return failed(c, "Profile not found", 404);
  try {
    const outcome = await syncSourcesFromProfile(c.env, profile);
    return success(c, outcome);
  } catch (error) {
    return errorResponse(c, error);
  }
});

externalProfileRoutes.patch("/external-profiles/:id", async (c) => {
  const input = await c.req.json<JsonMap>().catch(() => ({}));
  try {
    const profile = await upsertExternalProfile(c.env, { ...(input as ExternalProfileInput), id: c.req.param("id") });
    return success(c, maskProfile(profile));
  } catch (error) {
    return errorResponse(c, error);
  }
});

externalProfileRoutes.delete("/external-profiles/:id", async (c) => {
  const deleted = await deleteExternalProfile(c.env, c.req.param("id"));
  return deleted ? success(c, { deleted: true }) : failed(c, "Profile not found", 404);
});

async function requireProfile(c: { env: SubStoreEnv }, id: string) {
  return getExternalProfile(c.env, id);
}

function withPasswordOverride(profile: NonNullable<Awaited<ReturnType<typeof getExternalProfile>>>, body: JsonMap) {
  const password = String(body.password ?? "").trim();
  return password ? { ...profile, password } : profile;
}

function errorResponse(c: { json: (body: unknown, status?: 400) => Response }, error: unknown) {
  if (error instanceof ExternalProfileError) {
    return failed(c, error.message, error.status as 400);
  }
  throw error;
}
