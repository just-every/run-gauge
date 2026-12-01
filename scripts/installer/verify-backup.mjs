// Use the same streaming integrity checks as rer import, with no installation state.
import { fileRecords } from '@runeditrun/rer/modules/portability/files'
import { portabilityPolicy } from './portability-policy.mjs'

async function verify(path) {
 let closing
 for await (const record of fileRecords(path)) {
  if (record.kind === 'manifest' && record.product !== portabilityPolicy.product) {
   throw new Error('This archive belongs to another product.')
  }
  if (record.kind === 'closing') closing = record
 }
 return closing.contentHash
}

async function main(paths) {
 if (paths.length < 1 || paths.length > 2) {
  console.error('Usage: rer run --script scripts/installer/verify-backup.mjs BACKUP [RESTORED-BACKUP]')
  process.exitCode = 1
  return
 }
 const hashes = []
 for (const [index, path] of paths.entries()) {
  try {
   hashes.push(await verify(path))
   console.log(`Archive ${index + 1} passed integrity checks.`)
  } catch (error) {
   const code = error.code ?? error.message
   const reason = /^[a-zA-Z0-9_:]+$/.test(code) || code === 'This archive belongs to another product.' ? ` (${code})` : ''
   console.error(`Archive ${index + 1} failed verification${reason}.`)
   process.exitCode = 1
   return
  }
 }
 if (hashes.length === 2) {
  if (hashes[0] === hashes[1]) console.log('The archives have identical schema and portable contents.')
  else {
   console.error('Portable contents or schema differ. Compare exports on the same source revision before setup or other writes.')
   process.exitCode = 1
  }
 }
}

await main(process.argv.slice(2))
