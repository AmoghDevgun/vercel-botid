import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_CHROME_PROFILE = "chrome142";
const SUPPORTED_CHROME_PROFILES = new Set([
  "chrome99",
  "chrome100",
  "chrome101",
  "chrome104",
  "chrome107",
  "chrome110",
  "chrome116",
  "chrome119",
  "chrome120",
  "chrome123",
  "chrome124",
  "chrome131",
  "chrome133a",
  "chrome136",
  "chrome142",
]);

const repoDir = dirname(fileURLToPath(import.meta.url));
const pythonHelperPath = resolve(repoDir, "curl_cffi_request.py");

export function normalizeChromeProfile(rawProfile) {
  const raw = (rawProfile || "").trim().toLowerCase();
  if (!raw || raw === "chrome") {
    return DEFAULT_CHROME_PROFILE;
  }

  const match = raw.match(/^chrome-?([0-9]+[a-z]?)$/) || raw.match(/^([0-9]+[a-z]?)$/);
  if (!match) {
    throw new Error(
      `Only Chrome curl_cffi profiles are supported. Got: ${rawProfile}`
    );
  }

  const profile = `chrome${match[1]}`;
  if (!SUPPORTED_CHROME_PROFILES.has(profile)) {
    throw new Error(
      `Unsupported Chrome curl_cffi profile: ${profile}. Supported profiles: ${Array.from(
        SUPPORTED_CHROME_PROFILES
      ).join(", ")}`
    );
  }

  return profile;
}

export function getChromeHeaderValues(rawProfile) {
  const profile = normalizeChromeProfile(rawProfile);
  const majorVersion = profile.slice("chrome".length);
  const fullVersion = `${majorVersion.replace(/[a-z]+$/i, "")}.0.0.0`;

  return {
    profile,
    majorVersion,
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${fullVersion} Safari/537.36`,
    secChUa: `"Chromium";v="${majorVersion}", "Google Chrome";v="${majorVersion}", "Not-A.Brand";v="99"`,
  };
}

export function requestTextViaImpersonatedCurl({
  url,
  method = "GET",
  headers = {},
  body,
  rawProfile = process.env.CURL_IMPERSONATE_PROFILE,
  retryCount = 0,
  retryDelaySec = 1,
  retryMaxTimeSec = 90,
  location = true,
  maxBuffer = 20 * 1024 * 1024,
}) {
  const chrome = getChromeHeaderValues(rawProfile);
  const input = JSON.stringify({
    url,
    method,
    headers,
    body,
    impersonate: chrome.profile,
    retry_count: retryCount,
    retry_delay_sec: retryDelaySec,
    timeout_sec: retryMaxTimeSec,
    location,
  });

  let output;
  try {
    output = execFileSync("python3", [pythonHelperPath], {
      input,
      encoding: "utf8",
      maxBuffer,
    });
  } catch (error) {
    const status =
      typeof error?.status === "number" ? ` (exit ${error.status})` : "";
    const stderr = error?.stderr ? String(error.stderr).trim() : "";
    const detail = stderr || error?.message || String(error);
    throw new Error(`python curl_cffi request failed${status}: ${detail}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch (error) {
    throw new Error(
      `python curl_cffi helper returned invalid JSON: ${String(error?.message || error)}`
    );
  }

  const statusCode = Number(parsed?.statusCode ?? 0);
  if (!Number.isFinite(statusCode) || statusCode <= 0) {
    throw new Error("python curl_cffi helper returned an invalid HTTP status");
  }

  return {
    body: String(parsed?.body ?? ""),
    statusCode,
    profile: chrome.profile,
    url: parsed?.url ? String(parsed.url) : url,
  };
}

export function throwIfHttpError(result, context, maxSnippetLength = 300) {
  if (result.statusCode < 400) {
    return;
  }

  const snippet = result.body.trim().slice(0, maxSnippetLength);
  const tail = snippet ? ` — ${snippet}` : "";
  throw new Error(`${context} failed: ${result.statusCode}${tail}`);
}
