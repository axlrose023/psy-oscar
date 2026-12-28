const BASE = import.meta.env.PROD
  ? "/api"
  : (import.meta.env.VITE_API_URL?.trim() || "http://localhost:8000").replace(/\/+$/, "");

function apiUrl(path) {
  return new URL(BASE + path, window.location.origin).toString();
}

function rejectOversizedRequest(response) {
  if (response.status !== 413) return;
  const error = new Error("Запит завеликий. Перевірте розмір вкладень.");
  error.status = 413;
  throw error;
}

const STORAGE_TOKEN = "psy_token";
const STORAGE_REFRESH = "psy_refresh";

export function getToken() {
  return localStorage.getItem(STORAGE_TOKEN);
}
export function getRefresh() {
  return localStorage.getItem(STORAGE_REFRESH);
}
export function setTokens(a, r) {
  localStorage.setItem(STORAGE_TOKEN, a);
  if (r) localStorage.setItem(STORAGE_REFRESH, r);
}
export function clearTokens() {
  localStorage.removeItem(STORAGE_TOKEN);
  localStorage.removeItem(STORAGE_REFRESH);
}
export function isLoggedIn() {
  return !!getToken();
}

let _refreshing = null;

function expiredSession() {
  clearTokens();
  window.dispatchEvent(new CustomEvent("psy:unauthorized"));
  return new Error("Сесія закінчилась. Будь ласка, увійдіть знову.");
}

async function refreshTokens(referrerPolicy) {
  const r = getRefresh();
  if (!r) throw expiredSession();
  if (_refreshing) return _refreshing;
  _refreshing = (async () => {
    const unavailable = "Не вдалося перевірити сесію. Спробуйте ще раз.";
    let res;
    try {
      res = await fetch(apiUrl("/auth/refresh"), {
        method: "POST",
        referrerPolicy,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: r }),
      });
    } catch {
      throw new Error(unavailable);
    }
    const data = res.ok ? await res.json() : null;
    if (getRefresh() !== r) throw new Error("Сесію змінено. Повторіть дію.");
    if (res.status === 401 || res.status === 403) throw expiredSession();
    if (!data?.access_token) throw new Error(unavailable);
    setTokens(data.access_token, data.refresh_token || r);
  })();
  try {
    await _refreshing;
  } finally {
    _refreshing = null;
  }
}

async function waitForRefresh(options) {
  if (!options?.signal) return refreshTokens();
  const { signal, referrerPolicy } = options;
  signal.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([refreshTokens(referrerPolicy), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function request(method, path, body, params, _retry = true, options) {
  options?.signal?.throwIfAborted();
  if (options?.feedbackSession && options.feedbackSession !== feedbackSession()) {
    const error = new Error("Сесію змінено. Відкрийте форму знову.");
    error.status = 409;
    throw error;
  }
  const url = new URL(apiUrl(path));
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v === undefined || v === null || v === "") return;
      if (Array.isArray(v)) {
        v.filter(
          (item) => item !== undefined && item !== null && item !== "",
        ).forEach((item) => {
          url.searchParams.append(k, item);
        });
        return;
      }
      url.searchParams.set(k, v);
    });
  }
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(url.toString(), {
    method,
    cache: "no-store",
    credentials: "include",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: options?.signal,
    referrerPolicy: options?.referrerPolicy,
  });

  if (res.status === 401 && path !== "/auth/login" && _retry) {
    await waitForRefresh(options);
    return request(method, path, body, params, false, options);
  }

  if (res.status === 401 && path !== "/auth/login") {
    throw expiredSession();
  }

  if (res.status === 204) return null;
  rejectOversizedRequest(res);

  const data = await res.json().catch((error) => {
    if (res.ok) throw error;
    return null;
  });
  if (!res.ok) {
    let msg = "Помилка сервера";
    if (data?.detail) {
      if (typeof data.detail === "string") msg = data.detail;
      else if (data.detail.message) msg = data.detail.message;
      else if (Array.isArray(data.detail) && data.detail[0]?.msg)
        msg = data.detail[0].msg;
    }
    const error = new Error(msg);
    error.status = res.status;
    if (data?.detail?.saved_respondent_id) error.savedRespondentId = data.detail.saved_respondent_id;
    if (Array.isArray(data?.detail?.issues)) error.issues = data.detail.issues;
    throw error;
  }
  return data;
}

const get = (path, params, signal) => request("GET", path, null, params, true, { signal });
const post = (path, body) => request("POST", path, body);
const patch = (path, body) => request("PATCH", path, body);
const del = (path) => request("DELETE", path);

export function feedbackSession() {
  // Read identity for continuity only. The API authenticates the actual token.
  try {
    const payload = getToken().split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { sub, sid } = JSON.parse(atob(payload));
    return sub ? JSON.stringify([sub, sid]) : null;
  } catch {
    return null;
  }
}

export const productFeedbackApi = {
  submit: (body, session, signal) =>
    request("POST", "/product-feedback", body, null, true, {
      feedbackSession: session,
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    }),
  inbox: (before, signal) =>
    request("GET", "/product-feedback/inbox", null, { before }, true, {
      referrerPolicy: "no-referrer",
      feedbackSession: feedbackSession(),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    }),
};

export async function login(username, password) {
  const data = await post("/auth/login", { username, password });
  setTokens(data.access_token, data.refresh_token);
  return data;
}
export function logout() {
  clearTokens();
}

export const users = {
  categoryFacts: (id) => get("/users/" + id + "/category-facts"),
  me: () => get("/users/me"),
  updateMe: (body) => patch("/users/me", body),
  changePassword: (body) => request("PUT", "/users/me/password", body),
  list: (params) => get("/users", params),
  respondentFilters: (includeInactive) =>
    get("/users/respondent-filters", { include_inactive: includeInactive }),
  recordActivity: () => post("/users/me/activity"),
  staffAccess: (ids) => get("/users/staff-access", { ids }),
  accessHistory: (id) => get(`/users/${id}/access-history`),
  restoreAccess: (id) => post(`/users/${id}/restore-access`),
  birthdays: (days = 30) => get("/users/birthdays", { days }),
  get: (id) => get(`/users/${id}`),
  create: (body) => post("/users", body),
  update: (id, body) => patch(`/users/${id}`, body),
  openWork: (id) => get(`/users/${id}/open-work`),
  archive: (id) => post(`/users/${id}/archive`),
  addFamilyMember: (id, body) => post(`/users/${id}/family-members`, body),
  updateFamilyMember: (uid, eid, body) =>
    patch(`/users/${uid}/family-members/${eid}`, body),
  deleteFamilyMember: (uid, eid) => del(`/users/${uid}/family-members/${eid}`),
  addEducation: (id, body) => post(`/users/${id}/education`, body),
  updateEducation: (uid, eid, body) =>
    patch(`/users/${uid}/education/${eid}`, body),
  deleteEducation: (uid, eid) => del(`/users/${uid}/education/${eid}`),
  addCourse: (id, body) => post(`/users/${id}/courses`, body),
  updateCourse: (uid, eid, body) => patch(`/users/${uid}/courses/${eid}`, body),
  deleteCourse: (uid, eid) => del(`/users/${uid}/courses/${eid}`),
  addDiscipline: (id, body) => post(`/users/${id}/disciplines`, body),
  updateDiscipline: (uid, eid, body) =>
    patch(`/users/${uid}/disciplines/${eid}`, body),
  deleteDiscipline: (uid, eid) => del(`/users/${uid}/disciplines/${eid}`),
  addDocument: (id, body) => post(`/users/${id}/documents`, body),
  updateDocument: (uid, eid, body) =>
    patch(`/users/${uid}/documents/${eid}`, body),
  deleteDocument: (uid, eid) => del(`/users/${uid}/documents/${eid}`),
  myFamilyMembers: () => get("/users/me/family-members"),
  addMyFamilyMember: (body) => post("/users/me/family-members", body),
  updateMyFamilyMember: (id, body) =>
    patch(`/users/me/family-members/${id}`, body),
  deleteMyFamilyMember: (id) => del(`/users/me/family-members/${id}`),
  myEducation: () => get("/users/me/education"),
  addMyEducation: (body) => post("/users/me/education", body),
  updateMyEducation: (id, body) => patch(`/users/me/education/${id}`, body),
  deleteMyEducation: (id) => del(`/users/me/education/${id}`),
  myCourses: () => get("/users/me/courses"),
  addMyCourse: (body) => post("/users/me/courses", body),
  updateMyCourse: (id, body) => patch(`/users/me/courses/${id}`, body),
  deleteMyCourse: (id) => del(`/users/me/courses/${id}`),
  myDisciplines: () => get("/users/me/disciplines"),
  addMyDiscipline: (body) => post("/users/me/disciplines", body),
  updateMyDiscipline: (id, body) => patch(`/users/me/disciplines/${id}`, body),
  deleteMyDiscipline: (id) => del(`/users/me/disciplines/${id}`),
  myDocuments: () => get("/users/me/documents"),
  addMyDocument: (body) => post("/users/me/documents", body),
  updateMyDocument: (id, body) => patch(`/users/me/documents/${id}`, body),
  deleteMyDocument: (id) => del(`/users/me/documents/${id}`),
  getWorkload: (id, params) => get(`/users/${id}/workload`, params),
};

// Закріплення психолога за респондентом (створює/змінює лише рівень доступу 1)
export const assignments = {
  mandateContext: (kind, id) => get(`/assignments/mandates/${kind}/${id}`),
  issueMandate: (kind, id, body) =>
    post(`/assignments/mandates/${kind}/${id}`, body),
  revokeMandate: (kind, id, key) =>
    del(`/assignments/mandates/${kind}/${id}/${key}`),
  options: (respondentId) =>
    get("/assignments/options", { respondent_id: respondentId }),
  list: (params) => get("/assignments", params),
  create: (body) => post("/assignments", body),
  update: (id, body) => patch(`/assignments/${id}`, body),
  remove: (id) => del(`/assignments/${id}`),
};

async function wellbeingRequest(action, body) {
  const response = await fetch(apiUrl("/group-wellbeing/" + action), {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  rejectOversizedRequest(response);
  if (response.ok) return response.json();
  const result = await response.json().catch(() => null);
  const error = new Error(
    typeof result?.detail === "string"
      ? result.detail
      : "Не вдалося надіслати запит",
  );
  error.status = response.status;
  throw error;
}

export const groupWellbeing = {
  form: (code) => wellbeingRequest("form", { code }),
  submit: (code, answers) => wellbeingRequest("submit", { code, answers }),
};

export const groupStudies = {
  climate: (id) => get(`/testing/group-studies/${id}/climate`),
  issueClimate: (id, digests) =>
    post(`/testing/group-studies/${id}/climate/passes`, { digests }),
  closeClimate: (id) => post(`/testing/group-studies/${id}/climate/close`, {}),
  document: (id, method, form, year) =>
    get(`/testing/group-studies/${id}/${method}/documents/${form}`, { year }),
  list: (eventId) => get(`/testing/group-studies/${eventId}`),
  save: (eventId, body) =>
    request("PUT", `/testing/group-studies/${eventId}`, body),
};

export const recovery = {
  options: (person) =>
    request("GET", "/recovery/options", undefined, { person }),
  get: (id) => request("GET", "/recovery/" + id),
  history: (id, params) => get("/recovery/people/" + id, params),
  save: (id, body) => request("PUT", "/recovery/" + id, body),
};

export const workspace = {
  activity: (author) => get(`/workspace/organizer/${author}/activity`),
  note: (author) => get(`/workspace/organizer/${author}/note`),
  saveNote: (author, note) => request("PUT", `/workspace/organizer/${author}/note`, note),
  draft: (kind, id) => get(`/workspace/drafts/${kind}/${id}`),
  saveDraft: (kind, id, fields) => request("PUT", `/workspace/drafts/${kind}/${id}`, fields),
  day: (params, signal) => get("/workspace/day", params, signal),
  caseload: params => get("/workspace/caseload",params),
  basis: id=>get(`/care/visits/${id}/basis`),
  registerBasis:(id,body)=>request("PUT",`/care/visits/${id}/basis`,body),
};

export const events = {
  schedulingStaff: (params) => get("/events/scheduling-staff", params),
  warnings: (day, person) =>
    request("GET", "/events/date-warnings", undefined, { day, person }),
  list: (params) => get("/events", params),
  get: (id) => get(`/events/${id}`),
  create: (body) => post("/events", body),
  update: (id, body) => patch(`/events/${id}`, body),
  complete: (id, body) => post(`/events/${id}/complete`, body || {}),
  postpone: (id, body) => post(`/events/${id}/postpone`, body),
  cancel: (id, body) => post(`/events/${id}/cancel`, body),
  archive: (id, body = {}) => post(`/events/${id}/archive`, body),
  delete: (id) => del(`/events/${id}`),
  history: (id) => get(`/events/${id}/history`),
  hrOfficers: () => get("/events/hr-officers"),
};

export const testing = {
  work: (id, params) => get(`/testing/respondents/${id}/work`, params),
  history: (id, params) => get(`/testing/respondents/${id}/history`, params),
  dossier: (respondentId, params) =>
    get(`/testing/respondents/${respondentId}/dossier`, params),
  listMethodics: (params) => get("/testing/methodics", params),
  createMethodic: (body) => post("/testing/methodics", body),
  updateMethodic: (id, body) => patch(`/testing/methodics/${id}`, body),
  listResults: (params) => get("/testing/results", params),
  getResult: (id) => get(`/testing/results/${id}`),
  paperAnswers: (body) => post("/testing/paper-answers", body),
  paperScales: (body) => post("/testing/results/paper-scales", body),
  scan: (id) => get(`/testing/results/${id}/scan`),
  createResult: (body) => post("/testing/results", body),
  updateResult: (id, body) => patch(`/testing/results/${id}`, body),
  deleteResult: (id) => del(`/testing/results/${id}`),
  resultHistory: (id) => get(`/testing/results/${id}/history`),
  listInterviews: (params) => get("/testing/interviews", params),
  getInterview: (id) => get(`/testing/interviews/${id}`),
  createInterview: (body) => post("/testing/interviews", body),
  updateInterview: (id, body) => patch(`/testing/interviews/${id}`, body),
  deleteInterview: (id) => del(`/testing/interviews/${id}`),
  interviewHistory: (id) => get(`/testing/interviews/${id}/history`),
  listProtocols: (params) => get("/testing/protocols", params),
  getProtocol: (id) => get(`/testing/protocols/${id}`),
  createProtocol: (body) => post("/testing/protocols", body),
  updateProtocol: (id, body) => patch(`/testing/protocols/${id}`, body),
  deleteProtocol: (id) => del(`/testing/protocols/${id}`),
  protocolHistory: (id) => get(`/testing/protocols/${id}/history`),
  listCertificates: (params) => get("/testing/certificates", params),
  getCertificate: (id) => get(`/testing/certificates/${id}`),
  createCertificate: (body) => post("/testing/certificates", body),
  updateCertificate: (id, body) => patch(`/testing/certificates/${id}`, body),
  deleteCertificate: (id) => del(`/testing/certificates/${id}`),
  certificateHistory: (id) => get(`/testing/certificates/${id}/history`),
};

export const tasks = {
  worklist: (params) => get("/tasks/worklist", params),
  list: (params) => get("/tasks", params),
  get: (id) => get(`/tasks/${id}`),
  create: (body) => post("/tasks", body),
  update: (id, body) => patch(`/tasks/${id}`, body),
  assign: (id, body) => post(`/tasks/${id}/assign`, body),
  unassign: (id, body) => post(`/tasks/${id}/unassign`, body),
  start: (id) => post(`/tasks/${id}/start`, {}),
  submit: (id) => post(`/tasks/${id}/submit`, {}),
  approve: (id) => post(`/tasks/${id}/approve`, {}),
  requestRevision: (id, comment) =>
    post(`/tasks/${id}/request-revision`, { comment }),
  delete: (id) => del(`/tasks/${id}`),
  history: (id) => get(`/tasks/${id}/history`),
  comments: (id) => get(`/tasks/${id}/comments`),
  addComment: (id, text) => post(`/tasks/${id}/comments`, { text }),
};

// Interactive tests: respondent endpoints never return scoring keys or norms.
export const questionnaires = {
  dynamics: (id) => get(`/testing/respondents/${id}/dynamics`),
  answers: (id) => get(`/testing/attempts/${id}/answers`),
  catalog: () => get("/testing/questionnaires"),
  authoringOptions: () => get("/testing/questionnaires/authoring-options"),
  manualDraft: (id) => get(`/testing/questionnaires/${id}/authoring`),
  saveManualDraft: (id, body) =>
    request("PUT", `/testing/questionnaires/${id}/authoring`, body),
  checkManualDraft: (id, body) =>
    post(`/testing/questionnaires/${id}/check`, body),
  definition: (id) => get(`/testing/questionnaires/${id}/definition`),
  updateDraft: (id, body) =>
    request("PUT", `/testing/questionnaires/${id}`, body),
  importVersion: (body) => post("/testing/questionnaires", body),
  versionStatus: (id, status, checksum) =>
    post(`/testing/questionnaires/${id}/status`, {
      status,
      expected_checksum: checksum,
    }),
  list: (params) => get("/testing/attempts", params),
  assign: (body) => post("/testing/attempts", body),
  detail: (id) => get(`/testing/attempts/${id}`),
  cancel: (id, body) => post(`/testing/attempts/${id}/cancel`, body),
  review: (id, body) => post(`/testing/attempts/${id}/review`, body),
  mine: (params) => get("/testing/my/attempts", params),
  myDetail: (id) => get(`/testing/my/attempts/${id}`),
  start: (id) => post(`/testing/my/attempts/${id}/start`),
  answer: (id, questionId, body) =>
    request("PUT", `/testing/my/attempts/${id}/answers/${questionId}`, body),
  submit: (id, body) => post(`/testing/my/attempts/${id}/submit`, body),
};

const HANDOFF_MARKER = "psy_handoff_active";
const HANDOFF_CALENDAR = "psy_handoff_calendar";

const worklistOrigin = (value) => typeof value === "string" && value.length <= 1000 &&
  /^\/(?:questionnaires|workspace\/caseload)?(?:[?#]|$)/.test(value);

export function handoffOrigin(state, visitId) {
  const { returnTo, returnState } = state || {};
  // A screening drawer uses the verified source of the attempt after reauthentication.
  if (returnState?.reopenEvent?.testPerson) return {};
  if (
    visitId && returnTo === `/care/visits/${visitId}` &&
    returnState?.fromEvent && /^\/planning(?:[?#]|$)/.test(returnState.returnTo) &&
    returnState.returnTo.length <= 1000
  ) {
    return { calendar_return: returnState.returnTo, planning_view: returnState.returnState?.planningView };
  }
  return worklistOrigin(returnTo) ? { staff_return: returnTo } : {};
}

export function takeHandoffOrigin(path) {
  try {
    const raw = sessionStorage.getItem(HANDOFF_CALENDAR);
    if (!raw) return null;
    sessionStorage.removeItem(HANDOFF_CALENDAR);
    const { destination, visitId, calendar, planningView, worklist } = JSON.parse(raw);
    if (path !== destination) return null;
    if (worklistOrigin(worklist)) return { returnTo: worklist };
    return {
      returnTo: `/care/visits/${visitId}`,
      returnState: { fromEvent: true, returnTo: calendar, returnState: { planningView } },
    };
  } catch {
    return null;
  }
}
export const workflow = {
  queue: (params, signal) => get("/testing/workflow/queue", params, signal),
  preview: (id, params) => get(`/testing/workflow/preview/${id}`, params),
  templates: () => get("/testing/workflow/templates"),
  createTemplate: (body) => post("/testing/workflow/templates", body),
  archiveTemplate: (id) =>
    post(`/testing/workflow/templates/${id}/archive`, {}),
  assign: (body) => post("/testing/workflow/assessments", body),
  assessment: (id) => get(`/testing/workflow/assessments/${id}`),
  updateAssessment: (id, body) =>
    request("PUT", `/testing/workflow/assessments/${id}`, body),
  personAssessments: (id, params) =>
    get(`/testing/workflow/respondents/${id}/assessments`, params),
  attemptAssessment: (id) => get(`/testing/workflow/attempts/${id}/assessment`),
};
export const training = {
  units: () => get("/testing/training/units"),
  sessions: (params) => get("/testing/training/sessions", params),
  detail: (id) => get(`/testing/training/sessions/${id}`),
  save: (id, body) => request("PUT", `/testing/training/sessions/${id}`, body),
  plans: (year) => get("/testing/training/plans", { year }),
  createPlan: (body) => post("/testing/training/plans", body),
  updatePlan: (id, body) =>
    request("PUT", `/testing/training/plans/${id}`, body),
  report: (year, params) =>
    get("/testing/training/report", { year, ...params }),
};
export function isHandoffActive() {
  return localStorage.getItem(HANDOFF_MARKER) === "1";
}
function enterHandoff() {
  localStorage.setItem(HANDOFF_MARKER, "1");
  clearTokens();
  window.location.replace("/test-session");
}
async function handoffRequest(method, path, body) {
  const response = await fetch(apiUrl("/testing/handoff/" + path), {
    method,
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  rejectOversizedRequest(response);
  if (response.ok) return response.json();
  const data = await response.json().catch(() => null);
  const error = new Error(
    typeof data?.detail === "string"
      ? data.detail
      : "Не вдалося виконати дію. Запросіть психолога.",
  );
  error.status = response.status;
  throw error;
}
export const supervised = {
  next: (attemptId) =>
    handoffRequest("POST", "next", { attempt_id: attemptId }),
  current: () => handoffRequest("GET", "current"),
  start: (body) => handoffRequest("POST", "start", body),
  decline: (revision, attempt_id) =>
    handoffRequest("POST", "decline", { revision, attempt_id }),
  present: (id, body) => handoffRequest("POST", `present/${id}`, body),
  answer: (questionId, body) =>
    handoffRequest("PUT", `answers/${questionId}`, body),
  submit: (body) => handoffRequest("POST", "submit", body),
  async launch(id, origin) {
    try {
      await post(`/testing/attempts/${id}/handoff`, origin || {});
    } catch (error) {
      // Recover a successful handoff when its network response was lost.
      try {
        const current = await handoffRequest("GET", "current");
        if (current.id !== id) throw error;
      } catch {
        throw error;
      }
    }
    enterHandoff();
  },
  async returnToPsychologist(password) {
    const data = await handoffRequest("POST", "return", { password });
    setTokens(data.access_token, data.refresh_token);
    localStorage.removeItem(HANDOFF_MARKER);
    const destination = data.assessment_id
      ? `/assessments/${data.assessment_id}`
      : data.attempt_id ? `/questionnaires/${data.attempt_id}` : "/";
    try {
      if (data.care_visit_id && data.calendar_return) {
        sessionStorage.setItem(HANDOFF_CALENDAR, JSON.stringify({
          destination, visitId: data.care_visit_id, calendar: data.calendar_return,
          planningView: data.planning_view,
        }));
      } else if (worklistOrigin(data.staff_return)) {
        sessionStorage.setItem(HANDOFF_CALENDAR, JSON.stringify({
          destination, worklist: data.staff_return,
        }));
      } else {
        sessionStorage.removeItem(HANDOFF_CALENDAR);
      }
    } catch {
      // The result still links to the original visit if tab storage is unavailable.
    }
    window.location.replace(destination);
  },
  loginForPsychologist() {
    localStorage.removeItem(HANDOFF_MARKER);
    clearTokens();
    window.location.replace("/login");
  },
};

export const care = {
  planDocument: (id) => get(`/care/plans/${id}/documents/VIII`),
  handover: (id, body) => post(`/care/plans/${id}/handover`, body),
  getPlan: (id) => get(`/care/plans/${id}`),
  updatePlan: (id, body) => request("PUT", `/care/plans/${id}`, body),
  changes: (id, offset = 0) => get(`/care/visits/${id}/changes`, { offset }),
  attach: (id, plan) => post(`/care/visits/${id}/attach/${plan}`),
  transfer: (id, revision) => post(`/care/visits/${id}/transfer/${revision}`),
  history: (id, offset = 0) => get(`/care/people/${id}`, { offset }),
  start: (id, body) => post(`/care/people/${id}/visits`, body),
  visit: (id) => get(`/care/visits/${id}`),
  save: (id, body) => request("PUT", `/care/visits/${id}`, body),
  plan: (id, body) => request("PUT", `/care/visits/${id}/plan`, body),
  document: (id, form) => get(`/care/visits/${id}/documents/${form}`),
};
export const careCertificates = {
  pending: () => get("/care/registrations/pending"),
  send: (id, body) => post(`/care/visits/${id}/registration`, body),
  context: (id, revision) => get(`/care/visits/${id}/registration`, { revision }),
  register: (id, data) => post(`/care/visits/${id}/certificates`, data),
  download: (id, certificate, kind) =>
    get(`/care/visits/${id}/certificates/${certificate}/${kind}`),
};
export const adaptation = {
  getPeriod: (id) => get(`/adaptation/periods/${id}`),
  notes: (p, s) => get(`/adaptation/${p}/stages/${s}/notes`),
  transfer: (id, revision) => post(`/adaptation/${id}/transfer/${revision}`),
  pending: () => get("/adaptation/registrations/pending"),
  scan: (p, s, body) => post(`/adaptation/${p}/stages/${s}/scans`, body),
  signed: (p, s, d) => get(`/adaptation/${p}/stages/${s}/issued/${d}/scan`),
  received: (id) => get(`/adaptation/registrations/${id}/scan`),
  list: (id) => get(`/adaptation/people/${id}`),
  period: (person, id, body) =>
    request("PUT", `/adaptation/people/${person}/periods/${id}`, body),
  stage: (period, id, body) =>
    request("PUT", `/adaptation/${period}/stages/${id}`, body),
  extra: (period, id, body) =>
    request("PUT", `/adaptation/${period}/extra/${id}`, body),
  meeting: (period, id, body) =>
    post(`/adaptation/${period}/stages/${id}/meetings`, body),
  queue: (view, offset = 0, overview) => get("/adaptation/queue", { view, offset, overview }),
  fromEvent: (id) => get(`/adaptation/meetings/${id}`),
  preview: (period, id, form) =>
    get(`/adaptation/${period}/stages/${id}/forms/${form}`),
  issue: (period, id, body) =>
    post(`/adaptation/${period}/stages/${id}/issue`, body),
  issued: (period, id, doc) =>
    get(`/adaptation/${period}/stages/${id}/issued/${doc}`),
};

const casesPath = "/selection-cases";
export const selection = {
  move: (id, body) => post(casesPath + "/" + id + "/move", body),
  containing: (kind, id) => get(casesPath + "/for/" + kind + "/" + id),
  pending: () => get(casesPath + "/registrations/pending"),
  packet: (id) => get(casesPath + "/registrations/" + id + "/scan"),
  register: (id, body) =>
    post(casesPath + "/registrations/" + id + "/record", body),
  list: (params) => get(casesPath, params),
  read: (id) => get(casesPath + "/" + id),
  create: (id, body) => request("PUT", casesPath + "/" + id, body),
  edit: (id, body) => patch(casesPath + "/" + id, body),
  action: (id, body) => post(casesPath + "/" + id + "/actions", body),
  available: (id, kind, offset) =>
    get(casesPath + "/" + id + "/available/" + kind, { offset }),
  attach: (id, body) => post(casesPath + "/" + id + "/materials", body),
  createMaterial: (id, body) => post(casesPath + "/" + id + "/materials/new", body),
  file: (id, body) => post(casesPath + "/" + id + "/files", body),
  original: (id, file) => get(casesPath + "/" + id + "/files/" + file),
  form: (id, name) => get(casesPath + "/" + id + "/forms/" + name),
};

const trainingBase = "/testing/training";
export const trainingExtras = {
  materials: (plan) => get(`${trainingBase}/plans/${plan}/materials`),
  addMaterial: (plan, id, body) =>
    request("PUT", `${trainingBase}/plans/${plan}/materials/${id}`, body),
  file: (plan, id) => get(`${trainingBase}/plans/${plan}/materials/${id}/file`),
  details: (id) => get(`${trainingBase}/sessions/${id}/extra`),
  assign: (id, task, body) =>
    request("PUT", `${trainingBase}/sessions/${id}/homework/${task}`, body),
  mark: (id, task, person, body) =>
    request(
      "PUT",
      `${trainingBase}/sessions/${id}/homework/${task}/${person}`,
      body,
    ),
  feedback: (id, body) =>
    request("PUT", `${trainingBase}/sessions/${id}/feedback`, body),
};

export const reporting = {
  personOptions: (id) => get(`/reports/people/${id}/options`),
  printPerson: (fmt, filters, version) =>
    post(`/reports/personal-print/${fmt}`, { filters, version }),
  options: () => get("/reports/options"),
  preview: (filters, section, offset = 0) =>
    request("POST", "/reports/preview", filters, { section, offset }),
  copies: (filters, offset = 0) =>
    request("POST", "/reports/copies", filters, { offset }),
  issue: (id, body) => request("PUT", `/reports/copies/${id}`, body),
  download: (id, format) => get(`/reports/copies/${id}/${format}`),
};
