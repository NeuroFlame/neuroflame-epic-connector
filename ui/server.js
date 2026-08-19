/**
 * Local demo UI for @neuroflame/epic-connector.
 *
 * Not part of the connector's public API (src/index.ts) -- this is a
 * standalone Node/browser demo so cohort selection criteria can be
 * built and tried interactively against the connector's real
 * CohortBuilder, before this package is wired into NeuroFLAME's
 * Electron renderer. See README.md "UI demo" for how to run it.
 *
 * Data source is chosen per-request from the form:
 *   - "synthetic" (default): the bundled roster in syntheticRoster.js
 *     + SyntheticImagingProvider. Fully offline, no credentials.
 *   - "epic": EpicFhirClinicalProvider + EpicBackendServiceAuth, with
 *     EpicImagingProvider tried first and SyntheticImagingProvider as
 *     the Section 4 fallback. Requires real Epic sandbox/institution
 *     credentials to actually succeed; wired but not exercised against
 *     a live Epic environment here.
 *
 * The private key (when using "epic") is held only in the request body
 * and this process's memory for the duration of one build -- it is
 * never written to disk by this server. Browser <-> this server is
 * localhost-only, standing in for "Electron renderer -> Electron main
 * process" per the auth module's threat model.
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CohortBuilder,
  SyntheticImagingProvider,
  EpicFhirClinicalProvider,
  EpicImagingProvider,
  EpicBackendServiceAuth,
  buildNeuroflamePackage,
} from "../dist/index.js";

import {
  DIAGNOSIS_CATALOG,
  MEASUREMENT_CATALOG,
  SYNTHETIC_ROSTER,
  SYNTHETIC_ICD10_SYSTEM,
} from "./syntheticRoster.js";

const PORT = process.env.PORT ? Number(process.env.PORT) : 4173;
const PUBLIC_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

class DemoClinicalProvider {
  constructor(records) {
    this.records = new Map(records.map((r) => [r.localSubjectKey, r]));
  }
  async authenticate() {}
  async findCandidateSubjects() {
    return Array.from(this.records.keys()).sort();
  }
  async getClinicalRecord(localSubjectKey) {
    const record = this.records.get(localSubjectKey);
    if (!record) throw new Error(`no record for ${localSubjectKey}`);
    return record;
  }
}

/** Builds { clinicalProvider, imagingProviders } from the form's dataSource selection. */
function buildProviders(body) {
  if (body.dataSource === "epic") {
    const epic = body.epicConfig ?? {};
    for (const field of ["tokenUrl", "clientId", "privateKeyPem", "fhirBaseUrl"]) {
      if (!epic[field]) throw new Error(`Epic data source requires "${field}".`);
    }
    const auth = new EpicBackendServiceAuth({
      tokenUrl: epic.tokenUrl,
      clientId: epic.clientId,
      privateKeyPem: epic.privateKeyPem,
    });
    const clinicalProvider = new EpicFhirClinicalProvider(epic.fhirBaseUrl, auth);
    const imagingProviders = [
      new EpicImagingProvider({
        fhirBaseUrl: epic.fhirBaseUrl,
        auth,
        dicomWebBaseUrl: epic.dicomWebBaseUrl || undefined,
      }),
      // Section 4 fallback: falls through here when Epic can't supply a
      // required measurement (expected on the public sandbox -- README
      // Section 10-11).
      new SyntheticImagingProvider({
        supportedMeasurements: MEASUREMENT_CATALOG.map((m) => m.name),
        seed: "epic-fallback",
      }),
    ];
    return { clinicalProvider, imagingProviders };
  }

  const clinicalProvider = new DemoClinicalProvider(SYNTHETIC_ROSTER);
  const imagingProviders = [
    new SyntheticImagingProvider({
      supportedMeasurements: MEASUREMENT_CATALOG.map((m) => m.name),
      seed: "ui-demo",
    }),
  ];
  return { clinicalProvider, imagingProviders };
}

function toStudyDefinition(body) {
  const form = body.studyDefinition ?? {};
  const groups = (form.diagnosisGroups ?? [])
    .filter((g) => g.name && g.codes?.length)
    .map((g) => ({
      name: g.name,
      matchAnyCode: g.codes.map((code) => ({ system: SYNTHETIC_ICD10_SYSTEM, code })),
    }));
  if (groups.length === 0) throw new Error("At least one diagnosis group with a name and codes is required.");

  const requiredMeasurements = form.requiredMeasurements ?? [];
  if (requiredMeasurements.length === 0) throw new Error("At least one required measurement is needed.");

  return {
    id: form.id || `ui-study-${Date.now()}`,
    candidateSearchCriteria: {},
    ageRange: {
      min: form.ageMin !== undefined && form.ageMin !== "" ? Number(form.ageMin) : undefined,
      max: form.ageMax !== undefined && form.ageMax !== "" ? Number(form.ageMax) : undefined,
    },
    diagnosisGroups: groups,
    exclusionCodes: (form.exclusionCodes ?? []).map((code) => ({ system: SYNTHETIC_ICD10_SYSTEM, code })),
    imaging: {
      modality: form.modality || "MR",
      requiredMeasurements,
    },
    asOfDate: form.asOfDate || undefined,
  };
}

async function handleBuildCohort(body) {
  const { clinicalProvider, imagingProviders } = buildProviders(body);
  const studyDefinition = toStudyDefinition(body);
  const builder = new CohortBuilder(clinicalProvider, imagingProviders, studyDefinition);
  const result = await builder.build();
  const pkg = buildNeuroflamePackage(result);
  return { result, package: pkg };
}

async function serveStatic(req, res) {
  const path = req.url === "/" ? "/index.html" : req.url;
  const filePath = join(PUBLIC_DIR, path);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const contents = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[extname(filePath)] ?? "application/octet-stream" });
    res.end(contents);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/catalog") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ diagnoses: DIAGNOSIS_CATALOG, measurements: MEASUREMENT_CATALOG }));
    return;
  }

  if (req.method === "POST" && req.url === "/api/build-cohort") {
    try {
      const body = await readJsonBody(req);
      const payload = await handleBuildCohort(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
    return;
  }

  if (req.method === "GET") {
    await serveStatic(req, res);
    return;
  }

  res.writeHead(404).end("Not found");
});

server.listen(PORT, () => {
  console.log(`NeuroFLAME Epic connector cohort-builder demo: http://localhost:${PORT}`);
});
