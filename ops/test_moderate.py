import json
from pathlib import Path
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import unittest
from unittest import mock

import moderate


class FakeAPI:
    def __init__(self, players=None, fail_uid=None):
        self.players = players or []
        self.fail_uid = fail_uid
        self.calls = []
        self.capabilities = {"version": 1, "targets": ["uid", "ip"], "dualMatch": "any", "persistent": True}

    def call(self, endpoint, payload=None):
        self.calls.append((endpoint, payload))
        if endpoint == "capabilities":
            return self.capabilities
        if endpoint == "players":
            return self.players
        if endpoint == "bans":
            return []
        if payload.get("uid") == self.fail_uid:
            raise moderate.APIError("连接超时", uncertain=True)
        return {"ok": True}


def args(*values):
    return moderate.make_parser().parse_args(values)


class ModerationTests(unittest.TestCase):
    def test_history_finds_signed_off_players_and_preserves_name_collisions(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "archive.jsonl"
            rows = [
                {"version": 1, "at": "2026-12-12T07:00:00Z", "event": "join",
                 "uid": "first", "name": "雲天頂１", "roomId": "ABCD"},
                {"version": 1, "at": "2026-12-12T08:00:00.123456789Z", "event": "match_end",
                 "uid": "first", "name": "雲天頂１", "roomId": "ABCD"},
                {"version": 1, "at": "2026-12-12T08:30:00Z", "event": "join",
                 "uid": "second", "name": "雲天頂1", "roomId": "EFCD"},
            ]
            path.write_text("".join(json.dumps(row) + "\n" for row in rows) + '{"version":1,"at":')
            path.chmod(0o600)
            base = ("history", "--history-dir", directory, "--name-contains", "頂1")
            report = moderate.read_history(args(*base, "--limit", "1"))
            self.assertEqual(report["matchedRecords"], 3)
            self.assertEqual(report["records"], [rows[2]])
            report = moderate.read_history(args(*base, "--uid", "first", "--room", "abcd",
                                                "--event", "match_end", "--since", "2026-12-12T16:00:00+08:00",
                                                "--before", "2026-12-12T16:30:00+08:00"))
            self.assertEqual(report, {"matchedRecords": 1, "records": [rows[1]]})
            path.chmod(0o644)
            with self.assertRaisesRegex(ValueError, "600"):
                moderate.read_history(args(*base))

    def test_dry_run_and_dual_target_canonicalization(self):
        api = FakeAPI()
        report, code = moderate.execute(args("ban", "--uid", "a", "--ip", "::ffff:203.0.113.5", "--reason", "test"), api)
        self.assertEqual(code, 0)
        self.assertTrue(report["dryRun"])
        self.assertEqual(report["requests"], [{"uid": "a", "ip": "203.0.113.5", "durationSeconds": 0, "reason": "test"}])
        self.assertEqual([e for e, _ in api.calls], ["capabilities"])

    def test_name_batch_partial_failure_and_private_receipt(self):
        players = [{"uid": "a", "ip": "203.0.113.1", "name": "HackBot-1"},
                   {"uid": "b", "ip": "203.0.113.2", "name": "hvhroom-2"},
                   {"uid": "c", "ip": "203.0.113.3", "name": "Normal"}]
        api = FakeAPI(players, fail_uid="b")
        with tempfile.TemporaryDirectory() as directory:
            receipt = Path(directory) / "receipt.json"
            report, code = moderate.execute(args("ban", "--name-contains", "hackbot", "--name-contains", "HVHRoom", "--scope", "both", "--reason", "test", "--apply", "--receipt", str(receipt)), api)
            self.assertEqual(code, 1)
            self.assertEqual([r["state"] for r in report["results"]], ["applied", "unknown"])
            self.assertEqual(report, json.loads(receipt.read_text()))
            self.assertEqual(receipt.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("c", [p.get("uid") for e, p in api.calls if e == "ban"])

    def test_missing_identity_aborts_whole_name_batch(self):
        for player in ({"uid": "a", "name": "HackBot"}, {"ip": "203.0.113.1", "name": "HackBot"}):
            api = FakeAPI([player])
            with self.assertRaises(ValueError):
                moderate.execute(args("ban", "--name-contains", "HackBot", "--scope", "both", "--reason", "test", "--apply"), api)
            self.assertFalse(any(e == "ban" for e, _ in api.calls))

    def test_does_not_silently_use_uid_only_old_backend(self):
        api = FakeAPI()
        api.capabilities = {"version": 0}
        with self.assertRaises(ValueError):
            moderate.execute(args("ban", "--uid", "a", "--ip", "203.0.113.1", "--reason", "test", "--apply"), api)
        self.assertEqual(len(api.calls), 1)
        api.capabilities = {"version": 1, "targets": ["uid", "ip"], "dualMatch": "any", "persistent": False}
        with self.assertRaises(ValueError):
            moderate.execute(args("unban", "--uid", "a", "--apply"), api)

    def test_rejects_invalid_targets_and_limits(self):
        for values in [
            ["--ip", "127.0.0.1"], ["--ip", "::1"], ["--ip", "203.0.113.0/24"],
            ["--ip", "0.0.0.0"], ["--ip", "224.0.0.1"], ["--ip", "fe80::1%en0"],
            ["--uid", "a", "--seconds", "-1"], ["--uid", "a", "--seconds", "9223372037"],
            ["--uid", "a'b"], ["--uid", "a b"], ["--uid", "   "],
            ["--name-contains", ""], ["--name-contains", "HackBot", "--uid", "a"],
        ]:
            with self.subTest(values=values), self.assertRaises(ValueError):
                moderate.execute(args("ban", *values, "--reason", "test", "--apply"), FakeAPI())

    def test_unban_and_kick_keep_both_targets(self):
        for command in ("unban", "kick"):
            api = FakeAPI()
            report, code = moderate.execute(args(command, "--uid", "a", "--ip", "2001:0db8::1", "--apply"), api)
            self.assertEqual(code, 0)
            self.assertEqual(api.calls[-1], (command, {"uid": "a", "ip": "2001:db8::1"}))

    def test_existing_receipt_prevents_any_write(self):
        with tempfile.TemporaryDirectory() as directory:
            receipt = Path(directory) / "existing.json"
            receipt.write_text("keep")
            api = FakeAPI()
            with self.assertRaises(FileExistsError):
                moderate.execute(args("ban", "--uid", "a", "--reason", "test", "--apply", "--receipt", str(receipt)), api)
            self.assertEqual(receipt.read_text(), "keep")
            self.assertEqual(len(api.calls), 1)

    def test_token_file_is_not_executed_or_world_readable(self):
        with tempfile.TemporaryDirectory() as directory:
            credential = Path(directory) / "admin.env"
            credential.write_text("OTHER=ignored\nGH_ADMIN_TOKEN='literal$(not-executed)'\n")
            credential.chmod(0o600)
            self.assertEqual(moderate.read_token(credential), "literal$(not-executed)")
            credential.chmod(0o644)
            with self.assertRaises(ValueError):
                moderate.read_token(credential)

    def test_tls_exception_never_applies_to_remote_or_domain(self):
        for url in ("https://example.com", "https://203.0.113.1", "https://localhost"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                moderate.API(url, "test", local_insecure=True)
        for url in ("http://example.com", "https://user:pass@example.com", "https://example.com/?token=bad"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                moderate.API(url, "test")

    def test_old_python_reports_tls_requirement_before_connecting(self):
        with mock.patch.object(moderate.ssl, "HAS_TLSv1_3", False):
            with self.assertRaisesRegex(ValueError, "TLS 1.3"):
                moderate.API("https://127.0.0.1:8008", "test", local_insecure=True)

    def test_http_auth_and_redirect_does_not_forward_token(self):
        seen = []
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append((self.path, self.headers.get("Authorization")))
                if self.path.endswith("redirect"):
                    self.send_response(302)
                    self.send_header("Location", "/stolen")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"[]")
            def log_message(self, *args):
                pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            api = moderate.API("http://127.0.0.1:%d" % server.server_port, "test-secret")
            self.assertEqual(api.call("bans"), [])
            with self.assertRaises(moderate.APIError):
                api.call("redirect")
            self.assertEqual(seen, [("/api/admin/bans", "Bearer test-secret"), ("/api/admin/redirect", "Bearer test-secret")])
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == "__main__":
    unittest.main()
