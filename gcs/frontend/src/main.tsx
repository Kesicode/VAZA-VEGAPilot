import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, ArrowRight, BatteryCharging, Cable, CircleGauge, Crosshair, Cpu, Radio, RefreshCw, Unplug, Waypoints } from 'lucide-react'
import { degrees, type Configuration, type Frame, type Message, type Source, type Vector } from './telemetry'
import './style.css'

type Status = 'offline' | 'connecting' | 'waiting' | 'live' | 'stale' | 'error'
type Port = { device: string; description: string }
type Point = { time: number; value: Vector | null }

const axes = ['Roll', 'Pitch', 'Yaw']
const colors = ['#58dfd3', '#a995fa', '#f4b477']
const statusLabels: Record<Status, string> = {
  offline: 'Disconnected', connecting: 'Connecting', waiting: 'Waiting for telemetry',
  live: 'Receiving telemetry', stale: 'Telemetry stale', error: 'Connection error',
}

function StatusBadge({ status }: { status: Status }) {
  return <span className={`status status-${status}`}><i />{statusLabels[status]}</span>
}

function Horizon({ angles }: { angles: Vector | null }) {
  const [roll, pitch] = angles ?? [0, 0, 0]
  return <div className={`horizon ${angles ? '' : 'unavailable'}`} aria-label={angles ? 'Artificial horizon' : 'Artificial horizon unavailable'}>
    <div className="roll-ring" />
    <div className="instrument">
      <div className="world" style={{ transform: `rotate(${-degrees(roll)}deg)` }}>
        <div className="terrain" style={{ top: `${50 + Math.max(-45, Math.min(45, degrees(pitch)))}%` }}>
          <div className="horizon-line" />
          {[-40, -20, 20, 40].map(mark => <div key={mark} className="pitch-line" style={{ top: mark * 2 }}>
            <span>{Math.abs(mark) / 2}</span><i /><span>{Math.abs(mark) / 2}</span>
          </div>)}
        </div>
      </div>
      <div className="reticle"><i /><b /><i /></div>
    </div>
    <div className="roll-marker" />
    <span className="rim-mark rim-left">90</span><span className="rim-mark rim-right">90</span>
    {!angles && <span className="instrument-label">Attitude unavailable</span>}
  </div>
}

function Trace({ points, valid }: { points: Point[]; valid: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    function draw() {
      if (!element) return
      const scale = window.devicePixelRatio || 1
      const width = element.clientWidth
      const height = element.clientHeight
      if (!width || !height) return
      element.width = width * scale
      element.height = height * scale
      const ctx = element.getContext('2d')
      if (!ctx) return
      ctx.scale(scale, scale)
      const left = 35
      const right = width - 10
      const top = 14
      const bottom = height - 23
      const end = points.at(-1)?.time ?? 0
      const first = end - 10_000
      const limit = Math.max(30, Math.ceil(Math.max(0, ...points.flatMap(point =>
        point.value?.map(value => Math.abs(degrees(value))) ?? [])) / 30) * 30)
      const y = (value: number) => top + (bottom - top) * (1 - value / limit) / 2
      ctx.font = '10px Consolas, monospace'
      ctx.fillStyle = '#8a9cb7'
      ctx.strokeStyle = '#27344d'
      for (const tick of [limit, limit / 2, 0, -limit / 2, -limit]) {
        ctx.beginPath()
        ctx.moveTo(left, y(tick))
        ctx.lineTo(right, y(tick))
        ctx.stroke()
        ctx.fillText(`${tick}°`, 0, y(tick) + 3)
      }
      for (let tick = 0; tick <= 10; tick += 2) {
        const x = left + (right - left) * tick / 10
        ctx.beginPath()
        ctx.moveTo(x, top)
        ctx.lineTo(x, bottom)
        ctx.stroke()
        ctx.textAlign = tick === 0 ? 'left' : tick === 10 ? 'right' : 'center'
        ctx.fillText(tick === 10 ? 'Now' : `−${10 - tick}s`, x, height - 3)
      }
      if (!valid) return
      ctx.save()
      ctx.beginPath()
      ctx.rect(left, top, right - left, bottom - top)
      ctx.clip()
      colors.forEach((color, axis) => {
        ctx.strokeStyle = color
        ctx.lineWidth = 1.5
        ctx.beginPath()
        let continuation = false
        for (const point of points) {
          if (point.time < first || point.value === null) {
            continuation = false
            continue
          }
          const x = left + (right - left) * (point.time - first) / 10_000
          const plotY = y(degrees(point.value[axis]))
          if (continuation) ctx.lineTo(x, plotY)
          else ctx.moveTo(x, plotY)
          continuation = true
        }
        ctx.stroke()
      })
      ctx.restore()
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(element)
    return () => observer.disconnect()
  }, [points, valid])
  return <canvas ref={canvas} aria-label="Roll, pitch and yaw over the last ten seconds" />
}

const fmt = (value: number | null | undefined, precision = 2) =>
  value == null ? '—' : value.toFixed(precision)

function App() {
  const [config, setConfig] = useState<Configuration | null>({ source: 'sim', scenario: 'tilt' })
  const [draft, setDraft] = useState<Source>('sim')
  const [scenario, setScenario] = useState<'level' | 'tilt'>('tilt')
  const [ports, setPorts] = useState<Port[]>([])
  const [port, setPort] = useState('')
  const [baud, setBaud] = useState(115200)
  const [portsError, setPortsError] = useState('')
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState('')
  const [data, setData] = useState<Extract<Message, { type: 'telemetry' }> | null>(null)
  const [points, setPoints] = useState<Point[]>([])
  const [counts, setCounts] = useState({ dropped: 0, rejected: 0 })
  const [age, setAge] = useState<number | null>(null)

  async function scanPorts() {
    setPortsError('')
    try {
      const response = await fetch('/api/ports', { cache: 'no-store' })
      if (!response.ok) throw Error('Failed to list serial ports')
      const available: Port[] = await response.json()
      setPorts(available)
      setPort(previous => available.some(item => item.device === previous) ? previous : '')
    } catch {
      setPortsError('Could not list serial ports. Check that the local server is running.')
    }
  }

  useEffect(() => {
    if (draft === 'usb') void scanPorts()
  }, [draft])

  useEffect(() => {
    setData(null)
    setPoints([])
    setAge(null)
    setError('')
    setCounts({ dropped: 0, rejected: 0 })
    if (!config) {
      setStatus('offline')
      return
    }
    const params = new URLSearchParams()
    params.set('source', config.source)
    if (config.source === 'sim') params.set('scenario', config.scenario)
    else {
      params.set('port', config.port)
      params.set('baud', String(config.baud))
    }
    let socket: WebSocket
    let active = true
    let failed = false
    let lastSample: number | null = null
    let retry: number | undefined
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    function connect() {
      setStatus('connecting')
      lastSample = null
      setData(null)
      setAge(null)
      setPoints([])
      setCounts({ dropped: 0, rejected: 0 })
      socket = new WebSocket(`${protocol}://${location.host}/ws?${params}`)
      socket.onopen = () => { if (active) setStatus('waiting') }
      socket.onmessage = event => {
        if (!active) return
        const message: Message = JSON.parse(event.data)
        if (message.type === 'error') {
          failed = true
          setError(message.message)
          setStatus('error')
          return
        }
        setCounts({ dropped: message.dropped, rejected: message.rejected })
        if (message.type === 'status') {
          setStatus(message.state)
          return
        }
        const now = performance.now()
        lastSample = now
        setAge(0)
        setData(message)
        setStatus('live')
        setPoints(previous => [
          ...previous.filter(point => point.time >= now - 10_000).slice(-999),
          { time: now, value: message.frame.attitude_valid ? message.frame.attitude_rad : null },
        ])
      }
      socket.onclose = () => {
        if (!active || failed) return
        lastSample = null
        setStatus('offline')
        retry = window.setTimeout(connect, 1800)
      }
    }
    connect()
    const timer = window.setInterval(() => {
      if (lastSample === null || failed) return
      const elapsed = performance.now() - lastSample
      setAge(elapsed)
      if (elapsed > 1500) setStatus('stale')
    }, 250)
    return () => {
      active = false
      window.clearInterval(timer)
      window.clearTimeout(retry)
      socket?.close()
    }
  }, [config])

  const frame: Frame | null = status === 'live' ? data?.frame ?? null : null
  const angles = frame?.attitude_valid ? frame.attitude_rad : null
  const vectorRows = [
    { label: 'Accelerometer', units: 'm/s²', data: frame?.imu_valid ? frame.accel_mps2 : null },
    { label: 'Gyroscope', units: 'rad/s', data: frame?.imu_valid ? frame.gyro_rad_s : null },
  ]
  const estimator = frame?.attitude_valid ? 'Valid' : frame ? 'Invalid' : '—'
  const power = frame?.battery_voltage_v
  let health = frame?.imu_valid ? 'Valid' : frame ? 'Invalid' : '—'
  if (status === 'stale') health = 'Stale'

  return <div className="app">
    <header className="header">
      <a className="brand" href="#"><span className="brand-icon"><Waypoints size={21} /></span>VEGA<span>PILOT</span></a>
      <nav aria-label="Dashboard"><a href="#overview"><CircleGauge size={16} /> Overview</a><a href="#sensors"><Cpu size={16} /> Sensors</a><a href="#connection"><Cable size={16} /> Connection</a></nav>
      <span className="organization">TEAM VAZA</span>
    </header>
    <main id="overview">
      <div className="page-title">
        <div><div className="breadcrumb"><Radio size={13} /> GROUND STATION</div><h1>Flight monitor</h1></div>
        <div className="title-status"><span className="source">{config?.source === 'sim' ? 'SIMULATION' : config?.source === 'usb' ? 'USB SERIAL' : 'NO SOURCE'}</span><StatusBadge status={status} /></div>
      </div>

      <div className="overview">
        <section className="panel attitude" aria-labelledby="attitude">
          <div className="panel-header"><h2 id="attitude"><Crosshair size={18} /> Attitude</h2><span className="subtle-pill">FRD / NED</span></div>
          <div className="attitude-content">
            <Horizon angles={angles} />
            <div className="angle-metrics">
              {axes.map((axis, index) => <div key={axis} className="angle">
                <span><i style={{ background: colors[index] }} />{axis}</span>
                <strong>{fmt(angles ? degrees(angles[index]) : null, 1)}<small>°</small></strong>
              </div>)}
            </div>
          </div>
          <div className="attitude-footer">
            <span><i className={frame?.attitude_valid ? 'valid' : ''} /> Estimator {estimator === '—' ? 'unavailable' : estimator.toLowerCase()}</span>
            <span>Heading {frame?.heading_valid ? 'referenced' : frame?.attitude_valid ? 'relative' : 'unavailable'}</span>
          </div>
        </section>

        <section className="panel connection" id="connection" aria-labelledby="connection-title">
          <div className="panel-header"><h2 id="connection-title"><Cable size={18} /> Connection</h2></div>
          <div className="connection-body">
            <div className="segmented" role="group" aria-label="Data source">
              <button aria-pressed={draft === 'sim'} onClick={() => setDraft('sim')}><Activity size={15} /> Simulation</button>
              <button aria-pressed={draft === 'usb'} onClick={() => setDraft('usb')}><Cable size={15} /> USB-C</button>
            </div>
            {draft === 'sim' ? <label>Scenario
              <select value={scenario} onChange={e => setScenario(e.target.value === 'level' ? 'level' : 'tilt')}>
                <option value="tilt">Roll and pitch sweep</option><option value="level">Stationary level</option>
              </select>
            </label> : <>
              <div className="port-control">
                <label htmlFor="serial-port">Serial port</label>
                <div className="port-field">
                  <select id="serial-port" value={port} onChange={e => setPort(e.target.value)}>
                    <option value="">Select a COM port</option>
                    {ports.map(item => <option key={item.device} value={item.device}>{item.device} · {item.description}</option>)}
                  </select>
                  <button className="icon-button" aria-label="Refresh serial ports" title="Refresh serial ports" onClick={scanPorts}><RefreshCw size={16} /></button>
                </div>
              </div>
              <label>Baud rate<select value={baud} onChange={e => setBaud(Number(e.target.value))}>
                {[57600, 115200, 230400].map(value => <option key={value}>{value}</option>)}
              </select></label>
            </>}
            {draft === 'usb' && portsError && <p className="error" role="alert">{portsError}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="connection-actions">
              <button className="primary" disabled={draft === 'usb' && !port}
                onClick={() => setConfig(draft === 'sim' ? { source: 'sim', scenario } : { source: 'usb', port, baud })}>
                {draft === 'sim' ? 'Start simulation' : 'Connect USB'}<ArrowRight size={16} />
              </button>
              <button className="icon-button stop" aria-label="Disconnect" title="Disconnect"
                disabled={!config} onClick={() => setConfig(null)}><Unplug size={17} /></button>
            </div>
            <dl className="connection-stats">
              <div><dt>Device</dt><dd>{frame?.device ?? '—'}</dd></div>
              <div><dt>Frame age</dt><dd>{age === null ? '—' : age > 1500 ? `${(age / 1000).toFixed(1)} s` : `${Math.round(age)} ms`}</dd></div>
              <div><dt>Rejected / dropped</dt><dd>{counts.rejected} / {counts.dropped}</dd></div>
            </dl>
          </div>
        </section>

        <section className="panel history" aria-labelledby="history">
          <div className="panel-header"><h2 id="history"><Activity size={18} /> Attitude history</h2><div className="legend">
            {axes.map((axis, index) => <span key={axis}><i style={{ background: colors[index] }} />{axis}</span>)}
          </div></div>
          <div className="chart"><Trace points={points} valid={status === 'live'} /></div>
        </section>

        <section className="panel sensors" id="sensors" aria-labelledby="sensor-title">
          <div className="panel-header"><h2 id="sensor-title"><Cpu size={18} /> IMU readings</h2><span className="subtle-pill">{health}</span></div>
          <div className="sensor-grid">
            {vectorRows.map(row => <div key={row.label} className="vector">
              <h3>{row.label}<span>{row.units}</span></h3>
              <dl>{['X', 'Y', 'Z'].map((axis, index) => <div key={axis}><dt>{axis}</dt><dd>{fmt(row.data?.[index])}</dd></div>)}</dl>
            </div>)}
          </div>
        </section>

        <section className="panel system" aria-labelledby="system-title">
          <div className="panel-header"><h2 id="system-title"><Crosshair size={18} /> Orientation quaternion</h2><span className="subtle-pill">Scalar first</span></div>
          <dl className="system-grid">{['W', 'X', 'Y', 'Z'].map((axis, index) =>
            <div key={axis}><dt>{axis}</dt><dd>{fmt(frame?.attitude_valid ? frame.quaternion[index] : null, 4)}</dd></div>)}</dl>
        </section>

        <section className="panel system" aria-labelledby="power-title">
          <div className="panel-header"><h2 id="power-title"><BatteryCharging size={18} /> Battery telemetry</h2></div>
          <dl className="system-grid power"><div><dt>Voltage</dt><dd>{power == null ? '—' : `${fmt(power)} V`}</dd></div>
            <div><dt>Current</dt><dd>{frame?.battery_current_a == null ? '—' : `${fmt(frame.battery_current_a)} A`}</dd></div></dl>
          {frame && frame.battery_voltage_v == null && frame.battery_current_a == null && <p className="panel-note">Source does not report battery measurements.</p>}
        </section>
      </div>
      <footer><span>VEGAPILOT Ground Station</span><span>Telemetry protocol v1</span></footer>
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
