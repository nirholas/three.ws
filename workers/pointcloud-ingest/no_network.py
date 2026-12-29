"""Run a program that cannot open network connections.

Scans can name addresses: in XML inside an E57 file, or in place of a coordinate
system. The libraries under PDAL would fetch them from inside your network, so
PDAL runs behind a kernel filter that refuses every socket except local ones.
"""

from __future__ import annotations

import ctypes
import errno
import platform
import struct

_SOCKET_CALL = {"x86_64": (0xC000003E, 41), "aarch64": (0xC00000B7, 198)}
_PR_SET_NO_NEW_PRIVS, _PR_SET_SECCOMP, _FILTER_MODE = 38, 22, 2
_ALLOW, _REFUSE, _KILL = 0x7FFF0000, 0x00050000 | errno.EACCES, 0x80000000
_LOAD, _EQUAL, _AT_LEAST, _RETURN = 0x20, 0x15, 0x35, 0x06
_AF_UNIX = 1


class _Program(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


def _build() -> bytes:
    arch, socket_call = _SOCKET_CALL[platform.machine()]
    steps = [
        (_LOAD, 0, 0, 4),                    # which instruction set is calling
        (_EQUAL, 1, 0, arch),
        (_RETURN, 0, 0, _KILL),
        (_LOAD, 0, 0, 0),                    # which system call
        (_AT_LEAST, 0, 1, 0x40000000),       # the x32 numbering would slip past
        (_RETURN, 0, 0, _KILL),
        (_EQUAL, 0, 3, socket_call),
        (_LOAD, 0, 0, 16),                   # its first argument, the address family
        (_EQUAL, 1, 0, _AF_UNIX),
        (_RETURN, 0, 0, _REFUSE),
        (_RETURN, 0, 0, _ALLOW),
    ]
    return b"".join(struct.pack("<HBBI", *step) for step in steps)


# Built once here: very little is safe to do between fork and exec.
_code = ctypes.create_string_buffer(_build())
_program = _Program(len(_code.raw) // 8, ctypes.addressof(_code))
_libc = ctypes.CDLL(None, use_errno=True)


def forbid_network() -> None:
    """For subprocess's preexec_fn. The program and everything it starts stay behind the filter."""
    if _libc.prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) or _libc.prctl(_PR_SET_SECCOMP, _FILTER_MODE, ctypes.byref(_program), 0, 0):
        raise OSError(ctypes.get_errno(), "could not switch off the network")
