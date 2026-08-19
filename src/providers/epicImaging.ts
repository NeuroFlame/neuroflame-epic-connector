/**
 * Epic-connected Imaging Provider (Sections 3-4, 10 Phases 2-4).
 *
 * Implements the three imaging tiers and the acquisition-hierarchy
 * preference order from Section 4:
 *   1. Existing structured measurement (fastest path, if available)
 *   2. Existing research measurement (not implemented here -- would be
 *      a separate provider per an institution's research DB, composed
 *      alongside this one; see Section 17)
 *   3. Local MRI processing via PACS/VNA (Level 3)
 *
 * Per Section 10-11: the public Epic developer sandbox has NOT been
 * confirmed to expose ImagingStudy data or a DICOMweb/PACS endpoint
 * with downloadable studies. `findImagingStudies` and
 * `getBrainMeasurements` are written against the documented FHIR/
 * DICOMweb interfaces so they're ready for a research-hospital
 * environment (Section 16), but should be expected to return empty/
 * unavailable results against the public sandbox -- see
 * SyntheticImagingProvider for the sandbox-development fallback
 * (Section 11).
 */

import type {
  BrainMeasurement,
  ImagingProvider,
  ImagingStudyReference,
  FhirResourceLike,
} from "../interfaces.js";
import { ImagingLevel, MeasurementUnavailable } from "../interfaces.js";
import type { EpicBackendServiceAuth } from "../auth/backendServiceAuth.js";

const FHIR_JSON_ACCEPT = "application/fhir+json";

export interface EpicImagingProviderOptions {
  fhirBaseUrl: string;
  auth: EpicBackendServiceAuth;
  /**
   * Optional DICOMweb QIDO-RS/WADO-RS root, if the institution exposes
   * one (typically not available on the public sandbox -- Section 11).
   * When omitted, Level 3 retrieval is not attempted.
   */
  dicomWebBaseUrl?: string;
}

interface FhirBundle {
  entry?: Array<{ resource?: FhirResourceLike }>;
}

export class EpicImagingProvider implements ImagingProvider {
  private readonly fhirBaseUrl: string;
  private readonly auth: EpicBackendServiceAuth;
  private readonly dicomWebBaseUrl?: string;

  constructor(opts: EpicImagingProviderOptions) {
    this.fhirBaseUrl = opts.fhirBaseUrl.replace(/\/+$/, "");
    this.auth = opts.auth;
    this.dicomWebBaseUrl = opts.dicomWebBaseUrl?.replace(/\/+$/, "");
  }

  private async fhirGet(path: string, params?: Record<string, string>): Promise<FhirBundle> {
    const url = new URL(`${this.fhirBaseUrl}/${path.replace(/^\/+/, "")}`);
    if (params) for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const token = await this.auth.getAccessToken();
    const response = await fetch(url, {
      headers: { Accept: FHIR_JSON_ACCEPT, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Epic FHIR imaging request failed (${response.status}) for ${url}: ${text}`);
    }
    return (await response.json()) as FhirBundle;
  }

  /**
   * Level 1: discover imaging studies via the ImagingStudy resource
   * (Section 3). Per Section 10-11, expect this to come back empty
   * against the public sandbox -- treat that as a signal to fall back
   * to SyntheticImagingProvider, not as a bug.
   */
  async findImagingStudies(localSubjectKey: string): Promise<ImagingStudyReference[]> {
    const bundle = await this.fhirGet("ImagingStudy", { patient: localSubjectKey });
    return (bundle.entry ?? [])
      .map((e) => e.resource)
      .filter((r): r is FhirResourceLike => Boolean(r))
      .map((resource) => this.toImagingStudyReference(localSubjectKey, resource));
  }

  private toImagingStudyReference(localSubjectKey: string, resource: FhirResourceLike): ImagingStudyReference {
    const availableLevels: ImagingLevel[] = [ImagingLevel.Metadata];
    if (this.dicomWebBaseUrl) availableLevels.push(ImagingLevel.RawMri);
    const series = resource.series as Array<{ modality?: { code?: string } }> | undefined;
    return {
      localSubjectKey,
      studyId: String(resource.id ?? ""),
      modality: series?.[0]?.modality?.code,
      studyDate: typeof resource.started === "string" ? resource.started : undefined,
      availableLevels,
      raw: resource,
    };
  }

  /**
   * Attempts Level 2 (structured measurement -- not yet wired to a
   * concrete source in this scaffold) then Level 3 (DICOMweb retrieval +
   * local processing stub), per the Section 4 hierarchy. Throws
   * MeasurementUnavailable if neither path is configured/available --
   * callers should catch this and fall back to a synthetic or
   * research-database provider.
   */
  async getBrainMeasurements(
    localSubjectKey: string,
    studyId: string,
    requiredMeasurements: string[]
  ): Promise<BrainMeasurement> {
    // Level 2 hook: an institution with existing structured quantitative
    // measurements (scanner-, PACS-, or pipeline-generated) should plug
    // that lookup in here before falling through to Level 3. Left
    // unimplemented in this scaffold since it's institution-specific.

    // Level 3: locate + retrieve DICOM via DICOMweb, then process locally.
    if (!this.dicomWebBaseUrl) {
      throw new MeasurementUnavailable(
        `No structured-measurement source configured and no DICOMweb endpoint available for study ${studyId}. ` +
          `Per Section 10-11, this is expected on the public Epic sandbox -- use SyntheticImagingProvider instead.`
      );
    }

    // Retrieval + local image processing (e.g. handing off to a
    // FreeSurfer/HALFpipe-style pipeline) is intentionally out of scope
    // for this connector scaffold -- it belongs downstream of DICOM
    // retrieval, likely as its own module the NeuroFLAME client already
    // has (see the fMRIPrep/HALFpipe work referenced in NeuroFLAME's
    // pipeline). This method is left as an explicit extension point.
    throw new MeasurementUnavailable(
      `DICOMweb retrieval configured (${this.dicomWebBaseUrl}) but local image-processing pipeline is not yet ` +
        `wired into this connector. Required measurements: ${requiredMeasurements.join(", ")}.`
    );
  }
}
