const statuses = {
  pending_approval: ['Pending Approval', 'amber'],
  approved: ['Approved', 'green'],
  skipped_low_score: ['Skipped', 'neutral'],
  rejected: ['Rejected', 'red'],
  applied: ['Applied', 'blue'],
  sent: ['Sent', 'blue'],
  replied: ['Replied', 'green'],
  completed: ['Completed', 'green'],
  running: ['Running', 'amber'],
  failed: ['Failed', 'red'],
}

export function StatusBadge({ value }) {
  const [label, tone] = statuses[value] ?? [value?.replaceAll('_', ' ') || 'Unknown', 'neutral']
  return <span className={`data-badge badge-${tone}`}>{label}</span>
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

export function DateTime({ value }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <span className="muted">Unavailable</span>
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
}
