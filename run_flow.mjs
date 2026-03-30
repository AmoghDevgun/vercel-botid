#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as _parser from "@babel/parser";
import _traverse from "@babel/traverse";
import * as t from "@babel/types";
import { extractGZFromFile } from "./extract_gz_ast.mjs";
import {
  getChromeHeaderValues,
  requestTextViaImpersonatedCurl,
  throwIfHttpError,
} from "./curl_impersonate.mjs";

const parse = _parser.parse;
const traverse = _traverse.default || _traverse;

function printUsage() {
  console.error(
    "Usage: node run_flow.mjs <c.js-url-or-path> [z-json-or-z-path]"
  );
  console.error(
    "Example: node run_flow.mjs \"https://.../c.js?i=3&v=3&h=botid-testing-pi.vercel.app\""
  );
}

function isHttpUrl(input) {
  return /^https?:\/\//i.test(input);
}

function loadChallengeScript(input) {
  if (isHttpUrl(input)) {
    const referer = new URL(input).origin + "/";
    const chrome = getChromeHeaderValues(process.env.CURL_IMPERSONATE_PROFILE);
    const response = requestTextViaImpersonatedCurl({
      url: input,
      headers: {
        "sec-ch-ua": chrome.secChUa,
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "upgrade-insecure-requests": "1",
        "User-Agent": chrome.userAgent,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: referer,
        "sec-fetch-site": "none",
        "sec-fetch-mode": "navigate",
        "sec-fetch-user": "?1",
        "sec-fetch-dest": "document",
        "Accept-Encoding": "gzip, deflate, br, zstd",
        priority: "u=0, i",
      },
      retryCount: 6,
    });
    throwIfHttpError(response, "Challenge script request", 180);
    if (!response.body.trim()) {
      throw new Error("Downloaded challenge script is empty");
    }
    return response.body;
  }

  const localPath = resolve(process.cwd(), input);
  const localSource = readFileSync(localPath, "utf8");
  if (!localSource.trim()) {
    throw new Error(`Local challenge script is empty: ${localPath}`);
  }
  return localSource;
}

async function runAnalyze(analyzePath) {
  await import(pathToFileURL(analyzePath).href);
}

function literalValue(node) {
  if (t.isNumericLiteral(node)) return node.value;
  if (t.isStringLiteral(node)) return node.value;
  if (t.isBooleanLiteral(node)) return node.value;
  if (t.isNullLiteral(node)) return null;
  if (
    t.isUnaryExpression(node) &&
    node.operator === "-" &&
    t.isNumericLiteral(node.argument)
  ) {
    return -node.argument.value;
  }
  return undefined;
}

function extractTailPayloadArgs(source) {
  const ast = parse(source, {
    sourceType: "unambiguous",
    plugins: ["dynamicImport"],
  });

  let found = null;
  traverse(ast, {
    CallExpression(path) {
      const args = path.node.arguments;
      if (args.length !== 5) return;

      const b = literalValue(args[0]);
      const d = literalValue(args[1]);
      const v = literalValue(args[2]);
      const e = literalValue(args[3]);
      const vr = literalValue(args[4]);

      if (typeof v !== "number") return;
      if (typeof e !== "string" || !e.startsWith("eyJ")) return;
      if (typeof vr !== "string") return;

      found = { b, v, e, d, vr };
    },
  });

  if (!found) {
    throw new Error("Could not find final X(...) invocation with eyJ payload");
  }

  return found;
}

function buildAutoZ(sValue, repoDir) {
  const webglFingerprint = pickRandomGpuFingerprint(repoDir);

  return {
    p: false,
    S: sValue,
    w: webglFingerprint,
    s: false,
    h: false,
    b: false,
    d: false,
  };
}

function pickRandomGpuFingerprint(repoDir) {
  const gpuFingerprints = loadGpuFingerprints(repoDir);
  if (gpuFingerprints.length === 0) {
    return null;
  }

  return gpuFingerprints[Math.floor(Math.random() * gpuFingerprints.length)];
}

function loadGpuFingerprints(repoDir) {
  const candidatePaths = [
    resolve(repoDir, "webgl.json"),
    resolve(repoDir, "vercel-botid", "webgl.json"),
  ];

  for (const candidatePath of candidatePaths) {
    try {
      const list = JSON.parse(readFileSync(candidatePath, "utf8"));
      if (!Array.isArray(list) || list.length === 0) {
        continue;
      }

      const fingerprints = list
        .map(normalizeGpuFingerprint)
        .filter(Boolean);

      if (fingerprints.length > 0) {
        return fingerprints;
      }
    } catch {}
  }

  return [];
}

function normalizeGpuFingerprint(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }

  if (typeof entry.v === "string" && typeof entry.r === "string") {
    return {
      v: entry.v,
      r: entry.r,
    };
  }

  const renderer =
    typeof entry.webgl_unmasked_renderer === "string"
      ? entry.webgl_unmasked_renderer
      : null;
  const vendor = Array.isArray(entry.webgl)
    ? entry.webgl.find(
        (item) =>
          item &&
          typeof item.webgl_unmasked_vendor === "string"
      )?.webgl_unmasked_vendor
    : null;

  if (typeof vendor === "string" && typeof renderer === "string") {
    return {
      v: vendor,
      r: renderer,
    };
  }

  return null;
}

async function encryptLikeD(password, payload) {
  const enc = new TextEncoder();
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await webcrypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits", "deriveKey"]
  );

  const key = await webcrypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    {
      name: "AES-GCM",
      length: 256,
    },
    false,
    ["encrypt"]
  );

  const cipherBuffer = await webcrypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    enc.encode(JSON.stringify(payload))
  );

  const cipherBytes = new Uint8Array(cipherBuffer);
  const combined = new Uint8Array(salt.length + iv.length + cipherBytes.length);
  combined.set(salt, 0);
  combined.set(iv, salt.length);
  combined.set(cipherBytes, salt.length + iv.length);
  return Buffer.from(combined).toString("base64");
}

async function main() {
  const sourceArg = process.argv[2];
  const zArg = process.argv[3];

  if (!sourceArg) {
    printUsage();
    process.exit(1);
  }

  const repoDir = dirname(fileURLToPath(import.meta.url));
  const cPath = resolve(repoDir, "c.js");
  const outputPath = resolve(repoDir, "output.js");
  const analyzePath = resolve(repoDir, "analyze.js");

  const challengeScript = await loadChallengeScript(sourceArg);
  writeFileSync(cPath, challengeScript, "utf8");

  await runAnalyze(analyzePath);

  const extracted = extractGZFromFile(outputPath, zArg);
  const Z = extracted.Z || buildAutoZ(extracted.S, repoDir);
  const encrypted = await encryptLikeD(extracted.G, Z);
  const outputSource = readFileSync(outputPath, "utf8");
  const tail = extractTailPayloadArgs(outputSource);

  const finalPayload = {
    b: tail.b,
    v: tail.v,
    e: tail.e,
    s: encrypted,
    d: tail.d,
    vr: tail.vr,
  };

  if (process.env.FLOW_INCLUDE_META === "1") {
    finalPayload._meta = {
      G: extracted.G,
      k: extracted.k,
      a: extracted.a,
      S: extracted.S,
      Z,
    };
  }

  console.log(JSON.stringify(finalPayload, null, 2));
}

main().catch((error) => {
  const detail = error?.cause?.message ? ` (${error.cause.message})` : "";
  const message = error?.message || String(error);
  console.error(message + detail);
  process.exit(1);
});
