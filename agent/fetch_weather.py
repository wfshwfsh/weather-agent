"""Fetch a weather snapshot and persist it to Supabase (no local daemon)."""
import argparse
import json
import logging
import math
import os
from pathlib import Path
from datetime import datetime, timezone
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
FIELDS = {
    "temperature_2m": "temperature_c",
    "relative_humidity_2m": "humidity_pct",
    "apparent_temperature": "feels_like_c",
    "precipitation": "precipitation_mm",
    "wind_speed_10m": "wind_kmh",
    "weather_code": "weather_code",
}
LOG = logging.getLogger("weather-agent")


def request_json(url, *, method="GET", headers=None, payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = Request(url, data=data, method=method, headers=headers or {})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=25) as response:
                body = response.read()
                return json.loads(body) if body else None
        except HTTPError as exc:
            if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == 2:
                raise RuntimeError(f"{method} {urlsplit(url).hostname}: HTTP {exc.code}") from None
        except (URLError, TimeoutError):
            if attempt == 2:
                raise RuntimeError(f"{method} {urlsplit(url).hostname}: network failure") from None
        LOG.warning("Request failed; retry %d/2", attempt + 1)
        time.sleep(2 ** attempt)
    raise RuntimeError("Request failed")


def load_config():
    return json.loads((ROOT / "config.json").read_text(encoding="utf-8"))


def fetch_weather(config):
    query = urlencode({
        "latitude": config["latitude"],
        "longitude": config["longitude"],
        "current": ",".join(FIELDS),
        "timezone": "GMT",
        "temperature_unit": "celsius",
        "wind_speed_unit": "kmh",
        "precipitation_unit": "mm",
    })
    data = request_json("https://api.open-meteo.com/v1/forecast?" + query)
    current = data["current"]
    observed = datetime.fromisoformat(current["time"])
    if observed.tzinfo is None:
        observed = observed.replace(tzinfo=timezone.utc)
    row = {
        "location_id": config["location_id"],
        "location_name": config["location_name"],
        "latitude": config["latitude"],
        "longitude": config["longitude"],
        "observed_at": observed.astimezone(timezone.utc).isoformat(),
        "source_interval_seconds": current.get("interval"),
        "source": "open-meteo",
    }
    for api_key, db_key in FIELDS.items():
        value = current.get(api_key)
        if value is not None and (not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value)):
            raise ValueError(f"Invalid weather field: {api_key}")
        row[db_key] = value
    if row["temperature_c"] is None:
        raise ValueError("Missing temperature; refusing incomplete snapshot")
    return row


def upsert_weather(row, url, key):
    if not url.startswith("https://") or not urlsplit(url).hostname or not key:
        raise ValueError("Valid SUPABASE_URL and SUPABASE_SECRET_KEY are required")
    headers = {
        "apikey": key,
        "Content-Type": "application/json",
        "Prefer": "resolution=ignore-duplicates,return=minimal",
    }
    # Legacy service_role JWTs require Authorization; new secret keys use apikey.
    if key.startswith("eyJ"):
        headers["Authorization"] = "Bearer " + key
    request_json(
        url.rstrip("/") + "/rest/v1/weather_observations?on_conflict=location_id,observed_at,source",
        method="POST", headers=headers, payload=[row],
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Fetch real weather without writing to DB")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        if not args.dry_run:
            url = os.environ["SUPABASE_URL"]
            key = os.environ["SUPABASE_SECRET_KEY"]
        row = fetch_weather(load_config())
        if args.dry_run:
            print(json.dumps(row, ensure_ascii=False, indent=2))
        else:
            upsert_weather(row, url, key)
            LOG.info("Database accepted snapshot (or duplicate): %s %s", row["location_id"], row["observed_at"])
        return 0
    except Exception as exc:
        LOG.error("%s: %s", type(exc).__name__, str(exc))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
