/**
 * SMART Backend Services authentication (RFC 7523 JWT client assertion),
 * which is Epic's recommended flow for a non-interactive NeuroFLAME
 * client (Section 10, Phase 1: "establish backend authentication").
 *
 * See https://fhir.epic.com/Documentation?docId=oauth2 ("Backend
 * Systems") for Epic-specific parameters. Uses `jose` rather than
 * `jsonwebtoken` so this runs cleanly in Electron's main process
 * without native crypto bindings.
 *
 * IMPORTANT: this must run in Electron's main process (or a trusted
 * local backend), never the renderer -- it holds the private key and
 * the resulting bearer token.
 *
 * Usage:
 *   const auth = new EpicBackendServiceAuth({
 *     tokenUrl: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
 *     clientId: "<non-production client id from your registered app>",
 *     privateKeyPem: fs.readFileSync("private_key.pem", "utf8"),
 *   });
 *   const token = await auth.getAccessToken();
 *
 * Or, loading the key from a CredentialStore (see ../credentials/)
 * instead of a bare file read:
 *   const auth = await EpicBackendServiceAuth.fromCredentialStore(store, {
 *     tokenUrl: "...",
 *     clientId: "...",
 *     privateKeyStoreKey: "epicPrivateKey",
 *   });
 */

import { SignJWT, importPKCS8 } from "jose";
import { randomUUID } from "node:crypto";
import type { CredentialStore } from "../credentials/credentialStore.js";

export interface EpicBackendServiceAuthOptions {
  tokenUrl: string;
  clientId: string;
  privateKeyPem: string;
  jwtAlgorithm?: "RS384" | "ES384";
  tokenLifetimeSeconds?: number;
  /**
   * Must match the `kid` of this key's entry in the JWK Set registered
   * with Epic (the "Non-Production/Production JWK Set URL" field) so
   * Epic's token endpoint can pick the right key to verify against.
   * Omit only if the registered JWK Set has exactly one key and no
   * `kid` set on it either.
   */
  keyId?: string;
}

interface CachedToken {
  value: string;
  expiresAt: number; // epoch ms
}

export class EpicBackendServiceAuth {
  private readonly tokenUrl: string;
  private readonly clientId: string;
  private readonly privateKeyPem: string;
  private readonly jwtAlgorithm: "RS384" | "ES384";
  private readonly tokenLifetimeSeconds: number;
  private readonly keyId?: string;
  private cached: CachedToken | null = null;

  constructor(opts: EpicBackendServiceAuthOptions) {
    this.tokenUrl = opts.tokenUrl;
    this.clientId = opts.clientId;
    this.privateKeyPem = opts.privateKeyPem;
    this.jwtAlgorithm = opts.jwtAlgorithm ?? "RS384";
    this.tokenLifetimeSeconds = opts.tokenLifetimeSeconds ?? 300;
    this.keyId = opts.keyId;
  }

  /**
   * Loads the private key from a CredentialStore rather than requiring
   * the caller to already have it in memory. Throws if `privateKeyStoreKey`
   * has nothing saved -- callers should have run their credential-setup
   * flow (`store.save(privateKeyStoreKey, pem)`) first.
   */
  static async fromCredentialStore(
    store: CredentialStore,
    opts: {
      tokenUrl: string;
      clientId: string;
      privateKeyStoreKey: string;
      jwtAlgorithm?: "RS384" | "ES384";
      tokenLifetimeSeconds?: number;
      keyId?: string;
    }
  ): Promise<EpicBackendServiceAuth> {
    const privateKeyPem = await store.load(opts.privateKeyStoreKey);
    if (!privateKeyPem) {
      throw new Error(
        `No private key found in CredentialStore under "${opts.privateKeyStoreKey}". ` +
          `Save it first with store.save("${opts.privateKeyStoreKey}", pem).`
      );
    }
    return new EpicBackendServiceAuth({ ...opts, privateKeyPem });
  }

  private async buildClientAssertion(): Promise<string> {
    const key = await importPKCS8(this.privateKeyPem, this.jwtAlgorithm);
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({})
      .setProtectedHeader({ alg: this.jwtAlgorithm, typ: "JWT", ...(this.keyId ? { kid: this.keyId } : {}) })
      .setIssuer(this.clientId)
      .setSubject(this.clientId)
      .setAudience(this.tokenUrl)
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setNotBefore(now)
      .setExpirationTime(now + this.tokenLifetimeSeconds)
      .sign(key);
  }

  private isExpired(token: CachedToken): boolean {
    // Refresh a little early to avoid racing the expiry.
    return Date.now() >= token.expiresAt - 30_000;
  }

  async getAccessToken(): Promise<string> {
    if (this.cached && !this.isExpired(this.cached)) {
      return this.cached.value;
    }

    const assertion = await this.buildClientAssertion();
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    });

    const response = await fetch(this.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Epic token exchange failed: ${response.status} ${text}`);
    }

    const payload = (await response.json()) as { access_token: string; expires_in?: number };
    this.cached = {
      value: payload.access_token,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    };
    return this.cached.value;
  }
}
