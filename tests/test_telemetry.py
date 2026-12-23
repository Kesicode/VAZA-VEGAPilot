import asyncio
import json
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from gcs.backend import main
from gcs.backend.telemetry import LineFramer, MAX_FRAME_BYTES, decode_frame, forward_distance


def frame_bytes(**overrides):
    frame = {
        "version": 1, "device": "Test instrument", "seq": 0, "timestamp_us": 500,
        "imu_valid": True, "attitude_valid": True, "gravity_aided": True,
        "heading_valid": False, "estimator_status": 0, "quaternion": [1, 0, 0, 0],
        "accel_mps2": [0, 0, -9.80665], "gyro_rad_s": [0, 0, 0],
        "attitude_rad": [0, 0, 0],
    }
    return json.dumps(frame | overrides).encode() + b"\r\n"


class TelemetryTests(unittest.TestCase):
    def test_framing_recovers_after_fragment_and_oversize(self):
        framer = LineFramer()
        data = frame_bytes()
        self.assertEqual(list(framer.feed(data[:40])), [])
        self.assertEqual(list(framer.feed(data[40:])), [data[:-1]])
        self.assertEqual(list(framer.feed(b"x" * (MAX_FRAME_BYTES + 1))), [])
        self.assertEqual(list(framer.feed(b"tail\n" + data)), [data[:-1]])
        self.assertEqual(framer.rejected, 1)

    def test_rejects_invalid_data(self):
        for fields in (
            {"version": 2}, {"seq": True}, {"timestamp_us": -1},
            {"gravity_aided": "true"}, {"accel_mps2": [0, 1, float("nan")]},
            {"quaternion": [0, 0, 0, 0]}, {"device": "\x00"},
            {"battery_voltage_v": -1}, {"estimator_status": 3},
        ):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                decode_frame(frame_bytes(**fields))
        self.assertIsNone(decode_frame(frame_bytes())["battery_voltage_v"])
        self.assertEqual(decode_frame(frame_bytes(battery_current_a=-2))["battery_current_a"], -2)

    def test_sequence_rollover_and_ordering(self):
        self.assertEqual(forward_distance(0xFFFFFFFF, 0), 1)
        for old, new in ((1, 0), (0, 0), (0, 0x80000000)):
            with self.assertRaises(ValueError):
                forward_distance(old, new)

    def test_c_sil_is_deterministic_and_reports_actual_attitude(self):
        def scenario():
            return subprocess.check_output(
                [main.SIL_PATH, "tilt"], input=b"\n" * 30, timeout=5,
            )

        raw = scenario()
        self.assertEqual(raw, scenario())
        frames = [decode_frame(line) for line in raw.splitlines()]
        self.assertEqual(len(frames), 30)
        self.assertEqual(frames[0]["timestamp_us"], 96000)
        self.assertEqual(frames[1]["timestamp_us"] - frames[0]["timestamp_us"], 100000)
        self.assertTrue(all(item["attitude_valid"] for item in frames))
        self.assertGreater(frames[-1]["attitude_rad"][0], 0.2)
        self.assertGreater(frames[-1]["attitude_rad"][1], 0.07)

    def test_sim_websocket_and_origin_guard(self):
        with TestClient(main.app) as client:
            with client.websocket_connect("/ws?source=sim&scenario=level") as ws:
                packet = ws.receive_json()
                self.assertEqual(packet["source"], "SIM")
                self.assertEqual(packet["frame"]["attitude_rad"], [0.0, 0.0, 0.0])
            with self.assertRaises(WebSocketDisconnect):
                with client.websocket_connect(
                    "/ws?source=usb", headers={"origin": "https://example.invalid"}
                ):
                    pass

    def test_usb_reports_valid_data_and_stale_state(self):
        data = frame_bytes(seq=15, timestamp_us=1000, battery_voltage_v=12.4)
        chunks = [
            b"{broken}\r\n" + data[:23],
            data[23:] + data,
            frame_bytes(seq=17, timestamp_us=2000, battery_voltage_v=12.3),
        ]
        received = []
        connection = SimpleNamespace(closed=False)
        def close():
            connection.closed = True
        connection.close = close

        class EndStream(Exception):
            pass

        async def send_json(message):
            received.append(message)
            if message.get("state") == "stale":
                raise EndStream

        def read(connection):
            if chunks:
                return chunks.pop(0)
            return b""

        with (
            patch.object(main, "serial_ports", return_value=[SimpleNamespace(device="COMTEST")]),
            patch.object(main, "open_serial", return_value=connection),
            patch.object(main, "read_serial", side_effect=read),
            patch.object(main, "STALE_AFTER", 0.001),
            self.assertRaises(EndStream),
        ):
            asyncio.run(asyncio.wait_for(
                main.stream_usb(SimpleNamespace(send_json=send_json), "COMTEST", 115200),
                timeout=3,
            ))

        telemetry = [item for item in received if item["type"] == "telemetry"]
        self.assertEqual([item["frame"]["seq"] for item in telemetry], [15, 17])
        self.assertEqual(telemetry[0]["frame"]["battery_voltage_v"], 12.4)
        self.assertEqual(telemetry[-1]["rejected"], 2)
        self.assertEqual(telemetry[-1]["dropped"], 1)
        self.assertTrue(connection.closed)
