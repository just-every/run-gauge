// Use the same streaming integrity and content checks as rer import.
import { fileRecords } from '@runeditrun/rer/modules/portability/files'
import { ContentVerifier } from '@runeditrun/rer/modules/portability/format'
import { portabilityPolicy } from './portability-policy.mjs'

async function verify(path, predictRestore) {
 let contentHash
 let restored
 for await (const record of fileRecords(path)) {
  if (record.kind === 'manifest') {
   if (record.product !== portabilityPolicy.product) throw new Error('wrong_product')
   if (predictRestore) restored = new ContentVerifier(record)
  }
  if (record.kind === 'closing') contentHash = record.contentHash
  if (record.kind !== 'part' || !restored) continue
  for (const item of record.items) {
   // RER invalidates provider sign-in and bumps its generation on import.
   const restoredItem = item.kind === 'row' && item.table === 'oa_auth_settings'
    ? { ...item, row: { ...item.row, idp_sign_in: 0, first_setup: 0, generation: item.row.generation + 1 } }
    : item
   restored.add(restoredItem)
  }
 }
 return { contentHash, restoredHash: restored?.digest() }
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
   archives.push(await verify(path, paths.length === 2 && index === 0))
   console.log(`Archive ${index + 1} passed integrity checks.`)
  } catch (error) {
   const code = error.code ?? error.message
   const reason = /^[a-zA-Z0-9_:]+$/.test(code) ? ` (${code})` : ''
   console.error(`Archive ${index + 1} failed verification${reason}.`)
   process.exitCode = 1
   return
  }
 }
 if (archives.length === 1) return
 const [original, restored] = archives
 if (restored.contentHash === original.contentHash) {
  console.log('The archives have identical schema and portable contents.')
 } else if (restored.contentHash === original.restoredHash) {
  console.log('The archives match after the expected provider sign-in reset.')
 } else {
  console.error('Portable contents or schema differ. Compare exports on the same source revision before setup or other writes.')
  process.exitCode = 1
 }
}

await main(process.argv.slice(2))
