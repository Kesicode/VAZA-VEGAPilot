# References and dependencies

INAV's serial port and protocol architecture and FeroFlyF405's board-to-firmware integration informed the design. Their firmware, PCB files and UI assets are outside the VAZA source tree. [INAV, GPL-3.0](https://github.com/iNavFlight/inav) · [FeroFlyF405, CERN-OHL-P-2.0](https://github.com/Ozonised/FeroFlyF405)

The portable estimator relies on the C99 standard library. The ground station installs its dependencies with pip and npm. Direct Python versions are in [requirements.txt](../requirements.txt) and [requirements-dev.txt](../requirements-dev.txt). The frontend records versions and resolved packages in [package-lock.json](../gcs/frontend/package-lock.json).

| Dependency | License | Purpose |
| --- | --- | --- |
| FastAPI | MIT | HTTP API and WebSocket endpoint |
| AnyIO | MIT | Cancellation-safe transport cleanup |
| Uvicorn | BSD-3-Clause | Local ASGI server |
| websockets | BSD-3-Clause | WebSocket transport |
| pySerial | BSD-3-Clause | Windows COM enumeration and serial reads |
| HTTPX | BSD-3-Clause | ASGI test client |
| React and React DOM | MIT | Dashboard rendering |
| Lucide React | ISC and MIT | Interface icons |
| TypeScript | Apache-2.0 | Frontend type checking |
| Vite | MIT | Frontend build and local development |
