"""查询本机 DSH 工作区会话，解包并定位 run_code 失败（Python 3.14+）。

  python tools/dsh_session.py
  python tools/dsh_session.py -w WORKSPACE SESSION_ID
  python tools/dsh_session.py SESSION_ID -o .local/temp/sample

不传会话 ID 时列出工作区的会话 ID。默认只读扫描；-o 将完整明文日志
和含程序源码的错误样本保存到新目录，请勿直接公开或提交。
"""

import argparse
import json
import os
import re
import struct
import sys
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import BinaryIO

if sys.version_info < (3, 14):
    sys.exit("需要 Python 3.14+（标准库 compression.zstd）")

from compression import zstd


def workspace(home: Path, selector: str) -> tuple[str, dict]:
    registry = home / "storages" / "workspace.json"
    tables = json.loads(registry.read_bytes())["tables"]
    projects = tables["workspaces"]
    if selector in projects:
        return selector, projects[selector]

    path = Path(selector).expanduser().resolve()
    matches = []
    for key, project in projects.items():
        resources = tables["environments"][project["defaultEnvironmentId"]]["resources"]
        dirs = (Path(r["path"]) for r in resources if r["kind"] == "dir")
        if project["title"] == selector or path in dirs:
            matches.append((key, project))
    if not matches:
        raise ValueError(f"工作区不存在：{selector}（索引：{registry}）")
    if len(matches) > 1:
        raise ValueError("匹配多个工作区，请指定 ID：" + ", ".join(key for key, _ in matches))
    return matches[0]


def session_segment(session_id: str) -> str:
    # DSH 按 JavaScript UTF-16 码元转义目录名，非 BMP 字符对应两个转义。
    units = struct.iter_unpack(">H", session_id.encode("utf-16-be", "surrogatepass"))
    parts = []
    for (unit,) in units:
        if session_id not in (".", "..") and re.fullmatch(r"[a-zA-Z0-9_.-]", chr(unit)):
            parts.append(chr(unit))
        else:
            parts.append(f"~{unit:04X}")
    return "".join(parts)


def locate(home: Path, session_id: str) -> tuple[Path, int]:
    # 工作区成员由注册表决定；会话可能在不同的初始 cwd 下创建。
    root = home / "sessions"
    logs = []
    for path in root.glob(f"*/{session_segment(session_id)}/session*.jsonl*"):
        match = re.fullmatch(r"session(?:\.v([1-9][0-9]*))?\.jsonl(?:\.zstd)?", path.name)
        if match:
            logs.append((path, int(match[1] or 0)))
    if not logs:
        raise ValueError(f"{root} 下没有会话 {session_id} 的 JSONL 日志")
    latest = max(version for _, version in logs)
    candidates = [path for path, version in logs if version == latest]
    if len(candidates) != 1:
        raise ValueError(f"会话 {session_id} 存在多个 v{latest} 日志：{candidates}")
    if latest > 4:
        raise ValueError(f"尚不支持 DSH 会话格式 v{latest}")
    return candidates[0], latest


def events(path: Path, version: int, session_id: str, output: BinaryIO | None):
    opener = zstd.open if path.suffix == ".zstd" else open
    with opener(path, "rb") as log:
        header_line = log.readline()
        header = json.loads(header_line)
        if header["type"] != "session" or header["id"] != session_id or header["version"] != version:
            raise ValueError(f"会话头与请求的 ID 或日志版本不符：{path}")
        if output:
            output.write(header_line)
        for line, raw in enumerate(log, 2):
            if not raw.endswith(b"\n"):
                raise ValueError(f"日志第 {line} 行未写完，请等待会话落盘后重试")
            try:
                event = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"日志第 {line} 行不是有效 JSON：{exc}") from exc
            if output:
                output.write(raw)
            yield line, event


@dataclass
class Failure:
    category: str
    code: str | None
    name: str | None
    kind: str | None
    diagnostic: str
    frames: list[str]


def failure(result: dict, info: dict) -> Failure:
    text = "\n".join(block["text"] for block in result["content"] if block["type"] == "text")
    code, name = info.get("code"), info.get("name")
    category = code or name or "unknown"
    kind = None
    frames = []
    prefix = re.match(r"(?:Error: )?code run failed(?: \(([^)]+)\))?: *", text)
    if prefix:
        kind = prefix[1]
        detail = text[prefix.end():].split("\nCaptured output:", 1)[0].split("\nFile sandbox:", 1)[0]
        text = detail.rstrip()
        category = kind or category
        if kind == "exception":
            heading = re.search(r"^(\w*Error)(?: \[.*?\])?:", detail, re.MULTILINE)
            if heading:
                category = heading[1]
            if detail.startswith("ToolCallError: binding arguments must be lossless JSON"):
                category = "binding-json"
        # 保留 REPL 文件名：调用之前定义的函数时，栈顶可能属于另一段程序。
        frames = re.findall(r"\.ptc-repl-\d+\.js:\d+(?::\d+)?", detail)
        caret = re.match(r"[^\n]*\.ptc-repl-\d+\.js:\d+\n[^\n]*\n([ \t]*)\^", detail)
        if caret:
            frames[0] += f":{len(caret[1]) + 1}"
    return Failure(category, code, name, kind, text, frames)


@dataclass
class SubError:
    tool: str
    sub_call_id: str
    line: int
    seq: int
    error: Failure


@dataclass
class Run:
    call_id: str
    turn: int
    step: int
    call_line: int
    call_seq: int
    arguments: object
    result_line: int | None = None
    result_seq: int | None = None
    error: Failure | None = None
    sub_errors: list[SubError] = field(default_factory=list)


def scan(records, version: int) -> tuple[int, list[Run]]:
    dispatch = "tool/ptc-dispatch" if version >= 3 else "tool/code-dispatch"
    pending: dict[str, Run] = {}
    samples = []
    calls = 0
    for line, event in records:
        tag = event["type"]
        if tag not in ("tool/call", dispatch, "tool/result"):
            continue
        data = event["data"]
        if tag == "tool/call":
            if data["name"] != "run_code":
                continue
            call_id = data["callId"]
            if call_id in pending:
                raise ValueError(f"第 {line} 行重复的未结束调用：{call_id}")
            calls += 1
            pending[call_id] = Run(call_id, data["turn"], data["step"], line, event["seq"], data["arguments"])
            continue

        if tag == dispatch:
            run = pending.get(data["rootCallId"])
            if run and data["isError"]:
                error = failure(data, data.get("error", {}))
                run.sub_errors.append(SubError(data["name"], data["subCallId"], line, event["seq"], error))
            continue

        message = data["message"]
        result = message if version >= 4 else message["content"][0]
        run = pending.pop(result["toolCallId"], None)
        if run is None:
            continue
        if (run.turn, run.step) != (data["turn"], data["step"]):
            raise ValueError(f"第 {line} 行结果与第 {run.call_line} 行调用的轮次或步骤不符")
        run.result_line, run.result_seq = line, event["seq"]
        if result.get("isError") is True:
            run.error = failure(result, data.get("error", {}))
        if run.error or run.sub_errors:
            samples.append(run)

    samples.extend(pending.values())
    samples.sort(key=lambda run: run.call_line)
    for run in samples:
        try:
            run.arguments = json.loads(run.arguments)
        except json.JSONDecodeError:
            # 无效 JSON 本身就是样本，保留原始参数供定位。
            if run.error:
                run.error.category = "outer-json"
    return calls, samples


def analyze(path: Path, version: int, session_id: str, workspace_id: str, output: BinaryIO | None):
    calls, samples = scan(events(path, version, session_id, output), version)
    errors = Counter(run.error.category for run in samples if run.error)
    nested = Counter(f"{sub.tool}: {sub.error.category}" for run in samples for sub in run.sub_errors)
    return {
        "workspace_id": workspace_id, "session_id": session_id, "source": str(path),
        "calls": calls, "failed": errors.total(), "by_type": dict(errors.most_common()),
        "sub_failed": nested.total(), "sub_by_type": dict(nested.most_common()),
        "incomplete": sum(run.result_line is None for run in samples),
        "samples": [asdict(run) for run in samples],
    }


def print_report(report: dict):
    print(f"来源：{report['source']}")
    print(f"run_code：{report['calls']} 次，失败 {report['failed']}，未结束 {report['incomplete']}")
    print(f"失败类型：{report['by_type']}")
    print(f"子工具失败（独立统计）：{report['sub_failed']} 次，{report['sub_by_type']}")
    for run in report["samples"]:
        location = f"第 {run['turn']} 轮第 {run['step']} 步 L{run['call_line']}"
        if run["result_line"] is None:
            print(location, "未结束")
        else:
            error = run["error"]
            status = error["category"] if error else "成功"
            frames = " ".join(error["frames"]) if error else ""
            print(f"{location} -> L{run['result_line']} {status} {frames}".rstrip())
        for sub in run["sub_errors"]:
            print(f"  L{sub['line']} {sub['tool']}: {sub['error']['category']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("session_id", nargs="?", help="工作区中登记的完整会话 ID")
    parser.add_argument("-w", "--workspace", default=".", help="工作区 ID、标题或目录（默认当前目录）")
    parser.add_argument("--home", type=Path, default=os.getenv("DSH_HOME", Path.home() / ".dsh"),
                        help="DSH 数据目录，默认使用 DSH_HOME 或 ~/.dsh")
    parser.add_argument("-o", "--out", type=Path, help="新建目录保存 session.jsonl 和 run_code_errors.json")
    args = parser.parse_args()
    if args.out and not args.session_id:
        parser.error("指定 --out 时需要会话 ID")

    home = args.home.expanduser().resolve()
    workspace_id, project = workspace(home, args.workspace)
    print(f"工作区：{project['title']} ({workspace_id})")
    if not args.session_id:
        print(*project["sessionIds"], sep="\n")
        return
    if args.session_id not in project["sessionIds"]:
        parser.error(f"工作区未登记会话 {args.session_id}")

    path, version = locate(home, args.session_id)
    if not args.out:
        print_report(analyze(path, version, args.session_id, workspace_id, None))
        return

    target = args.out.expanduser()
    if target.exists():
        parser.error(f"输出目录已存在，请换用新目录：{target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    # 读取中的日志可能以不完整的帧结尾，只有解包和分析都成功才发布。
    with TemporaryDirectory(dir=target.parent) as temp:
        staging = Path(temp)
        with (staging / "session.jsonl").open("wb") as output:
            report = analyze(path, version, args.session_id, workspace_id, output)
        payload = json.dumps(report, ensure_ascii=False, indent=2)
        (staging / "run_code_errors.json").write_text(payload + "\n", encoding="utf-8")
        staging.rename(target)
    print_report(report)
    print(f"已导出：{target.resolve()}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, EOFError, zstd.ZstdError, ValueError, KeyError, IndexError, TypeError) as exc:
        sys.exit(f"会话读取或导出失败：{exc}")
