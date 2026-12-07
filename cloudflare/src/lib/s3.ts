import { AwsClient } from "aws4fetch";
import type { AppSettings } from "../types";

/**
 * Minimal S3 sync channel for artifacts (AWS S3 and S3-compatible providers such as R2/B2/OSS).
 * Uses path-style URLs except on amazonaws.com endpoints, where virtual-host style is required
 * for newer buckets.
 */
export function hasS3Credentials(settings: AppSettings) {
  return Boolean(
    String(settings?.s3Endpoint || "").trim()
    && String(settings?.s3Bucket || "").trim()
    && String(settings?.s3AccessKeyId || "").trim()
    && String(settings?.s3SecretAccessKey || "").trim(),
  );
}

function s3Config(settings: AppSettings) {
  const endpoint = String(settings?.s3Endpoint || "").trim().replace(/\/+$/, "");
  const bucket = String(settings?.s3Bucket || "").trim();
  const accessKeyId = String(settings?.s3AccessKeyId || "").trim();
  const secretAccessKey = String(settings?.s3SecretAccessKey || "").trim();
  const region = String(settings?.s3Region || "").trim() || "us-east-1";
  return { endpoint, bucket, accessKeyId, secretAccessKey, region };
}

function s3Client({ accessKeyId, secretAccessKey, region }: ReturnType<typeof s3Config>) {
  return new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
}

export function buildS3ObjectUrl(settings: AppSettings, key: string) {
  const { endpoint, bucket } = s3Config(settings);
  const url = new URL(endpoint);
  if (url.hostname.endsWith("amazonaws.com")) {
    url.hostname = `${bucket}.${url.hostname}`;
    url.pathname = `/${key}`;
  } else {
    url.pathname = `/${bucket}/${key}`;
  }
  return url.toString();
}

/** Uploads the artifact body as one object. The object URL is returned on success. */
export async function uploadToS3(settings: AppSettings, key: string, content: string, contentType: string) {
  const config = s3Config(settings);
  const client = s3Client(config);
  const url = buildS3ObjectUrl(settings, key);
  const response = await client.fetch(url, {
    method: "PUT",
    body: content,
    headers: { "content-type": contentType },
  });
  if (!response.ok) {
    throw new Error(`S3 upload HTTP ${response.status}: ${await describeS3Error(response)}`);
  }
  return url;
}

export async function deleteS3Object(settings: AppSettings, key: string) {
  const config = s3Config(settings);
  const client = s3Client(config);
  const response = await client.fetch(buildS3ObjectUrl(settings, key), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`S3 delete HTTP ${response.status}: ${await describeS3Error(response)}`);
  }
}

async function describeS3Error(response: Response) {
  try {
    const text = await response.text();
    const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1] || text.match(/"Code"\s*:\s*"([^"]+)"/)?.[1];
    const message = text.match(/<Message>([^<]+)<\/Message>/)?.[1] || text.match(/"Message"\s*:\s*"([^"]+)"/)?.[1];
    if (code || message) return [code, message].filter(Boolean).join(": ");
  } catch {
    // fall through to the status line
  }
  return response.statusText || "request failed";
}
