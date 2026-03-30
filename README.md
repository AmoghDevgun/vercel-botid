# Vercel Bot ID Bypass

A Node.js tool for analyzing and bypassing Vercel bot protection/identification challenges.

## Installation

Ensure you have Node.js installed, then install the dependencies:

```bash
npm install
```

## Usage

You can run the main flow using the `run_flow.mjs` script. It takes a challenge script URL or local path as an argument.

```bash
node run_flow.mjs <c.js-url-or-path>
```

**Example:**

```bash
CURL_IMPERSONATE_PROFILE=chrome142 node run_flow.mjs "https://botid-testing-pi.vercel.app/149e9513-01fa-4fb0-aad4-566afd725d1b/2d206a39-8ed7-437e-a3be-862e0f06eea3/a-4-a/c.js?i=1&v=3&h=botid-testing-pi.vercel.app" | node post_contact_test.mjs "https://botid-testing-pi.vercel.app/api/contact/test"
```

**Output:**

```text
Deobfuscation complete -> output.js
[post_contact_test] BOTID_BYPASS_SECRET is not set; request may be blocked by BotID.
{"isHuman":true,"isBot":false,"isVerifiedBot":false,"bypassed":false}
```

## Features

- **Challenge Analysis**: Parse and analyze the `c.js` challenge using Babel AST tools.
- **Impersonated Requests**: Fetches scripts using `node-curl-impersonate` to bypass basic TLS/HTTP fingerprinting.
- **Payload Generation**: Extracts WebGL fingerprints and generates the correct payload to pass the challenge.

## License

ISC
