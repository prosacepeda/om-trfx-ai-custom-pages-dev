import { auth } from 'express-oauth2-jwt-bearer';
import { settings } from '../config/settings';

/**
 * Auth0 JWT Bearer token validation middleware.
 * Validates the Authorization: Bearer <token> header against the Auth0 tenant.
 * Returns 401 if the token is missing or invalid, 403 if the token lacks the required audience.
 */
export const requireAuth = auth({
  issuerBaseURL: `https://${settings.auth0Domain}/`,
  audience: settings.auth0Audience.length === 1 ? settings.auth0Audience[0] : settings.auth0Audience,
  tokenSigningAlg: 'RS256',
});
