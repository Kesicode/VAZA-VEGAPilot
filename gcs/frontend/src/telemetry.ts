export type Vector = [number, number, number]
export type Source = 'sim' | 'usb'
export type Configuration =
  | { source: 'sim'; scenario: 'tilt' | 'level' }
  | { source: 'usb'; port: string; baud: number }

export type Frame = {
  device: string
  seq: number
  timestamp_us: number
  imu_valid: boolean
  attitude_valid: boolean
  gravity_aided: boolean
  heading_valid: boolean
  estimator_status: number
  attitude_rad: Vector
  accel_mps2: Vector
  gyro_rad_s: Vector
  quaternion: [number, number, number, number]
  battery_voltage_v: number | null
  battery_current_a: number | null
}

export type Message =
  | { type: 'telemetry'; source: 'SIM' | 'USB'; frame: Frame; received_at_ms: number; rejected: number; dropped: number }
  | { type: 'status'; state: 'waiting' | 'live' | 'stale'; rejected: number; dropped: number }
  | { type: 'error'; message: string }

export const degrees = (radians: number) => radians * 180 / Math.PI
