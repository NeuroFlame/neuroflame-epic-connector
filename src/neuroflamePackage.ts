/**
 * NeuroFLAME-ready package serialization.
 *
 * The connector's responsibility ends here: it hands off a portable,
 * framework-agnostic package (a manifest + a covariate/measurement
 * table) that NeuroFLAME's NVFlare-based (Python) analysis side can
 * ingest on its own schedule -- this connector never needs to run in
 * the same process, language, or even host as the federated analysis
 * step. CSV + JSON was chosen specifically so nothing here depends on
 * a Python or Node-specific serialization format.
 *
 * Section 9 note: "[local subject key, Epic patient id, imaging-study
 * id] are needed only for local cohort construction and validation.
 * They do not need to become part of the analysis-ready dataset or
 * leave the institution." That's read here as applying to the local
 * subject key too, not just the Epic identifiers -- so the package
 * itself carries only fresh, non-reversible row ids. The mapping back
 * to `localSubjectKey` (useful for site-side QC/debugging) is written
 * to a *separate* file that the caller must opt into explicitly, so it
 * isn't bundled with the package by default.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AnalysisReadySubject, CohortResult } from "./cohortBuilder.js";

export interface NeuroflamePackageManifest {
  formatVersion: "1.0";
  studyId: string;
  generatedAt: string; // ISO timestamp
  subjectCount: number;
  covariateNames: string[];
  measurementNames: string[];
  /** Counts only, never subject-level detail -- safe to share alongside the package. */
  exclusionSummary: Record<string, number>;
}

export interface LocalLinkageEntry {
  rowId: string;
  localSubjectKey: string;
}

export interface NeuroflamePackage {
  manifest: NeuroflamePackageManifest;
  /** CSV text: rowId, diagnosisGroup, <covariates...>, <measurements...>, measurementProvenance. */
  csv: string;
  /**
   * localSubjectKey <-> rowId mapping. Kept out of `manifest`/`csv` on
   * purpose (see file header) -- callers decide whether/where to
   * persist this, separately from the package itself.
   */
  localLinkage: LocalLinkageEntry[];
}

function csvEscape(value: unknown): string {
  if (value === undefined || value === null) return "";
  const str = String(value);
  if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function collectSortedKeys(subjects: AnalysisReadySubject[], pick: (s: AnalysisReadySubject) => Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const subject of subjects) {
    for (const key of Object.keys(pick(subject))) keys.add(key);
  }
  return Array.from(keys).sort();
}

/**
 * Builds the package in memory. Assigns each included subject a fresh
 * sequential rowId (`row-0001`, ...) -- deliberately not derived from
 * `localSubjectKey` (a hash would still be a reversible-by-guessing
 * pseudonym for a small cohort).
 */
export function buildNeuroflamePackage(result: CohortResult): NeuroflamePackage {
  const covariateNames = collectSortedKeys(result.included, (s) => s.covariates);
  const measurementNames = collectSortedKeys(result.included, (s) => s.brainMeasurements);

  const exclusionSummary: Record<string, number> = {};
  for (const excl of result.excluded) {
    exclusionSummary[excl.reason] = (exclusionSummary[excl.reason] ?? 0) + 1;
  }

  const header = ["rowId", "diagnosisGroup", ...covariateNames, ...measurementNames, "measurementProvenance"];
  const lines: string[] = [header.map(csvEscape).join(",")];
  const localLinkage: LocalLinkageEntry[] = [];

  result.included.forEach((subject, index) => {
    const rowId = `row-${String(index + 1).padStart(4, "0")}`;
    localLinkage.push({ rowId, localSubjectKey: subject.localSubjectKey });

    const row = [
      rowId,
      subject.diagnosisGroup,
      ...covariateNames.map((name) => subject.covariates[name]),
      ...measurementNames.map((name) => subject.brainMeasurements[name]),
      subject.measurementProvenance ?? "",
    ];
    lines.push(row.map(csvEscape).join(","));
  });

  return {
    manifest: {
      formatVersion: "1.0",
      studyId: result.studyId,
      generatedAt: new Date().toISOString(),
      subjectCount: result.included.length,
      covariateNames,
      measurementNames,
      exclusionSummary,
    },
    csv: lines.join("\n") + "\n",
    localLinkage,
  };
}

export interface WritePackageOptions {
  /** Directory for manifest.json + cohort.csv -- this is what's safe to hand to the NVFlare/analysis side. */
  packageDir: string;
  /**
   * If provided, writes the localSubjectKey<->rowId mapping here instead
   * of discarding it. Omit to not persist it at all. Keep this path
   * outside `packageDir` and out of anything that gets shipped
   * elsewhere -- it exists purely for site-local QC/debugging.
   */
  linkagePath?: string;
}

/** Writes the package to disk. Returns the in-memory package too, in case the caller wants both. */
export async function writeNeuroflamePackage(
  result: CohortResult,
  options: WritePackageOptions
): Promise<NeuroflamePackage> {
  const pkg = buildNeuroflamePackage(result);

  await mkdir(options.packageDir, { recursive: true });
  await writeFile(`${options.packageDir}/manifest.json`, JSON.stringify(pkg.manifest, null, 2), "utf8");
  await writeFile(`${options.packageDir}/cohort.csv`, pkg.csv, "utf8");

  if (options.linkagePath) {
    await mkdir(dirname(options.linkagePath), { recursive: true });
    await writeFile(options.linkagePath, JSON.stringify(pkg.localLinkage, null, 2), "utf8");
  }

  return pkg;
}
