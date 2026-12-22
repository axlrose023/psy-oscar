import { GuideTrigger } from "../help/Guide.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import { useGuidanceAction } from "../help/guidance-context.js";
import { DraftStatus } from "../components/ProfessionalDraft.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { care } from "../api/index.js";
import { AppointmentForm } from "../components/CareHistory.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import { PlanFields } from "./CareVisit.jsx";
import SubjectTransfer from "../components/SubjectTransfer.jsx";
import { downloadBase64 } from "../lib/downloads.js";

export default function CarePlanPage() {
  const { id } = useParams(),
    navigate = useNavigate(),
    location = useLocation();
  const [row, setRow] = useState(null),
    [draft, setDraft] = useState(null),
    [error, setError] = useState("");
  const [editing, setEditing] = useState(false),
    [scheduling, setScheduling] = useState(false);
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const scheduleHeading = useRef(null);
  const returningContact = useRef(null);
  const focusVisit = location.state?.focusVisit;
  const loadedPlanId = row?.id;
  const guidanceAction = useGuidanceAction();
  useEffect(() => {
    let active = true;
    care
      .getPlan(id)
      .then((r) => {
        if (active) {
          setRow(r);
          setDraft(r.notes);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(() => {
    if (!loadedPlanId || !focusVisit) return;
    const target = returningContact.current || scheduleHeading.current;
    target?.scrollIntoView?.({ block: "nearest" });
    target?.focus({ preventScroll: true });
  }, [loadedPlanId, focusVisit]);
  async function reload() {
    const updated = await care.getPlan(id);
    setRow(updated);
    setDraft(updated.notes);
  }
  async function reloadAfterTransfer() {
    try {
      await reload();
    } catch (e) {
      if (e.status !== 403) throw e;
      setRow(null);
      setDraft(null);
      navigate(`/responsibility/plans/${id}`, {
        replace: true,
        state: location.state,
      });
    }
  }
  async function printPlan() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const file = await care.planDocument(id);
      downloadBase64(
        file.data,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        file.filename,
      );
      setNotice(
        file.incomplete.length
          ? "Завантажено проєкт. Перевірте: " + file.incomplete.join(", ") + "."
          : "Проєкт Г.VIII завантажено.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save(e) {
    e.preventDefault();
    const confirm = guidanceAction("plan.save");
    setBusy(true);
    setError("");
    try {
      const notes = { ...draft };
      if (
        notes.diagnostics_status === row.notes.diagnostics_status &&
        JSON.stringify(notes.result_ids) ===
          JSON.stringify(row.notes.result_ids)
      ) {
        delete notes.result_ids;
        delete notes.diagnostics_status;
      }
      await care.updatePlan(id, {
        revision: row.revision,
        notes,
      });
      await reload();
      confirm({ plan: id, person: row.respondent_id });
      setEditing(false);
      setNotice("План збережено");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const active = row?.notes.state === "active";
  const changed =
    editing && JSON.stringify(draft) !== JSON.stringify(row?.notes);
  const personalDraft = useProfessionalDraft(
    "plan",
    id,
    row?.revision,
    draft,
    changed,
    editing && active && row?.can_write,
  );
  return (
    <section className="page care-page care-stack">
      <UnsavedNavigationGuard when={changed && !personalDraft.saved} />
      <button
        className="btn ghost small care-back"
        onClick={() =>
          navigate(
            safeReturn(
              location.state?.returnTo,
              row ? "/respondents/" + row.respondent_id : "/respondents",
            ),
            { state: location.state?.returnState },
          )
        }
      >
        {location.state?.returnTo?.startsWith("/care/visits/") ? "До прийому" : "До картки"}
      </button>
      <header>
        <h1>План психологічної допомоги</h1>
        <GuideTrigger topic="plan" capabilities={{ nextVisit: row?.can_write && active }} />
        {row && (
          <p>
            {row.person} ·{" "}
            {active
              ? "Триває"
              : row.notes.state === "completed"
                ? "Завершено"
                : "Відмова"}
          </p>
        )}
      </header>
      {error && (
        <p role="alert" className="ef-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!row && !error && <p role="status">Завантаження плану…</p>}
      {row && (
        <>
          {!editing && (
            <div className="care-card care-stack care-plan-summary">
              <GuideSlot ambient goals="plan" number={3} record="plan" recordId={id} person={row.respondent_id} bindRecord
                enabled={!scheduling} target={row.can_write ? "plan.appointment" : undefined}
                action={row.can_write ? (active ? "Звірте чинний план. Для нової зустрічі натисніть «Запланувати прийом»." : "Якщо потрібна контрольна зустріч, натисніть «Контрольний прийом».")
                  : "Звірте стан плану й графік допомоги."} />
              <div>
                <h2>Запит</h2>
                <p>{row.notes.request}</p>
              </div>
              {row.notes.goals && (
                <div>
                  <h3>Погоджені цілі</h3>
                  <p>{row.notes.goals}</p>
                </div>
              )}
              {row.notes.indicators && (
                <div>
                  <h3>Ознаки змін</h3>
                  <p>{row.notes.indicators}</p>
                </div>
              )}
              {row.notes.outcome && (
                <div>
                  <h3>Підсумок</h3>
                  <p>{row.notes.outcome}</p>
                </div>
              )}
              {row.can_write && (
                <div className="assignment-buttons">
                  {active && (
                    <button
                      className="btn ghost small"
                      onClick={() => {
                        setEditing(true);
                        setScheduling(false);
                      }}
                    >
                      Змінити план
                    </button>
                  )}
                  {!scheduling && (
                    <button
                      className="btn primary small"
                      data-guide="plan.appointment"
                      onClick={() => setScheduling(true)}
                    >
                      {active ? "Запланувати прийом" : "Контрольний прийом"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {editing && (
            <form className="care-card care-stack" onSubmit={save}>
              <GuideSlot ambient goals="plan" number={3} record="plan" recordId={id} person={row.respondent_id}
                target={busy ? undefined : "plan.save"}
                action="Перевірте «Запит», рішення щодо участі та цілі. Натисніть «Зберегти план»." />
              <DraftStatus
                draft={personalDraft}
                restore={(fields) => setDraft({ ...row.notes, ...fields })}
              />
              <PlanFields
                plan={draft}
                results={row.results}
                disabled={busy}
                change={(changes) => setDraft((p) => ({ ...p, ...changes }))}
              />
              <div className="assignment-buttons">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setEditing(false);
                    setDraft(row.notes);
                  }}
                >
                  Скасувати
                </button>
                <button className="btn primary" data-guide="plan.save" disabled={busy}>
                  Зберегти план
                </button>
              </div>
            </form>
          )}
          {!editing && !scheduling && (
            <section className="care-card care-stack">
              <div className="care-heading">
                <h2 ref={scheduleHeading} tabIndex={-1}>Графік допомоги</h2>
                <button
                  className="btn ghost small"
                  disabled={busy}
                  onClick={printPlan}
                >
                  Завантажити проєкт Г.VIII
                </button>
              </div>
              {row.schedule?.length ? (
                <ul className="person-records">
                  {row.schedule.map((r) => (
                    <li key={r.event_id}>
                      <div className="person-record care-schedule-record"
                        ref={r.event_id === focusVisit ? returningContact : null}
                        tabIndex={-1}>
                        <span>
                          <strong>
                            {r.date} {r.time} · {r.staff}
                          </strong>
                          {r.goals && <small>{r.goals}</small>}
                          {r.conclusion && <small>{r.conclusion}</small>}
                        </span>
                        <div className="care-schedule-action">
                          <span className="person-record-state">
                            {r.released ? "Передані відомості" : "Проведено"}
                          </span>
                          {r.can_open_visit && (
                            <Link className="btn ghost small" to={`/care/visits/${r.event_id}`}
                              state={{
                                fromPlanSchedule: true,
                                returnTo: location.pathname + location.search + location.hash,
                                returnState: { ...location.state, focusVisit: r.event_id },
                              }}>
                              Відкрити прийом
                            </Link>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Підтверджених прийомів для графіка ще немає.</p>
              )}
            </section>
          )}
          {!editing && !scheduling && row.can_write && (
            <SubjectTransfer kind="plans" subject={row} onChange={reloadAfterTransfer} />
          )}
          {scheduling && (
            <AppointmentForm
              respondentId={row.respondent_id}
              planId={id}
              control={!active}
              onCancel={() => setScheduling(false)}
              onOpen={(visit) =>
                navigate("/care/visits/" + visit, {
                  state: {
                    returnTo: location.pathname + location.search,
                    returnState: location.state,
                  },
                })
              }
            />
          )}
        </>
      )}
    </section>
  );
}
