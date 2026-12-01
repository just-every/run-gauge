// Use the same streaming integrity and content checks as rer import.
import { createHash } from 'node:crypto'
import { fileRecords } from '@runeditrun/rer/modules/portability/files'
import { ContentVerifier } from '@runeditrun/rer/modules/portability/format'
import { portabilityPolicy } from './portability-policy.mjs'

async function verify(path, compare, predictRestore) {
 let contentHash
 let restored
 let installation
 // RER's content hash checks row values, but does not bind explicit SQLite rowids.
 const rowIds = compare ? createHash('sha256') : undefined
 for await (const record of fileRecords(path)) {
  if (record.kind === 'manifest') {
   if (record.product !== portabilityPolicy.product) throw new Error('wrong_product')
   if (compare) installation = JSON.stringify([record.sourceIdentity, record.epoch, [...record.journal].sort()])
   if (predictRestore) restored = new ContentVerifier(record)
  }
  if (record.kind === 'closing') contentHash = record.contentHash
  if (record.kind !== 'part' || !compare) continue
  for (const item of record.items) {
   if (item.kind === 'row' && Object.hasOwn(item, 'rowid')) {
    rowIds.update(JSON.stringify([item.table, item.index, item.rowid]) + '\n')
   }
   if (restored) {
    // Re-export disables provider sign-in and advances the exported generation.
    const restoredItem = item.kind === 'row' && item.table === 'oa_auth_settings'
     ? { ...item, row: { ...item.row, idp_sign_in: 0, first_setup: 0, generation: item.row.generation + 1 } }
     : item
    restored.add(restoredItem)
   }
  }
 }
 return { contentHash, restoredHash: restored?.digest(), installation, rowIds: rowIds?.digest('hex') }
}

async function main(paths) {
 if (paths.length < 1 || paths.length > 2) {
  console.error('Usage: rer run --script scripts/installer/verify-backup.mjs BACKUP [RESTORED-BACKUP]')
  process.exitCode = 1
  return
 }
 const archives = []
 for (const [index, path] of paths.entries()) {
  try {
   archives.push(await verify(path, paths.length === 2, paths.length === 2 && index === 0))
   console.log(`Archive ${index + 1} passed integrity checks.`)
  } catch (error) {
   // RER may append archive-provided table and column names to a code.
   const code = String(error.code ?? error.message).split(':', 1)[0]
   const reason = /^[a-zA-Z0-9_]{1,64}$/.test(code) ? ` (${code})` : ''
   console.error(`Archive ${index + 1} failed verification${reason}.`)
   process.exitCode = 1
   return
  }
 }
 if (archives.length === 1) return
 const [original, restored] = archives
 if (restored.installation !== original.installation) {
  console.error('Installation identity or erasure history differs.')
  process.exitCode = 1
 } else if (restored.rowIds !== original.rowIds) {
  console.error('Portable row identities differ.')
  process.exitCode = 1
 } else if (restored.contentHash === original.contentHash) {
  console.log('The archives have identical schema and portable contents.')
 } else if (restored.contentHash === original.restoredHash) {
  console.log('The archives match after the expected provider sign-in reset.')
 } else {
  console.error('Portable contents or schema differ. Compare exports on the same source revision before setup or other writes.')
  process.exitCode = 1
 }
}

await main(process.argv.slice(2))
