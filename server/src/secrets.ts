import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

export type Sealed = { iv: Uint8Array; tag: Uint8Array; ciphertext: Uint8Array }

/** Encrypts provider keys with AES-256-GCM; the provider name is bound as additional data. */
export class SecretBox {
  readonly #key: Buffer

  constructor(secret: string) {
    if (secret.length < 16) throw new Error('VOICEBUDDY_SECRETS_KEY must have at least 16 characters')
    this.#key = Buffer.from(hkdfSync('sha256', secret, 'voicebuddy', 'provider-keys', 32))
  }

  seal(plain: string, context: string): Sealed {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv)
    cipher.setAAD(Buffer.from(context))
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return { iv, tag: cipher.getAuthTag(), ciphertext }
  }

  /** Returns null when the value cannot be decrypted, for example after the secret changed. */
  open(sealed: Sealed, context: string): string | null {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.iv, { authTagLength: 16 })
      decipher.setAAD(Buffer.from(context))
      decipher.setAuthTag(sealed.tag)
      return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8')
    } catch {
      return null
    }
  }

  /** Keyed hash of an account id, sent to providers instead of the id. */
  accountHash(account: string): string {
    return createHmac('sha256', this.#key).update(account).digest('hex')
  }
}
