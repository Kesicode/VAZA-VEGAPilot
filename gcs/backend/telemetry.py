"""VEGAPILOT telemetry v1 framing and validation."""

import json
import math
from collections.abc import Iterator

MAX_FRAME_BYTES = 1024
UINT32_MASK = (1 << 32) - 1


def uint32(value):
    if type(value) is not int or not 0 <= value <= UINT32_MASK:
        raise ValueError("Expected a uint32")
    return value


def number(value):
    if type(value) not in (int, float) or not -1e12 <= value <= 1e12:
        raise ValueError("Expected a finite telemetry measurement")
    return float(value)


def vector(value, size):
    if not isinstance(value, list) or len(value) != size:
        raise ValueError("Invalid vector length")
    return [number(item) for item in value]


def decode_frame(line: bytes) -> dict:
    if not 0 < len(line) <= MAX_FRAME_BYTES:
        raise ValueError("Invalid frame length")
    frame = json.loads(line)
    if not isinstance(frame, dict) or uint32(frame.get("version")) != 1:
        raise ValueError("Unsupported telemetry protocol")
    device = frame.get("device")
    if not isinstance(device, str) or not 1 <= len(device) <= 64 or not device.isprintable():
        raise ValueError("Invalid device identity")
    output = {
        "version": 1,
        "device": device,
        "seq": uint32(frame.get("seq")),
        "timestamp_us": uint32(frame.get("timestamp_us")),
        "accel_mps2": vector(frame.get("accel_mps2"), 3),
        "gyro_rad_s": vector(frame.get("gyro_rad_s"), 3),
        "attitude_rad": vector(frame.get("attitude_rad"), 3),
        "quaternion": vector(frame.get("quaternion"), 4),
        "estimator_status": uint32(frame.get("estimator_status")),
    }
    for key in ("imu_valid", "attitude_valid", "gravity_aided", "heading_valid"):
        if type(frame.get(key)) is not bool:
            raise ValueError("Missing or invalid quality flag")
        output[key] = frame[key]
    if output["estimator_status"] > 4:
        raise ValueError("Unknown estimator status")
    if output["attitude_valid"] and (
        not output["imu_valid"]
        or output["estimator_status"] != 0
        or not math.isclose(math.hypot(*output["quaternion"]), 1.0, abs_tol=0.02)
    ):
        raise ValueError("Inconsistent attitude")
    if not output["attitude_valid"] and (output["heading_valid"] or output["gravity_aided"]):
        raise ValueError("Inconsistent attitude quality")

    voltage = frame.get("battery_voltage_v")
    current = frame.get("battery_current_a")
    output["battery_voltage_v"] = None if voltage is None else number(voltage)
    output["battery_current_a"] = None if current is None else number(current)
    if output["battery_voltage_v"] is not None and output["battery_voltage_v"] < 0:
        raise ValueError("Invalid battery voltage")
    return output


def forward_distance(previous: int, current: int) -> int:
    distance = (current - previous) & UINT32_MASK
    if not 0 < distance < (1 << 31):
        raise ValueError("Repeated or out-of-order telemetry")
    return distance


class LineFramer:
    """Reassemble LF-delimited frames and recover after overlong lines."""

    def __init__(self):
        self.pending = bytearray()
        self.discarding = False
        self.rejected = 0

    def feed(self, chunk: bytes) -> Iterator[bytes]:
        lines = chunk.split(b"\n")
        for index, fragment in enumerate(lines):
            finished = index < len(lines) - 1
            if not self.discarding:
                if len(self.pending) + len(fragment) <= MAX_FRAME_BYTES:
                    self.pending.extend(fragment)
                    if finished:
                        yield bytes(self.pending)
                        self.pending.clear()
                else:
                    self.rejected += 1
                    self.pending.clear()
                    self.discarding = True
            if finished:
                self.discarding = False
