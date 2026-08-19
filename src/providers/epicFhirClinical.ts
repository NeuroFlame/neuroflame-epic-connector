/**
 * Epic FHIR Clinical Provider (Section 2, Section 10 Phase 1).
 *
 * Retrieves Patient/Condition/Encounter/Observation via Epic's FHIR R4
 * API and maps them into ClinicalRecord objects. Deliberately does NOT
 * interpret the data (no inclusion/exclusion logic here) -- that's the
 * study definition / CohortBuilder's job (Section 6).
 *
 * Imaging discovery (ImagingStudy) is intentionally NOT here -- per
 * Section 5 the clinical and imaging providers are separate, even
 * though both may ultimately talk to Epic. See providers/epicImaging.ts.
 */

import type { ClinicalProvider, ClinicalRecord, FhirResourceLike } from "../interfaces.js";
import type { EpicBackendServiceAuth } from "../auth/backendServiceAuth.js";

const FHIR_JSON_ACCEPT = "application/fhir+json";

interface FhirBundle {
  entry?: Array<{ resource?: FhirResourceLike }>;
}

export class EpicFhirClinicalProvider implements ClinicalProvider {
  private readonly fhirBaseUrl: string;
  private readonly auth: EpicBackendServiceAuth;

  constructor(fhirBaseUrl: string, auth: EpicBackendServiceAuth) {
    this.fhirBaseUrl = fhirBaseUrl.replace(/\/+$/, "");
    this.auth = auth;
  }

  async authenticate(): Promise<void> {
    // Throws on failure; also warms the token cache.
    await this.auth.getAccessToken();
  }

  private async get(path: string, params?: Record<string, string>): Promise<FhirBundle & FhirResourceLike> {
    const url = path.startsWith("http") ? new URL(path) : new URL(`${this.fhirBaseUrl}/${path.replace(/^\/+/, "")}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    }
    const token = await this.auth.getAccessToken();
    const response = await fetch(url, {
      headers: { Accept: FHIR_JSON_ACCEPT, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Epic FHIR request failed (${response.status}) for ${url}: ${text}`);
    }
    return (await response.json()) as FhirBundle & FhirResourceLike;
  }

  /**
   * Coarse search only (e.g. by Condition code, birthdate range).
   * `criteria` maps directly to FHIR search params plus an optional
   * `resource` key (defaults to "Patient"), e.g.:
   *   { resource: "Condition", code: "http://hl7.org/fhir/sid/icd-10|G30" }
   */
  async findCandidateSubjects(criteria: Record<string, string>): Promise<string[]> {
    const { resource = "Patient", ...searchParams } = criteria;
    const bundle = await this.get(resource, searchParams);
    const subjectIds = new Set<string>();
    for (const entry of bundle.entry ?? []) {
      const res = entry.resource;
      if (!res) continue;
      if (res.resourceType === "Patient" && typeof res.id === "string") {
        subjectIds.add(res.id);
      } else {
        const subject = res.subject as { reference?: string } | undefined;
        const ref = subject?.reference ?? "";
        if (ref.startsWith("Patient/")) subjectIds.add(ref.slice("Patient/".length));
      }
    }
    return Array.from(subjectIds).sort();
  }

  async getClinicalRecord(localSubjectKey: string): Promise<ClinicalRecord> {
    // `localSubjectKey` is treated as the Epic patient id here; a
    // production client should keep its own local key and map it to
    // the Epic id via the local subject-association mechanism
    // (Section 9) rather than using the Epic id directly throughout.
    const [patient, conditions, encounters, observations] = await Promise.all([
      this.get(`Patient/${localSubjectKey}`),
      this.get("Condition", { patient: localSubjectKey }),
      this.get("Encounter", { patient: localSubjectKey }),
      this.get("Observation", { patient: localSubjectKey }),
    ]);

    return {
      localSubjectKey,
      identifiers: { epicPatientId: localSubjectKey },
      dateOfBirth: typeof patient.birthDate === "string" ? patient.birthDate : undefined,
      diagnoses: (conditions.entry ?? []).map((e) => e.resource).filter(Boolean) as FhirResourceLike[],
      encounters: (encounters.entry ?? []).map((e) => e.resource).filter(Boolean) as FhirResourceLike[],
      observations: (observations.entry ?? []).map((e) => e.resource).filter(Boolean) as FhirResourceLike[],
      raw: { patient },
    };
  }
}
