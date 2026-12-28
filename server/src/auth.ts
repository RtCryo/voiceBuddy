import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose'

export type Account = { id: string; email: string }

export type Verify = (authorization: string | undefined) => Promise<Account | null>

/** Validates homeBuddy tokens as the root capability homebuddy-identity-contract requires. */
export function tokenVerifier(options: {
  issuer: string
  audience: string
  jwksUri?: string
  keys?: JWTVerifyGetKey
}): Verify {
  const keys = options.keys ?? createRemoteJWKSet(new URL(options.jwksUri!), { cooldownDuration: 10_000 })
  return async (authorization) => {
    const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization ?? '')?.[1]
    if (!token) return null
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: options.issuer,
        audience: options.audience,
        algorithms: ['RS256'],
        clockTolerance: 60,
        requiredClaims: ['sub', 'exp'],
      })
      return { id: payload.sub!, email: typeof payload.email === 'string' ? payload.email : '' }
    } catch {
      return null
    }
  }
}
