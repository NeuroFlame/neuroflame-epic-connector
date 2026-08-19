/**
 * Plaintext, file-based CredentialStore. NOT SECURE -- provided only
 * for local development (e.g. running the connector standalone against
 * the Epic sandbox with throwaway credentials), so there's a working
 * default that doesn't require Electron or an OS-keychain dependency.
 *
 * Do not use this for real institutional credentials or anywhere near
 * production. Restricts the file to owner-read/write (0600) as a
 * minimal guard, but that is not a substitute for OS-level secret
 * storage -- prefer ElectronSafeStorageCredentialStore (in Electron) or
 * an OS-keychain library / your platform's secret manager (standalone).
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CredentialStore } from "./credentialStore.js";

type StoredFile = Record<string, string>;

export class InsecureFileCredentialStore implements CredentialStore {
  constructor(private readonly storagePath: string) {}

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
    await writeFile(this.storagePath, JSON.stringify(store, null, 2), { mode: 0o600 });
  }

  async save(key: string, value: string): Promise<void> {
    const store = await this.readStore();
    store[key] = value;
    await this.writeStore(store);
  }

  async load(key: string): Promise<string | null> {
    const store = await this.readStore();
    return store[key] ?? null;
  }

  async delete(key: string): Promise<void> {
    const store = await this.readStore();
    delete store[key];
    await this.writeStore(store);
  }
}
