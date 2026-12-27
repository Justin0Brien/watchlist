import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location("updater", Path(__file__).with_name("truenas-update.py"))
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

APP = {"state": "RUNNING", "active_workloads": {"images": ["ghcr.io/justin0brien/watchlist:latest"]}}
IMAGE = {"repo_tags": APP["active_workloads"]["images"], "repo_digests": ["ghcr.io/justin0brien/watchlist@sha256:old"]}


class UpdaterTests(unittest.TestCase):
    @patch.object(updater.subprocess, "run")
    def test_midclt_job_uses_truenas_25_04_option(self, run):
        run.return_value.stdout = "null\n"
        self.assertIsNone(updater.call("app.pull_images", "watchlist", {"redeploy": True}, job=True))
        run.assert_called_once_with(
            ["/usr/bin/midclt", "call", "-j", "app.pull_images", '"watchlist"', '{"redeploy": true}'],
            check=True, capture_output=True, text=True, timeout=1800,
        )

    @patch.object(updater.subprocess, "run")
    def test_midclt_regular_call_has_no_job_option(self, run):
        run.return_value.stdout = '{"state":"RUNNING"}\n'
        self.assertEqual(updater.call("app.get_instance", "watchlist"), {"state": "RUNNING"})
        self.assertEqual(run.call_args.args[0], ["/usr/bin/midclt", "call", "app.get_instance", '"watchlist"'])

    @patch.object(updater, "call")
    def test_stopped_app_is_untouched(self, call):
        call.return_value = {"state": "STOPPED"}
        updater.update("watchlist", "unused")
        call.assert_called_once_with("app.get_instance", "watchlist")

    @patch.object(updater, "registry_digests", return_value={"sha256:old"})
    @patch.object(updater, "call")
    def test_no_update_does_not_restart(self, call, registry):
        call.side_effect = [APP, [IMAGE]]
        updater.update("watchlist", "unused")
        self.assertEqual(call.call_count, 2)

    @patch.object(updater, "registry_digests", return_value={"sha256:new"})
    @patch.object(updater, "call")
    def test_check_only_never_deploys(self, call, registry):
        call.side_effect = [APP, [IMAGE]]
        updater.update("watchlist", "unused", True)
        self.assertEqual(call.call_count, 2)

    @patch.object(updater, "registry_digests", side_effect=RuntimeError("Registry unavailable"))
    @patch.object(updater, "call")
    def test_registry_failure_prevents_deploy(self, call, registry):
        call.side_effect = [APP, [IMAGE]]
        with self.assertRaises(RuntimeError):
            updater.update("watchlist", "unused")
        self.assertEqual(call.call_count, 2)

    @patch.object(updater, "registry_digests", return_value={"sha256:new"})
    @patch.object(updater.urllib.request, "urlopen")
    @patch.object(updater, "call")
    def test_update_waits_for_job_then_checks_health(self, call, urlopen, registry):
        call.side_effect = [APP, [IMAGE], APP, None]
        response = MagicMock()
        response.status = 200
        response.read.return_value = b'{"ok":true}'
        urlopen.return_value.__enter__.return_value = response
        updater.update("watchlist", "http://localhost/health")
        call.assert_called_with("app.pull_images", "watchlist", {"redeploy": True}, job=True)
        urlopen.assert_called_once()

    @patch.object(updater, "registry_digests", return_value={"sha256:index", "sha256:old"})
    def test_platform_digest_matches_index(self, registry):
        self.assertFalse(updater.image_changed(IMAGE["repo_tags"][0], IMAGE))

    @patch.object(updater, "registry_digests")
    def test_missing_local_digest_does_not_guess(self, registry):
        with self.assertRaises(RuntimeError):
            updater.image_changed("ghcr.io/owner/image:latest", {"repo_digests": []})
        registry.assert_not_called()

    @patch.object(updater.time, "sleep")
    @patch.object(updater, "registry_digests", side_effect=OSError("Connection closed"))
    def test_connection_failure_retries_then_fails(self, registry, sleep):
        with self.assertRaises(OSError):
            updater.image_changed(IMAGE["repo_tags"][0], IMAGE)
        self.assertEqual(registry.call_count, 3)


if __name__ == "__main__":
    unittest.main()
