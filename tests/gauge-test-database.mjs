import { execFileSync } from 'node:child_process'
import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'

export async function migrateGaugeTestDatabase(directory) {
  try {
    execFileSync(process.execPath, [
      'node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'DB',
      '--local', '--persist-to', directory, '--config', 'dist/server/wrangler.json',
    ], {
      stdio: 'pipe',
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    })
  } finally {
    // Wrangler scratch beside the emitted config must not become artifact input.
    await rm('dist/server/.wrangler', { recursive: true, force: true })
  }
}

export async function prepareGaugeTestDatabase(directory) {
  const template = process.env.GAUGE_TEST_DATABASE_TEMPLATE
  if (template) {
    await cp(join(template, 'v3', 'd1'), join(directory, 'v3', 'd1'), { recursive: true })
  } else {
    await migrateGaugeTestDatabase(directory)
  }
}
