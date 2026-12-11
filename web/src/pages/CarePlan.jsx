import { DraftStatus } from "../components/ProfessionalDraft.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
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
    [scheduling, setScheduling] = useState(false),
    [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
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
  async function reload() {
    const updated = await care.getPlan(id);
    setRow(updated);
    setDraft(updated.notes);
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
        До картки
      </button>
      <header>
        <h1>План психологічної допомоги</h1>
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
                <button className="btn primary" disabled={busy}>
                  Зберегти план
                </button>
              </div>
            </form>
          )}
          {!editing && !scheduling && (
            <section className="care-card care-stack">
              <div className="care-heading">
                <h2>Графік допомоги</h2>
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
                      <div className="person-record care-schedule-record">
                        <span>
                          <strong>
                            {r.date} {r.time} · {r.staff}
                          </strong>
                          <small>
                            {r.goals || "Ціль на дату прийому не підтверджено"}
                          </small>
                        </span>
                        <span className="person-record-state">
                          {r.released ? "Передані відомості" : "Проведено"}
                        </span>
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
            <SubjectTransfer kind="plans" subject={row} onChange={reload} />
          )}
          {scheduling && (
            <div className="care-card care-stack">
              {!active && (
                <label className="field">
                  <span>Підстава контрольного прийому</span>
                  <input
                    className="input"
                    value={reason}
                    maxLength={200}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              )}
              {(active || reason.trim()) && (
                <AppointmentForm
                  respondentId={row.respondent_id}
                  planId={id}
                  controlReason={reason.trim()}
                  onCancel={() => setScheduling(false)}
                  onOpen={(visit) =>
                    navigate("/care/visits/" + visit, {
                      state: {
                        returnTo: location.pathname,
                        returnState: location.state,
                      },
                    })
                  }
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
