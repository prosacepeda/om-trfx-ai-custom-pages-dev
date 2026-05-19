/**
 * JWT Utilities — decode claims from a Bearer token without re-verifying the
 * signature (validation is already done by the Auth0 middleware).
 */

export interface JwtUserClaims {
  /** Human-readable name from the `name` claim (Auth0 standard). */
  userName: string;
  /** Email address from the `email` claim (Auth0 standard). */
  userEmail: string;
}

/**
 * Decode the payload of a JWT and return user identity claims.
 *
 * Supports both bare token strings and "Bearer <token>" header values.
 * Falls back to the provided defaults if the token is absent, malformed,
 * or missing the expected claims.
 */
export function extractUserClaimsFromToken(
  authHeader: string,
  fallback: JwtUserClaims
): JwtUserClaims {
  try {
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : authHeader;

    if (!token) return fallback;

    const parts = token.split('.');
    if (parts.length !== 3) return fallback;

    // Base64url → Base64 → JSON
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(base64, 'base64').toString('utf8');
    const payload = JSON.parse(json);

    const emClaims = payload['https://everymundo.com/jwt/claims'] ?? {};

    const userName: string =
      (typeof emClaims['user-name'] === 'string' && emClaims['user-name'].trim())
        ? emClaims['user-name'].trim()
        : (typeof payload.name === 'string' && payload.name.trim())
        ? payload.name.trim()
        : fallback.userName;

    const userEmail: string =
      (typeof emClaims['user-email'] === 'string' && emClaims['user-email'].trim())
        ? emClaims['user-email'].trim()
        : (typeof payload.email === 'string' && payload.email.trim())
        ? payload.email.trim()
        : fallback.userEmail;

    return { userName, userEmail };
  } catch {
    return fallback;
  }
}
