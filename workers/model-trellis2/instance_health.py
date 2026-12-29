"""Host memory and task liveness. Standard library only.

  read_memory()        what the process holds against its memory limit
  trim_heap()          returns freed memory to the kernel after each job
  should_recycle()     whether to restart between jobs, before memory runs out
  task_is_orphaned()   whether the instance running a task has died
"""

from __future__ import annotations

import ctypes
import ctypes.util
import os
from dataclasses import dataclass
from typing import Optional

# A live task rewrites its record this often, and a queued or running record that
# has not changed for ORPHAN_AFTER_SECS belongs to an instance that died.
HEARTBEAT_SECS = 30.0
ORPHAN_AFTER_SECS = 180.0

# Restart between jobs once this share of the memory limit is in use. 0 is off.
RECYCLE_FRACTION = float(os.environ.get("MEMORY_RECYCLE_FRACTION") or "0")
# ...and at least this much more is in use than after loading. Without it, a host
# that is nearly full from the start would restart after every job.
RECYCLE_MIN_GROWTH = 0.15

_CGROUP_V2 = "/sys/fs/cgroup"
_CGROUP_V1 = "/sys/fs/cgroup/memory"
_MEMINFO = "/proc/meminfo"


@dataclass(frozen=True)
class MemorySample:
    used_bytes: int
    limit_bytes: int
    source: str

    @property
    def fraction(self) -> float:
        return self.used_bytes / self.limit_bytes if self.limit_bytes else 0.0

    def describe(self) -> str:
        gib = 1024 ** 3
        return (
            f"{self.used_bytes / gib:.1f}/{self.limit_bytes / gib:.1f} GiB "
            f"({self.fraction:.0%}, {self.source})"
        )


def _read(path: str) -> Optional[str]:
    try:
        with open(path, encoding="ascii") as fh:
            return fh.read()
    except OSError:
        return None


def _stat_fields(text: str) -> dict[str, int]:
    fields: dict[str, int] = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1].isdigit():
            fields[parts[0].rstrip(":")] = int(parts[1])
    return fields


def _from_cgroup_v2(root: str) -> Optional[MemorySample]:
    stat, limit = _read(os.path.join(root, "memory.stat")), _read(os.path.join(root, "memory.max"))
    if stat is None or limit is None or not limit.strip().isdigit():
        return None
    fields = _stat_fields(stat)
    if "anon" not in fields:
        return None
    # anon is the process heap and shmem is tmpfs. Page cache is left out: the
    # kernel reclaims it before it runs out of memory.
    return MemorySample(fields["anon"] + fields.get("shmem", 0), int(limit.strip()), "cgroup2")


def _from_cgroup_v1(root: str) -> Optional[MemorySample]:
    stat = _read(os.path.join(root, "memory.stat"))
    limit = _read(os.path.join(root, "memory.limit_in_bytes"))
    if stat is None or limit is None or not limit.strip().isdigit():
        return None
    fields = _stat_fields(stat)
    if "total_rss" not in fields:
        return None
    limit_bytes = int(limit.strip())
    # An unlimited v1 group reports a number near 2**63.
    if limit_bytes >= 1 << 60:
        return None
    return MemorySample(fields["total_rss"] + fields.get("total_shmem", 0), limit_bytes, "cgroup1")


def _from_meminfo(path: str) -> Optional[MemorySample]:
    text = _read(path)
    if text is None:
        return None
    fields = _stat_fields(text)
    total, available = fields.get("MemTotal"), fields.get("MemAvailable")
    if not total or available is None:
        return None
    # /proc/meminfo is in KiB. MemAvailable already discounts reclaimable cache.
    return MemorySample((total - available) * 1024, total * 1024, "meminfo")


def read_memory(
    cgroup_v2_root: str = _CGROUP_V2,
    cgroup_v1_root: str = _CGROUP_V1,
    meminfo_path: str = _MEMINFO,
) -> Optional[MemorySample]:
    """Memory in use against the container's limit, or the machine's without one.

    Returns None when neither can be read.
    """
    for reader, arg in (
        (_from_cgroup_v2, cgroup_v2_root),
        (_from_cgroup_v1, cgroup_v1_root),
        (_from_meminfo, meminfo_path),
    ):
        try:
            sample = reader(arg)
        except (ValueError, ZeroDivisionError):
            sample = None
        if sample is not None and sample.limit_bytes > 0:
            return sample
    return None


def should_recycle(
    current: Optional[MemorySample],
    baseline: Optional[MemorySample],
    threshold: float = RECYCLE_FRACTION,
    min_growth: float = RECYCLE_MIN_GROWTH,
) -> bool:
    """True when memory is nearly full and has grown since the model was loaded."""
    if threshold <= 0 or current is None or baseline is None:
        return False
    return current.fraction >= threshold and current.fraction - baseline.fraction >= min_growth


_libc = None


def trim_heap() -> bool:
    """Hand freed heap pages back to the kernel (glibc malloc_trim).

    Returns False on a libc without malloc_trim (musl, macOS), where there is
    nothing to do. Never raises.
    """
    global _libc
    try:
        if _libc is None:
            _libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
        trim = getattr(_libc, "malloc_trim", None)
        if trim is None:
            return False
        trim.argtypes = [ctypes.c_size_t]
        trim.restype = ctypes.c_int
        trim(0)
        return True
    except OSError:
        return False


def task_is_orphaned(
    status: Optional[str],
    updated_at: object,
    now: float,
    orphan_after: float = ORPHAN_AFTER_SECS,
) -> bool:
    """True when a queued or running record has gone stale.

    A record without a usable timestamp cannot prove it is alive, so it counts
    as stale.
    """
    if status not in ("queued", "running"):
        return False
    if isinstance(updated_at, bool) or not isinstance(updated_at, (int, float)):
        return True
    return now - updated_at > orphan_after
