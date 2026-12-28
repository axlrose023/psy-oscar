import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
} from "react";
import { GuidanceFallback, GuidanceHost } from "./help/Guidance.jsx";
import { useGuide } from "./help/guide-context.js";
import useOverlayAccessibility from "./hooks/useOverlayAccessibility.js";
import useWorkspaceScroll from "./hooks/useWorkspaceScroll.js";
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useSearchParams,
  useLocation,
} from "react-router-dom";
import { accountKey, useClinicalWorkflow } from "./lib/clinical-workflow.jsx";
import { fullName } from "./lib/people.js";
const CarePlanPage = lazy(() => import("./pages/CarePlan.jsx"));
const ResponsibilityPage = lazy(() =>
  import("./components/SubjectTransfer.jsx").then((m) => ({
    default: m.ResponsibilityPage,
  })),
);
const AdaptationPeriodPage = lazy(() => import("./pages/AdaptationPeriod.jsx"));
const CareVisitPage = lazy(() => import("./pages/CareVisit.jsx"));
const RespondentWorkspace = lazy(
  () => import("./pages/RespondentWorkspace.jsx"),
);
const Reports = lazy(() => import("./pages/Reports.jsx"));
const RespondentReportPage = lazy(() => import("./pages/RespondentReport.jsx"));
const AssessmentPage = lazy(() => import("./pages/Assessment.jsx"));
const TrainingPage = lazy(() => import("./pages/Training.jsx"));
import {
  isLoggedIn,
  logout,
  users as usersApi,
  testing as testingApi,
  isHandoffActive,
  takeHandoffOrigin,
} from "./api/index.js";
import { TopBar, Sidebar, StatusBar } from "./components/Shell.jsx";
import { WorkspaceGuide } from "./help/Guide.jsx";
import { ProductFeedback } from "./components/ProductFeedback.jsx";
const EventForm = lazy(() => import("./components/EventForm.jsx"));
const TaskForm = lazy(() => import("./components/TaskForm.jsx"));
import LoginPage from "./pages/Login.jsx";
const CaseloadPage=lazy(()=>import("./pages/ProcessDay.jsx").then(m=>({default:m.CaseloadPage})));
const BasisPage=lazy(()=>import("./pages/ProcessDay.jsx").then(m=>({default:m.BasisPage})));
const AdaptationList = lazy(() => import("./components/Adaptation.jsx").then(m => ({ default: m.AdaptationList })));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const FeedbackInbox = lazy(() => import("./pages/FeedbackInbox.jsx"));
const PlanningPage = lazy(() => import("./pages/Planning.jsx"));
const TasksPage = lazy(() => import("./pages/Tasks.jsx"));
const PsychologistsPage = lazy(() => import("./pages/Psychologists.jsx"));
import RespondentsPage from "./pages/Respondents.jsx";
const ProfilePage = lazy(() => import("./pages/Profile.jsx"));
import { CaseJournal, CaseDetail } from "./pages/SelectionCases.jsx";
import TestingPage from "./pages/Testing.jsx";
const TestResultForm = lazy(() => import("./components/TestResultForm.jsx"));
const InterviewProtocolForm = lazy(
  () => import("./components/InterviewProtocolForm.jsx"),
);
const PpvCertificateForm = lazy(
  () => import("./components/PpvCertificateForm.jsx"),
);
const RespondentDossier = lazy(
  () => import("./components/RespondentDossier.jsx"),
);
import SupervisedTestPage from "./pages/SupervisedTest.jsx";
import QuestionnairesPage, {
  AttemptResultPage,
} from "./pages/Questionnaires.jsx";
const PpvProtocolForm = lazy(() => import("./components/PpvProtocolForm.jsx"));

function ProtectedLayout({ currentUser, onLogout, children }) {
  const role = currentUser?.role || "psychologist";
  const guide = useGuide();
  const [mobile, setMobile] = useState(() => !!window.matchMedia?.("(max-width: 800px)").matches);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(() => {
    try { return localStorage.getItem(accountKey("sidebar")) !== "closed"; }
    catch { return true; }
  });
  const expanded = mobile ? mobileOpen : desktopOpen;
  const trigger = useRef(null);
  function closeMenu() {
    setMobileOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 800px)");
    function resize() { setMobile(query.matches); setMobileOpen(false); }
    query?.addEventListener?.("change", resize);
    return () => query?.removeEventListener?.("change", resize);
  }, []);
  const mainRef = useRef(null);
  const location = useLocation();
  const { enabled } = useClinicalWorkflow();
  useWorkspaceScroll(mainRef, location.pathname, enabled);
  const layout = (
    <div className={`app ${expanded ? "navigation-expanded" : ""}`}>
      <a href="#main-content" className="skip-link">
        До основного вмісту
      </a>
      <TopBar
        currentUser={currentUser}
        onLogout={onLogout}
        expanded={expanded}
        navigationTrigger={trigger}
        onToggleNavigation={() => {
          if (mobile) { setMobileOpen(!mobileOpen); return; }
          setDesktopOpen(!desktopOpen);
          try { localStorage.setItem(accountKey("sidebar"), desktopOpen ? "closed" : "open"); }
          catch { /* The menu also works without storage. */ }
        }}
      />
      {mobile && mobileOpen && <button className="navigation-backdrop" tabIndex={-1} aria-label="Закрити меню" onClick={closeMenu} />}
      <Sidebar
        currentUser={currentUser}
        mobile={mobile}
        canManageStaff={currentUser?.can_manage_staff}
        role={role}
        expanded={expanded}
        onNavigate={() => { if (mobile) closeMenu(); }}
        onDismiss={mobile && mobileOpen ? closeMenu : undefined}
      />
      <main ref={mainRef} id="main-content" className="content" tabIndex={-1} inert={mobile && mobileOpen}>
        <GuidanceHost obscured={mobile && mobileOpen} />
        {(!mobile || !mobileOpen) && <GuidanceFallback mode={guide?.environment.mode} navigationOpen={expanded} />}
        <Suspense fallback={<div className="app-loading" role="status">Завантаження сторінки…</div>}>
          {children}
        </Suspense>
      </main>
      <StatusBar />
    </div>
  );
  return role === "psychologist" && currentUser?.product_feedback?.can_send ? (
    <ProductFeedback key={currentUser.id} accountId={currentUser.id} binding={currentUser.product_feedback.binding}>
      {layout}
    </ProductFeedback>
  ) : layout;
}

// Verified access delimits the lifetime of every open page and overlay.
function workspaceAccess(profile) {
  return JSON.stringify([
    profile?.id, profile?.role, profile?.workspace_processes, profile?.can_manage_staff,
    profile?.can_review_selection, profile?.calendar_registrar, profile?.can_edit_rating,
    profile?.extended_categories_enabled, profile?.product_feedback?.can_read,
    profile?.product_feedback?.can_send,
  ]);
}

export default function App() {
  const overlay = useOverlayAccessibility({ trackLayer: true });
  const navigate = useNavigate();
  const location = useLocation();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const [currentUser, setCurrentUser] = useState(null);
  const [verifiedProfilePath, setVerifiedProfilePath] = useState(null);
  // The authentication check may seed only the first authenticated route.
  if (verifiedProfilePath !== null && currentUser && location.pathname !== "/login" &&
      location.pathname !== verifiedProfilePath) {
    setVerifiedProfilePath(null);
  }
  useEffect(() => {
    if (currentUser?.role !== "psychologist") return;
    let nextActivity = 0;
    const recordActivity = (event) => {
      if (
        !event.isTrusted ||
        document.visibilityState !== "visible" ||
        !isLoggedIn() ||
        isHandoffActive() ||
        Date.now() < nextActivity
      )
        return;
      nextActivity = Date.now() + 15 * 60_000;
      usersApi.recordActivity().catch(() => {
        nextActivity = Date.now() + 60_000;
      });
    };
    document.addEventListener("pointerdown", recordActivity, true);
    document.addEventListener("keydown", recordActivity, true);
    return () => {
      document.removeEventListener("pointerdown", recordActivity, true);
      document.removeEventListener("keydown", recordActivity, true);
    };
  }, [currentUser?.id, currentUser?.role]);
  const [authStatus, setAuthStatus] = useState("checking");
  // drawer: null | { type: "event"|"task", id?, linkedTaskId?, tab? }
  const [calendarRevision, setCalendarRevision] = useState(0);
  const [reportRevision, setReportRevision] = useState(0);
  const [drawer, setDrawer] = useState(null);
  const signedInId = currentUser?.id;
  useEffect(() => {
    if (!signedInId || isHandoffActive()) return;
    const state = takeHandoffOrigin(location.pathname);
    if (state) navigate(location.pathname + location.search, { replace: true, state });
  }, [location.pathname, location.search, navigate, signedInId]);
  useEffect(() => {
    if ((!location.state?.reopenEvent && !location.state?.reopenTask) ||
        !signedInId || currentUser.role === "respondent" || isHandoffActive()) return;
    const { reopenEvent, reopenTask, ...state } = location.state;
    const timer = window.setTimeout(() => {
      navigate(location.pathname + location.search + location.hash, { replace: true, state });
      if (reopenEvent) {
        const event = typeof reopenEvent === "string" ? { id: reopenEvent } : reopenEvent;
        setDrawer({ ...event, type: "event" });
      } else {
        setDrawer({ ...reopenTask, type: "task" });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [location, navigate, signedInId, currentUser?.role]);
  useEffect(() => {
    if (!drawer?.caseContext || location.pathname === "/selection/" + drawer.caseContext.case.id) return;
    const timer = window.setTimeout(() => setDrawer((current) => current === drawer ? null : current), 0);
    return () => window.clearTimeout(timer);
  }, [drawer, location.pathname]);
  // Досьє ППВ живе окремо від drawer: з нього відкриваються форми поверх нього
  const [dossierId, setDossierId] = useState(null);

  // Прямі посилання з інструкції: /testing?tab=protocols&new=1, /respondents?q=Коваль
  const [params, setParams] = useSearchParams();
  const requestedDossier = params.get("dossier");
  useEffect(() => {
    if (!requestedDossier || !isLoggedIn() || isHandoffActive()) return;
    const timer = window.setTimeout(() => setDossierId(requestedDossier), 0);
    return () => window.clearTimeout(timer);
  }, [requestedDossier]);
  function openDossier(id) {
    if (workspaceEnabled) {
      setDossierId(null);
      navigate(`/respondents/${id}`, {
        state: {
          returnTo: location.pathname + location.search,
          returnState: { ...location.state, focusRespondent: id },
        },
      });
      return;
    }
    const next =
      window.location.pathname === "/respondents"
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams();
    next.set("dossier", id);
    navigate(`/respondents?${next}`);
    setDossierId(id);
  }
  function closeDossier() {
    setDossierId(null);
    if (params.has("dossier")) {
      const next = new URLSearchParams(params);
      next.delete("dossier");
      next.delete("dossierSection");
      setParams(next, { replace: true, state: { ...location.state, focusRespondent: dossierId } });
    }
  }

  function reloadTesting(saved) {
    setReportRevision((n) => n + 1);
    if (window.__testingReload) window.__testingReload(saved);
    if (window.__dossierReload) window.__dossierReload();
    if (window.__assessmentReload) window.__assessmentReload();
  }

  useEffect(() => {
    if (authStatus !== "checking") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (isHandoffActive() || !isLoggedIn()) {
        if (!cancelled) setAuthStatus("ready");
        return;
      }

      usersApi
        .me()
        .then((me) => {
          if (!cancelled) {
            if (me.role === "respondent") logout();
            else {
              setVerifiedProfilePath(location.pathname === "/login" ? "/" : location.pathname);
              setCurrentUser(me);
            }
            setAuthStatus("ready");
          }
        })
        .catch(() => {
          if (!cancelled) setAuthStatus(isLoggedIn() ? "unavailable" : "ready");
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authStatus, location.pathname]);

  const doLogout = useCallback(() => {
    logout();
    setAuthStatus("ready");
    setCurrentUser(null);
    setVerifiedProfilePath(null);
    setDrawer(null);
    setDossierId(null);
    navigate("/login");
  }, [navigate]);

  function revalidateAccess(profile) {
    if (!profile) {
      doLogout();
    } else if (workspaceAccess(profile) !== workspaceAccess(currentUser)) {
      setDrawer(null);
      setDossierId(null);
      setVerifiedProfilePath(location.pathname);
      setCurrentUser(profile);
    }
  }

  useEffect(() => {
    const handler = () => doLogout();
    window.addEventListener("psy:unauthorized", handler);
    return () => window.removeEventListener("psy:unauthorized", handler);
  }, [doLogout]);

  useEffect(() => {
    const changed = (e) => {
      if (isHandoffActive()) {
        window.location.replace("/test-session");
        return;
      }
      if (e.key === "psy_handoff_active") {
        window.location.reload();
        return;
      }
      if (e.key !== "psy_token") return;
      if (!e.newValue) {
        doLogout();
        return;
      }
      try {
        const subject = (t) =>
          t
            ? JSON.parse(
                atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
              ).sub
            : null;
        if (subject(e.oldValue) !== subject(e.newValue))
          window.location.reload();
      } catch {
        doLogout();
      }
    };
    const protectRestoredPage = () => {
      const { pathname, search, hash } = window.location;
      if (isHandoffActive() && (pathname !== "/test-session" || search || hash))
        window.location.replace("/test-session");
    };
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", protectRestoredPage);
    document.addEventListener("visibilitychange", protectRestoredPage);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", protectRestoredPage);
      document.removeEventListener("visibilitychange", protectRestoredPage);
    };
  }, [doLogout]);

  async function handleLogin() {
    const me = await usersApi.me();
    if (me.role === "respondent") {
      logout();
      throw new Error("Очне тестування запускає психолог зі свого кабінету");
    }
    setVerifiedProfilePath("/");
    setCurrentUser(me);
    navigate("/");
  }

  function restoreDrawerSource(reportOrigin) {
    const source = reportOrigin?.reportSource;
    if (source?.url === location.pathname + location.search) {
      navigate(source.url, { replace: true, state: reportOrigin, preventScrollReset: true });
    }
  }
  // A detail read started before a route change or refusal cannot reopen its drawer.
  const resultRead = useRef(0);
  useLayoutEffect(() => {
    resultRead.current += 1;
  }, [location.pathname, location.search, reportRevision, currentUser]);
  const revokeReport = useCallback(() => {
    resultRead.current += 1;
    setDrawer((current) => current?.reportOrigin?.reportSource ? null : current);
  }, []);
  async function openResult(id, reportOrigin) {
    const read = ++resultRead.current;
    try {
      const result = await testingApi.getResult(id);
      if (read !== resultRead.current) return;
      if (result.attempt_id) {
        setDossierId(null);
        setDrawer(null);
        navigate(`/questionnaires/${result.attempt_id}`, {
          state: {
            fromReport: !!reportOrigin,
            returnTo: location.pathname + location.search,
            returnState: reportOrigin || location.state,
          },
        });
      } else setDrawer({ type: "testResult", id, reportOrigin });
    } catch (e) {
      if (read === resultRead.current) window.alert(e.message);
    }
  }
  function openSelection(respondentId, section) {
    const origin = new URLSearchParams(location.search);
    if (dossierId === respondentId) {
      origin.set("dossier", respondentId);
      if (section) origin.set("dossierSection", section);
      setDossierId(null);
    }
    navigate("/selection?respondent=" + respondentId, {
      state: {
        selectionPerson: respondentId,
        returnTo: location.pathname + (origin.size ? "?" + origin : ""),
        returnState: { ...location.state, focusSelectionFor: respondentId },
      },
    });
  }
  const documentDrawer = {
    caseContext: drawer?.caseContext && {
      ...drawer.caseContext,
      onSaved: (result) => {
        drawer.caseContext.onSaved(result);
        reloadTesting();
        setDrawer(null);
      },
    },
    currentUser,
    onClose: () => {
      restoreDrawerSource(drawer?.reportOrigin);
      setDrawer(null);
      drawer?.caseContext?.onCancel();
    },
    onSaved: reloadTesting,
    onDeleted: reloadTesting,
  };
  const showDocumentDrawer = !drawer?.caseContext || location.pathname === "/selection/" + drawer.caseContext.case.id;
  const dossierActions = {
    onOpenSelection: openSelection,
    onCreateCaseMaterial: (caseContext) => setDrawer({
      type: caseContext.kind,
      respondentId: caseContext.case.respondent_id,
      caseContext,
    }),
    calendarRevision,
    onPlanEvent: (person) => setDrawer({
      type: "event",
      openSavedCareEvent: true,
      initialPerson: {
        id: person.id,
        label: fullName(person) || person.username,
        personnel_category: person.personnel_category,
        unit: person.department,
      },
    }),
    onNewRecovery: (person) =>
      setDrawer({
        type: "event",
        initialActivityType: "recovery",
        initialPerson: person,
      }),
    onOpenEvent: (id) => setDrawer({ type: "event", id }),
    onOpenResult: openResult,
    onOpenInterview: (id) => setDrawer({ type: "interview", id }),
    onOpenCertificate: (id) => setDrawer({ type: "certificate", id }),
    onOpenProtocol: (id) => setDrawer({ type: "protocol", id }),
    onNewResult: (respondentId) =>
      setDrawer({ type: "testResult", respondentId }),
    onNewInterview: (respondentId) =>
      setDrawer({ type: "interview", respondentId }),
    onNewCertificate: (respondentId) =>
      setDrawer({ type: "certificate", respondentId }),
    onNewProtocol: (respondentId) =>
      setDrawer({ type: "protocol", respondentId }),
  };

  const createCalendarEvent = useCallback((date, time, initialActivityType, initialUnit) => {
    setDrawer({
      type: "event",
      initialDate: date,
      initialStartTime: time,
      initialActivityType,
      initialUnit,
    });
  }, []);

  const handoffActive = isHandoffActive();
  if (handoffActive && (location.pathname !== "/test-session" || location.search || location.hash)) {
    return <Navigate to="/test-session" replace />;
  }

  if (authStatus === "checking")
    return (
      <div className="app-loading" role="status">
        Відкриваємо кабінет…
      </div>
    );

  const role = currentUser?.role || "psychologist";
  const loggedIn = isLoggedIn() && !!currentUser;

  if (handoffActive || location.pathname === "/test-session") {
    return <SupervisedTestPage />;
  }
  if (authStatus === "unavailable")
    return (
      <main className="app-error">
        <h1>Не вдалося відкрити кабінет</h1>
        <p role="alert">Перевірте з’єднання та спробуйте ще раз.</p>
        <button className="btn primary" onClick={() => setAuthStatus("checking")}>
          Спробувати знову
        </button>
      </main>
    );

  const workspace = (
    <>
      <Suspense
        fallback={
          <div className="app-loading" role="status">
            Завантаження сторінки…
          </div>
        }
      >
        <Routes>
          <Route
            path="/login"
            element={
              loggedIn ? (
                <Navigate to="/" replace />
              ) : (
                <LoginPage onLogin={handleLogin} />
              )
            }
          />

          <Route
            path="/"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <Dashboard
                    currentUser={currentUser}
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                    onOpenTask={(id) => setDrawer({ type: "task", id })}
                  />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/product-feedback/inbox"
            element={
              !loggedIn ? <Navigate to="/login" replace /> :
                !currentUser.product_feedback?.can_read ? <Navigate to="/" replace /> :
                  <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                    <FeedbackInbox key={currentUser.id} />
                  </ProtectedLayout>
            }
          />
          <Route
            path="/planning"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <PlanningPage
                    isAdmin={role === "admin"}
                    onOpenEvent={(id, tab) =>
                      setDrawer({ type: "event", id, tab })
                    }
                    onNewEvent={createCalendarEvent}
                  />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/tasks"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <TasksPage
                    isAdmin={role === "admin"}
                    currentUser={currentUser}
                    onOpenTask={(id) => setDrawer({ type: "task", id })}
                    onNewTask={() => setDrawer({ type: "task" })}
                  />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/questionnaires"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <QuestionnairesPage
                    key={`${params.get("respondent") || "all"}-${params.get("event") || ""}`}
                    currentUser={currentUser}
                    respondentId={params.get("respondent") || undefined}
                    initialTab={params.get("tab")}
                    autoNew={params.get("new")}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/questionnaires/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <AttemptResultPage
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                    key={window.location.pathname}
                    currentUser={currentUser}
                  />
                </ProtectedLayout>
              )
            }
          />
          {["/reports", "/respondents/:id/report/summary"].map((path) => (
            <Route
              key={path}
              path={path}
              element={
                !loggedIn ? (
                  <Navigate to="/login" replace />
                ) : !workspaceEnabled ? (
                  <Navigate to="/" replace />
                ) : (
                  <ProtectedLayout
                    currentUser={currentUser}
                    onLogout={doLogout}
                  >
                    <Reports
                      sourceRevision={reportRevision}
                      onAccessDenied={revokeReport}
                      onOpenRecord={(type, id, reportOrigin, groupMethod) =>
                        type === "testResult" ? openResult(id, reportOrigin)
                          : setDrawer({ type, id, reportOrigin, groupMethod })
                      }
                    />
                  </ProtectedLayout>
                )
              }
            />
          ))}
          <Route
            path="/respondents/:id/report"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : !workspaceEnabled ? (
                <Navigate to="/respondents" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <RespondentReportPage
                    sourceRevision={reportRevision}
                    onAccessDenied={revokeReport}
                    key={location.pathname}
                    onOpenResult={openResult}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/responsibility/:kind/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <ResponsibilityPage key={location.pathname} />
                </ProtectedLayout>
              )
            }
          />
          <Route path="/workspace/caseload" element={!loggedIn ? <Navigate to="/login" replace/> : <ProtectedLayout currentUser={currentUser} onLogout={doLogout}><CaseloadPage currentUser={currentUser}/></ProtectedLayout>}/>
          <Route path="/adaptation" element={!loggedIn ? <Navigate to="/login" replace/> : <ProtectedLayout currentUser={currentUser} onLogout={doLogout}><AdaptationList /></ProtectedLayout>}/>
          <Route path="/care/visits/:id/basis" element={!loggedIn ? <Navigate to="/login" replace/> : <ProtectedLayout currentUser={currentUser} onLogout={doLogout}><BasisPage/></ProtectedLayout>}/>
          <Route
            path="/care/plans/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <CarePlanPage />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/adaptation/periods/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <AdaptationPeriodPage
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/care/visits/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <CareVisitPage
                    key={location.pathname + location.search}
                    currentUser={currentUser}
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/respondents/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : !workspaceEnabled ? (
                <Navigate
                  to={`/respondents?dossier=${location.pathname.split("/").at(-1)}`}
                  replace
                />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <RespondentWorkspace
                    currentUser={currentUser}
                    actions={dossierActions}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/assessments/:id"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <AssessmentPage
                    key={location.pathname}
                    actions={dossierActions}
                    currentUser={currentUser}
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/planning/ppsp"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : !workspaceEnabled ? (
                <Navigate to="/planning" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <TrainingPage
                    openCalendarEventId={drawer?.type === "event" ? drawer.id : null}
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                    onNewEvent={(initialPlan, initialDate, initialUnit) =>
                      setDrawer({
                        type: "event",
                        initialActivityType: "ppsp",
                        initialPlan,
                        initialDate,
                        initialUnit,
                        returnSearch: location.search,
                      })
                    }
                  />
                </ProtectedLayout>
              )
            }
          />
          <Route
            path="/selection"
            element={
              loggedIn ? (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <CaseJournal />
                </ProtectedLayout>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/selection/:id"
            element={
              loggedIn ? (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <CaseDetail
                    key={location.pathname}
                    actions={dossierActions}
                  />
                </ProtectedLayout>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/testing"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <TestingPage
                    key={params.get("tab") === "methodics" ? "methodics" : "records"}
                    initialTab={params.get("tab")}
                    autoNew={params.get("new")}
                    onOpenResult={openResult}
                    onNewResult={(respondentId, methodicId) =>
                      setDrawer({
                        type: "testResult",
                        respondentId,
                        methodicId,
                      })
                    }
                    onOpenInterview={(id) =>
                      setDrawer({ type: "interview", id })
                    }
                    onNewInterview={(respondentId) =>
                      setDrawer({ type: "interview", respondentId })
                    }
                    onOpenCertificate={(id) =>
                      setDrawer({ type: "certificate", id })
                    }
                    onNewCertificate={(respondentId) =>
                      setDrawer({ type: "certificate", respondentId })
                    }
                    onOpenProtocol={(id) => setDrawer({ type: "protocol", id })}
                    onNewProtocol={(respondentId) =>
                      setDrawer({ type: "protocol", respondentId })
                    }
                    onOpenDossier={openDossier}
                  />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/profile"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <ProfilePage onProfileSaved={setCurrentUser} />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/psychologists"
            element={
              !loggedIn ||
              (role !== "admin" && !currentUser?.can_manage_staff) ? (
                <Navigate to="/" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <PsychologistsPage accountAdmin={role === "admin"} />
                </ProtectedLayout>
              )
            }
          />

          <Route
            path="/respondents"
            element={
              !loggedIn ? (
                <Navigate to="/login" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <RespondentsPage
                    currentUser={currentUser}
                    onOpenDossier={openDossier}
                  />
                </ProtectedLayout>
              )
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>

      <Suspense
        fallback={
          <div className="form-loading-overlay" role="status">
            <span>Завантаження форми…</span>
          </div>
        }
      >
        {/* Досьє ППВ — рендериться першим, щоб форми, відкриті з нього, лягали зверху */}
        {loggedIn && dossierId && (
          <RespondentDossier
            key={dossierId}
            respondentId={dossierId}
            activeTab={params.get("dossierSection") || undefined}
            currentUser={currentUser}
            onClose={closeDossier}
            {...dossierActions}
          />
        )}

        {/* Event form drawer */}
        {drawer?.type === "event" && (
          <EventForm
            key={drawer.id || "new-event"}
            eventId={drawer.id}
            isAdmin={role === "admin"}
            currentUser={currentUser}
            openHistory={drawer.tab === "history"}
            linkedTaskId={drawer.linkedTaskId}
            initialDate={drawer.initialDate}
            initialStartTime={drawer.initialStartTime}
            initialActivityType={drawer.initialActivityType}
            initialTestPerson={drawer.testPerson}
            focusResults={drawer.focusResults}
            focusAttempt={drawer.focusAttempt}
            focusResult={drawer.focusResult}
            groupMethod={drawer.groupMethod}
            fromReport={!!drawer.reportOrigin}
            taskOrigin={drawer.returnTask ? {
              id: drawer.returnTask,
              backTask: drawer.returnTaskParent,
              focusEvent: drawer.id,
            } : null}
            onNavigateAway={() => setDrawer(null)}
            initialUnit={drawer.initialUnit}
            onScreeningResult={(event, respondentId, resultId) => setDrawer({
              type: "testResult",
              id: resultId,
              respondentId,
              sourceEvent: event,
              returnDrawer: { ...drawer, testPerson: respondentId },
            })}
            initialPerson={drawer.initialPerson}
            initialPlan={drawer.initialPlan}
            onClose={() => {
              restoreDrawerSource(drawer.reportOrigin);
              setDrawer((current) => {
                if (current !== drawer) return current;
                return drawer.returnTask
                  ? { type: "task", id: drawer.returnTask, backTask: drawer.returnTaskParent, focusEvent: drawer.id }
                  : null;
              });
            }}
            onSaved={(event) => {
              setDrawer(
                drawer.returnTask
                  ? {
                      type: "task",
                      id: drawer.returnTask,
                      backTask: drawer.returnTaskParent,
                      focusEvent: event?.id,
                    }
                  : drawer.openSavedCareEvent && event?.activity_type === "aid" && event.id
                    ? { type: "event", id: event.id }
                    : null,
              );
              setCalendarRevision((n) => n + 1);
              setReportRevision((n) => n + 1);
              window.dispatchEvent(new Event("oscar:day-updated"));
              if (window.__planningReload) window.__planningReload(event);
              if (window.__trainingReload) window.__trainingReload();
              if (
                workspaceEnabled &&
                drawer.returnSearch !== undefined &&
                event?.activity_type === "ppsp" &&
                event?.id
              ) {
                const query = new URLSearchParams(drawer.returnSearch || "");
                query.set("event", event.id);
                navigate("/planning/ppsp?" + query.toString());
              }
            }}
          />
        )}

        {/* Test result form drawer */}
        {drawer?.type === "testResult" && (
          <TestResultForm
            resultId={drawer.id}
            initialRespondentId={drawer.respondentId}
            sourceEvent={drawer.sourceEvent}
            initialMethodicId={
              drawer.type === "testResult" ? drawer.methodicId : undefined
            }
            currentUser={currentUser}
            onClose={(reason, saved) => {
              if (reason !== "navigate") restoreDrawerSource(drawer.reportOrigin);
              setDrawer(drawer.returnDrawer && reason !== "navigate"
                ? {
                    ...drawer.returnDrawer,
                    focusResults: reason === "saved" || !!drawer.id,
                    focusAttempt: saved?.attempt ? saved.id : null,
                    focusResult: saved?.attempt ? null : saved?.id || drawer.id,
                  }
                : null);
            }}
            onSaved={reloadTesting}
            onDeleted={reloadTesting}
          />
        )}

        {/* Interview protocol form drawer */}
        {showDocumentDrawer && drawer?.type === "interview" && (
          <InterviewProtocolForm
            interviewId={drawer.id}
            initialRespondentId={drawer.respondentId}
            {...documentDrawer}
          />
        )}

        {/* PPV certificate form drawer */}
        {showDocumentDrawer && drawer?.type === "certificate" && (
          <PpvCertificateForm
            certificateId={drawer.id}
            initialRespondentId={drawer.respondentId}
            {...documentDrawer}
          />
        )}

        {/* Протокол ППВ */}
        {showDocumentDrawer && drawer?.type === "protocol" && (
          <PpvProtocolForm
            protocolId={drawer.id}
            initialRespondentId={drawer.respondentId}
            {...documentDrawer}
          />
        )}

        {/* Task form drawer */}
        {drawer?.type === "task" && (
          <TaskForm
            key={drawer.id || `new-task-${drawer.parentTaskId || "root"}`}
            taskId={drawer.id}
            focusEvent={drawer.focusEvent}
            focusChild={drawer.focusChild}
            initialParentTaskId={drawer.parentTaskId}
            currentUser={currentUser}
            backToParent={!!drawer.backTask}
            onClose={() => setDrawer(drawer.backTask ? { type: "task", id: drawer.backTask, focusChild: drawer.id } : null)}
            onSaved={(saved) => {
              if (drawer.parentTaskId) setDrawer({ type: "task", id: drawer.parentTaskId, focusChild: saved?.id });
              else if (!drawer.id && saved) setDrawer({ type: "task", id: saved.id });
              else if (!saved) setDrawer(drawer.backTask ? { type: "task", id: drawer.backTask } : null);
              window.dispatchEvent(new Event("oscar:day-updated"));
              window.__tasksReload?.();
            }}
            onOpenSubtask={(id) => setDrawer({ type: "task", id, backTask: drawer.id })}
            onNewSubtask={(id) => setDrawer({ type: "task", parentTaskId: id, backTask: id })}
            onOpenEvent={(eventId, linkedTaskId) => {
              setDrawer({
                type: "event",
                id: eventId,
                linkedTaskId: linkedTaskId || drawer.id,
                returnTask: drawer.id,
                returnTaskParent: drawer.backTask,
              });
            }}
          />
        )}
      </Suspense>
    </>
  );
  const publicPage = ["/login", "/group-wellbeing", "/test-session"].includes(
    location.pathname.replace(/\/$/, ""),
  );
  return loggedIn && currentUser.id && ["admin", "psychologist"].includes(role) && !publicPage
    ? <WorkspaceGuide key={workspaceAccess(currentUser)} user={currentUser} overlay={overlay} onProfile={revalidateAccess}
        initialVerified={verifiedProfilePath === location.pathname}>{workspace}</WorkspaceGuide>
    : workspace;
}
