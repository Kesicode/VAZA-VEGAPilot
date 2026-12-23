# VEGAPILOT telemetry v1

## Transport

The proposed board publisher emits one UTF-8 JSON object per LF-terminated line. CRLF is also accepted. Lines have a 1,024-byte limit including optional CR and excluding LF. Default serial settings are 115200 baud, 8 data bits, no parity and 1 stop bit. A compatible publisher may also use 57600 or 230400 baud. The desktop adapter reads without sending application bytes.

A valid frame identifies the device and advances both sequence and device time monotonically modulo 2³². Repeated or backward values are rejected. After a board reset, reconnect to start a new stream session. The UI shows readings as stale after 1.5 seconds without a valid frame and counts rejected lines and missing sequences for USB. A 10 Hz publisher is the initial design point. At 115200 baud using 8N1, even ten maximum-sized frames per second fit within the nominal serial throughput.

## Required fields

| Field | Meaning |
| --- | --- |
| `version` | Integer `1` |
| `device` | Printable producer identity, 1–64 characters |
| `seq` | Unsigned 32-bit sequence, incremented for each emitted frame |
| `timestamp_us` | Unsigned 32-bit IMU sample timestamp in microseconds |
| `imu_valid`, `attitude_valid` | Independent data availability flags. Valid attitude requires a valid input sample and successful estimator step. |
| `gravity_aided` | The attitude update applied accelerometer-based gravity correction. |
| `heading_valid` | Absolute heading is observable. The current gravity-only estimator reports `false`. Relative yaw may drift. |
| `estimator_status` | `0` success, `1` time priming, `2` invalid IMU, `3` bad timing, `4` invalid internal state |
| `accel_mps2` | Three FRD specific-force components in m/s², approximately [0, 0, −9.80665] at rest and level |
| `gyro_rad_s` | Three FRD gyroscope components in rad/s |
| `attitude_rad` | Roll, pitch and yaw in radians with the ZYX Euler convention |
| `quaternion` | Scalar-first [w, x, y, z] orientation rotating body FRD vectors into world NED |

All numeric values must be finite. An invalid data group still uses finite placeholders, which the UI hides. Optional `battery_voltage_v` and `battery_current_a` are numbers or null when unavailable. Current is positive for discharge and negative for charging. The stream does not infer state of charge or pack health.

The backend derives SIM/USB provenance from the selected transport and adds its receipt timestamp in milliseconds since the Unix epoch. Display conversion to degrees happens in the frontend. The board timestamp is used for ordering and remains in its device-local time domain.
