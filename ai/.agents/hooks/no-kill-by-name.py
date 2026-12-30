#!/usr/bin/env python3
"""Reject broad process termination on machines shared by multiple agents."""
import json
import os
import re
import shlex
import sys

WRAPPERS = {"sudo", "env", "command", "exec", "nohup", "nice", "time", "builtin"}
LOOKUPS = ("pgrep", "pidof", "lsof")
SEPARATORS = {";", "&&", "||", "&", "|", "\n", "(", ")", "{", "}"}
HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1")


def strip_heredocs(command):
    lines, out, end = command.split("\n"), [], None
    for line in lines:
        if end is not None:
            if line.strip() == end:
                end = None
            continue
        out.append(line)
        match = HEREDOC.search(line)
        if match:
            end = match.group(2)
    return "\n".join(out)


def tokens(command):
    lexer = shlex.shlex(strip_heredocs(command), posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    lexer.commenters = "#"
    try:
        return list(lexer)
    except ValueError:
        return command.split()


def segments(words):
    current = []
    for word in words:
        if word in SEPARATORS or set(word) <= set(";&|\n"):
            if current:
                yield current, word
            current = []
        else:
            current.append(word)
    if current:
        yield current, ""


def program(words):
    i = 0
    while i < len(words):
        word = words[i]
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", word):
            i += 1
        elif os.path.basename(word) in WRAPPERS:
            i += 1
            while i < len(words) and words[i].startswith("-"):
                i += 1
        elif os.path.basename(word) == "timeout":
            i += 2
        else:
            return os.path.basename(word), words[i + 1 :]
    return "", []


KILL_WITH_LOOKUP = re.compile(
    r"(^|[;&|\n(]\s*)((sudo|exec|command)\s+)*kill\b[^;&|\n]*(\$\(|`)\s*(pgrep|pidof|lsof)\b"
)


def refused(command, depth=0):
    if depth > 3:
        return None
    if KILL_WITH_LOOKUP.search(strip_heredocs(command)):
        return "`kill` with a pgrep/pidof/lsof lookup kills by name or port"
    piped_lookup = False
    for words, separator in segments(tokens(command)):
        name, args = program(words)
        flag = next((i for i, a in enumerate(args) if re.fullmatch(r"-[a-z]*c[a-z]*", a)), None)
        if name in ("bash", "sh", "zsh") and flag is not None and flag + 1 < len(args):
            reason = refused(args[flag + 1], depth + 1)
            if reason:
                return reason
        if name in ("pkill", "killall"):
            return f"`{name}` kills by name"
        joined = " ".join(args)
        if name == "kill" and any(lookup in joined for lookup in LOOKUPS):
            return "`kill` with a pgrep/pidof/lsof lookup kills by name or port"
        if name == "xargs" and piped_lookup and "kill" in args:
            return "`pgrep | xargs kill` kills by name"
        if name in LOOKUPS and separator == "|":
            piped_lookup = True
        elif separator != "|":
            piped_lookup = False
    return None


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        return 0
    command = (payload.get("tool_input") or {}).get("command") or ""
    reason = refused(command)
    if not reason:
        return 0
    print(
        f"Refused: {reason}. Other agents share this machine, and a name or pattern can match "
        "their processes. Stop only processes you started: `kill <pid>` with a PID you recorded, "
        "your own process group (`kill -- -<pgid>`), or your own tmux server.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
