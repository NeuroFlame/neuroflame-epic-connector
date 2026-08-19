/**
 * Stores credentials using Electron's `safeStorage` API, which defers
 * to the OS-level secret store: Keychain on macOS, DPAPI on Windows,
 * libsecret/kwallet on Linux. This is the recommended store whenever
 * this connector runs inside NeuroFLAME's Electron app -- the
 * encryption key itself never leaves the OS keychain; only ciphertext
 * touches disk.
 *
 * Only usable from Electron's **main process** -- `safeStorage` is not
 * available in the renderer, and not available at all in a plain Node
 * process outside Electron. If this connector runs standalone (see
 * README's "Where this actually runs"), use a different CredentialStore
 * (an OS-keychain library like `keytar`, your deployment platform's
 * secret manager, or -- for local dev only -- InsecureFileCredentialStore).
 *
 * `electron` is intentionally NOT a dependency of this package (it's
 * dynamically imported here) so the rest of the connector can be used
 * outside Electron without pulling it in.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CredentialStore } from "./credentialStore.js";

/** The subset of Electron's safeStorage API this uses, declared locally so this package doesn't need `electron`'s types. */
interface ElectronSafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

type StoredFile = Record<string, string>; // key -> base64 ciphertext

export class ElectronSafeStorageCredentialStore implements CredentialStore {
  constructor(private readonly storagePath: string) {}

  private async safeStorage(): Promise<ElectronSafeStorage> {
    let electronModule: { safeStorage: ElectronSafeStorage };
    try {
      // Imported via a variable, not a string literal, so TypeScript
      // doesn't try to resolve `electron`'s module/types at compile
      // time -- this package intentionally has no dependency on
      // `electron` outside of this optional runtime import.
      const moduleName = "electron";
      electronModule = (await import(moduleName)) as unknown as { safeStorage: ElectronSafeStorage };
    } catch {
      throw new Error(
        "ElectronSafeStorageCredentialStore requires running inside Electron's main process " +
          "(failed to import 'electron'). Use a different CredentialStore outside Electron."
      );
    }
    if (!electronModule.safeStorage.isEncryptionAvailable()) {
      throw new Error(
        "Electron safeStorage encryption is unavailable on this OS/session -- cannot securely store credentials."
      );
    }
    return electronModule.safeStorage;
  }

  private async readStore(): Promise<StoredFile> {
    try {
      return JSON.parse(await readFile(this.storagePath, "utf8")) as StoredFile;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
  }

  private async writeStore(store: StoredFile): Promise<void> {
    await mkdir(dirname(this.storagePath), { recursive: true });
    await writeFile(this.storagePath, JSON.stringify(store), { mode: 0o600 });
  }

  async save(key: string, value: string): Promise<void> {
    const safeStorage = await this.safeStorage();
    const store = await this.readStore();
    store[key] = safeStorage.encryptString(value).toString("base64");
    await this.writeStore(store);
  }

  async load(key: string): Promise<string | null> {
    const store = await this.readStore();
    const ciphertext = store[key];
    if (!ciphertext) return null;
    const safeStorage = await this.safeStorage();
    return safeStorage.decryptString(Buffer.from(ciphertext, "base64"));
  }

  async delete(key: string): Promise<void> {
    const store = await this.readStore();
    delete store[key];
    await this.writeStore(store);
  }
}
