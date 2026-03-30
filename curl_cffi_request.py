#!/usr/bin/env python3

import json
import sys
import time

from curl_cffi import requests


def main() -> None:
    payload = json.load(sys.stdin)
    url = payload["url"]
    method = str(payload.get("method", "GET")).upper()
    headers = payload.get("headers") or {}
    body = payload.get("body")
    impersonate = payload.get("impersonate") or "chrome142"
    retry_count = int(payload.get("retry_count", 0) or 0)
    retry_delay_sec = float(payload.get("retry_delay_sec", 1) or 1)
    timeout_sec = float(payload.get("timeout_sec", 90) or 90)
    allow_redirects = bool(payload.get("location", True))

    last_error = None
    for attempt in range(retry_count + 1):
        try:
            response = requests.request(
                method,
                url,
                headers=headers,
                data=body,
                impersonate=impersonate,
                timeout=timeout_sec,
                allow_redirects=allow_redirects,
                default_headers=False,
            )
            print(
                json.dumps(
                    {
                        "statusCode": response.status_code,
                        "body": response.text,
                        "url": str(response.url),
                    }
                )
            )
            return
        except Exception as error:  # noqa: BLE001
            last_error = error
            if attempt >= retry_count:
                break
            time.sleep(retry_delay_sec)

    raise RuntimeError(str(last_error) if last_error else "curl_cffi request failed")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(str(error), file=sys.stderr)
        sys.exit(1)
