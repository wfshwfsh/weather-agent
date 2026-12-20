import unittest
from unittest.mock import patch
from agent.fetch_weather import fetch_weather, upsert_weather, load_config


class WeatherTests(unittest.TestCase):
    @patch("agent.fetch_weather.request_json")
    def test_fetch_maps_units_and_utc(self, mock_request):
        mock_request.return_value = {"current": {
            "time": "2026-12-20T10:00", "interval": 900,
            "temperature_2m": 24.1, "relative_humidity_2m": 72,
            "apparent_temperature": 24.8, "precipitation": 0,
            "wind_speed_10m": 9, "weather_code": 2,
        }}
        row = fetch_weather(load_config())
        self.assertEqual(row["observed_at"], "2026-12-20T10:00:00+00:00")
        self.assertEqual(row["temperature_c"], 24.1)
        self.assertEqual(row["source_interval_seconds"], 900)
        self.assertEqual(row["humidity_pct"], 72)
        self.assertIn("timezone=GMT", mock_request.call_args.args[0])

    @patch("agent.fetch_weather.request_json")
    def test_missing_temperature(self, mock_request):
        mock_request.return_value = {"current": {"time": "2026-12-20T10:00"}}
        with self.assertRaises(ValueError):
            fetch_weather(load_config())

    @patch("agent.fetch_weather.request_json")
    def test_upsert_ignores_duplicates_and_uses_secret(self, mock_request):
        row = {"location_id": "taipei", "observed_at": "2026-12-20T10:00:00+00:00"}
        upsert_weather(row, "https://example.supabase.co", "sb_secret_test")
        args, kwargs = mock_request.call_args
        self.assertIn("on_conflict=location_id,observed_at,source", args[0])
        self.assertEqual(kwargs["method"], "POST")
        self.assertEqual(kwargs["payload"], [row])
        self.assertIn("ignore-duplicates", kwargs["headers"]["Prefer"])
        self.assertEqual(kwargs["headers"]["apikey"], "sb_secret_test")
        self.assertNotIn("Authorization", kwargs["headers"])

    @patch("agent.fetch_weather.request_json")
    def test_legacy_service_key(self, mock_request):
        upsert_weather({}, "https://example.supabase.co", "eyJlegacy")
        self.assertEqual(mock_request.call_args.kwargs["headers"]["Authorization"], "Bearer eyJlegacy")

if __name__ == "__main__":
    unittest.main()
