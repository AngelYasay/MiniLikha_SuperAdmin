import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSalesBuckets,
  getPreviousReportPeriod,
  getReportDateParts,
  getReportPeriodRange,
  isTransactionInPeriod,
} from '../src/reporting.js'

const sales = [
  { date: '2026-01-03', status: 'Success', amount: 100, items: 2 },
  { date: '2026-10-02', status: 'Success', amount: 200, items: 3 },
  { date: '2026-10-14', status: 'Success', amount: 300, items: 4 },
  { date: '2026-11-01', status: 'Pending', amount: 50, items: 1 },
  { date: '2026-12-30', status: 'Success', amount: 400, items: 5 },
  { date: '2025-12-31', status: 'Success', amount: 75, items: 1 },
]

const netSales = rows => rows
  .filter(row => row.status === 'Success')
  .reduce((sum, row) => sum + row.amount, 0)

function inPeriod(period) {
  return sales.filter(row => isTransactionInPeriod(row, period))
}

test('year, quarter, month, and day ranges use inclusive starts and exclusive ends', () => {
  assert.deepEqual(getReportPeriodRange({ mode: 'year', year: 2026 }), { from: '2026-01-01', to: '2027-01-01' })
  assert.deepEqual(getReportPeriodRange({ mode: 'quarter', year: 2026, month: 9 }), { from: '2026-10-01', to: '2027-01-01' })
  assert.deepEqual(getReportPeriodRange({ mode: 'month', year: 2026, month: 9 }), { from: '2026-10-01', to: '2026-11-01' })
  assert.deepEqual(getReportPeriodRange({ mode: 'day', year: 2026, month: 9, day: 14 }), { from: '2026-10-14', to: '2026-10-15' })
})

test('timestamp grouping respects the selected timezone', () => {
  const timestamp = '2026-01-01T01:00:00.000Z'
  assert.deepEqual(getReportDateParts(timestamp, 'America/Los_Angeles'), { year: 2025, month: 11, day: 31 })
  assert.deepEqual(getReportDateParts(timestamp, 'Asia/Manila'), { year: 2026, month: 0, day: 1 })
})

test('drilling year to quarter to month to day preserves order and sales totals', () => {
  const orgs = []
  const year = { mode: 'year', year: 2026, month: 0, day: 1 }
  const q4 = { mode: 'quarter', year: 2026, month: 9, day: 1 }
  const october = { mode: 'month', year: 2026, month: 9, day: 1 }
  const october14 = { mode: 'day', year: 2026, month: 9, day: 14 }

  const yearOrders = inPeriod(year)
  const quarterOrders = inPeriod(q4)
  const monthOrders = inPeriod(october)
  const dayOrders = inPeriod(october14)

  assert.equal(yearOrders.length, 5)
  assert.equal(quarterOrders.length, 4)
  assert.equal(monthOrders.length, 2)
  assert.equal(dayOrders.length, 1)
  assert.equal(netSales(yearOrders), 1000)
  assert.equal(netSales(quarterOrders), 900)
  assert.equal(netSales(monthOrders), 500)
  assert.equal(netSales(dayOrders), 300)
  assert.equal(yearOrders.filter(row => row.status !== 'Failed').reduce((sum, row) => sum + row.items, 0), 15)
  assert.equal(quarterOrders.filter(row => row.status !== 'Failed').reduce((sum, row) => sum + row.items, 0), 13)
  assert.equal(monthOrders.filter(row => row.status !== 'Failed').reduce((sum, row) => sum + row.items, 0), 7)

  const yearBuckets = buildSalesBuckets(yearOrders, year, 'Asia/Manila', orgs, netSales)
  const quarterBuckets = buildSalesBuckets(quarterOrders, q4, 'Asia/Manila', orgs, netSales)
  const monthBuckets = buildSalesBuckets(monthOrders, october, 'Asia/Manila', orgs, netSales)
  assert.equal(yearBuckets.reduce((sum, bucket) => sum + bucket.net_sales, 0), netSales(yearOrders))
  assert.equal(yearBuckets.reduce((sum, bucket) => sum + bucket.orders, 0), yearOrders.length)
  assert.equal(yearBuckets.reduce((sum, bucket) => sum + bucket.units, 0), 15)
  assert.equal(quarterBuckets.reduce((sum, bucket) => sum + bucket.net_sales, 0), netSales(quarterOrders))
  assert.equal(quarterBuckets.reduce((sum, bucket) => sum + bucket.orders, 0), quarterOrders.length)
  assert.equal(quarterBuckets.reduce((sum, bucket) => sum + bucket.units, 0), 13)
  assert.equal(monthBuckets.reduce((sum, bucket) => sum + bucket.net_sales, 0), netSales(monthOrders))
  assert.equal(monthBuckets.reduce((sum, bucket) => sum + bucket.orders, 0), monthOrders.length)
  assert.equal(monthBuckets.reduce((sum, bucket) => sum + bucket.units, 0), 7)
  assert.equal(monthBuckets.find(bucket => bucket.day === 14).orders, dayOrders.length)
})

test('previous-period comparison keeps the same period level', () => {
  assert.deepEqual(getPreviousReportPeriod({ mode: 'year', year: 2026, month: 0, day: 1 }), { mode: 'year', year: 2025, month: 0, day: 1 })
  assert.deepEqual(getPreviousReportPeriod({ mode: 'quarter', year: 2026, month: 0, day: 1 }), { mode: 'quarter', year: 2025, month: 9, day: 1 })
  assert.deepEqual(getPreviousReportPeriod({ mode: 'month', year: 2026, month: 0, day: 1 }), { mode: 'month', year: 2025, month: 11, day: 1 })
  assert.deepEqual(getPreviousReportPeriod({ mode: 'day', year: 2026, month: 0, day: 1 }), { mode: 'day', year: 2025, month: 11, day: 31 })
})
