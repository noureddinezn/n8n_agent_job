import { CalendarDays } from './Icons.jsx'

const number = new Intl.NumberFormat()
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })

export function DashboardStats({ items, label }) {
  return <dl className="workspace-stats" aria-label={label}>
    {items.map(({ label, value, detail }) => <div className="workspace-stat" key={label}>
      <dt>{label}</dt>
      <dd>{typeof value === 'number' ? number.format(value) : value ?? '—'}</dd>
      {detail && <p className="muted">{detail}</p>}
    </div>)}
  </dl>
}

export function InitialsAvatar({ name, src }) {
  const initials = name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?'
  return <span className="workspace-avatar" aria-hidden="true">
    {initials}{/^https?:\/\//i.test(src ?? '') && <img src={src} alt="" onError={(event) => { event.currentTarget.hidden = true }} />}
  </span>
}

export function WeeklyActivity({ days, pending, error }) {
  const width = 700
  const chartBottom = 116
  const top = 12
  const maximum = Math.max(4, ...days.map((day) => day.runs))
  const step = Math.ceil(maximum / 4)
  const ys = [4, 3, 2, 1, 0].map((mark) => ({ value: mark * step, y: chartBottom - (chartBottom - top) * mark / 4 }))
  const points = days.map(({ day, runs }, index) => ({
    x: 35 + index * (width - 55) / 6,
    y: chartBottom - (chartBottom - top) * runs / (step * 4),
    label: weekday.format(new Date(day + 'T12:00:00Z')),
    runs,
  }))
  const line = points.map(({ x, y }) => x + ',' + y).join(' ')
  const path = points.length ? 'M' + points[0].x + ',' + chartBottom + ' L' + line + ' L' + points.at(-1).x + ',' + chartBottom + ' Z' : ''

  return <section className="card workspace-activity" id="admin-activity" aria-labelledby="activity-title">
    <header>
      <div><h2 id="activity-title">Daily Activity</h2><p className="muted">Agent runs over the last 7 days · UTC</p></div>
      <CalendarDays size={19} aria-hidden="true" />
    </header>
    {pending && <p className="muted" role="status">Loading activity…</p>}
    {error && <p className="muted">{error}</p>}
    {points.length > 0 && <>
      <svg viewBox={'0 0 ' + width + ' 145'} className="activity-plot" role="img" aria-label="Daily agent runs">
        <defs><linearGradient id="activity-fill" x2="0" y2="1"><stop stopColor="#d8eafb" /><stop offset="1" stopColor="#f3f8ff" /></linearGradient></defs>
        {ys.map(({ value, y }) => <g key={value}>
          <line x1="35" x2={width - 15} y1={y} y2={y} stroke="#dbe2eb" />
          <text x="26" y={y + 4} textAnchor="end">{number.format(value)}</text>
        </g>)}
        <path d={path} fill="url(#activity-fill)" />
        <polyline points={line} stroke="#2476c6" strokeWidth="2.5" strokeLinejoin="round" fill="none" />
        {points.map(({ x, y, label, runs }) => <g key={label}>
          <circle cx={x} cy={y} r="4" fill="#478fd1" stroke="white" strokeWidth="1.5"><title>{label + ' · ' + runs + ' runs'}</title></circle>
          <text x={x} y="138" textAnchor="middle">{label}</text>
        </g>)}
      </svg>
      <ul className="sr-only">{points.map(({ label, runs }) => <li key={label}>{label} {runs} runs</li>)}</ul>
    </>}
  </section>
}
