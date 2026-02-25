import os
import socket
import asyncio
import logging
import subprocess

logger = logging.getLogger(__name__)

_lock = asyncio.Lock()
_DISPLAY = ":1"


def _is_port_open(port: int) -> bool:
    """Check if a TCP port is accepting connections on localhost."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


async def reset_display() -> None:
    """Kill all processes on display :1 and start a fresh desktop stack."""
    async with _lock:
        loop = asyncio.get_running_loop()

        await loop.run_in_executor(
            None,
            lambda: subprocess.run(
                "lsof -t /tmp/.X11-unix/X1 2>/dev/null | xargs -r kill -9;"
                " pkill -9 -f 'Xvfb :1' 2>/dev/null || true;"
                " pkill -9 -f 'x11vnc.*:1' 2>/dev/null || true;"
                " pkill -9 -f mutter 2>/dev/null || true;"
                " pkill -9 -f tint2 2>/dev/null || true",
                shell=True,
            ),
        )
        await asyncio.sleep(1)

        for path in ["/tmp/.X1-lock", "/tmp/.X11-unix/X1"]:
            try:
                os.remove(path)
            except OSError:
                pass

        w = os.environ.get("WIDTH", "1024")
        h = os.environ.get("HEIGHT", "768")
        subprocess.Popen(
            [
                "Xvfb",
                _DISPLAY,
                "-ac",
                "-screen",
                "0",
                f"{w}x{h}x24",
                "-retro",
                "-dpi",
                "96",
                "-nolisten",
                "tcp",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        for _ in range(30):
            r = await loop.run_in_executor(
                None,
                lambda: subprocess.run(
                    ["xdpyinfo", "-display", _DISPLAY],
                    capture_output=True,
                ),
            )
            if r.returncode == 0:
                break
            await asyncio.sleep(0.3)

        env = {**os.environ, "DISPLAY": _DISPLAY}
        subprocess.Popen(
            ["mutter", "--replace", "--sm-disable"],
            env={**env, "XDG_SESSION_TYPE": "x11"},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        subprocess.Popen(
            ["tint2", "-c", os.path.expanduser("~/.config/tint2/tint2rc")],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        subprocess.Popen(
            [
                "x11vnc",
                "-display",
                _DISPLAY,
                "-forever",
                "-shared",
                "-wait",
                "50",
                "-rfbport",
                "5900",
                "-nopw",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        for _ in range(30):
            ready = await loop.run_in_executor(None, lambda: _is_port_open(5900))
            if ready:
                break
            await asyncio.sleep(0.3)

        logger.info("Display %s reset complete", _DISPLAY)
