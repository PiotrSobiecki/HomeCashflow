import { describe, it, expect, afterEach } from 'vitest'
import { app, upsertUserAndHousehold } from './app.js'
import { neon } from '@neondatabase/serverless'
import { SignJWT } from 'jose'

const sql = neon(process.env.DATABASE_URL)
const JWT_SECRET = new TextEncoder().encode(process.env.NEXTAUTH_SECRET || 'test-secret')

let createdUserIds = []
afterEach(async () => {
  if (createdUserIds.length) {
    await sql`DELETE FROM users WHERE id = ANY(${createdUserIds})`
    createdUserIds = []
  }
})

describe('GET /api/finance?year=', () => {
  it('returns only the requested year, including deleted fixed items', async () => {
    const uniq = Math.random().toString(36).slice(2, 10)
    const user = await upsertUserAndHousehold(sql, { sub: `g-year-${uniq}`, email: `year-${uniq}@test.com`, name: 'Jan Testowy' })
    createdUserIds.push(user.id)
    const token = await new SignJWT({ userId: user.id }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(JWT_SECRET)
    const headers = { cookie: `token=${token}`, 'Content-Type': 'application/json' }
    for (const year of [2026, 2027]) {
      const res = await app.request('/api/transactions', {
        method: 'POST', headers,
        body: JSON.stringify({ kind: 'expense', name: `Styczeń ${year}`, amount: 10, txnDate: `${year}-01-15`, year, month: 0, isFixed: false }),
      })
      expect(res.status).toBe(201)
    }
    await sql`INSERT INTO deleted_fixed_items (household_id, year, month, kind, name)
      SELECT household_id, 2026, 0, 'expense', 'Czynsz' FROM household_members WHERE user_id = ${user.id}`

    const january = async (query) =>
      (await (await app.request(`/api/finance${query}`, { headers })).json()).data.months[0]

    const jan2027 = await january('?year=2027')
    expect(jan2027.expenses.map(e => e.name)).toEqual(['Styczeń 2027'])
    expect(jan2027.deletedFixed.expenses).toEqual([])
    const jan2026 = await january('?year=2026')
    expect(jan2026.expenses.map(e => e.name)).toEqual(['Styczeń 2026'])
    expect(jan2026.deletedFixed.expenses).toEqual(['Czynsz'])

    expect((await app.request('/api/finance?year=abc', { headers })).status).toBe(400)
  })
})
