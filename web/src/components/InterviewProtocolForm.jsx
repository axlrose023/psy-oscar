import RespondentDocumentDraft from "./RespondentDocumentDraft.jsx";
import CaseLink from "./CaseLink.jsx";
import { useState, useEffect, useRef } from "react";
import { testing as testingApi, events as eventsApi } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import { fmtDate } from "../lib/people.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import HistoryLog from "./HistoryLog.jsx";
import RespondentPicker from "./RespondentPicker.jsx";
import DateField from "./DateField.jsx";

function todayIso() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

function InterviewProtocolFormFields({
  changeRespondent,
  focusRespondent,
  interviewId,
  initialRespondentId,
  initialEventId,
  currentUser,
  onClose,
  onSaved,
  onDeleted,
}) {
  const isNew = !interviewId;

  const [loading, setLoading] = useState(isNew ? false : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(false);

  const errorRef = useRef(null);

  // помилка вгорі, кнопка внизу — прокручуємо до повідомлення, щоб його не пропустили
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [error]);

  const [respondentId, setRespondentId] = useState(initialRespondentId || "");
  const [eventId, setEventId] = useState(initialEventId || "");
  const [interviewDate, setInterviewDate] = useState(todayIso());
  const [activityType, setActivityType] = useState("ppv");
  const [respondentEvents, setRespondentEvents] = useState([]);
  const [questions, setQuestions] = useState("");
  const [observations, setObservations] = useState("");
  const [conclusion, setConclusion] = useState("");
  const [owner, setOwner] = useState(null);

  const canEdit =
    isNew || currentUser?.role === "admin" || owner?.id === currentUser?.id;
  const ownerName = owner
    ? [owner.last_name, owner.first_name].filter(Boolean).join(" ")
    : "";

  // Заходи респондента — для прив'язки бесіди до заходу
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!respondentId) {
        setRespondentEvents([]);
        return;
      }
      eventsApi
        .list({ respondent_id: respondentId, page_size: 50 })
        .then((res) => {
          if (active) setRespondentEvents(res.items || []);
        })
        .catch(() => {
          if (active) setRespondentEvents([]);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [respondentId]);

  // Load existing interview for editing
  useEffect(() => {
    if (isNew) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      testingApi
        .getInterview(interviewId)
        .then((iv) => {
          setOwner(iv.psychologist || null);
          setRespondentId(iv.respondent?.id || "");
          setEventId(iv.event_id || "");
          setInterviewDate(iv.interview_date || todayIso());
          setActivityType(iv.activity_type || "ppv");
          setQuestions(iv.questions || "");
          setObservations(iv.observations || "");
          setConclusion(iv.conclusion || "");
        })
        .catch((err) =>
          setError("Не вдалося завантажити бесіду: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [interviewId, isNew]);

  async function save() {
    if (!respondentId) {
      setError("Оберіть респондента");
      return;
    }
    if (!interviewDate) {
      setError("Вкажіть дату бесіди");
      return;
    }
    if (questions.length > 5000) {
      setError("Питання/протокол занадто довгі (макс. 5000 символів)");
      return;
    }
    if (observations.length > 1500) {
      setError("Спостереження занадто довгі (макс. 1500 символів)");
      return;
    }
    if (conclusion.length > 5000) {
      setError("Висновок занадто довгий (макс. 5000 символів)");
      return;
    }

    setSaving(true);
    setError(null);
    // респондента в існуючому записі не міняємо — це зламало б аудит
    const shared = {
      event_id: eventId || null,
      interview_date: interviewDate,
      activity_type: activityType,
      questions: questions.trim() || null,
      observations: observations.trim() || null,
      conclusion: conclusion.trim() || null,
    };
    try {
      const saved = isNew
        ? await testingApi.createInterview({ respondent_id: respondentId, ...shared })
        : await testingApi.updateInterview(interviewId, shared);
      onSaved?.({ tab: "interviews", id: saved?.id });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    setSaving(true);
    setError(null);
    try {
      await testingApi.deleteInterview(interviewId);
      setDeleteDialog(false);
      onDeleted?.();
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer">
        <div className="drawer-head">
          <div className="ef-head-left">
            <span className="ef-head-title">
              {isNew
                ? "Нова психодіагностична бесіда"
                : "Психодіагностична бесіда"}
            </span>
            {!isNew && (
              <span className="ef-head-id">{interviewId?.slice(-8)}</span>
            )}
          </div>
          <div className="ef-head-right">
            <button className="drawer-close" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        <div className="drawer-body">
          <CaseLink kind="interview" id={interviewId} onOpen={onClose}/>
          {loading && <div className="ef-loading">Завантаження…</div>}

          {error && (
            <div className="ef-error" ref={errorRef}>
              {error}
            </div>
          )}

          {!loading && (
            <fieldset
              disabled={!canEdit}
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
            >
              {!canEdit && (
                <div
                  style={{
                    margin: "0 0 14px",
                    padding: "10px 14px",
                    background: "#F4F4F1",
                    border: "1px solid #DEDCD4",
                    borderRadius: 6,
                    fontSize: 12,
                    lineHeight: 1.6,
                  }}
                >
                  Запис створив інший психолог
                  {ownerName ? ` (${ownerName})` : ""} — доступ лише для
                  перегляду. Редагувати може автор запису або адміністратор.
                </div>
              )}
              {/* ── Респондент ── */}
              <div className="ef-block">
                <div className="ef-block-label">Респондент</div>
                <RespondentPicker
                  value={respondentId}
                  onChange={setRespondentId}
                  focusOnMount={focusRespondent}
                  onClear={() => changeRespondent(
                    eventId || questions || observations || conclusion || activityType !== "ppv" || interviewDate !== todayIso()
                  )}
                  disabled={!isNew}
                />
              </div>

              {/* ── Дата ── */}
              <div className="ef-block">
                <div className="ef-block-label">Бесіда</div>
                <div className="form-meta-grid">
                  <label className="field">
                    <span className="field-label">
                      Дата бесіди <span className="req">*</span>
                    </span>
                    <DateField
                      value={interviewDate}
                      onChange={(v) => setInterviewDate(v)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Напрям ПЗ</span>
                    <select
                      className="select"
                      value={activityType}
                      onChange={(e) => setActivityType(e.target.value)}
                    >
                      {ACTIVITY_TYPES.map((a) => (
                        <option key={a.value} value={a.value}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span className="field-label">Захід</span>
                  <select
                    className="select"
                    value={eventId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setEventId(id);
                      const ev = respondentEvents.find((x) => x.id === id);
                      if (ev) {
                        if (ev.date) setInterviewDate(ev.date);
                        if (ev.activity_type) setActivityType(ev.activity_type);
                      }
                    }}
                  >
                    <option value="">— Без прив'язки до заходу —</option>
                    {respondentEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {fmtDate(ev.date)} ·{" "}
                        {ev.content
                          ? ev.content.slice(0, 50)
                          : ev.activity_type}
                      </option>
                    ))}
                  </select>
                  <div className="hint">
                    {respondentId
                      ? "Дата й напрям підставляться із заходу, а бесіда буде видна в його картці."
                      : "Спочатку оберіть респондента"}
                  </div>
                </label>
              </div>

              {/* ── Протокол ── */}
              <div className="ef-block">
                <div className="ef-block-label">Протокол бесіди</div>
                <label className="field">
                  <span className="field-label">Питання / хід бесіди</span>
                  <textarea
                    className="textarea"
                    rows={5}
                    maxLength={5000}
                    placeholder="Перелік питань, хід бесіди…"
                    value={questions}
                    onChange={(e) => setQuestions(e.target.value)}
                  />
                  <div className="hint">{questions.length} / 5000</div>
                </label>
                <label className="field">
                  <span className="field-label">
                    Спостереження за поведінкою
                  </span>
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={1500}
                    placeholder="Спостереження під час бесіди…"
                    value={observations}
                    onChange={(e) => setObservations(e.target.value)}
                  />
                  <div className="hint">{observations.length} / 1500</div>
                </label>
                <label className="field">
                  <span className="field-label">Висновок</span>
                  <textarea
                    className="textarea"
                    rows={4}
                    maxLength={5000}
                    placeholder="Висновок за результатами бесіди…"
                    value={conclusion}
                    onChange={(e) => setConclusion(e.target.value)}
                  />
                  <div className="hint">{conclusion.length} / 5000</div>
                </label>
              </div>

              {!isNew && (
                <HistoryLog
                  load={() => testingApi.interviewHistory(interviewId)}
                  deps={[interviewId]}
                />
              )}
            </fieldset>
          )}
        </div>

        {!loading && (
          <div className="ef-footer">
            <div className="ef-footer-actions">
              {!isNew && canEdit && (
                <button
                  className="btn danger small"
                  onClick={() => setDeleteDialog(true)}
                  disabled={saving}
                >
                  Видалити
                </button>
              )}
              <div style={{ flex: 1 }} />
              <button className="btn ghost" onClick={onClose} disabled={saving}>
                {canEdit ? "Скасувати" : "Закрити"}
              </button>
              {canEdit && (
                <button
                  className="btn primary"
                  onClick={save}
                  disabled={saving}
                >
                  {saving ? "…" : "Зберегти"}
                </button>
              )}
            </div>
          </div>
        )}
      </aside>

      {deleteDialog && (
        <ConfirmDialog
          title="Видалити психодіагностичну бесіду?"
          message="Цю дію не можна буде скасувати."
          confirmText="Видалити"
          danger
          disabled={saving}
          onCancel={() => setDeleteDialog(false)}
          onConfirm={confirmDelete}
        />
      )}
    </>
  );
}

export default function InterviewProtocolForm(props) {
  return <RespondentDocumentDraft form={InterviewProtocolFormFields} {...props} />;
}
