import {
  useState,
  useEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
} from "react";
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
import { useClinicalWorkflow } from "./lib/clinical-workflow.jsx";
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
} from "./api/index.js";
import { TopBar, Sidebar, StatusBar } from "./components/Shell.jsx";
const EventForm = lazy(() => import("./components/EventForm.jsx"));
const TaskForm = lazy(() => import("./components/TaskForm.jsx"));
import LoginPage from "./pages/Login.jsx";
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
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
  const [expanded, setExpanded] = useState(false);
  const mainRef = useRef(null);
  const location = useLocation();
  const { enabled } = useClinicalWorkflow();
  useWorkspaceScroll(mainRef, location.pathname, enabled);
  return (
    <div className={`app ${expanded ? "navigation-expanded" : ""}`}>
      <a href="#main-content" className="skip-link">
        До основного вмісту
      </a>
      <TopBar
        currentUser={currentUser}
        onLogout={onLogout}
        expanded={expanded}
        onToggleNavigation={() => setExpanded((v) => !v)}
      />
      <Sidebar
        role={role}
        expanded={expanded}
        onNavigate={() => setExpanded(false)}
      />
      <main ref={mainRef} id="main-content" className="content" tabIndex={-1}>
        {children}
      </main>
      <StatusBar />
    </div>
  );
}

export default function App() {
  useOverlayAccessibility();
  const navigate = useNavigate();
  const location = useLocation();
  const { enabled: workspaceEnabled } = useClinicalWorkflow();
  const [currentUser, setCurrentUser] = useState(null);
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
  const [authChecked, setAuthChecked] = useState(false);
  // drawer: null | { type: "event"|"task", id?, linkedTaskId?, tab? }
  const [calendarRevision, setCalendarRevision] = useState(0);
  const [drawer, setDrawer] = useState(null);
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
        state: { returnTo: location.pathname + location.search },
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
      setParams(next, { replace: true });
    }
  }

  function reloadTesting() {
    if (window.__testingReload) window.__testingReload();
    if (window.__dossierReload) window.__dossierReload();
    if (window.__assessmentReload) window.__assessmentReload();
  }

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (isHandoffActive() || !isLoggedIn()) {
        if (!cancelled) setAuthChecked(true);
        return;
      }

      usersApi
        .me()
        .then((me) => {
          if (!cancelled) {
            if (me.role === "respondent") logout();
            else setCurrentUser(me);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setAuthChecked(true);
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const doLogout = useCallback(() => {
    logout();
    setCurrentUser(null);
    setDrawer(null);
    setDossierId(null);
    navigate("/login");
  }, [navigate]);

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
      if (isHandoffActive() && window.location.pathname !== "/test-session")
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

  // Expose global hook so task form can navigate to subtask
  useEffect(() => {
    window.__openTask = (id) => setDrawer({ type: "task", id });
    return () => {
      window.__openTask = null;
    };
  }, []);

  async function handleLogin() {
    const me = await usersApi.me();
    if (me.role === "respondent") {
      logout();
      throw new Error("Очне тестування запускає психолог зі свого кабінету");
    }
    setCurrentUser(me);
    navigate("/");
  }

  async function openResult(id) {
    try {
      const result = await testingApi.getResult(id);
      if (result.attempt_id) {
        setDossierId(null);
        setDrawer(null);
        navigate(`/questionnaires/${result.attempt_id}`, {
          state: { returnTo: location.pathname + location.search },
        });
      } else setDrawer({ type: "testResult", id });
    } catch (e) {
      window.alert(e.message);
    }
  }
  const dossierActions = {
    calendarRevision,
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

  const createCalendarEvent = useCallback((date, time, initialActivityType) => {
    setDrawer({
      type: "event",
      initialDate: date,
      initialStartTime: time,
      initialActivityType,
    });
  }, []);

  if (!authChecked)
    return (
      <div className="app-loading" role="status">
        Відкриваємо кабінет…
      </div>
    );

  const role = currentUser?.role || "psychologist";
  const loggedIn = isLoggedIn() && !!currentUser;

  if (isHandoffActive() || window.location.pathname === "/test-session") {
    return <SupervisedTestPage />;
  }

  return (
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
                    key={`${params.get("respondent") || "all"}-${params.get("event") || ""}-${params.get("tab") || "attempts"}`}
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
                      onOpenRecord={(type, id) => setDrawer({ type, id })}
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
                    key={location.pathname}
                    onOpenResult={openResult}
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
                    key={location.pathname}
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
              ) : !workspaceEnabled ? (
                <Navigate to="/questionnaires" replace />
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
                    onOpenEvent={(id) => setDrawer({ type: "event", id })}
                    onNewEvent={(initialPlan, initialDate) =>
                      setDrawer({
                        type: "event",
                        initialActivityType: "ppsp",
                        initialPlan,
                        initialDate,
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
                    key={params.get("tab") || "results"}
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
              !loggedIn || role !== "admin" ? (
                <Navigate to="/" replace />
              ) : (
                <ProtectedLayout currentUser={currentUser} onLogout={doLogout}>
                  <PsychologistsPage />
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
            currentUser={currentUser}
            onClose={closeDossier}
            onOpenEvent={(id) => setDrawer({ type: "event", id })}
            onOpenResult={openResult}
            onOpenInterview={(id) => setDrawer({ type: "interview", id })}
            onOpenCertificate={(id) => setDrawer({ type: "certificate", id })}
            onOpenProtocol={(id) => setDrawer({ type: "protocol", id })}
            onNewResult={(rid) =>
              setDrawer({ type: "testResult", respondentId: rid })
            }
            onNewInterview={(rid) =>
              setDrawer({ type: "interview", respondentId: rid })
            }
            onNewCertificate={(rid) =>
              setDrawer({ type: "certificate", respondentId: rid })
            }
            onNewProtocol={(rid) =>
              setDrawer({ type: "protocol", respondentId: rid })
            }
          />
        )}

        {/* Event form drawer */}
        {drawer?.type === "event" && (
          <EventForm
            eventId={drawer.id}
            isAdmin={role === "admin"}
            currentUser={currentUser}
            openHistory={drawer.tab === "history"}
            linkedTaskId={drawer.linkedTaskId}
            initialDate={drawer.initialDate}
            initialStartTime={drawer.initialStartTime}
            initialActivityType={drawer.initialActivityType}
            initialPerson={drawer.initialPerson}
            initialPlan={drawer.initialPlan}
            onClose={() => setDrawer(null)}
            onSaved={(event) => {
              setDrawer(null);
              setCalendarRevision((n) => n + 1);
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
            initialMethodicId={
              drawer.type === "testResult" ? drawer.methodicId : undefined
            }
            currentUser={currentUser}
            onClose={() => setDrawer(null)}
            onSaved={() => {
              setDrawer(null);
              reloadTesting();
            }}
            onDeleted={reloadTesting}
          />
        )}

        {/* Interview protocol form drawer */}
        {drawer?.type === "interview" && (
          <InterviewProtocolForm
            interviewId={drawer.id}
            initialRespondentId={drawer.respondentId}
            currentUser={currentUser}
            onClose={() => setDrawer(null)}
            onSaved={() => {
              setDrawer(null);
              reloadTesting();
            }}
            onDeleted={reloadTesting}
          />
        )}

        {/* PPV certificate form drawer */}
        {drawer?.type === "certificate" && (
          <PpvCertificateForm
            certificateId={drawer.id}
            initialRespondentId={drawer.respondentId}
            currentUser={currentUser}
            onClose={() => setDrawer(null)}
            onSaved={() => {
              setDrawer(null);
              reloadTesting();
            }}
            onDeleted={reloadTesting}
          />
        )}

        {/* Протокол ППВ */}
        {drawer?.type === "protocol" && (
          <PpvProtocolForm
            protocolId={drawer.id}
            initialRespondentId={drawer.respondentId}
            currentUser={currentUser}
            onClose={() => setDrawer(null)}
            onSaved={() => {
              setDrawer(null);
              reloadTesting();
            }}
            onDeleted={reloadTesting}
          />
        )}

        {/* Task form drawer */}
        {drawer?.type === "task" && (
          <TaskForm
            key={drawer.id || drawer.parentTaskId || "new-task"}
            taskId={drawer.id}
            initialParentTaskId={drawer.parentTaskId}
            currentUser={currentUser}
            onClose={() => setDrawer(null)}
            onSaved={() => {
              setDrawer(null);
              if (window.__tasksReload) window.__tasksReload();
            }}
            onNewSubtask={(parentTaskId) =>
              setDrawer({ type: "task", parentTaskId })
            }
            onOpenEvent={(eventId, linkedTaskId) => {
              if (linkedTaskId && !eventId) {
                setDrawer({ type: "event", linkedTaskId });
              } else {
                setDrawer({ type: "event", id: eventId });
              }
            }}
          />
        )}
      </Suspense>
    </>
  );
}
