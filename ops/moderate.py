#!/usr/bin/env python3
"""Golden Hour private moderation CLI; run on the game host through SSH."""
import argparse
from datetime import datetime, timezone
import heapq
import ipaddress
import json
import os
from pathlib import Path
import re
import shlex
import ssl
import stat
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

MAX_SECONDS = 9223372036


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_token(path):
    # Never execute an environment file or put its contents in diagnostics.
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    with os.fdopen(fd, "r", encoding="utf-8") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
            raise ValueError("凭据文件必须是普通文件，权限必须为 600 或更严格")
        if info.st_uid != os.geteuid():
            raise ValueError("凭据文件必须属于当前执行用户；正式服请用 root 执行")
        for line in source:
            line = line.strip()
            if line.startswith("export "):
                line = line[7:].strip()
            key, sep, value = line.partition("=")
            if sep and key.strip() == "GH_ADMIN_TOKEN":
                tokens = shlex.split(value, comments=True)
                if len(tokens) != 1 or not tokens[0].strip():
                    break
                return tokens[0]
    raise ValueError("凭据文件没有有效的 GH_ADMIN_TOKEN")


class APIError(Exception):
    def __init__(self, message, uncertain=False):
        super().__init__(message)
        self.uncertain = uncertain


class API:
    def __init__(self, url, token, local_insecure=False):
        parsed = urllib.parse.urlsplit(url)
        if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
            raise ValueError("服务地址必须是纯源地址，不能带账号、路径、查询参数")
        try:
            loopback = ipaddress.ip_address(parsed.hostname or "").is_loopback
        except ValueError:
            loopback = False
        if parsed.scheme != "https" and not (parsed.scheme == "http" and loopback):
            raise ValueError("远程管理必须使用 HTTPS")
        if local_insecure and not (parsed.scheme == "https" and loopback):
            raise ValueError("--local-insecure 仅允许 SSH 登录后访问数字回环 HTTPS 地址")
        if parsed.scheme == "https" and not getattr(ssl, "HAS_TLSv1_3", False):
            raise ValueError("游戏后台要求 TLS 1.3；此 Python 不支持，请在服务器或新版 Python 中执行")
        context = ssl._create_unverified_context() if local_insecure else ssl.create_default_context()
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context))
        self.url, self.token = url.rstrip("/"), token

    def call(self, endpoint, payload=None):
        body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.url + "/api/admin/" + endpoint, data=body,
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=10) as response:
                data = response.read((2 << 20) + 1)
                if len(data) > 2 << 20:
                    raise APIError("后台响应过大", uncertain=payload is not None)
                value = json.loads(data)
                expected = list if endpoint in ("players", "bans") else dict
                if not isinstance(value, expected):
                    raise APIError("后台响应格式不匹配", uncertain=payload is not None)
                return value
        except urllib.error.HTTPError as exc:
            # Avoid echoing server responses, which might contain request headers.
            if endpoint == "evidence":
                message = {404: "近期无记录，或服务端尚未启用战斗证据查询",
                           409: "同名记录对应多个账号，请改用 UID 或房间号与席位编号"}.get(exc.code)
                raise APIError(message or "战斗证据查询返回 HTTP %d" % exc.code) from None
            raise APIError("后台返回 HTTP %d；未自动重试，请查询封禁表核对" % exc.code) from None
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise APIError("后台连接或响应异常；未自动重试，请查询封禁表核对", uncertain=payload is not None) from None


def make_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="https://127.0.0.1:8008")
    parser.add_argument("--token-file", default="/etc/golden-hour/admin.env")
    parser.add_argument("--local-insecure", action="store_true")
    commands = parser.add_subparsers(dest="command", required=True)
    players = commands.add_parser("players", help="查询真人的 UID、IP 和所在房间")
    players.add_argument("--name-contains", action="append", default=[])
    commands.add_parser("bans", help="查询尚未到期的账号和 IP 封禁")
    evidence = commands.add_parser("evidence", help="查询最近的对局证据")
    lookup = evidence.add_mutually_exclusive_group(required=True)
    lookup.add_argument("--uid")
    lookup.add_argument("--name", help="完整昵称")
    lookup.add_argument("--room", help="房间号，须同时传 --player-id")
    evidence.add_argument("--player-id", type=int, help="房间席位编号")
    history = commands.add_parser("history", help="在服务器本机查询已落盘的进房与对战历史")
    history.add_argument("--history-dir", type=Path, default=Path("/var/lib/golden-hour/moderation/history"))
    history.add_argument("--name-contains", action="append", default=[], help="昵称包含（可重复，任一匹配）")
    history.add_argument("--uid", help="历史记录中的完整 UID")
    history.add_argument("--room", help="完整房间号")
    history.add_argument("--event", choices=("join", "resume", "disconnect", "leave", "moderated", "match_start", "match_end"))
    history.add_argument("--since", help="起始时间（含），ISO 8601，未写时区时用 UTC")
    history.add_argument("--before", help="结束时间（不含），ISO 8601，未写时区时用 UTC")
    history.add_argument("--limit", type=int, default=100, help="最多显示多少条最新记录；0 表示全部")
    for name in ("ban", "unban", "kick"):
        command = commands.add_parser(name)
        command.add_argument("--uid")
        command.add_argument("--ip")
        command.add_argument("--apply", action="store_true", help="实际执行；省略时只显示目标")
        command.add_argument("--receipt", help="私密 JSON 回执路径；新建文件，权限 600")
        if name == "ban":
            command.add_argument("--name-contains", action="append", default=[])
            command.add_argument("--scope", choices=("uid", "ip", "both"), default="uid")
            command.add_argument("--seconds", type=int, default=0, help="0 永久；3600 一小时；86400 一天")
            command.add_argument("--reason", required=True)
    return parser


def name_matches(player, filters):
    name = player.get("name", "").casefold()
    return not filters or any(part.casefold() in name for part in filters)


def history_time(value):
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    # Older Python accepts only 3 or 6 fractional digits. Go emits up to 9.
    value = re.sub(r"(?<=:\d\d)\.(\d+)(?=[+-]|$)", lambda m: "." + m[1][:6].ljust(6, "0"), value, count=1)
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def read_history(args):
    filters = [unicodedata.normalize("NFKC", word).strip().casefold() for word in args.name_contains]
    if any(not word for word in filters) or args.limit < 0:
        raise ValueError("昵称筛选不能为空，记录数不能小于 0")
    since = history_time(args.since) if args.since else None
    before = history_time(args.before) if args.before else None
    if since and before and since >= before:
        raise ValueError("--since 必须早于 --before")
    room = args.room.strip().upper() if args.room is not None else None
    if room == "" or args.uid is not None and not args.uid.strip():
        raise ValueError("房间号和 UID 不能为空")
    directory = args.history_dir
    if not directory.is_dir():
        raise ValueError("历史记录目录不存在。请在游戏服务器上查询，或用 --history-dir 指定归档目录")
    if directory.stat().st_mode & 0o077:
        raise ValueError("历史记录目录权限必须为 700 或更严格")

    count = 0

    def matches():
        nonlocal count
        for path in sorted(directory.glob("*.jsonl")):
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
            with os.fdopen(fd, "rb") as source:
                info = os.fstat(source.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
                    raise ValueError("历史记录必须是普通文件，权限必须为 600 或更严格")
                for number, line in enumerate(source, 1):
                    # A file open for append or interrupted by a crash may
                    # end with a partial record. Every committed row has LF.
                    if not line.endswith(b"\n"):
                        break
                    try:
                        row = json.loads(line)
                        if not isinstance(row, dict) or row.get("version") != 1:
                            raise ValueError("unsupported history record")
                        at = history_time(row["at"])
                    except (ValueError, KeyError, TypeError, AttributeError):
                        raise ValueError(f"历史记录无法读取：{path.name} 第 {number} 行") from None
                    if (since and at < since) or (before and at >= before):
                        continue
                    if (args.uid and row.get("uid") != args.uid) or (room and row.get("roomId") != room):
                        continue
                    if args.event and row.get("event") != args.event:
                        continue
                    nickname = unicodedata.normalize("NFKC", row.get("name", "")).casefold()
                    if filters and not any(word in nickname for word in filters):
                        continue
                    count += 1
                    yield at, count, row

    records = heapq.nlargest(args.limit, matches()) if args.limit else sorted(matches(), reverse=True)
    return {"matchedRecords": count, "records": [row for _, _, row in records]}


def targets_for(args, players):
    filters = getattr(args, "name_contains", [])
    if any(not part.strip() for part in filters):
        raise ValueError("昵称筛选不能为空")
    if filters:
        if args.uid or args.ip:
            raise ValueError("昵称筛选不能与手填 UID/IP 混用")
        selected = [p for p in players if name_matches(p, filters)]
        if not selected:
            raise ValueError("没有匹配的在线或断线保留玩家；没有执行操作")
        targets = []
        for p in selected:
            target = {}
            if args.scope in ("uid", "both"):
                target["uid"] = p.get("uid", "")
            if args.scope in ("ip", "both"):
                target["ip"] = p.get("ip", "")
            if not all(target.values()):
                raise ValueError("匹配玩家缺少 UID/IP；没有执行操作")
            targets.append(target)
    else:
        if not args.uid and not args.ip:
            raise ValueError("请指定 --uid、--ip，或 ban 的 --name-contains")
        if getattr(args, "scope", "uid") != "uid":
            raise ValueError("--scope 只用于昵称筛选；手填目标请同时传 --uid 和 --ip")
        targets = [{key: value for key, value in (("uid", args.uid), ("ip", args.ip)) if value is not None}]
    unique = {}
    for target in targets:
        uid = target.get("uid")
        if uid is not None:
            uid = uid.strip()
            if not uid or len(uid.encode("utf-8")) > 128 or any(ord(c) < 33 or ord(c) == 127 or c in '"\\<>' or c == chr(39) for c in uid):
                raise ValueError("UID 格式无效")
            target["uid"] = uid
        if "ip" in target:
            raw = target["ip"].strip()
            if "%" in raw:
                raise ValueError("IP 不能带作用域")
            addr = ipaddress.ip_address(raw)
            if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
                addr = addr.ipv4_mapped
            if addr.is_loopback or addr.is_unspecified or addr.is_multicast or str(addr) == "255.255.255.255":
                raise ValueError("不能封禁回环、未指定、组播或广播地址")
            target["ip"] = str(addr)
        unique[json.dumps(target, sort_keys=True)] = target
    return list(unique.values())


def execute(args, api):
    if args.command == "players":
        if any(not part.strip() for part in args.name_contains):
            raise ValueError("昵称筛选不能为空")
        return [p for p in api.call("players") if name_matches(p, args.name_contains)], 0
    if args.command == "bans":
        return api.call("bans"), 0
    if args.command == "evidence":
        if args.room is not None:
            if not args.room.strip() or not 0 < (args.player_id or 0) <= 0xffffffff:
                raise ValueError("请提供房间号与有效的 --player-id")
            target = {"roomId": args.room, "playerId": args.player_id}
        else:
            if args.player_id is not None:
                raise ValueError("--player-id 必须和 --room 一起使用")
            key, value = ("uid", args.uid) if args.uid is not None else ("name", args.name)
            if not value.strip():
                raise ValueError("查询值不能为空")
            target = {key: value}
        return api.call("evidence", target), 0
    # Old servers silently ignore an IP field on UID-only requests. Refuse all
    # writes unless the server explicitly advertises independent IP support.
    capabilities = api.call("capabilities")
    if capabilities.get("version") != 1 or capabilities.get("dualMatch") != "any" or "ip" not in capabilities.get("targets", []):
        raise ValueError("服务端未支持此版双重封禁接口，请先部署配套版本")
    if args.command in ("ban", "unban") and not capabilities.get("persistent"):
        raise ValueError("服务端未配置 -ban-file；拒绝执行不能持久保存的封禁操作")
    if args.command == "ban" and (not 0 <= args.seconds <= MAX_SECONDS or not args.reason.strip() or len(args.reason.strip()) > 200):
        raise ValueError("封禁时长必须为 0～9223372036 秒，理由必须为 1～200 字")
    players = api.call("players") if getattr(args, "name_contains", []) else []
    targets = targets_for(args, players)
    payloads = [dict(target, **({"durationSeconds": args.seconds, "reason": args.reason.strip()} if args.command == "ban" else {})) for target in targets]
    report = {"action": args.command, "dryRun": not args.apply, "requests": payloads, "results": []}
    if not args.apply:
        return report, 0
    receipt = None
    if args.receipt:
        fd = os.open(args.receipt, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        receipt = os.fdopen(fd, "w", encoding="utf-8")
    failed = False
    try:
        for payload in payloads:
            try:
                response = api.call(args.command, payload)
                if response.get("ok") is not True:
                    raise APIError("后台未确认操作成功", uncertain=True)
                result = {"target": payload, "state": "applied"}
            except APIError as exc:
                failed = True
                result = {"target": payload, "state": "unknown" if exc.uncertain else "failed", "error": str(exc)}
            report["results"].append(result)
            if receipt:
                receipt.seek(0)
                json.dump(report, receipt, ensure_ascii=False, indent=2)
                receipt.write("\n")
                receipt.truncate()
                receipt.flush()
                os.fsync(receipt.fileno())
    finally:
        if receipt:
            receipt.close()
    return report, int(failed)


def main(argv=None):
    parser = make_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "history":
            result, code = read_history(args), 0
        else:
            token = read_token(args.token_file)
            api = API(args.url, token, args.local_insecure)
            result, code = execute(args, api)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return code
    except (ValueError, OSError, APIError) as exc:
        print("操作失败：" + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
