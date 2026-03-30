#!/usr/bin/env node
/**
 * Posts to a Vercel BotID-protected endpoint with a fresh x-is-human token.
 *
 * Usage:
 *   node post_contact_test.mjs <url> [body-json] [x-is-human-json]
 *
 * Examples:
 *   # Pass the token from run_flow.mjs directly:
 *   node post_contact_test.mjs "https://example.vercel.app/api/contact/test" \
 *     '{"firstName":"test"}' \
 *     "$(node run_flow.mjs 'https://example.vercel.app/.well-known/vercel/challenge/c.js?i=3&v=3&h=example.vercel.app')"
 *
 *   # Or pipe via stdin:
 *   node run_flow.mjs "https://..." | node post_contact_test.mjs "https://example.vercel.app/api/contact/test"
 */

import { readFileSync } from "node:fs";
import {
  getChromeHeaderValues,
  requestTextViaImpersonatedCurl,
  throwIfHttpError,
} from "./curl_impersonate.mjs";

function readStdin() {
  try {
    const raw = readFileSync("/dev/stdin", "utf8").trim();
    // Extract the JSON object in case there's extra output (e.g. status lines)
    const match = raw.match(/\{[\s\S]*\}/);
    //console.log(match[0])
    return match ? match[0] : raw;
  } catch {
    return "";
  }
}

function resolveToken(argv4) {
  if (argv4) return argv4.trim();

  const fromStdin = readStdin();
  if (fromStdin) return fromStdin;

  throw new Error(
    "x-is-human token is required.\n" +
      'Pass it as argv[4] or pipe from run_flow.mjs:\n' +
      '  node run_flow.mjs "https://..." | node post_contact_test.mjs "https://..."'
  );
}

async function main() {
  const url =
    process.argv[2] || "https://botid-testing-pi.vercel.app/api/contact/test";
  const rawBody = process.argv[3] || JSON.stringify({ firstName: "" });
  const token = resolveToken(process.argv[4]);
  const bypassSecret = process.env.BOTID_BYPASS_SECRET || "";
  const chrome = getChromeHeaderValues(process.env.CURL_IMPERSONATE_PROFILE);

  // Validate the token is valid JSON
  let parsedToken;
  try {
    parsedToken = JSON.parse(token);
  } catch {
    throw new Error("x-is-human token must be valid JSON");
  }

  const origin = new URL(url).origin;
  const urlPath = new URL(url).pathname;

  const headers = {
    "sec-ch-ua-platform": '"Windows"',
    "x-is-human": JSON.stringify(parsedToken),
    "x-path": urlPath,
    "user-agent": chrome.userAgent,
    "sec-ch-ua": chrome.secChUa,
    "x-method": "POST",
    "sec-ch-ua-mobile": "?0",
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
    "content-type": "application/json",
    origin,
    "sec-fetch-site": "same-origin",
    "sec-fetch-mode": "cors",
    "sec-fetch-dest": "empty",
    referer: origin + "/",
    "accept-encoding": "gzip, deflate, br, zstd",
    priority: "u=1, i",
  };

  if (bypassSecret) {
    headers["x-botid-bypass"] = bypassSecret;
  } else {
    console.error(
      "[post_contact_test] BOTID_BYPASS_SECRET is not set; request may be blocked by BotID."
    );
  }

  const result = requestTextViaImpersonatedCurl({
    url,
    method: "POST",
    headers,
    body: rawBody,
  });
  throwIfHttpError(result, "POST request");
  console.log(result.body);
}

main().catch((error) => {
  console.error(error?.message || String(error));
  process.exit(1);
});
