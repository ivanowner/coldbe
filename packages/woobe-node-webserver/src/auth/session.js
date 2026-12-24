/**
 * In-memory session store.
 *
 * Sessions are opaque random tokens held only in process memory. They are
 * bound to the configured email and to the locked machine ID; a machine-ID
 * mismatch rejects the session regardless of token validity.
 */

import { randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;

export function createSessionStore({ ttlMinutes }) {
  /** @type {Map<string, { email: string, expiresAt: number }>} */
  const sessions = new Map();

  return {
    /**
     * Issue a new session token for an authenticated identity.
     * @param {string} email
     * @returns {{ token: string, expiresAt: number }}
     */
    create(email) {
      const token = randomBytes(TOKEN_BYTES).toString('base64url');
      const expiresAt = Date.now() + ttlMinutes * 60_000;
      sessions.set(token, { email, expiresAt });
      return { token, expiresAt };
    },

    /**
     * Validate a token (expiry included).
     * @param {string} token
     * @returns {{ email: string } | null}
     */
    get(token) {
      if (!token) return null;
      const entry = sessions.get(token);
      if (entry === undefined) return null;
      if (entry.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
      }
      return { email: entry.email };
    },

    /**
     * Validate a token and enforce the locked machine ID.
     * @param {string} token
     * @param {string} currentMachineId
     * @param {string} lockedMachineId
     * @returns {{ email: string } | null}
     */
    getBound(token, currentMachineId, lockedMachineId) {
      const session = this.get(token);
      if (session === null) return null;
      if (String(currentMachineId).trim().toLowerCase() !== String(lockedMachineId).trim().toLowerCase()) {
        return null;
      }
      return session;
    },

    /**
     * Destroy a single session.
     * @param {string} token
     */
    destroy(token) {
      sessions.delete(token);
    },

    /**
     * Destroy every session (used when the machine ID lock changes).
     */
    destroyAll() {
      sessions.clear();
    },
  };
}
