import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { normalizeAnswer } from '../utils/helpers.js'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const AUTH_TAG_LENGTH = 16
const FORMAT_PREFIX = 'v1'

/** Decode the 32-byte AES-256-GCM key from server environment configuration. */
export function getEncryptionKey() {
  const raw = String(process.env.SECURITY_ANSWERS_ENCRYPTION_KEY || '').trim()
  if (!raw) {
    throw new Error('SECURITY_ANSWERS_ENCRYPTION_KEY environment variable is required.')
  }

  let keyBuf
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    keyBuf = Buffer.from(raw, 'hex')
  } else {
    keyBuf = Buffer.from(raw, 'base64')
  }

  if (keyBuf.length !== 32) {
    throw new Error('SECURITY_ANSWERS_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64).')
  }
  return keyBuf
}

/** Encrypt a security answer with AES-256-GCM and a fresh 12-byte random IV. */
export function encryptSecurityAnswer(plaintext) {
  const text = String(plaintext || '').trim()
  if (!text) {
    throw new Error('Security answer cannot be empty.')
  }

  const key = getEncryptionKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return `${FORMAT_PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

/** Decrypt a v1 AES-256-GCM security answer payload; returns null if empty or invalid. */
export function decryptSecurityAnswer(stored) {
  if (!stored || typeof stored !== 'string') return null
  const parts = stored.split(':')
  if (parts.length !== 4 || parts[0] !== FORMAT_PREFIX) return null

  try {
    const key = getEncryptionKey()
    const iv = Buffer.from(parts[1], 'base64')
    const tag = Buffer.from(parts[2], 'base64')
    const ciphertext = Buffer.from(parts[3], 'base64')

    if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH || ciphertext.length === 0) {
      return null
    }

    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    return null
  }
}

/** Normalize both typed and decrypted answers and compare SHA-256 digests in constant time. */
export function compareNormalizedAnswer(typedAnswer, storedDecrypted) {
  const normalizedTyped = normalizeAnswer(typedAnswer || '')
  const normalizedStored = normalizeAnswer(storedDecrypted || '')
  if (!normalizedTyped || !normalizedStored) return false

  const a = createHash('sha256').update(normalizedTyped, 'utf8').digest()
  const b = createHash('sha256').update(normalizedStored, 'utf8').digest()
  return timingSafeEqual(a, b)
}
