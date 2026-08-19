/**
 * Synthetic Imaging Provider (Section 11: sandbox fallback).
 *
 * Given Section 10-11's finding that the public Epic sandbox does not
 * reliably expose ImagingStudy data or any DICOMweb/PACS endpoint, this
 * provider stands in for the imaging side during sandbox development:
 * it associates deterministic synthetic brain measurements with Epic's
 * synthetic patients so the rest of the pilot (cohort construction,
 * federated analysis) can be built and tested without waiting on real
 * imaging infrastructure.
 *
 * This implements the *same* ImagingProvider interface a future PACS/
 * DICOMweb/research-imaging provider would implement (Section 11's
 * explicit requirement), so swapping it out later is a config change,
 * not a rewrite.
 */

import { createHash } from "node:crypto";
import type { BrainMeasurement, ImagingProvider, ImagingStudyReference } from "../interfaces.js";
import { ImagingLevel } from "../interfaces.js";

export interface SyntheticImagingProviderOptions {
  /** Names of measurements this provider should be able to produce, e.g. ["hippocampalVolumeMm3", "corticalThicknessMm"]. */
  supportedMeasurements: string[];
  /** Optional seed for reproducible synthetic values across runs. */
  seed?: string;
}

function seededUnitInterval(key: string): number {
  const hash = createHash("sha256").update(key).digest();
  // Use the first 4 bytes as a uint32, normalize to [0, 1).
  const uint32 = hash.readUInt32BE(0);
  return uint32 / 0xffffffff;
}

export class SyntheticImagingProvider implements ImagingProvider {
  private readonly supportedMeasurements: Set<string>;
  private readonly seed: string;

  constructor(opts: SyntheticImagingProviderOptions) {
    this.supportedMeasurements = new Set(opts.supportedMeasurements);
    this.seed = opts.seed ?? "neuroflame-epic-connector";
  }

  async findImagingStudies(localSubjectKey: string): Promise<ImagingStudyReference[]> {
    // One synthetic study per subject is sufficient for pilot purposes
    // (Section 12: cohorts only need to be "sufficiently varied", not
    // hospital-scale).
    return [
      {
        localSubjectKey,
        studyId: `synthetic-${localSubjectKey}`,
        modality: "MR",
        studyDate: new Date().toISOString().slice(0, 10),
        availableLevels: [ImagingLevel.StructuredMeasurement],
        raw: { synthetic: true },
      },
    ];
  }

  async getBrainMeasurements(
    localSubjectKey: string,
    studyId: string,
    requiredMeasurements: string[]
  ): Promise<BrainMeasurement> {
    const missing = requiredMeasurements.filter((m) => !this.supportedMeasurements.has(m));
    if (missing.length > 0) {
      throw new Error(
        `SyntheticImagingProvider is not configured to produce: ${missing.join(", ")}. ` +
          `Add them to supportedMeasurements if this is expected.`
      );
    }

    const measurements: Record<string, number> = {};
    for (const name of requiredMeasurements) {
      // Deterministic per (seed, subject, study, measurement) so repeated
      // pilot runs are reproducible, scaled into a plausible-looking
      // range purely for pipeline exercising -- not clinically meaningful.
      const unit = seededUnitInterval(`${this.seed}:${localSubjectKey}:${studyId}:${name}`);
      measurements[name] = Math.round((1000 + unit * 4000) * 100) / 100;
    }

    return {
      localSubjectKey,
      studyId,
      sourceLevel: ImagingLevel.StructuredMeasurement,
      measurements,
      provenance: "synthetic (sandbox development fallback, Section 11)",
    };
  }
}
