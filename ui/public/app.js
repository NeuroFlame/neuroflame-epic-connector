const form = document.getElementById("cohort-form");
const epicFields = document.getElementById("epic-fields");
const diagnosisGroupsEl = document.getElementById("diagnosis-groups");
const exclusionCodesEl = document.getElementById("exclusion-codes");
const measurementCodesEl = document.getElementById("measurement-codes");
const groupTemplate = document.getElementById("diagnosis-group-row");
const resultsSection = document.getElementById("results");
const errorBox = document.getElementById("error-box");
const submitBtn = document.getElementById("submit-btn");

let catalog = { diagnoses: [], measurements: [] };
let lastPackage = null;

function checkboxList(container, items, name) {
  container.innerHTML = "";
  for (const item of items) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = name;
    input.value = item.code ?? item.name;
    label.appendChild(input);
    label.appendChild(document.createTextNode(item.label));
    container.appendChild(label);
  }
}

function addDiagnosisGroup(name = "") {
  const node = groupTemplate.content.cloneNode(true);
  const row = node.querySelector(".group-row");
  const nameInput = node.querySelector(".group-name");
  nameInput.value = name;
  checkboxList(node.querySelector(".group-codes"), catalog.diagnoses, "group-code");
  node.querySelector(".remove-group").addEventListener("click", () => row.remove());
  diagnosisGroupsEl.appendChild(node);
}

async function loadCatalog() {
  const res = await fetch("/api/catalog");
  catalog = await res.json();
  checkboxList(exclusionCodesEl, catalog.diagnoses, "exclusion-code");
  checkboxList(measurementCodesEl, catalog.measurements, "measurement");
  addDiagnosisGroup("depression");
  document.querySelector('#diagnosis-groups .group-name').value = "depression";
  const depCheckbox = document.querySelector('#diagnosis-groups input[value="F32.1"]');
  if (depCheckbox) depCheckbox.checked = true;
  const measurementCheckbox = document.querySelector('#measurement-codes input[value="hippocampalVolumeMm3"]');
  if (measurementCheckbox) measurementCheckbox.checked = true;
}

document.getElementById("add-group").addEventListener("click", () => addDiagnosisGroup());

form.querySelectorAll('input[name="dataSource"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    epicFields.classList.toggle("hidden", radio.value !== "epic" || !radio.checked);
  });
});

function collectDiagnosisGroups() {
  return Array.from(diagnosisGroupsEl.querySelectorAll(".group-row")).map((row) => ({
    name: row.querySelector(".group-name").value.trim(),
    codes: Array.from(row.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value),
  }));
}

function collectChecked(container) {
  return Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value);
}

function fieldValue(name) {
  const el = form.querySelector(`[name="${name}"]`);
  return el ? el.value : "";
}

function buildRequestBody() {
  const dataSource = form.querySelector('input[name="dataSource"]:checked').value;
  const body = {
    dataSource,
    studyDefinition: {
      id: fieldValue("id"),
      ageMin: fieldValue("ageMin"),
      ageMax: fieldValue("ageMax"),
      asOfDate: fieldValue("asOfDate"),
      modality: fieldValue("modality"),
      diagnosisGroups: collectDiagnosisGroups(),
      exclusionCodes: collectChecked(exclusionCodesEl),
      requiredMeasurements: collectChecked(measurementCodesEl),
    },
  };
  if (dataSource === "epic") {
    body.epicConfig = {
      tokenUrl: fieldValue("tokenUrl"),
      clientId: fieldValue("clientId"),
      fhirBaseUrl: fieldValue("fhirBaseUrl"),
      dicomWebBaseUrl: fieldValue("dicomWebBaseUrl"),
      privateKeyPem: fieldValue("privateKeyPem"),
    };
  }
  return body;
}

function renderResults(payload) {
  const { result, package: pkg } = payload;
  lastPackage = pkg;

  document.getElementById("summary").innerHTML =
    `Study <strong>${result.studyId}</strong>: <strong>${result.included.length}</strong> included, ` +
    `${result.excluded.length} excluded out of ${result.included.length + result.excluded.length} candidates.`;

  const includedTable = document.getElementById("included-table");
  const covariateNames = pkg.manifest.covariateNames;
  const measurementNames = pkg.manifest.measurementNames;
  includedTable.querySelector("thead").innerHTML =
    "<tr><th>Subject</th><th>Diagnosis group</th>" +
    covariateNames.map((n) => `<th>${n}</th>`).join("") +
    measurementNames.map((n) => `<th>${n}</th>`).join("") +
    "</tr>";
  includedTable.querySelector("tbody").innerHTML = result.included
    .map(
      (s) =>
        `<tr><td>${s.localSubjectKey}</td><td>${s.diagnosisGroup}</td>` +
        covariateNames.map((n) => `<td>${s.covariates[n] ?? ""}</td>`).join("") +
        measurementNames.map((n) => `<td>${s.brainMeasurements[n] ?? ""}</td>`).join("") +
        "</tr>"
    )
    .join("");

  document.getElementById("excluded-table").querySelector("tbody").innerHTML = result.excluded
    .map((e) => `<tr><td>${e.localSubjectKey}</td><td>${e.reason}</td></tr>`)
    .join("");

  resultsSection.classList.remove("hidden");
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

document.getElementById("download-manifest").addEventListener("click", () => {
  if (lastPackage) downloadText("manifest.json", JSON.stringify(lastPackage.manifest, null, 2), "application/json");
});
document.getElementById("download-csv").addEventListener("click", () => {
  if (lastPackage) downloadText("cohort.csv", lastPackage.csv, "text/csv");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.classList.add("hidden");
  resultsSection.classList.add("hidden");
  submitBtn.disabled = true;
  submitBtn.textContent = "Building…";
  try {
    const res = await fetch("/api/build-cohort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildRequestBody()),
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || "Request failed");
    renderResults(payload);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove("hidden");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Build cohort";
  }
});

loadCatalog();
