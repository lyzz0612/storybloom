export const GUARDIAN_CONSENT_VERSION = "2026-08";

/**
 * The guardian confirms consent in the upload form right before a person photo
 * is sent; that checkbox is the record. The hosted version also stamped a
 * Postgres family profile, which no longer exists. Kept as an async no-op so
 * callers do not change.
 */
export async function recordGuardianConsent(_client: unknown, _userId: string) {
  void _client;
  void _userId;
}