/**
 * CohortBuilder (Section 6: "Study-Driven Cohort Construction").
 *
 *   Epic Connector           Study Definition
 *   "What information        "Which patients and
 *    can I retrieve?"    +    variables does this
 *                              study require?"
 *              \                /
 *               v              v
 *            Local cohort construction
 *
 * This is the piece that was explicitly left unbuilt in the provider
 * scaffold: it applies inclusion/exclusion and covariate rules to
 * ClinicalRecords, then resolves brain measurements against one or more
 * ImagingProviders *in priority order* (Section 4's acquisition
 * hierarchy). Passing multiple ImagingProviders is what lets "existing
 * structured measurement" (Level 2, cheap) and "local MRI processing"
 * (Level 3, expensive) be genuinely different providers -- e.g.
 * [structuredMeasurementProvider, epicPacsProvider, syntheticFallback]
 * -- tried in that order per subject.
 *
 * Output subjects carry only what's needed for analysis: no DOB, no
 * Epic identifiers, no raw FHIR payloads (Section 7, Section 9: those
 * identifiers "do not need to become part of the analysis-ready dataset
 * or leave the institution").
 */

import type { BrainMeasurement, ClinicalProvider, ClinicalRecord, ImagingProvider } from "./interfaces.js";
import { ageAt, MeasurementUnavailable } from "./interfaces.js";
import type { CodeableCriterion, StudyDefinition } from "./studyDefinition.js";

export interface AnalysisReadySubject {
  localSubjectKey: string;
  age?: number;
  diagnosisGroup: string;
  covariates: Record<string, unknown>;
  brainMeasurements: Record<string, number>;
  measurementProvenance?: string;
}

export interface ExclusionRecord {
  localSubjectKey: string;
  reason: string;
}

export interface CohortResult {
  studyId: string;
  included: AnalysisReadySubject[];
  excluded: ExclusionRecord[];
}

/** Extracts {system, code} pairs from a FHIR Condition-shaped resource's `code.coding`. */
function extractCodings(resource: Record<string, unknown>): CodeableCriterion[] {
  const code = resource.code as { coding?: Array<{ system?: string; code?: string }> } | undefined;
  return (code?.coding ?? [])
    .filter((c): c is { system: string; code: string } => Boolean(c.system && c.code))
    .map((c) => ({ system: c.system, code: c.code }));
}

function matchesAnyCriterion(codings: CodeableCriterion[], criteria: CodeableCriterion[]): boolean {
  return codings.some((c) => criteria.some((crit) => crit.system === c.system && crit.code === c.code));
}

interface ClinicalEvaluation {
  included: boolean;
  reason?: string;
  age?: number;
  diagnosisGroup?: string;
  covariates: Record<string, unknown>;
}

export class CohortBuilder {
  constructor(
    private readonly clinicalProvider: ClinicalProvider,
    /** Tried in order per subject -- Section 4's acquisition hierarchy. */
    private readonly imagingProviders: ImagingProvider[],
    private readonly studyDefinition: StudyDefinition
  ) {
    if (imagingProviders.length === 0) {
      throw new Error("CohortBuilder requires at least one ImagingProvider.");
    }
  }

  async build(): Promise<CohortResult> {
    await this.clinicalProvider.authenticate();
    const candidateKeys = await this.clinicalProvider.findCandidateSubjects(
      this.studyDefinition.candidateSearchCriteria
    );

    const included: AnalysisReadySubject[] = [];
    const excluded: ExclusionRecord[] = [];

    for (const localSubjectKey of candidateKeys) {
      const record = await this.clinicalProvider.getClinicalRecord(localSubjectKey);
      const evaluation = this.evaluateClinical(record);

      if (!evaluation.included) {
        excluded.push({ localSubjectKey, reason: evaluation.reason ?? "did not meet clinical criteria" });
        continue;
      }

      const measurement = await this.resolveBrainMeasurements(localSubjectKey);
      if (!measurement) {
        excluded.push({
          localSubjectKey,
          reason: `no configured imaging provider could supply: ${this.studyDefinition.imaging.requiredMeasurements.join(", ")}`,
        });
        continue;
      }

      included.push({
        localSubjectKey,
        age: evaluation.age,
        diagnosisGroup: evaluation.diagnosisGroup!,
        covariates: evaluation.covariates,
        brainMeasurements: measurement.measurements,
        measurementProvenance: measurement.provenance,
      });
    }

    return { studyId: this.studyDefinition.id, included, excluded };
  }

  private evaluateClinical(record: ClinicalRecord): ClinicalEvaluation {
    const covariates: Record<string, unknown> = {};

    // Exclusions first -- Section 6: "specified exclusions" override group matching.
    if (this.studyDefinition.exclusionCodes?.length) {
      for (const diagnosis of record.diagnoses) {
        const codings = extractCodings(diagnosis);
        if (matchesAnyCriterion(codings, this.studyDefinition.exclusionCodes)) {
          return { included: false, reason: "matched an exclusion diagnosis code", covariates };
        }
      }
    }

    // Age range (Section 7: DOB is transformed locally to age and never exported).
    let age: number | undefined;
    if (record.dateOfBirth) {
      const asOf = this.studyDefinition.asOfDate ?? new Date().toISOString().slice(0, 10);
      age = ageAt(record.dateOfBirth, asOf);
      covariates.age = age;
      const range = this.studyDefinition.ageRange;
      if (range?.min !== undefined && age < range.min) {
        return { included: false, reason: `age ${age} below minimum ${range.min}`, covariates };
      }
      if (range?.max !== undefined && age > range.max) {
        return { included: false, reason: `age ${age} above maximum ${range.max}`, covariates };
      }
    } else if (this.studyDefinition.ageRange) {
      return { included: false, reason: "date of birth unavailable; cannot evaluate age range", covariates };
    }

    // Diagnosis group matching -- a subject must match at least one configured group.
    let matchedGroup: string | undefined;
    for (const group of this.studyDefinition.diagnosisGroups) {
      const matched = record.diagnoses.some((d) => matchesAnyCriterion(extractCodings(d), group.matchAnyCode));
      if (matched) {
        matchedGroup = group.name;
        break;
      }
    }
    if (!matchedGroup) {
      return { included: false, reason: "did not match any configured diagnosis group", covariates };
    }
    // Note: matchedGroup is *not* mirrored into `covariates` -- it already
    // has its own dedicated `diagnosisGroup` field/column on
    // AnalysisReadySubject and in the CSV output (neuroflamePackage.ts);
    // duplicating it here produced a repeated "diagnosisGroup" CSV column.

    // Required covariate completeness (Section 6).
    const missingCovariates = (this.studyDefinition.requiredCovariates ?? []).filter(
      (name) => covariates[name] === undefined
    );
    if (missingCovariates.length > 0) {
      return {
        included: false,
        reason: `missing required covariates: ${missingCovariates.join(", ")}`,
        covariates,
      };
    }

    return { included: true, age, diagnosisGroup: matchedGroup, covariates };
  }

  /**
   * Tries each configured ImagingProvider in order (Section 4 hierarchy)
   * and returns the first successful measurement set, or null if none
   * can supply what the study requires.
   */
  private async resolveBrainMeasurements(localSubjectKey: string): Promise<BrainMeasurement | null> {
    const { modality, requiredMeasurements } = this.studyDefinition.imaging;

    for (const provider of this.imagingProviders) {
      const studies = await provider.findImagingStudies(localSubjectKey);
      const study = modality ? studies.find((s) => s.modality === modality) : studies[0];
      if (!study) continue;

      try {
        return await provider.getBrainMeasurements(localSubjectKey, study.studyId, requiredMeasurements);
      } catch (err) {
        if (err instanceof MeasurementUnavailable) {
          continue; // fall through to the next provider in priority order
        }
        throw err; // genuine errors (network, auth) should not be silently swallowed
      }
    }

    return null;
  }
}
