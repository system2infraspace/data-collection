import { useEffect, useMemo, useRef, useState } from "react";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const PROJECTS = [
  "Riverfront Residency",
  "Northgate Commercial Tower",
  "Sunrise Industrial Park",
  "Greenfield Phase II"
];
const CITIES = ["Ahmedabad", "Surat", "Vadodara", "Rajkot"];
const ALLOWED_EXTENSIONS = ["png", "jpg", "jpeg", "pdf"];
const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
  timeZoneName: "short"
});

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...options });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The server returned an invalid response. Check that the Python API is running.");
  }
  if (!response.ok) throw new Error(result.detail || result.error || `Request failed (${response.status}).`);
  return result;
}

function toRecordFormData(record, id) {
  const data = new FormData();
  if (id !== undefined) data.append("id", String(id));
  ["labourName", "mobile", "emergencyContact", "subcontractor", "project", "city", "remarks"]
    .forEach((field) => data.append(field, record[field] || ""));
  ["aadhaar", "induction"].forEach((field) => {
    if (record[field] instanceof File) data.append(field, record[field]);
  });
  return data;
}

function Icon({ name }) {
  const paths = {
    building: <><path d="M4 20V8.5L12 4l8 4.5V20M8 20v-6h8v6M9 9h.01M15 9h.01" /></>,
    add: <path d="M12 5v14m-7-7h14" />,
    shield: <><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></>,
    person: <><path d="M16 20v-1.6a3.4 3.4 0 0 0-3.4-3.4H6.4A3.4 3.4 0 0 0 3 18.4V20" /><circle cx="9.5" cy="8.5" r="3.5" /><path d="M17 11v6m-3-3h6" /></>,
    upload: <path d="M12 16V4m-4 4 4-4 4 4M5 14v5h14v-5" />,
    file: <><path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" /><path d="M14 3v5h5M9 13h6m-6 4h6" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4 4" /></>,
    right: <path d="M5 12h14m-6-6 6 6-6 6" />,
    project: <><path d="M3 21h18M5 21V7l7-4 7 4v14M9 10h.01M15 10h.01M9 14h.01M15 14h.01M10 21v-4h4v4" /></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="3" /></>,
    lock: <><path d="M7 10V7a5 5 0 0 1 10 0v3m-11 0h12v10H6V10Z" /><path d="M12 14v2" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></>
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function UploadField({ label, name, file, setFile, existing, onError }) {
  const [previewUrl, setPreviewUrl] = useState("");
  const isImage = file && ["png", "jpg", "jpeg"].includes(file.name.split(".").pop().toLowerCase());

  useEffect(() => {
    if (!isImage) {
      setPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);

  function handleChange(event) {
    const selected = event.target.files?.[0] || null;
    if (!selected) {
      setFile(null);
      return;
    }
    const extension = selected.name.split(".").pop().toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      event.target.value = "";
      setFile(null);
      onError("Choose a PNG, JPG, JPEG or PDF file.");
      return;
    }
    if (selected.size > 2 * 1024 * 1024) {
      event.target.value = "";
      setFile(null);
      onError("Each document must be 2 MB or smaller.");
      return;
    }
    setFile(selected);
  }

  return (
    <label className="field">
      <span>{label}</span>
      <span className="upload-control">
        <input name={name} type="file" accept=".png,.jpg,.jpeg,.pdf" onChange={handleChange} />
        <span className="upload-icon"><Icon name="upload" /></span>
        <span className="upload-copy"><strong>{file ? file.name : "Choose a file"}</strong><small>PNG, JPG or PDF</small></span>
        <span className="upload-browse">Browse</span>
      </span>
      {file && (
        <span className="file-preview">
          {previewUrl && <img src={previewUrl} alt={`Preview of ${file.name}`} />}
          <span>Selected: {file.name}</span>
        </span>
      )}
      {!file && existing?.name && <small>Current: {existing.name}</small>}
    </label>
  );
}

function FileBadge({ file, onClick }) {
  if (!file?.name) return <span className="no-file">—</span>;
  return (
    <button className="file-badge" type="button" onClick={onClick} title={`Preview ${file.name}`}>
      <Icon name="file" /><span>{file.name}</span>
    </button>
  );
}

function EditModal({ record, onClose, onSave, onError }) {
  const [aadhaar, setAadhaar] = useState(null);
  const [induction, setInduction] = useState(null);
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const values = {
      labourName: String(fields.get("labourName") || "").trim(),
      mobile: String(fields.get("mobile") || "").trim(),
      aadhaar,
      emergencyContact: String(fields.get("emergencyContact") || "").trim(),
      induction,
      subcontractor: String(fields.get("subcontractor") || "").trim(),
      project: String(fields.get("project") || "").trim(),
      city: String(fields.get("city") || ""),
      remarks: String(fields.get("remarks") || "").trim()
    };
    if (!values.labourName || !/^\d{10}$/.test(values.mobile) || (values.emergencyContact && !/^\d{10}$/.test(values.emergencyContact))) {
      onError("Enter a name and valid 10-digit contact numbers.");
      return;
    }
    setSaving(true);
    try {
      await onSave(record.srNo, values);
    } catch (error) {
      onError(error.message || "Unable to update this record.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-header">
          <div><div className="eyebrow">STAFF RECORD</div><h2 id="modalTitle">Edit worker details</h2></div>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
        </div>
        <form className="edit-form" onSubmit={submit}>
          <div className="form-grid">
            <label className="field"><span>Labour Name <b>*</b></span><input name="labourName" required maxLength="120" defaultValue={record.labourName} /></label>
            <label className="field"><span>Mobile No. <b>*</b></span><input name="mobile" type="tel" inputMode="numeric" pattern="[0-9]{10}" maxLength="10" required defaultValue={record.mobile} /></label>
            <UploadField label="Aadhaar Card" name="aadhaar" file={aadhaar} setFile={setAadhaar} existing={record.aadhaar} onError={onError} />
            <label className="field"><span>Emergency Contact</span><input name="emergencyContact" type="tel" inputMode="numeric" pattern="[0-9]{10}" maxLength="10" defaultValue={record.emergencyContact || ""} /></label>
            <UploadField label="Induction Form" name="induction" file={induction} setFile={setInduction} existing={record.induction} onError={onError} />
            <label className="field"><span>Subcontractor Name</span><input name="subcontractor" maxLength="120" defaultValue={record.subcontractor || ""} /></label>
            <label className="field"><span>Project / Site Name</span><input name="project" type="text" list="projectOptions" maxLength="150" placeholder="Select or type a project" defaultValue={record.project || ""} /></label>
            <label className="field"><span>City</span><input name="city" type="text" list="cityOptions" maxLength="100" placeholder="Select or type a city" defaultValue={record.city || ""} /></label>
            <label className="field field-full"><span>Remarks</span><textarea name="remarks" rows="3" maxLength="500" defaultValue={record.remarks || ""} /></label>
          </div>
          <div className="form-footer">
            <span className="privacy-note">Record #{record.srNo}</span>
            <div className="modal-actions">
              <button className="button button-secondary" type="button" onClick={onClose}>Cancel</button>
              <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving..." : "Save changes"}</button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}

function PdfPreview({ file }) {
  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const [pdfDocument, setPdfDocument] = useState(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let loadingTask;
    setPdfDocument(null);
    setPageNumber(1);
    setPageCount(0);
    setLoading(true);
    setError("");

    async function loadPdf() {
      const pdfjs = await import("pdfjs-dist");
      if (cancelled) return null;
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
      loadingTask = pdfjs.getDocument({ url: file.url, withCredentials: true });
      return loadingTask.promise;
    }

    loadPdf()
      .then((pdf) => {
        if (cancelled || !pdf) return;
        setPdfDocument(pdf);
        setPageCount(pdf.numPages);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError("The PDF preview could not be loaded. You can open the PDF separately.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      loadingTask?.destroy().catch((destroyError) => {
        console.error("Could not stop the PDF loading task.", destroyError);
      });
    };
  }, [file.url]);

  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return undefined;

    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdfDocument || !canvasRef.current || !containerWidth) return undefined;

    let cancelled = false;
    let renderTask;

    async function renderPage() {
      setLoading(true);
      setError("");
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (cancelled) return;

        const originalViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(containerWidth / originalViewport.width, 2);
        const viewport = page.getViewport({ scale });
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = canvasRef.current;
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas rendering is unavailable.");

        canvas.width = Math.ceil(viewport.width * pixelRatio);
        canvas.height = Math.ceil(viewport.height * pixelRatio);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;

        const renderOptions = { canvasContext: context, viewport };
        if (pixelRatio !== 1) renderOptions.transform = [pixelRatio, 0, 0, pixelRatio, 0, 0];
        renderTask = page.render(renderOptions);
        await renderTask.promise;
        if (!cancelled) setLoading(false);
      } catch (renderError) {
        if (cancelled || renderError.name === "RenderingCancelledException") return;
        setError("This PDF page could not be rendered. You can open the PDF separately.");
        setLoading(false);
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [containerWidth, pageNumber, pdfDocument]);

  return (
    <div className={`pdf-viewer${expanded ? " pdf-viewer-expanded" : ""}`}>
      <div className="pdf-preview-toolbar">
        <div className="pdf-page-controls" aria-label="PDF page controls">
          <button type="button" className="pdf-control-button" disabled={pageNumber <= 1} onClick={() => setPageNumber((current) => current - 1)}>Previous</button>
          <span>{pageCount ? `Page ${pageNumber} of ${pageCount}` : "Loading pages"}</span>
          <button type="button" className="pdf-control-button" disabled={!pageCount || pageNumber >= pageCount} onClick={() => setPageNumber((current) => current + 1)}>Next</button>
        </div>
        <div className="pdf-viewer-actions">
          <button type="button" className="pdf-control-button" aria-pressed={expanded} onClick={() => setExpanded((current) => !current)}>
            {expanded ? "Exit full screen" : "Full screen"}
          </button>
          <a className="pdf-control-link" href={file.url} target="_blank" rel="noopener noreferrer">Open separately</a>
        </div>
      </div>
      {loading && <div className="pdf-status" role="status">Loading PDF preview…</div>}
      {error && <div className="pdf-preview-error" role="alert">{error}</div>}
      <div className="pdf-canvas-container" ref={canvasContainerRef}>
        <canvas ref={canvasRef} aria-label={`${file.name}, page ${pageNumber}`} />
      </div>
    </div>
  );
}

function DocumentModal({ document, onClose }) {
  const extension = document.file.name.split(".").pop().toLowerCase();
  const isImage = ["png", "jpg", "jpeg"].includes(extension);
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-header">
          <div><div className="eyebrow">STAFF RECORD</div><h2 id="modalTitle">{document.kind === "aadhaar" ? "Aadhaar Card" : "Induction Form"}</h2></div>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
        </div>
        <div className="doc-preview">
          <div className="doc-file-title">{document.file.name}</div>
          {isImage
            ? <img src={document.file.url} alt={document.file.name} />
            : extension === "pdf"
              ? <PdfPreview file={document.file} />
              : <div className="doc-placeholder"><div><strong>Preview not available</strong><p>This document type cannot be previewed.</p></div></div>}
        </div>
      </section>
    </div>
  );
}

function App() {
  const [view, setView] = useState("entry");
  const [authenticated, setAuthenticated] = useState(false);
  const [records, setRecords] = useState([]);
  const [projects, setProjects] = useState(PROJECTS);
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState("");
  const [entryMessage, setEntryMessage] = useState("");
  const [remarksCount, setRemarksCount] = useState(0);
  const [aadhaar, setAadhaar] = useState(null);
  const [induction, setInduction] = useState(null);
  const [loginError, setLoginError] = useState("");

  useEffect(() => {
    apiRequest("/api/auth")
      .then((result) => setAuthenticated(result.authenticated))
      .catch((error) => setToast(error.message));
    apiRequest("/api/projects")
      .then((savedProjects) => setProjects([...new Set([...PROJECTS, ...savedProjects])]))
      .catch((error) => setToast(error.message));
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    apiRequest("/api/records")
      .then(setRecords)
      .catch((error) => {
        setToast(error.message);
        if (error.message.includes("Admin sign-in")) setAuthenticated(false);
      });
  }, [authenticated]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    function handleEscape(event) {
      if (event.key === "Escape") setModal(null);
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  const filteredRecords = useMemo(() => {
    const query = search.trim().toLowerCase();
    return records.filter((record) => {
      const matchesSearch = [record.labourName, record.mobile, record.subcontractor]
        .some((value) => String(value || "").toLowerCase().includes(query));
      return matchesSearch
        && (!projectFilter || record.project === projectFilter)
        && (!cityFilter || record.city === cityFilter);
    });
  }, [records, search, projectFilter, cityFilter]);
  const serialNumbers = useMemo(
    () => new Map(records.map((record, index) => [record.srNo, index + 1])),
    [records]
  );

  const projectOptions = useMemo(
    () => [...new Set([...projects, ...records.map((record) => record.project).filter(Boolean)])].sort(),
    [projects, records]
  );
  const cityOptions = useMemo(
    () => [...new Set([...CITIES, ...records.map((record) => record.city).filter(Boolean)])].sort(),
    [records]
  );

  function showError(message) {
    setToast(message);
  }

  async function refreshProjects() {
    const savedProjects = await apiRequest("/api/projects");
    setProjects([...new Set([...PROJECTS, ...savedProjects])]);
  }

  async function refreshRecords() {
    const data = await apiRequest("/api/records");
    setRecords(data);
  }

  async function submitEntry(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const mobile = String(fields.get("mobile") || "").trim();
    const emergencyContact = String(fields.get("emergencyContact") || "").trim();
    if (!String(fields.get("labourName") || "").trim() || !/^\d{10}$/.test(mobile)) {
      showError("Enter a labour name and valid 10-digit mobile number.");
      return;
    }
    if (emergencyContact && !/^\d{10}$/.test(emergencyContact)) {
      showError("Emergency contact must contain exactly 10 digits.");
      return;
    }
    if (!form.reportValidity()) return;

    try {
      await apiRequest("/api/records", {
        method: "POST",
        body: toRecordFormData({
          labourName: String(fields.get("labourName") || "").trim(),
          mobile,
          aadhaar,
          emergencyContact,
          induction,
          subcontractor: String(fields.get("subcontractor") || "").trim(),
          project: String(fields.get("project") || "").trim(),
          city: String(fields.get("city") || ""),
          remarks: String(fields.get("remarks") || "").trim()
        })
      });
      form.reset();
      setAadhaar(null);
      setInduction(null);
      setRemarksCount(0);
      setEntryMessage("Staff entry saved successfully.");
      await refreshProjects();
      setTimeout(() => setEntryMessage(""), 4500);
    } catch (error) {
      showError(error.message || "Unable to save this staff entry.");
    }
  }

  async function submitLogin(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      await apiRequest("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(fields.get("email") || "").trim(),
          password: String(fields.get("password") || "")
        })
      });
      setLoginError("");
      setAuthenticated(true);
    } catch (error) {
      setLoginError(error.message || "Sign-in failed.");
    }
  }

  async function logout() {
    try {
      await apiRequest("/api/auth/logout", { method: "POST" });
      setAuthenticated(false);
      setRecords([]);
    } catch (error) {
      showError(error.message || "Could not log out.");
    }
  }

  async function saveEdit(id, record) {
    await apiRequest(`/api/records/${id}`, { method: "POST", body: toRecordFormData(record) });
    await refreshProjects();
    await refreshRecords();
    setModal(null);
    setToast("Staff record updated.");
  }

  async function deleteStaffRecord(record) {
    if (!window.confirm(`Delete the record for ${record.labourName}? This cannot be undone.`)) return;
    try {
      await apiRequest(`/api/records/${record.srNo}`, { method: "DELETE" });
      setRecords((current) => current.filter((item) => item.srNo !== record.srNo));
      setToast("Staff record deleted.");
    } catch (error) {
      showError(error.message || "Unable to delete this staff record.");
    }
  }

  const uniqueProjects = new Set(records.map((record) => record.project).filter(Boolean)).size;
  const uniqueCities = new Set(records.map((record) => record.city).filter(Boolean)).size;

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#" aria-label="Fieldwork home">
          <span className="brand-mark"><Icon name="building" /></span>
          <span>fieldwork<span className="brand-period">.</span><small>PEOPLE &amp; PROJECTS</small></span>
        </a>
        <nav className="tabs" aria-label="Main navigation">
          <button className={`tab ${view === "entry" ? "active" : ""}`} type="button" aria-selected={view === "entry"} onClick={() => setView("entry")}>
            <Icon name="add" /> Staff
          </button>
          <button className={`tab ${view === "admin" ? "active" : ""}`} type="button" aria-selected={view === "admin"} onClick={() => setView("admin")}>
            <Icon name="shield" /> Admin Panel
          </button>
        </nav>
        <div className="topbar-end">{authenticated && <button className="topbar-logout" type="button" onClick={logout}>Log out</button>}</div>
      </header>

      <main>
        <section className="view active" hidden={view !== "entry"} aria-labelledby="entryHeading">
          <div className="page-heading entry-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" /> FIELD OPERATIONS</div>
              <h1 id="entryHeading">Staff entry</h1>
              <p>Register a team member and keep project records up to date.</p>
            </div>
            <div className="heading-note"><span className="note-icon">i</span> Entries are saved to the local database.</div>
          </div>
          <form className="card entry-card" onSubmit={submitEntry}>
            <div className="card-heading">
              <div className="section-icon"><Icon name="person" /></div>
              <div><h2>Worker details</h2><p>Fields marked <span className="required-star">*</span> are required</p></div>
              <span className="step-label">NEW RECORD</span>
            </div>
            <div className="form-grid">
              <label className="field"><span>Labour Name <b>*</b></span><input name="labourName" type="text" placeholder="e.g. Vishnu Katija" autoComplete="name" required maxLength="120" /></label>
              <label className="field"><span>Mobile No. <b>*</b></span><span className="input-with-icon"><span className="input-prefix">+91</span><input name="mobile" type="tel" placeholder="98765 43210" inputMode="numeric" pattern="[0-9]{10}" maxLength="10" required /></span><small>Enter a 10-digit mobile number</small></label>
              <UploadField label="Aadhaar Card" name="aadhaar" file={aadhaar} setFile={setAadhaar} onError={showError} />
              <label className="field"><span>Emergency Contact</span><span className="input-with-icon"><span className="input-prefix">+91</span><input name="emergencyContact" type="tel" placeholder="98765 43210" inputMode="numeric" pattern="[0-9]{10}" maxLength="10" /></span></label>
              <UploadField label="Induction Form" name="induction" file={induction} setFile={setInduction} onError={showError} />
              <label className="field"><span>Subcontractor Name</span><input name="subcontractor" type="text" placeholder="e.g. Mehta Construction" maxLength="120" /></label>
              <label className="field"><span>Project / Site Name</span><input name="project" type="text" list="projectOptions" placeholder="Select or type a project" maxLength="150" /></label>
              <label className="field"><span>City</span><input name="city" type="text" list="cityOptions" maxLength="100" placeholder="Select or type a city" /></label>
              <label className="field field-full"><span>Remarks</span><textarea name="remarks" rows="3" placeholder="Add any additional notes about this worker..." maxLength="500" onChange={(event) => setRemarksCount(event.target.value.length)} /><small className="character-count">{remarksCount} / 500</small></label>
            </div>
            <div className="form-footer">
              <span className="privacy-note"><Icon name="lock" /> Your information is stored on the local server</span>
              <button className="button button-primary" type="submit">Save staff entry <Icon name="right" /></button>
            </div>
            {entryMessage && <div className="form-message" role="status" aria-live="polite">{entryMessage}</div>}
          </form>
          <footer className="page-footer">FIELDWORK <span>•</span> STAFF MANAGEMENT <span className="footer-right">A better view of your workforce</span></footer>
        </section>

        <section className="view active" hidden={view !== "admin"} aria-labelledby="adminHeading">
          <div className="page-heading">
            <div><div className="eyebrow"><span className="eyebrow-dot" /> WORKFORCE OVERVIEW</div><h1 id="adminHeading">Admin panel</h1><p>Manage staff records across your projects and sites.</p></div>
          </div>
          {!authenticated ? (
            <div className="card login-card">
              <div className="login-icon"><Icon name="shield" /></div>
              <div className="login-eyebrow">ADMIN ACCESS</div>
              <h2>Welcome back</h2>
              <p>Sign in to view and manage staff records.</p>
              <form className="login-form" onSubmit={submitLogin}>
                <label className="field"><span>Email address</span><input name="email" type="email" placeholder="admin@fieldwork.in" autoComplete="username" required /></label>
                <label className="field"><span>Password</span><input name="password" type="password" placeholder="Enter your password" autoComplete="current-password" required /></label>
                <button className="button button-primary login-submit" type="submit">Sign in <Icon name="right" /></button>
                {loginError && <div className="login-error" role="alert">{loginError}</div>}
              </form>
              <div className="demo-hint"><strong>Local demo</strong><span>admin@fieldwork.in</span><span>admin123</span></div>
            </div>
          ) : (
            <>
              <div className="stats-row">
                <div className="card stat-card"><div className="stat-icon"><Icon name="person" /></div><div><strong>{records.length}</strong><span>Total workers</span></div></div>
                <div className="card stat-card"><div className="stat-icon"><Icon name="project" /></div><div><strong>{uniqueProjects}</strong><span>Active projects</span></div></div>
                <div className="card stat-card"><div className="stat-icon"><Icon name="pin" /></div><div><strong>{uniqueCities}</strong><span>Cities covered</span></div></div>
              </div>
              <div className="card table-card">
                <div className="table-toolbar"><div><h2>Staff records</h2><p id="recordCount">{filteredRecords.length} {filteredRecords.length === 1 ? "record" : "records"} shown</p></div></div>
                <div className="filters">
                  <label className="search-box"><Icon name="search" /><input type="search" placeholder="Search name, mobile or subcontractor..." aria-label="Search staff records" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                  <select aria-label="Filter by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}><option value="">All projects</option>{projectOptions.map((project) => <option key={project}>{project}</option>)}</select>
                  <select aria-label="Filter by city" value={cityFilter} onChange={(event) => setCityFilter(event.target.value)}><option value="">All cities</option>{cityOptions.map((city) => <option key={city}>{city}</option>)}</select>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Sr. No.</th><th>Date &amp; Time</th><th>Labour Name</th><th>Mobile No.</th><th>Aadhaar Card</th><th>Emergency Contact</th><th>Induction Form</th><th>Subcontractor Name</th><th>Project / Site Name</th><th>City</th><th>Remarks</th><th>Actions</th></tr></thead>
                    <tbody>{filteredRecords.map((record) => (
                      <tr key={record.srNo}>
                        <td>{serialNumbers.get(record.srNo) ?? record.srNo}</td><td className="date-time-cell" title={record.createdAt || ""}>{formatDateTime(record.createdAt)}</td><td>{record.labourName}</td><td className="mobile-cell">{record.mobile}</td>
                        <td><FileBadge file={record.aadhaar} onClick={() => setModal({ type: "document", kind: "aadhaar", file: record.aadhaar })} /></td>
                        <td className="mobile-cell">{record.emergencyContact || "—"}</td>
                        <td><FileBadge file={record.induction} onClick={() => setModal({ type: "document", kind: "induction", file: record.induction })} /></td>
                        <td>{record.subcontractor || "—"}</td><td>{record.project || "—"}</td><td>{record.city || "—"}</td>
                        <td title={record.remarks}>{record.remarks || "—"}</td>
                        <td><div className="actions"><button type="button" className="action-button" onClick={() => setModal({ type: "edit", record })}>Edit</button><button type="button" className="action-button delete" onClick={() => deleteStaffRecord(record)}>Delete</button></div></td>
                      </tr>
                    ))}
                      {records.length === 0 && <tr className="empty-table-row"><td>0</td><td colSpan="11">No staff records yet.</td></tr>}
                    </tbody>
                  </table>
                  {filteredRecords.length === 0 && records.length > 0 && <div className="empty-state"><span className="empty-icon">⌕</span><strong>No records found</strong><p>Try adjusting your search or filters.</p></div>}
                </div>
                <div className="table-bottom"><span>Showing {filteredRecords.length} of {records.length} {records.length === 1 ? "record" : "records"}</span><span><i className="live-dot" /> Changes saved to the local database</span></div>
              </div>
            </>
          )}
        </section>
      </main>

      <datalist id="projectOptions">{projectOptions.map((project) => <option value={project} key={project} />)}</datalist>
      <datalist id="cityOptions">{cityOptions.map((city) => <option value={city} key={city} />)}</datalist>
      {modal?.type === "edit" && <EditModal record={modal.record} onClose={() => setModal(null)} onSave={saveEdit} onError={showError} />}
      {modal?.type === "document" && <DocumentModal document={modal} onClose={() => setModal(null)} />}
      {toast && <div className="toast show" role="status" aria-live="polite">{toast}</div>}
    </>
  );
}

export default App;
