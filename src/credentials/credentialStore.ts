/**
 * Storage for the Epic backend-services private key (and any other
 * connector secrets). There's no interactive login step in this auth
 * flow (Section 10 Phase 1 uses JWT client assertion, not a user
 * OAuth redirect), so the private key that signs each token request
 * has to live somewhere on the machine running the connector -- the
 * question is how it's protected at rest, not whether it's local.
 */
export interface CredentialStore {
  save(key: string, value: string): Promise<void>;
  /** Returns null if `key` has never been saved. */
  load(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}
