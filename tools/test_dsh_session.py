import json
import subprocess
import sys
import unittest
from compression import zstd
from pathlib import Path
from tempfile import TemporaryDirectory


SCRIPT = Path(__file__).with_name("dsh_session.py").resolve()


def call(call_id, arguments='{"code":"inspect(1)"}', name="run_code"):
    return {"type": "tool/call", "data": {
        "turn": 1, "step": 2, "callId": call_id, "name": name, "arguments": arguments,
    }}


def result(call_id, text, code=None, *, version=4):
    content = [{"type": "text", "text": text}]
    message = {"toolCallId": call_id, "content": content, "isError": code is not None}
    if version < 4:
        message = {"role": "user", "content": [{"type": "tool-result", **message}]}
    data = {"turn": 1, "step": 2, "message": message}
    if code:
        data["error"] = {"code": code, "name": "HarnessError"}
    return {"type": "tool/result", "data": data}


class SessionTest(unittest.TestCase):
    def setUp(self):
        temp = SCRIPT.parents[1] / ".local/temp"
        temp.mkdir(parents=True, exist_ok=True)
        directory = TemporaryDirectory(dir=temp)
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.logs = self.home / "sessions/--original--/sample"
        self.logs.mkdir(parents=True)
        self.out = self.home / "export"
        tables = {
            "workspaces": {"id": {"title": "项目", "defaultEnvironmentId": "env", "sessionIds": ["sample"]}},
            "environments": {"env": {"resources": [{"kind": "dir", "path": str(self.home)}]}},
        }
        (self.home / "storages").mkdir()
        (self.home / "storages/workspace.json").write_text(json.dumps({"tables": tables}), encoding="utf-8")

    def cli(self, *args, success=True):
        process = subprocess.run(
            [sys.executable, "-X", "utf8", SCRIPT, "--home", self.home, *args],
            cwd=self.home, capture_output=True, encoding="utf-8",
        )
        if success:
            self.assertEqual(process.returncode, 0, process.stderr)
            return process.stdout
        self.assertNotEqual(process.returncode, 0)
        return process.stderr

    def log(self, *events, version=4, compressed=True):
        header = {"type": "session", "version": version, "id": "sample"}
        rows = [header, *({"seq": i, **event} for i, event in enumerate(events))]
        lines = [(json.dumps(row) + "\n").encode() for row in rows]
        filename = f"session.v{version}.jsonl"
        if compressed:
            (self.logs / (filename + ".zstd")).write_bytes(b"".join(map(zstd.compress, lines)))
        else:
            (self.logs / filename).write_bytes(b"".join(lines))
        return b"".join(lines)

    def export(self):
        self.cli("-w", "id", "sample", "-o", self.out)
        return json.loads((self.out / "run_code_errors.json").read_bytes())

    def test_multiframe_latest_generation_and_call_matching(self):
        self.log(version=3)
        text = ("Error: code run failed (exception): TypeError: bad value\n"
                "    at .ptc-repl-7.js:2:4\nCaptured output:\nSyntaxError: .ptc-repl-3.js:8:9")
        raw = self.log(
            call("bad"), call("ok"), result("ok", text), result("bad", text, "CODE_RUN_FAILED"),
            call("not-program", name="read"), result("not-program", "fail", "FS_NOT_FOUND"),
            call("pending"),
        )
        report = self.export()
        self.assertEqual((self.out / "session.jsonl").read_bytes(), raw)
        self.assertEqual((report["calls"], report["failed"], report["incomplete"]), (3, 1, 1))
        self.assertEqual(report["by_type"], {"TypeError": 1})
        failure, pending = report["samples"]
        self.assertEqual((failure["call_line"], failure["result_line"], failure["result_seq"]), (2, 5, 3))
        self.assertEqual(failure["arguments"]["code"], "inspect(1)")
        self.assertEqual(failure["error"]["frames"], [".ptc-repl-7.js:2:4"])
        self.assertIsNone(pending["result_line"])

    def test_legacy_result_and_caught_nested_error(self):
        dispatch = {"rootCallId": "a", "subCallId": "s", "name": "read", "isError": True,
                    "error": {"code": "FS_NOT_FOUND"}, "content": []}
        self.log(call("a"), {"type": "tool/code-dispatch", "data": dispatch}, result("a", "ok", version=2),
                 call("b"), result("b", "Error: code run failed (timeout): expired", "CODE_RUN_FAILED", version=2),
                 version=2, compressed=False)
        report = self.export()
        self.assertEqual(report["by_type"], {"timeout": 1})
        self.assertEqual(report["sub_by_type"], {"read: FS_NOT_FOUND": 1})
        self.assertIsNone(report["samples"][0]["error"])
        self.assertEqual(report["samples"][0]["sub_errors"][0]["line"], 3)

    def test_syntax_binding_and_invalid_arguments(self):
        prefix = "Error: code run failed (exception): "
        syntax = ".ptc-repl-5.js:3\nlet = ;\n    ^\n\nSyntaxError: Unexpected token"
        binding = "ToolCallError: binding arguments must be lossless JSON"
        self.log(call("a"), result("a", prefix + syntax, "CODE_RUN_FAILED"),
                 call("b"), result("b", prefix + binding, "CODE_RUN_FAILED"),
                 call("c", "{"), result("c", "bad json", "INVALID_ARGS"))
        report = self.export()
        self.assertEqual(report["by_type"], {"SyntaxError": 1, "binding-json": 1, "outer-json": 1})
        self.assertEqual(report["samples"][0]["error"]["frames"], [".ptc-repl-5.js:3:5"])
        self.assertEqual(report["samples"][2]["arguments"], "{")

    def test_workspace_membership_and_no_overwrite(self):
        self.log()
        self.assertIn("sample", self.cli())
        self.assertIn("失败 0", self.cli("-w", "项目", "sample"))
        self.assertIn("未登记", self.cli("another", success=False))
        self.out.mkdir()
        self.assertIn("已存在", self.cli("sample", "-o", self.out, success=False))

    def test_truncated_frame_never_publishes_partial_output(self):
        self.log(call("a"))
        path = self.logs / "session.v4.jsonl.zstd"
        path.write_bytes(path.read_bytes()[:-1])
        self.assertIn("失败", self.cli("sample", "-o", self.out, success=False))
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()

