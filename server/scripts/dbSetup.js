import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runMigrationsAndSeed, runStartupCheck } from '../lib/startupCheck.js'
import { closeOrgPools, syncAllOrganizations } from '../lib/orgSync.js'
import { closeInternalPool } from '../lib/internalDb.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')

dotenv.config({ path: path.resolve(rootDir, '.env') })
dotenv.config({ path: path.resolve(rootDir, 'server/.env') })

async function run() {
  console.log('\n=== MiniLikha_SuperAdmin Database Setup ===')
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_DB_URL) {
    console.error('[FAIL] Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or SUPABASE_DB_URL in .env')
    process.exit(1)
  }
  try {
    await runMigrationsAndSeed()
    const ok = await runStartupCheck()
    if (!ok) process.exit(1)
    await syncAllOrganizations({ triggerType: 'startup' })
  } finally {
    await closeOrgPools()
    await closeInternalPool()
  }
}

run().catch(err => {
  console.error('\n[FAIL] Setup failed:', err.message)
  process.exit(1)
})
