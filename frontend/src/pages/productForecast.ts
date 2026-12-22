export type OrderRow = { day: string; number: string; warehouse: string; notes: string; units: number }
export const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
export function localDay(now: Date) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}
export function forecast(rows: OrderRow[], year: number, days: number, now: Date) {
  const current = now.getFullYear(),
    month = now.getMonth(),
    today = localDay(now)
  const totals = new Map<number, number>()
  for (const row of rows) {
    if (row.day > today) continue
    const key = Number(row.day.slice(0, 4)) * 12 + Number(row.day.slice(5, 7)) - 1
    totals.set(key, (totals.get(key) ?? 0) + row.units)
  }
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0)
  const closed = year === current ? month : 12
  const series = (y: number) =>
    months.slice(0, y === current ? month + 1 : 12).map((_, i) => totals.get(12 * y + i) ?? 0)
  const values = series(year),
    previous = series(year - 1)
  const recent = sum([3, 2, 1].map((offset) => totals.get(current * 12 + month - offset) ?? 0))
  const span = (Date.UTC(current, month, 1) - Date.UTC(current, month - 3, 1)) / 86400000
  return {
    values,
    previous,
    total: sum(values),
    prior: sum(previous),
    closed,
    average: closed ? sum(values.slice(0, closed)) / closed : null,
    recent,
    span,
    estimate: Math.ceil(Number(((recent * days) / span).toFixed(10))),
    range: months[(month + 9) % 12] + '–' + months[(month + 11) % 12],
  }
}
