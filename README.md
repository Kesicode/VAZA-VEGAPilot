# VEGAPILOT Ground Station

Team VAZA's local browser dashboard for monitoring flight-controller telemetry. It runs deterministic C99 estimator scenarios in software-in-the-loop (SIL) and can listen on a Windows COM port for compatible USB-C telemetry. The dashboard displays attitude, sensor data, link quality and battery measurements when the source publishes them.

## Run on Windows

Install Python, Node.js, and a native C toolchain with CMake and Ninja. Run from the repository root in PowerShell. If you use w64devkit, put its actual `bin` directory on PATH for this session.

```powershell
cmake -S . -B build-sim -G Ninja -DCMAKE_BUILD_TYPE=Release -DVEGAPILOT_TARGET=SIM
cmake --build build-sim
python -m venv .venv
& ./.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
Push-Location gcs/frontend
try {
    npm.cmd ci
    npm.cmd run build
} finally {
    Pop-Location
}
& ./.venv/Scripts/python.exe -m uvicorn gcs.backend.main:app --host 127.0.0.1 --port 8000
```

Open [the ground station](http://127.0.0.1:8000). The roll/pitch scenario starts automatically. Select **Stationary level** and **Start simulation** to switch scenarios. **Disconnect** ends the source session. The backend starts the actual C executable and advances 25 estimator samples per displayed frame.

For USB-C bench monitoring, select **USB-C**, refresh the port list, choose the controller's COM port and configured baud rate, and select **Connect USB**. The controller must transmit [VEGAPILOT telemetry v1](documentation/TELEMETRY.md) for the dashboard to display live data. The serial adapter receives frames only. The ARIES v3 firmware publisher and physical USB validation are pending. Confirm voltage and charging information from a reporting sensor, BMS or charger.

## Verify

```powershell
ctest --test-dir build-sim --output-on-failure
& ./.venv/Scripts/python.exe -m unittest discover -s tests -v
Push-Location gcs/frontend
try { npm.cmd run build } finally { Pop-Location }
```

The C tests cover held attitude, bias and noise, invalid samples, timing gaps, timestamp rollover and gyro-only propagation. The Python tests exercise the real SIL executable, WebSocket streaming, frame validation and the USB adapter with a test serial source.

## Repository layout

- `firmware/estimator` has the portable C99 attitude filter and data contract.
- `simulation` drives the actual estimator with deterministic FRD IMU samples.
- `gcs/backend` lists ports and streams validated telemetry over WebSocket.
- `gcs/frontend` is the React/TypeScript browser dashboard.

INAV and FeroFlyF405 served as references for separating the serial transport, firmware protocol and dashboard. VAZA includes original project code and uses individually licensed dependencies through pip and npm. This project is MIT licensed.
