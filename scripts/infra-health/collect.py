#!/usr/bin/env python3
"""MSG 인프라 상태 수집기 (read-only). One tick -> ~/.local/state/msg-infra/infra_health.json (schema msg-infra-health/1).

Started by the user timer msg-infra-health.timer (deploy/systemd). Lightweight and strictly read-only:
  * this server: /proc (loadavg, meminfo, stat) and `df -P -k` on the listed mounts. Nothing is mounted, written or killed.
  * other computers: ONE `ssh -n -o BatchMode=yes` per host with a fixed read-only command (df / free-style /proc reads /
    vm_stat / sysctl / top -l). Only hosts that already have ssh access from this server; no key is created or copied.
  * tailnet: `tailscale status --json` (read only; no tailscale change of any kind).
  * UGREEN NAS: `timeout 5 df` on fuse.rclone (and other) mounts under ~/nas and /mnt/nas.
  * trading-research-desk: GET http://127.0.0.1:8917/api/health only (3 s, no auth, no body secrets).
Never used here: AWS credentials, S3, restart/stop of anything, sudo. A host that cannot be read is written as
"online: false/null + memo", never as a healthy default. Warnings are NOT decided here (the hub does, shared/infra-health.ts).
"""
import json, os, re, subprocess, sys, time, datetime, concurrent.futures as cf

HOME = os.path.expanduser("~")
OUT_DIR = os.environ.get("MSG_INFRA_DIR", os.path.join(HOME, ".local/state/msg-infra"))
OUT = os.path.join(OUT_DIR, "infra_health.json")
KST = datetime.timezone(datetime.timedelta(hours=9))
SSH = ["ssh", "-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2",
       "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "LogLevel=ERROR"]
LOCAL_MOUNTS = ["/", "/mnt/data", "/mnt/data2", "/mnt/t7", "/mnt/qbk1", "/mnt/qbk2", "/mnt/qbk3", "/mnt/qbk4", "/mnt/qbk5"]

# id, name, group, kind, how to reach (ssh target: alias or user@tailnet address), tailnet address (for online)
# NEVER add the old MacBook (100.110.43.111 / m4max / macbook-m4max here).
TARGETS = [
    {"id": "macbook", "name": "맥북 M4 Max", "group": "main", "kind": "mac", "ssh": "max-macbookpro", "ts": "100.106.182.94"},
    {"id": "macmini", "name": "맥미니", "group": "main", "kind": "mac", "ssh": "max@100.72.114.70", "ts": "100.72.114.70"},
    {"id": "obcollector", "name": "오더북 수집 AWS", "group": "collector", "kind": "linux", "ssh": "ob-collector", "ts": None},
    {"id": "han", "name": "빗썸 한 서버 (감시)", "group": "watch", "kind": "linux", "ssh": "bithumb-han", "ts": "100.107.12.14"},
    {"id": "bswife", "name": "빗썸 천억 서버 (감시)", "group": "watch", "kind": "linux", "ssh": "bithumb-bswife", "ts": "100.119.112.23"},
    # 2026-12-07 new Seoul servers (QUANT setup log): read through the existing ssh aliases, short timeout so a slow one
    # never stretches the 3-minute tick. Same fixed read-only command as every other Linux host.
    {"id": "quanthub", "name": "새 시세 허브", "group": "compute", "kind": "linux", "ssh": "quant-hub-max", "ts": None, "timeout": 15},
    {"id": "ttari", "name": "새 따리 서버", "group": "compute", "kind": "linux", "ssh": "nexus-ttari-max", "ts": None, "timeout": 15},
]
TS_LABELS = {  # tailnet address -> owner-facing name
    "100.125.168.94": "리눅스 서버", "100.106.182.94": "맥북 M4 Max", "100.72.114.70": "맥미니",
    "100.110.43.111": "옛 맥북", "100.107.12.14": "빗썸 한 서버", "100.119.112.23": "빗썸 천억 서버",
}
TS_KEY = {"100.125.168.94", "100.106.182.94", "100.72.114.70", "100.107.12.14", "100.119.112.23"}

# Backup jobs on this server (systemd --user, read with ONE `systemctl --user show`): last run, exit code, next run.
# The hub's 인프라 구조도 draws them as the backup chain. Read only: nothing is started, stopped or reset.
BACKUP_UNITS = ["nexus-coldbackup", "nexus-backup", "aws-qbk-backup", "msg-daily-backup", "trading-ledger-backup"]

# Extra read-only ssh targets that live outside the repo (host addresses never go into git): a JSON list of
# {"id","name","group","kind","ssh","ts"} in ~/.config/msg-infra/targets.json. Missing file = none.
EXTRA = os.path.join(HOME, ".config/msg-infra/targets.json")

# Local LLM box was handed over (2026-12-07). This collector no longer probes it.
# UGREEN NAS: mounts under these folders (rclone FUSE at ~/nas/archive and ~/nas/backup, or /mnt/nas/*).
# Only the mount point, fs type and share name are kept from /proc/mounts — never the source or the options (they can carry a login).
NAS_ROOTS = [os.path.expanduser(os.environ.get("MSG_INFRA_NAS_ROOT", "~/nas")), "/mnt/nas"]
# Research desk origin on this server. Loopback GET only; the URL is never written to the output file.
DESK_HEALTH = os.environ.get("MSG_INFRA_DESK_HEALTH", "http://127.0.0.1:8917/api/health")



def nas_roots():
    out = []
    for r in NAS_ROOTS:
        if r and r not in out:
            out.append(r)
    return out


def nas_share_name(path, roots=None):
    """Share name for a path under ~/nas or /mnt/nas. None if the path is not a NAS share."""
    path = (path or "").rstrip("/")
    for root in (roots or nas_roots()):
        root = (root or "").rstrip("/")
        if root and path.startswith(root + "/"):
            rest = path[len(root) + 1:]
            if rest and "/" not in rest and re.match(r"^[\w.-]+$", rest):
                return rest
    m = re.search(r"/nas/([^/]+)$", path)
    if m and re.match(r"^[\w.-]+$", m.group(1)):
        return m.group(1)
    return None


def now_iso():
    return datetime.datetime.now(KST).replace(microsecond=0).isoformat()


def gb(kib=None, b=None):
    return round((kib * 1024 if kib is not None else b) / 1e9, 1)


def run(cmd, timeout):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)


def cpu_pct(a, b):
    """/proc/stat first lines -> busy % between two samples."""
    fa = [int(x) for x in a.split()[1:]]
    fb = [int(x) for x in b.split()[1:]]
    ta, tb = sum(fa[:8]), sum(fb[:8])
    ia, ib = fa[3] + fa[4], fb[3] + fb[4]
    return None if tb <= ta else round(100.0 * ((tb - ta) - (ib - ia)) / (tb - ta), 1)


def parse_df(text, only=None):
    """`df -P -k` lines -> disks. used_pct follows df (used / (used + avail))."""
    disks, seen = [], set()
    for line in text.splitlines():
        f = line.split()
        if len(f) < 6 or not f[1].isdigit():
            continue
        dev, size, used, avail, mount = f[0], int(f[1]), int(f[2]), int(f[3]), f[5]
        if only is not None and mount not in only:
            continue
        if re.match(r"^/(boot|snap|run|sys|proc|dev)(/|$)", mount) or dev in seen:
            continue
        seen.add(dev)
        den = used + avail
        disks.append({"mount": mount, "size_gb": gb(size), "used_gb": gb(used), "avail_gb": gb(avail),
                      "used_pct": round(100.0 * used / den, 1) if den > 0 else None, "note": None})
    return disks


def mounted(path):
    try:
        with open("/proc/mounts") as f:
            return any(l.split()[1] == path for l in f if len(l.split()) > 1)
    except OSError:
        return False


def local_linux():
    d = {"id": "linux", "name": "리눅스 서버", "group": "main", "kind": "linux", "online": True, "reach": "local",
         "cpu_pct": None, "load1": None, "load5": None, "cores": os.cpu_count(), "mem_total_gb": None, "mem_avail_gb": None, "swap_pct": None,
         "disks": [], "memo": None, "measured_at": now_iso()}
    try:
        a = open("/proc/stat").readline()
        time.sleep(1.0)
        b = open("/proc/stat").readline()
        d["cpu_pct"] = cpu_pct(a, b)
        la = open("/proc/loadavg").read().split()
        d["load1"], d["load5"] = float(la[0]), float(la[1])
        mi = {l.split(":")[0]: int(l.split()[1]) for l in open("/proc/meminfo") if l.split(":")[0] in ("MemTotal", "MemAvailable", "SwapTotal", "SwapFree")}
        d["mem_total_gb"], d["mem_avail_gb"] = gb(mi["MemTotal"]), gb(mi["MemAvailable"])
        d["swap_pct"] = round(100.0 * (mi["SwapTotal"] - mi["SwapFree"]) / mi["SwapTotal"], 1) if mi["SwapTotal"] else None
    except Exception as e:  # a failed read is a null fact, never a made-up number
        d["memo"] = "일부 값을 읽지 못했어요: " + type(e).__name__
    for m in LOCAL_MOUNTS:
        if m != "/" and not mounted(m):
            d["disks"].append({"mount": m, "size_gb": None, "used_gb": None, "avail_gb": None, "used_pct": None, "note": "연결 안 됨"})
            continue
        try:
            r = run(["df", "-P", "-k", m], 8)
            got = parse_df(r.stdout)
            if got:
                got[0]["mount"] = m
                d["disks"].append(got[0])
            else:
                d["disks"].append({"mount": m, "size_gb": None, "used_gb": None, "avail_gb": None, "used_pct": None, "note": "읽지 못함"})
        except Exception:
            d["disks"].append({"mount": m, "size_gb": None, "used_gb": None, "avail_gb": None, "used_pct": None, "note": "읽지 못함(시간 초과)"})
    inodes(d["disks"])
    return d


def inodes(disks):
    """File-count fill (`df -P -i`) of the mounted local disks, one call. A disk can be "full" with free space left
    (qbk4, 2026-12-07: 6% used, inodes 97%). Unknown stays null."""
    live = [k["mount"] for k in disks if k.get("used_pct") is not None]
    for k in disks:
        k["inode_pct"] = None
    if not live:
        return
    try:
        r = run(["df", "-P", "-i"] + live, 8)
        rows = [l.split() for l in r.stdout.splitlines()[1:]]
        for k, f in zip(live, rows):
            if len(f) >= 6 and f[1].isdigit() and int(f[1]) > 0:
                next(x for x in disks if x["mount"] == k)["inode_pct"] = round(100.0 * int(f[2]) / int(f[1]), 1)
    except Exception:
        pass


def systemd_ts(v):
    """`Mon 2026-12-07 06:38:53 KST` -> ISO (KST), empty/n/a -> None."""
    m = re.search(r"(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})", v or "")
    return f"{m.group(1)}T{m.group(2)}+09:00" if m else None


def backup_jobs():
    """The backup units' last result, from systemd's own record. One local call, no journal reads."""
    out = {"as_of": now_iso(), "ok": False, "items": []}
    props = "Id,LoadState,ActiveState,Result,ExecMainStatus,ExecMainExitTimestamp,ExecMainStartTimestamp,LastTriggerUSec,NextElapseUSecRealtime"
    try:
        names = [u + ".service" for u in BACKUP_UNITS] + [u + ".timer" for u in BACKUP_UNITS]
        r = run(["systemctl", "--user", "show", "-p", props] + names, 8)
        blocks = [dict(l.split("=", 1) for l in b.splitlines() if "=" in l) for b in r.stdout.strip().split("\n\n")]
        by = {b.get("Id"): b for b in blocks}
        for u in BACKUP_UNITS:
            sv, tm = by.get(u + ".service", {}), by.get(u + ".timer", {})
            ran = systemd_ts(sv.get("ExecMainExitTimestamp")) or None
            out["items"].append({
                "unit": u, "active": sv.get("ActiveState") or None, "result": sv.get("Result") or None,
                "exit_status": int(sv["ExecMainStatus"]) if (sv.get("ExecMainStatus") or "").isdigit() and ran else None,
                "started_at": systemd_ts(sv.get("ExecMainStartTimestamp")), "finished_at": ran,
                "last_trigger": systemd_ts(tm.get("LastTriggerUSec")), "next_at": systemd_ts(tm.get("NextElapseUSecRealtime")),
                "known": bool(sv.get("Id")) and sv.get("LoadState", "loaded") != "not-found",
            })
        out["ok"] = True
    except Exception:
        pass
    return out


REMOTE_LINUX = ("nproc; cat /proc/loadavg; grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo; head -1 /proc/stat; sleep 1; head -1 /proc/stat; "
                "echo '==DF=='; df -P -k -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs 2>/dev/null")
REMOTE_MAC = ("sysctl -n hw.ncpu; sysctl -n hw.memsize; sysctl -n vm.loadavg; sysctl -n vm.swapusage; vm_stat; "
              "top -l 2 -n 0 -s 1 | grep 'CPU usage' | tail -1; echo '==DF=='; df -k /System/Volumes/Data")


def base(t):
    return {"id": t["id"], "name": t["name"], "group": t["group"], "kind": t["kind"], "online": None, "reach": "ssh",
            "cpu_pct": None, "load1": None, "load5": None, "cores": None, "mem_total_gb": None, "mem_avail_gb": None, "swap_pct": None,
            "disks": [], "memo": None, "measured_at": None}


def parse_linux(out):
    head, _, df = out.partition("==DF==")
    lines = head.strip().splitlines()
    cores = int(lines[0])
    la = lines[1].split()
    mem = {l.split(":")[0]: int(l.split()[1]) for l in lines[2:6]}
    cpu = cpu_pct(lines[6], lines[7])
    return {"cores": cores, "load1": float(la[0]), "load5": float(la[1]), "mem_total_gb": gb(mem["MemTotal"]),
            "mem_avail_gb": gb(mem["MemAvailable"]), "cpu_pct": cpu, "disks": parse_df(df),
            "swap_pct": round(100.0 * (mem["SwapTotal"] - mem["SwapFree"]) / mem["SwapTotal"], 1) if mem.get("SwapTotal") else None}


def parse_mac(out):
    head, _, df = out.partition("==DF==")
    lines = head.strip().splitlines()
    cores, memsize = int(lines[0]), int(lines[1])
    la = re.findall(r"[\d.]+", lines[2])
    sw = re.search(r"total = ([\d.]+)M\s+used = ([\d.]+)M", lines[3])
    swap_pct = round(100.0 * float(sw.group(2)) / float(sw.group(1)), 1) if sw and float(sw.group(1)) > 0 else None
    vm = head[head.index("Mach Virtual Memory"):]
    page = int(re.search(r"page size of (\d+)", vm).group(1))
    pg = lambda k: int(re.search(k + r":\s+(\d+)", vm).group(1))
    avail = (pg("Pages free") + pg("Pages inactive") + pg("Pages speculative")) * page
    m = re.search(r"CPU usage: ([\d.]+)% user, ([\d.]+)% sys", head)
    cpu = round(float(m.group(1)) + float(m.group(2)), 1) if m else None
    disks = []
    for line in df.splitlines():
        f = line.split()
        if len(f) >= 6 and f[1].isdigit():
            size, avail_k = int(f[1]), int(f[3])  # APFS: used% = (size - avail) / size, the container's real fill
            disks.append({"mount": "/ (내 파일)", "size_gb": gb(size), "used_gb": gb(size - avail_k), "avail_gb": gb(avail_k),
                          "used_pct": round(100.0 * (size - avail_k) / size, 1), "note": None})
    return {"cores": cores, "load1": float(la[0]), "load5": float(la[1]), "mem_total_gb": gb(b=memsize),
            "mem_avail_gb": gb(b=avail), "cpu_pct": cpu, "disks": disks, "swap_pct": swap_pct}


def remote(t):
    d = base(t)
    try:
        short = t.get("timeout")
        ssh = SSH if not short else [("ConnectTimeout=5" if x == "ConnectTimeout=8" else x) for x in SSH]
        r = run(ssh + [t["ssh"], REMOTE_MAC if t["kind"] == "mac" else REMOTE_LINUX], short or 40)
        if r.returncode != 0:
            raise RuntimeError("ssh 접속이 안 됐어요" if r.returncode == 255 else f"ssh 종료 {r.returncode}")
        d.update((parse_mac if t["kind"] == "mac" else parse_linux)(r.stdout))
        d["online"], d["measured_at"] = True, now_iso()
    except subprocess.TimeoutExpired:
        d["memo"] = "읽는 데 너무 오래 걸려서 건너뛰었어요"
    except Exception as e:
        d["memo"] = "읽지 못했어요 (" + (str(e) if isinstance(e, RuntimeError) else "값 형식이 달라요") + ")"
    return d


def tailnet():
    out = {"as_of": now_iso(), "ok": False, "error": None, "devices": []}
    try:
        r = run(["tailscale", "status", "--json"], 12)
        if r.returncode != 0:
            raise RuntimeError("tailscale 응답 없음")
        j = json.loads(r.stdout)
        peers = [dict(j["Self"], _self=True)] + list(j.get("Peer", {}).values())
        for p in peers:
            ip = (p.get("TailscaleIPs") or [""])[0]
            seen = p.get("LastSeen") or ""
            seen = None if seen.startswith("0001") else seen
            dns = (p.get("DNSName") or "").split(".")[0]
            host = p.get("HostName") or ""
            name = TS_LABELS.get(ip) or (dns if host in ("localhost", "") else host)
            if host.startswith("grokbot-user"):
                name = "Grok Bot 상자 (" + host[-4:] + ")"
            online = bool(p.get("Online")) or bool(p.get("_self"))
            out["devices"].append({"name": name, "os": p.get("OS") or None, "online": online, "last_seen": None if online else seen,
                                   "pinned": ip in TS_KEY, "_ip": ip, "_mname": (dns or host).lower()})
        out["ok"] = True
    except Exception as e:
        out["error"] = str(e) if isinstance(e, RuntimeError) else "tailscale status 를 읽지 못했어요"
    return out


def http_get(url, timeout=3):
    import urllib.request
    with urllib.request.urlopen(urllib.request.Request(url, method="GET"), timeout=timeout) as r:
        return r.read(512 * 1024).decode("utf-8", "replace")


def parse_metrics(text):
    """Prometheus text -> {name: value} for the llama.cpp counters (prefix dropped)."""
    out = {}
    for line in text.splitlines():
        if line.startswith("#"):
            continue
        f = line.split()
        if len(f) == 2:
            try:
                out[f[0].split(":", 1)[-1]] = float(f[1])
            except ValueError:
                pass
    return out


def llm_server(addr, port):
    """One llama-server, four GETs. Anything that does not answer stays null."""
    base = f"http://{addr}:{port}"
    s = {"up": False, "model": None, "slots_total": None, "slots_busy": None, "ctx": None, "now_per_s": None,
         "out_total": None, "out_seconds_total": None, "in_total": None, "processing": None, "deferred": None, "error": None}
    try:
        s["up"] = json.loads(http_get(base + "/health")).get("status") == "ok"
    except Exception as e:
        s["error"] = "응답 없음" if not isinstance(e, ValueError) else "응답 형식이 달라요"
        return s
    try:
        m = json.loads(http_get(base + "/v1/models"))
        ids = [x.get("id") for x in m.get("data", []) if isinstance(x, dict)] or [x.get("model") for x in m.get("models", []) if isinstance(x, dict)]
        s["model"] = next((str(i)[:60] for i in ids if i), None)
    except Exception:
        pass
    try:
        sl = [x for x in json.loads(http_get(base + "/slots")) if isinstance(x, dict)]
        s["slots_total"], s["slots_busy"] = len(sl), sum(1 for x in sl if x.get("is_processing"))
        s["ctx"] = max((int(x["n_ctx"]) for x in sl if isinstance(x.get("n_ctx"), int)), default=None)
    except Exception:
        pass
    try:
        mt = parse_metrics(http_get(base + "/metrics"))
        s["out_total"], s["out_seconds_total"], s["in_total"] = mt.get("tokens_predicted_total"), mt.get("tokens_predicted_seconds_total"), mt.get("prompt_tokens_total")
        s["processing"], s["deferred"] = mt.get("requests_processing"), mt.get("requests_deferred")
        # llama.cpp's live rate is "since the last /metrics read": only meaningful while something is being generated
        busy = (s["slots_busy"] or 0) > 0 or (s["processing"] or 0) > 0
        s["now_per_s"] = mt.get("predicted_tokens_seconds") if busy else None
    except Exception:
        pass
    return s


def llm(tn):
    """Kept in the file so an older hub can still parse the key. The box was handed over; we do not probe it."""
    return {"as_of": now_iso(), "ok": False, "reason": "로컬 LLM 장비는 인계되어 더 이상 읽지 않아요", "servers": []}


def desk():
    """Read-only GET of the research-desk health endpoint on loopback. No auth, no tokens, URL not stored."""
    import urllib.error, urllib.request
    out = {"as_of": now_iso(), "ok": False, "up": False, "status": None, "mode": None, "reason": None}
    url = DESK_HEALTH
    if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?/[-\w./]*$", url or ""):
        out["reason"] = "주소가 로컬이 아니어서 건너뛰었어요"
        return out
    try:
        req = urllib.request.Request(url, method="GET", headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=3) as r:
            out["status"] = int(getattr(r, "status", 200) or 200)
            raw = r.read(4096)
        body = {}
        try:
            body = json.loads(raw.decode("utf-8", "replace")) if raw else {}
        except ValueError:
            body = {}
        if isinstance(body, dict):
            mode = body.get("mode")
            out["mode"] = mode if isinstance(mode, str) and len(mode) <= 40 else None
        out["up"] = out["status"] == 200
        out["ok"] = True
        if not out["up"]:
            out["reason"] = f"HTTP {out['status']}"
    except urllib.error.HTTPError as e:
        out["status"] = int(e.code)
        out["ok"] = True
        out["reason"] = f"HTTP {e.code}"
    except Exception:
        out["ok"] = True
        out["reason"] = "응답 없음"
    return out


def nas():
    """Shares under ~/nas and /mnt/nas, including fuse.rclone. df is bounded by `timeout 5`. No mount = not connected."""
    roots = nas_roots()
    out = {"as_of": now_iso(), "ok": False, "root": any(os.path.isdir(r) for r in roots), "mounts": []}
    try:
        live = []
        with open("/proc/mounts") as f:
            for line in f:
                p = line.split()
                if len(p) < 3:
                    continue
                m, fs = p[1], p[2]
                name = nas_share_name(m, roots)
                if name:
                    live.append((m, fs, name))
        live = sorted(set(live))
        live_paths = {m for m, _, _ in live}
        pending = []
        for root in roots:
            if not os.path.isdir(root):
                continue
            for n in sorted(os.listdir(root)):
                m = os.path.join(root, n)
                if os.path.isdir(m) and m not in live_paths and nas_share_name(m, roots):
                    pending.append(m)
        for m in pending:
            out["mounts"].append({"mount": m, "name": nas_share_name(m, roots), "fs": None, "mounted": False, "size_gb": None, "used_gb": None, "avail_gb": None, "used_pct": None, "inode_pct": None, "note": "마운트 안 됨"})
        for m, fs, name in live:
            k = {"mount": m, "name": name, "fs": fs, "mounted": True, "size_gb": None, "used_gb": None, "avail_gb": None, "used_pct": None, "inode_pct": None, "note": None}
            try:
                r = run(["timeout", "5", "df", "-P", "-k", m], 7)
                got = parse_df(r.stdout)
                if got:
                    k.update({x: got[0][x] for x in ("size_gb", "used_gb", "avail_gb", "used_pct")})
                else:
                    k["note"] = "응답 없음 (5초)" if r.returncode == 124 else "읽지 못함"
                if got:
                    ri = run(["timeout", "5", "df", "-P", "-i", m], 7)
                    f = (ri.stdout.splitlines()[1:] or [""])[0].split()
                    if len(f) >= 6 and f[1].isdigit() and int(f[1]) > 0:
                        k["inode_pct"] = round(100.0 * int(f[2]) / int(f[1]), 1)
            except Exception:
                k["note"] = "응답 없음 (5초)"
            out["mounts"].append(k)
        out["ok"] = True
    except Exception:
        pass
    return out


def targets():
    out = list(TARGETS)
    try:
        for t in json.load(open(EXTRA)):
            if isinstance(t, dict) and all(k in t for k in ("id", "name", "group", "kind", "ssh")) and not re.search(r"100\.110\.43\.111|m4max", t["ssh"]):
                out.append({**t, "ts": t.get("ts")})
    except (OSError, ValueError):
        pass
    return out


def main():
    t0 = time.time()
    TG = targets()
    tn = tailnet()
    online_by_ip = {d["_ip"]: d["online"] for d in tn["devices"]}
    with cf.ThreadPoolExecutor(max_workers=len(TG) + 3) as ex:
        fut_local = ex.submit(local_linux)
        fut_jobs = ex.submit(backup_jobs)
        fut_llm = ex.submit(llm, tn)
        fut_nas = ex.submit(nas)
        fut_desk = ex.submit(desk)
        futs = [(t, ex.submit(remote, t)) for t in TG]
        devices = [fut_local.result()]
        for t, f in futs:
            d = f.result()
            if d["online"] is None:  # ssh failed: only the tailnet (if it knows the host) can say it is on or off. No tailnet entry
                # = unknown (null), never "off": a refused ssh key or a closed security group is not a dead machine.
                ts = online_by_ip.get(t["ts"]) if t["ts"] else None
                d["online"] = ts
                if ts and d["memo"] is None:
                    d["memo"] = "켜져 있는데 값을 읽지 못했어요"
            devices.append(d)
        jobs = fut_jobs.result()
        llm_doc, nas_doc, desk_doc = fut_llm.result(), fut_nas.result(), fut_desk.result()
    for d in tn["devices"]:
        d.pop("_ip", None)
        d.pop("_mname", None)
    doc = {"schema": "msg-infra-health/1", "generated_at": now_iso(), "took_ms": int((time.time() - t0) * 1000),
           "read_only": True, "devices": devices, "tailnet": tn, "jobs": jobs,
           "llm": llm_doc, "nas": nas_doc, "desk": desk_doc}
    os.makedirs(OUT_DIR, mode=0o700, exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)
    print(f"infra-health ok {len(devices)} devices, tailnet {len(tn['devices'])} ({'ok' if tn['ok'] else tn['error']}), {doc['took_ms']}ms")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never leave a half file; the hub keeps the last good one
        print("infra-health failed:", type(e).__name__, file=sys.stderr)
        sys.exit(1)
