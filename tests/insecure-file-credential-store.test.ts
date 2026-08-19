import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { platform } from "node:os";
import { describe, expect, it } from "vitest";
import { InsecureFileCredentialStore } from "../src/credentials/insecureFileCredentialStore.js";

describe("InsecureFileCredentialStore", () => {
  it("round-trips a saved value", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-cred-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));

    await store.save("epicPrivateKey", "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----");
    const loaded = await store.load("epicPrivateKey");

    expect(loaded).toBe("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----");
  });

  it("returns null for a key that was never saved", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-cred-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));

    expect(await store.load("neverSaved")).toBeNull();
  });

  it("deletes a saved value", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-cred-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));

    await store.save("epicPrivateKey", "secret");
    await store.delete("epicPrivateKey");

    expect(await store.load("epicPrivateKey")).toBeNull();
  });

  it("supports multiple keys independently", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-cred-"));
    const store = new InsecureFileCredentialStore(join(dir, "creds.json"));

    await store.save("epicClientId", "client-abc");
    await store.save("epicPrivateKey", "key-xyz");

    expect(await store.load("epicClientId")).toBe("client-abc");
    expect(await store.load("epicPrivateKey")).toBe("key-xyz");
  });

  it.skipIf(platform() === "win32")("restricts the credentials file to owner read/write (0600)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-cred-"));
    const path = join(dir, "creds.json");
    const store = new InsecureFileCredentialStore(path);

    await store.save("k", "v");
    const mode = (await stat(path)).mode & 0o777;

    expect(mode).toBe(0o600);
  });
});
