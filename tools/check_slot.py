"""检查排队：全机同时只跑 1 份整套、2 份快速（内存宽裕时 3 份），多的等，先来先跑；领到名额就降成低优先级，免得抢正在用的窗口。只在 Windows 上排，别的系统直接跑。
别的仓库也可能用它排队：改路径、参数或退出码 75 之前，先告诉用它的人。

tools/check.py 和 tools/check_quick.py 的命令行自己会领。别的命令可以包着跑：
  python tools/check_slot.py full|quick [--wait 秒] -- <命令>
这个仓库里忘写前缀也会排（已经在排队里的不再领）：
  真要开浏览器的领 quick：node 这边在 tools/browser_helper.mjs 的 holdSlot（node --test 一次几个文件，每个开浏览器的文件各占一个），pytest 选中了带 browser 标记的在 tests/conftest.py
  pytest 没指定文件（或指到了全部文件）的领 full，也在 tests/conftest.py。只想跑几条就写上文件，不然 -k、-m 也按整套排
  光一个 node --test 领不了 full：它先起，不读这里的任何代码；里面开浏览器的文件照样各领各的 quick
  python tools/check_slot.py quick --hold  给 browser_helper.mjs 用：领到打印「领到」，一直占到 stdin 断开
退出码：那条命令的原样传回；75 等到上限也没轮到，没查，不算过也不算没过；64 参数不对；127 命令起不来。

名额和排的号都是系统文件锁，由那个进程自己拿着，子进程继承不到：进程没了（包括被强杀）系统马上放掉，它起的浏览器还活着也不占。
整套、快速各排各的。轮到了但内存不够，队首等着，后面的不越过。等到上限退出的号就没了，再来要重新排。
shortcut: 旧版脚本不认号，会插队，也不看第 3 份的门槛；各工作区都换成新版就没有了。
shortcut: 队首被挂起（不是退出）时后面的跟着等，到各自的上限退出 75；拿着闸门的那份被挂起也一样，整套和快速都会等着。真碰上再给号加心跳。
"""
import argparse
import os
import re
import subprocess
import sys
import threading
import time

SLOTS = {"full": 1, "quick": 3}  # 第 3 份快速要内存宽裕才放，见 MEMORY_THIRD
WAIT = {"full": 3600, "quick": 600}  # 秒
# 开跑前至少要有的 (空闲物理内存, 还能提交多少)，单位 G，两种共用。2026-12-22 实测一份的峰值（每 2 秒采一次整棵进程树）：
# 整套 1.3 / 2.2，快速 1.5 / 2.7；至少再留 2.5 / 2.3 给正在用的窗口。提交只剩 4.4G 的那天下午电脑已经卡了。
# 空闲物理内存的 4G 是 2026-12-22 主控定的（原来 3G），为了给主人正在用的窗口多留一点
MEMORY = (4, 5)
MEMORY_THIRD = (6, 8)  # 已经有两份快速在跑时：上面的门槛再留出一份快速的峰值
PEAK = {"full": (1.3, 2.2), "quick": (1.5, 2.7)}
# 秒。刚开跑的还没用上内存，读数看着是空的：这段时间里按 PEAK 从读数里扣掉
# shortcut: 60 是估的（2026-12-27 看两份快速，提交在 10～30 秒升到 1G 左右），一分钟后才到峰值的那部分没留；真碰上再按实际用量扣
RAMP = 60
EXIT_NO_TURN = 75
EXIT_USAGE = 64  # argparse 默认的 2 和 check.py 的「必查项被跳过」撞了
MARK = "WORKBENCH_CHECK_SLOT"  # 领到的进程给子进程带上：测试里又起一份检查时不再领，不然自己等自己
DIR = "WORKBENCH_CHECK_DIR"  # 测试用：换一个名额目录
POLL = 1
SAY_EVERY = 60
INFO_LEN = 512
LOCK_AT = 1 << 20  # 锁远处的一个字节：Windows 的锁连读也拦，「谁在跑」写在开头才读得到
# queue.lock 里一个字节一个号，锁着就是还在排，不写内容，所以没有残号。第 0 个字节是闸门：排号、看内存、领名额都要先锁上它。
# 闸门和号用同一个文件描述符：被强杀时一起放掉
GATE = 0
TICKETS = {"full": 1, "quick": 1 << 30}  # 各自从哪个字节排起
SPAN = 1 << 29


class Parser(argparse.ArgumentParser):
    def __init__(self, **kw):
        super().__init__(allow_abbrev=False, **kw)

    def error(self, message):
        self.exit(EXIT_USAGE, f"{self.format_usage()}参数不对：{message}\n")


def seconds(text: str) -> int:
    n = int(text)
    if n < 0:
        raise ValueError(text)
    return n


def memory_gb() -> tuple[float, float]:
    """(空闲物理内存, 还能提交多少)，单位 G。提交用满时，程序申请不到内存会直接崩。"""
    import ctypes
    from ctypes import wintypes

    class Status(ctypes.Structure):
        _fields_ = [("length", wintypes.DWORD), ("load", wintypes.DWORD)] + [
            (n, ctypes.c_ulonglong) for n in ("phys", "free_phys", "commit", "free_commit", "virt", "free_virt", "ext")]

    s = Status(length=ctypes.sizeof(Status))
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)):
        raise ctypes.WinError()
    return s.free_phys / 2**30, s.free_commit / 2**30


def _open(name: str) -> int:
    home = os.environ.get(DIR) or os.path.join(os.environ["LOCALAPPDATA"], "workbench-check")
    os.makedirs(home, exist_ok=True)
    return os.open(os.path.join(home, name), os.O_RDWR | os.O_CREAT | os.O_BINARY)  # os.open 开的默认不给子进程继承


def _lock(fd: int, at: int, n: int = 1) -> bool:
    """锁上从 at 起的 n 个字节；有一个被别人锁着就不锁，返回 False。"""
    import msvcrt

    os.lseek(fd, at, os.SEEK_SET)
    try:
        msvcrt.locking(fd, msvcrt.LK_NBLCK, n)
    except PermissionError:
        return False
    return True


def _unlock(fd: int, at: int, n: int = 1) -> None:
    import msvcrt

    os.lseek(fd, at, os.SEEK_SET)
    msvcrt.locking(fd, msvcrt.LK_UNLCK, n)


def _tickets(fd: int, lo: int, hi: int) -> list[int]:
    """[lo, hi) 里还有人拿着的号。没人的一整段锁一下就知道，一次跳过。要先拿着闸门。"""
    if _lock(fd, lo, hi - lo):
        _unlock(fd, lo, hi - lo)
        return []
    if hi - lo == 1:
        return [lo]
    mid = (lo + hi) // 2
    return _tickets(fd, lo, mid) + _tickets(fd, mid, hi)


def _running() -> dict[tuple[str, int], str]:
    """现在被占着的名额和里面写的「谁在跑」。只读不锁，不然旧版脚本正好来领会以为满了。"""
    found = {}
    for kind, n in SLOTS.items():
        for i in range(n):
            fd = _open(f"{kind}-{i}.lock")
            try:
                os.lseek(fd, LOCK_AT, os.SEEK_SET)
                try:
                    os.read(fd, 1)
                except PermissionError:  # 被别的进程锁着
                    os.lseek(fd, 0, os.SEEK_SET)
                    found[kind, i] = os.read(fd, INFO_LEN).decode("utf-8", "replace").strip() or "刚开始的一份"
            finally:
                os.close(fd)
    return found


def _just_started(info: str) -> bool:
    """从「谁在跑」里的开始时间算，旧版写的也认。"""
    m = re.search(r"(\d\d):(\d\d):(\d\d) 开始）$", info)
    if not m:
        return True
    h, mi, s = map(int, m.groups())
    now = time.localtime()
    return (now.tm_hour * 3600 + now.tm_min * 60 + now.tm_sec - h * 3600 - mi * 60 - s) % 86400 < RAMP  # 跨零点也对


def _try(queue: int, ticket: int | None, kind: str, workspace: str) -> tuple[int | None, int, str]:
    """拿着闸门时调：没号先排号，轮到了、有名额、内存够就领。返回 (领到的文件描述符或 None, 号, 为什么还没轮到)。"""
    base = TICKETS[kind]
    if ticket is None:
        ticket = max(_tickets(queue, base, base + SPAN), default=base - 1) + 1
        if not _lock(queue, ticket):
            raise RuntimeError("排不上号")
    ahead = len(_tickets(queue, base, ticket)) if ticket > base else 0
    running = _running()
    mine = [i for k, i in running if k == kind]
    why = []
    if mine:
        why.append("前面是 " + "、".join(running[kind, i] for i in mine))
    if ahead:
        why.append(f"前面还有 {ahead} 份在排")
    elif len(mine) < SLOTS[kind]:
        need_phys, need_commit = MEMORY_THIRD if len(mine) >= 2 else MEMORY
        fresh = [PEAK[k] for (k, _), info in running.items() if _just_started(info)]
        phys, commit = memory_gb()
        phys, commit = phys - sum(p for p, _ in fresh), commit - sum(c for _, c in fresh)
        if phys >= need_phys and commit >= need_commit:
            fd = _open(f"{kind}-{min(set(range(SLOTS[kind])) - set(mine))}.lock")
            if _lock(fd, LOCK_AT):
                os.lseek(fd, 0, os.SEEK_SET)
                os.write(fd, f"{workspace}（PID {os.getpid()}，{time.strftime('%H:%M:%S')} 开始）".encode().ljust(INFO_LEN))
                return fd, ticket, ""
            os.close(fd)
            why.append("名额刚被旧版脚本领走")
        else:
            why.append(f"内存不够，空闲 {phys:.1f}G（要 {need_phys}G）、还能提交 {commit:.1f}G（要 {need_commit}G）"
                       + (f"，已扣掉给刚开跑的 {len(fresh)} 份留的" if fresh else ""))
    return None, ticket, "；".join(why)


def claim(kind: str, workspace: str, wait: float) -> int:
    """轮到了、内存够、又有名额才返回锁着的文件描述符（一直开着，进程退出才放）；等满 wait 秒还不行就以 75 退出。"""
    start, said, ticket = time.monotonic(), None, None
    queue = _open("queue.lock")
    try:
        while True:
            why = "别人正在领名额"
            for _ in range(100):  # 每人只拿着闸门几毫秒，一会儿就到
                if _lock(queue, GATE):
                    fd, ticket, why = _try(queue, ticket, kind, workspace)
                    if fd is not None:
                        return fd
                    _unlock(queue, GATE)
                    break
                time.sleep(0.02)
            waited = time.monotonic() - start
            if said is None or waited - said >= SAY_EVERY or waited >= wait:
                print(f"排队：{why}，已等 {int(waited)} 秒", flush=True)
                said = waited
            if waited >= wait:
                # 收工钩子认这句原文，不要改字
                print(f"没轮到，这次没查（退出码 {EXIT_NO_TURN}）：等了 {int(waited)} 秒。不算通过，也不算没过", flush=True)
                sys.exit(EXIT_NO_TURN)
            time.sleep(min(POLL, wait - waited))
    finally:
        os.close(queue)  # 闸门和号一起放：领到了、到点了、出错了都不能再挡着后面的


def lower_priority() -> None:
    """之后起的子进程跟着低（Windows 只有「低于正常」和「空闲」两档会传给子进程）。已经是空闲档的不往上抬。"""
    import ctypes

    k, me = ctypes.windll.kernel32, ctypes.c_void_p(-1)  # -1 就是当前进程
    if k.GetPriorityClass(me) != subprocess.IDLE_PRIORITY_CLASS and not k.SetPriorityClass(me, subprocess.BELOW_NORMAL_PRIORITY_CLASS):
        print(f"没能降低优先级：{ctypes.WinError()}", flush=True)


def enter(kind: str, root: str, wait: int) -> int | None:
    """只放在命令行入口、开跑之前：领名额、降优先级、给子进程带标记。没轮到就退出，不会返回。返回领到的名额，关掉它就是提前让出来；没领就是 None。
    排队自己出错（目录没权限、读不到内存）不拦检查：说一声，这次不排队，照跑。被别人锁着不算出错。"""
    if os.name != "nt" or os.environ.get(MARK):
        return None
    fd = None
    try:
        fd = claim(kind, os.path.basename(os.path.abspath(root)), wait)
    except Exception as e:
        print(f"排队出错，这次不排队，直接跑：{type(e).__name__}: {e}", flush=True)
    os.environ[MARK] = "1"
    lower_priority()
    return fd


def hold(kind: str, wait: int) -> None:
    """替拿不了这种锁的进程（node）占着。那边一没（包括被强杀）stdin 就断，这边跟着退，还在排队时也一样。"""
    def follow():
        os.read(0, 1)
        os._exit(0)

    threading.Thread(target=follow, daemon=True).start()
    enter(kind, os.getcwd(), wait)
    print("领到", flush=True)
    threading.Event().wait()


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    mine, cmd = sys.argv[1:], []
    if "--" in mine:
        i = mine.index("--")
        mine, cmd = mine[:i], mine[i + 1:]
    p = Parser(usage="check_slot.py full|quick [--wait 秒] -- <命令>")
    p.add_argument("kind", choices=SLOTS)
    p.add_argument("--wait", type=seconds)
    p.add_argument("--hold", action="store_true")
    args = p.parse_args(mine)
    if args.hold and not cmd:
        # 一次 node --test 几十个文件，后面的排在自己人后面，等 quick 的 10 分钟不够
        hold(args.kind, WAIT["full"] if args.wait is None else args.wait)
    if not cmd or args.hold:
        p.error("-- 后面要有命令")
    enter(args.kind, os.getcwd(), WAIT[args.kind] if args.wait is None else args.wait)
    try:
        rc = subprocess.run(cmd).returncode
    except OSError as e:
        print(f"起不来 {cmd[0]}：{e}", flush=True)
        return 127
    return rc - (1 << 32) if rc >= 1 << 31 else rc  # 崩溃的退出码超过 2^31，sys.exit 只认有符号的，直接给会变成 -1


if __name__ == "__main__":
    sys.exit(main())
