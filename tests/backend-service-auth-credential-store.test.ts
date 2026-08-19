import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EpicBackendServiceAuth } from "../src/auth/backendServiceAuth.js";
import { InsecureFileCredentialStore } from "../src/credentials/insecureFileCredentialStore.js";

describe("EpicBackendServiceAuth.fromCredentialStore", () => {
  it("throws a clear error when the key was never saved", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-auth-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));

    await expect(
      EpicBackendServiceAuth.fromCredentialStore(store, {
        tokenUrl: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
        clientId: "client-abc",
        privateKeyStoreKey: "epicPrivateKey",
      })
    ).rejects.toThrow(/No private key found/);
  });

  it("constructs an EpicBackendServiceAuth once the key has been saved", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-auth-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));
    await store.save("epicPrivateKey", "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----");

    const auth = await EpicBackendServiceAuth.fromCredentialStore(store, {
      tokenUrl: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
      clientId: "client-abc",
      privateKeyStoreKey: "epicPrivateKey",
    });

    expect(auth).toBeInstanceOf(EpicBackendServiceAuth);
  });
});
