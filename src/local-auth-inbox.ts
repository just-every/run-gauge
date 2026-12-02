import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { sendDevelopment, type DevelopmentMessage } from './modules/mail/src/development/index.mjs'

const maxMessages = 30
const maxAgeMs = 30 * 60 * 1000
const nonceBytes = 12
const tagBytes = 16

interface StoredCapture {
  id: string
  created_at: number
  message: string
}

// Auth messages contain bearer credentials. Keep the encryption key outside
// the database, and bind the ciphertext to its capture ID and retention time.
export function localAuthInbox(db: D1Database, devKey: string) {
  const derive = (purpose: string) => createHash('sha256').update(`gauge-local-auth-mail-v1:${purpose}\0`).update(devKey)
  const key = derive('encryption').digest()
  const prefix = `v1.${derive('scope').digest('hex')}.`
  const associatedData = (id: string, at: number) => Buffer.from(`${prefix}${id}:${at}`)
  const prune = (at: number) => db.prepare('DELETE FROM rer_mail_development_outbox WHERE created_at <= ? OR substr(message, 1, ?) <> ?')
    .bind(at - maxAgeMs, prefix.length, prefix)
  async function batch<T>(statements: D1PreparedStatement[]) {
    const results = await db.batch<T>(statements)
    if (results.length !== statements.length || results.some(result => !result.success)) throw new Error('Local auth mailbox storage failed')
    return results
  }

  return {
    async send(message: DevelopmentMessage) {
      const result = await sendDevelopment({ provider: 'development', mode: 'development' }, message)
      const { attachments: _attachments, ...summary } = message
      const id = crypto.randomUUID()
      const at = Date.now()
      const nonce = randomBytes(nonceBytes)
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagBytes })
      cipher.setAAD(associatedData(id, at))
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(summary), 'utf8'), cipher.final()])
      const sealed = prefix + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url')
      await batch([
        prune(at),
        db.prepare('INSERT INTO rer_mail_development_outbox(id, created_at, message) VALUES (?, ?, ?)').bind(id, at, sealed),
        db.prepare(`DELETE FROM rer_mail_development_outbox WHERE sequence NOT IN
          (SELECT sequence FROM rer_mail_development_outbox ORDER BY created_at DESC, sequence DESC LIMIT ?)`).bind(maxMessages),
      ])
      return result
    },
    async list() {
      const [, captures] = await batch<StoredCapture>([
        prune(Date.now()),
        db.prepare(`SELECT id, created_at, message FROM rer_mail_development_outbox
          ORDER BY created_at DESC, sequence DESC LIMIT ?`).bind(maxMessages),
      ])
      return captures.results.map(row => {
        const bytes = Buffer.from(row.message.slice(prefix.length), 'base64url')
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, nonceBytes), { authTagLength: tagBytes })
        decipher.setAAD(associatedData(row.id, row.created_at))
        decipher.setAuthTag(bytes.subarray(nonceBytes, nonceBytes + tagBytes))
        const body = Buffer.concat([decipher.update(bytes.subarray(nonceBytes + tagBytes)), decipher.final()])
        return { id: row.id, createdAt: row.created_at, message: JSON.parse(body.toString('utf8')) }
      })
    },
  }
}
