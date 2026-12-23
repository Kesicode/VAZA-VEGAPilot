"""Local ground station. USB sessions receive telemetry without writing commands."""

import asyncio
import os
import time
from pathlib import Path
from urllib.parse import urlparse

import serial
from anyio import CancelScope
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from serial.tools import list_ports

from .telemetry import LineFramer, decode_frame, forward_distance

ROOT = Path(__file__).resolve().parents[2]
SIL_PATH = ROOT / "build-sim" / ("vega_sil.exe" if os.name == "nt" else "vega_sil")
FRAME_INTERVAL = 0.1
STALE_AFTER = 1.5
BAUD_RATES = {57600, 115200, 230400}
app = FastAPI(title="VEGAPILOT Ground Station", docs_url=None, redoc_url=None)


def serial_ports():
    return sorted(list_ports.comports(), key=lambda port: port.device)


@app.get("/api/ports")
def available_ports():
    return [
        {"device": port.device, "description": port.description}
        for port in serial_ports()
    ]


def open_serial(port: str, baud: int):
    connection = serial.Serial(baudrate=baud, timeout=0.2, exclusive=True)
    connection.dtr = False
    connection.rts = False
    connection.port = port
    connection.open()
    return connection


def read_serial(connection):
    return connection.read(max(1, min(connection.in_waiting, 1024)))


async def stream_sim(socket, scenario: str):
    if not SIL_PATH.is_file():
        await socket.send_json({"type": "error", "message": "Build vega_sil before starting simulation."})
        return
    child = await asyncio.create_subprocess_exec(
        str(SIL_PATH), scenario,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, limit=2048,
    )
    try:
        clock = asyncio.get_running_loop()
        deadline = clock.time()
        while True:
            child.stdin.write(b"\n")
            await child.stdin.drain()
            line = await asyncio.wait_for(child.stdout.readline(), timeout=2)
            if not line:
                raise ValueError("The C simulator stopped producing telemetry.")
            frame = decode_frame(line.rstrip(b"\r\n"))
            await socket.send_json({
                "type": "telemetry", "source": "SIM", "frame": frame,
                "received_at_ms": time.time_ns() // 1_000_000,
                "rejected": 0, "dropped": 0,
            })
            deadline = max(deadline + FRAME_INTERVAL, clock.time())
            await asyncio.sleep(deadline - clock.time())
    finally:
        child.stdin.close()
        with CancelScope(shield=True):
            try:
                await asyncio.wait_for(child.wait(), timeout=1)
            except TimeoutError:
                if child.returncode is None:
                    child.kill()
                await child.wait()


async def stream_usb(socket, port: str, baud: int):
    if baud not in BAUD_RATES or port not in {entry.device for entry in await asyncio.to_thread(serial_ports)}:
        raise ValueError("Select an available serial port and supported baud rate.")
    connection = await asyncio.to_thread(open_serial, port, baud)
    framer = LineFramer()
    last_frame = None
    last_seen = None
    last_status = 0.0
    rejected = 0
    dropped = 0
    clock = asyncio.get_running_loop()
    try:
        while True:
            chunk = await asyncio.to_thread(read_serial, connection)
            for line in framer.feed(chunk):
                try:
                    frame = decode_frame(line)
                    if last_frame is not None:
                        if frame["device"] != last_frame["device"]:
                            raise ValueError("Device identity changed")
                        distance = forward_distance(last_frame["seq"], frame["seq"])
                        forward_distance(last_frame["timestamp_us"], frame["timestamp_us"])
                        dropped += distance - 1
                except (ValueError, RecursionError):
                    rejected += 1
                    continue
                last_frame = frame
                last_seen = clock.time()
                await socket.send_json({
                    "type": "telemetry", "source": "USB", "frame": frame,
                    "received_at_ms": time.time_ns() // 1_000_000,
                    "rejected": rejected + framer.rejected, "dropped": dropped,
                })
            now = clock.time()
            if now - last_status >= 0.5:
                state = "waiting" if last_seen is None else "live"
                if last_seen is not None and now - last_seen > STALE_AFTER:
                    state = "stale"
                await socket.send_json({
                    "type": "status", "state": state,
                    "rejected": rejected + framer.rejected, "dropped": dropped,
                })
                last_status = now
    finally:
        with CancelScope(shield=True):
            await asyncio.to_thread(connection.close)


@app.websocket("/ws")
async def telemetry(socket: WebSocket):
    origin = socket.headers.get("origin")
    if origin and origin not in {
        "http://127.0.0.1:8000", "http://localhost:8000",
        "http://127.0.0.1:5173", "http://localhost:5173",
    }:
        await socket.close(code=1008)
        return
    if urlparse("//" + socket.headers.get("host", "")).hostname not in {"127.0.0.1", "localhost", "testserver"}:
        await socket.close(code=1008)
        return

    await socket.accept()
    params = socket.query_params
    source = params.get("source", "sim")
    try:
        if source == "sim" and params.get("scenario") in {"level", "tilt"}:
            await stream_sim(socket, params["scenario"])
        elif source == "usb":
            try:
                baud = int(params.get("baud", "115200"))
            except ValueError as exc:
                raise ValueError("Invalid baud rate.") from exc
            await stream_usb(socket, params.get("port", ""), baud)
        else:
            raise ValueError("Select a supported source and scenario.")
    except (WebSocketDisconnect, BrokenPipeError, ConnectionResetError):
        return
    except (OSError, ValueError, TimeoutError) as exc:
        message = str(exc) or "Telemetry source timed out."
        try:
            await socket.send_json({"type": "error", "message": message})
        except WebSocketDisconnect:
            return
    await socket.close()


frontend = ROOT / "gcs" / "frontend" / "dist"
if frontend.is_dir():
    app.mount("/", StaticFiles(directory=frontend, html=True), name="dashboard")
