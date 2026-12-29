import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import LinkedRecordSelect from "./LinkedRecordSelect.jsx";
import RespondentDocumentDraft from "./RespondentDocumentDraft.jsx";
import CaseLink from "./CaseLink.jsx";
import { downloadBase64 } from "../lib/downloads.js";
import { kyivDate } from "../lib/dates.js";
import { useState, useEffect, useCallback, useId, useRef } from "react";
import { testing as testingApi, events as eventsApi } from "../api/index.js";
import { METHODIC_CATEGORIES, ACTIVITY_TYPES } from "../data.js";
import { eventLabel } from "../lib/clinical-document-options.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import HistoryLog from "./HistoryLog.jsx";
import RespondentPicker from "./RespondentPicker.jsx";
import PaperAnswers from "./PaperAnswers.jsx";
import DateField from "./DateField.jsx";
import FilePicker from "./FilePicker.jsx";

function TestResultFormFields({
  changeRespondent,
  focusRespondent,
  resultId,
  initialRespondentId,
  initialEventId,
  sourceEvent,
  initialMethodicId,
  currentUser,
  onClose,
  onSaved,
  onDeleted,
}) {
  const isNew = !resultId;

  const [loading, setLoading] = useState(isNew ? false : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(false);

  const [mode, setMode] = useState(isNew && sourceEvent ? "answers" : "manual");
  const [paper, setPaper] = useState({ answers: {} });
  const [file, setFile] = useState(null);
  const scanLabelId = useId();
  const [hasScan, setHasScan] = useState(false);
  const paperRequest = useRef({ payload: "", id: null });
  const dateInput = useRef(null);
  const errorRef = useRef(null);
  async function downloadScan() {
    try {
      const scan = await testingApi.scan(resultId);
      downloadBase64(
        scan.data,
        scan.type,
        `Бланк.${scan.type === "application/pdf" ? "pdf" : "jpg"}`,
      );
    } catch (e) {
      setError(e.message);
    }
  }
  function requestKey(body) {
    const payload = JSON.stringify(body);
    if (paperRequest.current.payload !== payload)
      paperRequest.current = { payload, id: crypto.randomUUID() };
    return paperRequest.current.id;
  }

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const [methodics, setMethodics] = useState([]);

  const [respondentId, setRespondentId] = useState(initialRespondentId || "");
  const [methodicId, setMethodicId] = useState(initialMethodicId || "");
  const [eventId, setEventId] = useState(sourceEvent?.id || initialEventId || "");
  const [testDate, setTestDate] = useState(sourceEvent?.date || kyivDate());
  const [storedDate, setStoredDate] = useState(null);
  const [activityType, setActivityType] = useState(sourceEvent?.activity_type || "ppv");
  const [scaleResults, setScaleResults] = useState({});
  const [freeResult, setFreeResult] = useState("");
  const [isValid, setIsValid] = useState(null);
  const [validityEdited, setValidityEdited] = useState(false);
  const [scalesEdited, setScalesEdited] = useState(false);
  const [notes, setNotes] = useState("");
  const [owner, setOwner] = useState(null);
  const [storedMethodic, setStoredMethodic] = useState(null);
  const [loadedResult, setLoadedResult] = useState(null);
  const [recordWarning, setRecordWarning] = useState(null);
  const [storedScaleBasis, setStoredScaleBasis] = useState(null);
  const [methodicChange, setMethodicChange] = useState(null);

  // редагувати може лише автор запису або адміністратор — решті показуємо перегляд
  const canEdit =
    isNew || currentUser?.role === "admin" || owner?.id === currentUser?.id;
  const ownerName = owner
    ? [owner.last_name, owner.first_name].filter(Boolean).join(" ")
    : "";

  const selectedMethodic =
    methodics.find((m) => m.id === methodicId) ||
    (storedMethodic?.id === methodicId ? storedMethodic : null);
  const catalogScales = selectedMethodic?.scales || [];
  const ravenWithoutManualTemplate = Boolean(selectedMethodic?.manual_result_hold);
  const hasScales =
    !!catalogScales.length || Object.keys(scaleResults).length > 0;

  // Показники, збережені під ключами, яких немає у поточному переліку шкал
  // (методику могли перейменувати або результат вносили до заповнення шкал).
  // Показуємо їх окремо, інакше значення були б невидимі й губились при збереженні.
  const extraScaleKeys = Object.keys(scaleResults).filter(
    (key) => !catalogScales.includes(key),
  );

  // Load methodics catalog
  useEffect(() => {
    const timer = window.setTimeout(() => {
      testingApi
        .listMethodics()
        .then((res) => setMethodics(res || []))
        .catch(() => setMethodics([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Load existing result for editing
  useEffect(() => {
    if (isNew) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      testingApi
        .getResult(resultId)
        .then((r) => {
          setLoadedResult(r.id);
          setHasScan(!!r.scan_type);
          setOwner(r.psychologist || null);
          setStoredMethodic(r.methodic || null);
          setRespondentId(r.respondent?.id || "");
          setMethodicId(r.methodic?.id || "");
          setEventId(r.event_id || "");
          setTestDate(r.test_date || kyivDate());
          setStoredDate(r.test_date);
          setActivityType(r.activity_type || "ppv");
          setIsValid(r.is_valid ?? null);
          setValidityEdited(false);
          setRecordWarning(r.record_warning || null);
          setStoredScaleBasis(r.manual_scale_basis ?? null);
          if (r.scale_results) {
            const keys = Object.keys(r.scale_results);
            if (r.methodic?.scales?.length) {
              setScaleResults(r.scale_results);
            } else if (keys.length === 1 && keys[0] === "Результат") {
              setFreeResult(r.scale_results["Результат"] ?? "");
            } else {
              setScaleResults(r.scale_results);
            }
          }
          setNotes(r.notes || "");
        })
        .catch((err) =>
          setError("Не вдалося завантажити результат: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [resultId, isNew]);

  // Reset scale_results / free result when methodic changes
  const setMethodicAndReset = useCallback(
    (id) => {
      setMethodicId(id);
      setIsValid(null);
      setScalesEdited(true);
      setPaper({ answers: {} });
      setFile(null);
      const m = methodics.find((mm) => mm.id === id);
      if (m?.scales?.length) {
        const init = {};
        m.scales.forEach((s) => {
          init[s] = "";
        });
        setScaleResults(init);
        setFreeResult("");
      } else {
        setScaleResults({});
      }
      setFreeResult("");
    },
    [methodics],
  );

  function setScaleValue(scale, value) {
    setScaleResults((prev) => ({ ...prev, [scale]: value }));
    setIsValid(null);
    setScalesEdited(true);
  }

  const hasRecordedAnswers = Boolean(
    freeResult.trim() || file || Object.keys(paper.answers).length ||
    Object.keys(paper.unfinished || {}).length || paper.norm_group ||
    Object.values(scaleResults).some(value => value !== "" && value != null)
  );

  function chooseMethodic(id) {
    if (id === methodicId) return;
    if (hasRecordedAnswers) setMethodicChange(id);
    else setMethodicAndReset(id);
  }

  function buildScalePayload() {
    if (mode === "note") return null;
    if (hasScales) {
      const filled = Object.entries(scaleResults).filter(
        ([, value]) => value != null && String(value).trim(),
      );
      return filled.length > 0 ? Object.fromEntries(filled) : null;
    }
    return freeResult.trim() ? { Результат: freeResult.trim() } : null;
  }

  const savedScales = buildScalePayload();
  const expectedScales = !scalesEdited && storedScaleBasis !== null ? storedScaleBasis : catalogScales;
  const completeScales = expectedScales.length > 0 &&
    expectedScales.length === Object.keys(savedScales || {}).length &&
    expectedScales.every((key) => Object.hasOwn(savedScales || {}, key));

  const guidanceAction = useGuidanceAction();
  async function save() {
    const confirm = guidanceAction("screen.result");
    const paperConfirmed = guidanceAction("paper.save");
    if (dateInput.current?.reportValidity() === false) return;
    if (!respondentId) {
      setError("Оберіть респондента");
      return;
    }
    if (!methodicId) {
      setError("Оберіть методику");
      return;
    }
    if (!testDate) {
      setError("Вкажіть дату тестування");
      return;
    }
    if (testDate !== storedDate && testDate > kyivDate()) {
      setError("Дата обстеження не може бути в майбутньому");
      dateInput.current?.focus();
      return;
    }
    if (isNew && mode !== "answers" && !savedScales && !notes.trim()) {
      setError(mode === "note" ? "Внесіть текст нотатки" : "Внесіть показники або текст нотатки");
      return;
    }
    if (notes.length > 1500) {
      setError("Примітка занадто довга (макс. 1500 символів)");
      return;
    }

    setSaving(true);
    setError(null);

    // Редаговані поля відрізняються від полів створення: респондента у вже
    // створеному записі не міняємо — це зламало б аудит.
    const shared = {
      methodic_id: methodicId,
      event_id: eventId || null,
      test_date: testDate,
      activity_type: activityType,
      ...(isNew || scalesEdited ? { scale_results: savedScales } : {}),
      ...(isNew || scalesEdited || validityEdited ? {
        validity_assessment: mode === "note" || isValid === null
          ? "not_evaluated"
          : isValid ? "valid" : "invalid",
      } : {}),
      notes: notes.trim() || null,
    };

    try {
      let saved;
      if (isNew && mode === "answers") {
        if (!paper.version_id) throw new Error("Оберіть редакцію бланка");
        const body = {
          respondent_id: respondentId,
          event_id: eventId || null,
          activity_type: activityType,
          version_id: paper.version_id,
          test_date: testDate,
          norm_group: paper.norm_group || null,
          answers: paper.answers,
        };
        saved = await testingApi.paperAnswers({
          ...body,
          request_id: requestKey(body),
        });
      } else if (isNew && mode === "scales") {
        if (!file || file.size > 10 * 1024 * 1024)
          throw new Error("Оберіть PDF або JPEG до 10 МБ");
        const scan = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = () => reject(new Error("Не вдалося прочитати скан"));
          reader.readAsDataURL(file);
        });
        const body = { ...shared, respondent_id: respondentId, scan };
        saved = await testingApi.paperScales({ ...body, request_id: requestKey(body) });
      } else if (isNew) {
        saved = await testingApi.createResult({
          respondent_id: respondentId,
          ...shared,
        });
      } else {
        saved = await testingApi.updateResult(resultId, shared);
      }
      const savedResult = { id: saved?.id, attempt: isNew && mode === "answers" };
      if (saved?.id && sourceEvent?.id) confirm({ event: sourceEvent.id, result: saved.id, person: respondentId });
      if (saved?.id) paperConfirmed({ result: saved.id, person: respondentId });
      onSaved?.({ tab: "results", ...savedResult });
      onClose("saved", savedResult);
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
      await testingApi.deleteResult(resultId);
      setDeleteDialog(false);
      onDeleted?.();
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const grouped = METHODIC_CATEGORIES.map((cat) => ({
    ...cat,
    items: methodics.filter((m) => m.category === cat.value),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" id="test-result-drawer">
        <div className="drawer-head">
          <div className="ef-head-left">
            <span className="ef-head-title">
              {isNew ? "Новий результат тестування" : "Результат тестування"}
            </span>
            {!isNew && (
              <span className="ef-head-id">{resultId?.slice(0, 8)}</span>
            )}
          </div>
          <div className="ef-head-right">
            <GuideTrigger topic="results" capabilities={{ manualWrite: canEdit && !loading }} />
            <button className="drawer-close" aria-label="Закрити" data-guide="paper.close" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        <div className="drawer-body">
          <GuideSlot ambient goals="paper" number={2} enabled={isNew && !loading}
            record="result" recordId={resultId} person={respondentId}
            action="Звірте людину й методику. Виберіть перенесення відповідей або готових показників." />
          <GuideSlot ambient goals="paper" number={4} enabled={!isNew && !loading && loadedResult === resultId}
            record="result" recordId={resultId} person={respondentId}
            target="paper.close" targetScope="test-result-drawer"
            action="Звірте людину, дату й збережені показники. Щоб повернутися до списку, натисніть «Закрити»." />
          <GuideSlot ambient goals="screen" number={4} enabled={!!sourceEvent?.id && canEdit && !loading}
            record="event" recordId={sourceEvent?.id}
            action="Звірте людину, методику й дату. Перенесіть дані з бланка та натисніть «Зберегти»." />
          <CaseLink kind="result" id={resultId} onOpen={() => onClose("navigate")} />
          {hasScan && (
            <button className="btn ghost small" onClick={downloadScan}>
              Завантажити скан бланка
            </button>
          )}
          {loading && <div className="ef-loading">Завантаження…</div>}
          {!loading && recordWarning && <p className="hint" role="status">{recordWarning}</p>}

          {error && (
            <div className="ef-error" role="alert" tabIndex={-1} ref={errorRef}>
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
                    hasRecordedAnswers || eventId || methodicId || notes || !isValid ||
                    activityType !== "ppv" || testDate !== kyivDate()
                  )}
                  disabled={!isNew || !!sourceEvent}
                />
              </div>

              {/* ── Методика ── */}
              <div className="ef-block">
                <div className="ef-block-label">Методика</div>
                <label className="field">
                  <span className="field-label">
                    Методика <span className="req">*</span>
                  </span>
                  <select
                    className="select"
                    value={methodicId}
                    onChange={(e) => chooseMethodic(e.target.value)}
                  >
                    <option value="">— Оберіть методику —</option>
                    {storedMethodic &&
                      !methodics.some((m) => m.id === storedMethodic.id) && (
                        <option value={storedMethodic.id}>
                          {storedMethodic.name} · поза активним каталогом
                        </option>
                      )}
                    {grouped.map((g) => (
                      <optgroup key={g.value} label={g.label}>
                        {g.items.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.short_name
                              ? `${m.short_name} — ${m.name}`
                              : m.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <div className="form-meta-grid">
                  <label className="field">
                    <span className="field-label">
                      Дата тестування <span className="req">*</span>
                    </span>
                    <DateField inputRef={dateInput} aria-label="Дата тестування"
                      value={testDate}
                      max={storedDate === testDate && storedDate > kyivDate() ? storedDate : kyivDate()}
                      onChange={(v) => setTestDate(v)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Напрям ПЗ</span>
                    <select
                      className="select"
                      disabled={isNew && !!sourceEvent}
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
                <LinkedRecordSelect
                    label="Захід" respondentId={respondentId}
                    list={eventsApi.list} format={eventLabel} value={eventId}
                    stored={sourceEvent} disabled={isNew && !!sourceEvent}
                    empty="— Без прив’язки до заходу —" hint="Дата й напрям підставляться з обраного заходу."
                    onChange={(id, event) => {
                      setEventId(id);
                      if (event?.date) setTestDate(event.date);
                      if (event?.activity_type) setActivityType(event.activity_type);
                    }}
                  />
              </div>

              {isNew && (
                <label className="field">
                  <span className="field-label">Джерело результату</span>
                  <select
                    className="select"
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="manual">Запис психолога</option>
                    <option value="note">Нотатка психолога</option>
                    <option value="answers">
                      Паперовий бланк · перенести відповіді
                    </option>
                    <option value="scales">
                      Паперовий бланк · внести готові показники
                    </option>
                  </select>
                </label>
              )}
              {isNew && mode === "scales" && (
                <div className="field">
                  <span className="field-label" id={scanLabelId}>
                    Скан бланка (PDF або JPEG, до 10 МБ)
                  </span>
                  <FilePicker key={methodicId} filename={file?.name || ""}
                    accept="application/pdf,image/jpeg" aria-labelledby={scanLabelId}
                    onChange={(e) => setFile(e.target.files[0] || null)} />
                </div>
              )}
              {mode === "answers" ? (
                <PaperAnswers
                  key={methodicId}
                  methodicId={methodicId}
                  value={paper}
                  onChange={setPaper}
                />
              ) : (
                <>
                  {/* ── Результати ── */}
                  {mode !== "note" && ravenWithoutManualTemplate && (
                    <p className="hint">
                      {selectedMethodic.manual_result_hold}
                    </p>
                  )}
                  {mode !== "note" && (!isNew || !ravenWithoutManualTemplate) && <div className="ef-block">
                    <div className="ef-block-label">Результати</div>
                    {hasScales ? (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        {[...catalogScales, ...extraScaleKeys].map((scale) => (
                          <label
                            className="field"
                            key={scale}
                            style={{ marginBottom: 0 }}
                          >
                            <span className="field-label">
                              {scale}
                              {extraScaleKeys.includes(scale) && (
                                <span style={{ color: "var(--text-faint)" }}>
                                  {" "}
                                  · поза переліком шкал
                                </span>
                              )}
                            </span>
                            <input
                              className="input"
                              readOnly={ravenWithoutManualTemplate}
                              value={scaleResults[scale] ?? ""}
                              onChange={(e) =>
                                setScaleValue(scale, e.target.value)
                              }
                            />
                          </label>
                        ))}
                      </div>
                    ) : (
                      <label className="field">
                        <span className="field-label">Отримані результати</span>
                        <textarea
                          className="textarea"
                          rows={3}
                          readOnly={ravenWithoutManualTemplate}
                          placeholder="Опишіть результат тестування…"
                          value={freeResult}
                          onChange={(e) => {
                            setFreeResult(e.target.value);
                            setIsValid(null);
                            setScalesEdited(true);
                          }}
                        />
                      </label>
                    )}
                    <label className="field">
                      <span className="field-label">Оцінка достовірності психологом</span>
                      <select
                        className="select"
                        value={isValid === null ? "" : String(isValid)}
                        disabled={!savedScales}
                        onChange={(e) => {
                          setIsValid(e.target.value === "" ? null : e.target.value === "true");
                          setValidityEdited(true);
                        }}
                      >
                        <option value="">Не оцінено</option>
                        <option value="true" disabled={!completeScales || ravenWithoutManualTemplate}>Позначити як достовірний</option>
                        <option value="false">Позначити як недостовірний</option>
                      </select>
                    </label>
                    {savedScales && !completeScales && (
                      <p className="hint">Повноту показників не підтверджено.</p>
                    )}
                  </div>}

                  {/* ── Додатково ── */}
                  <div className="ef-block">
                    <div className="ef-block-label">Додатково</div>
                    <label className="field">
                      <span className="field-label">
                        {mode === "note" ? "Нотатка" : "Спостереження за поведінкою під час тестування"}
                      </span>
                      <textarea
                        className="textarea"
                        rows={3}
                        maxLength={1500}
                        placeholder="Розуміння інструкцій, зовнішній вигляд, реакції, концентрація, мотивація, стресостійкість…"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                      <div className="hint">{notes.length} / 1500</div>
                    </label>
                  </div>
                </>
              )}
              {!isNew && (
                <HistoryLog
                  load={() => testingApi.resultHistory(resultId)}
                  deps={[resultId]}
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
          title="Видалити результат тестування?"
          message="Цю дію не можна буде скасувати."
          confirmText="Видалити"
          danger
          disabled={saving}
          onCancel={() => setDeleteDialog(false)}
          onConfirm={confirmDelete}
        />
      )}
      {methodicChange !== null && (
        <ConfirmDialog
          title="Змінити методику?"
          message="Після зміни методики буде очищено поля результату та вибір скану."
          confirmText="Змінити й очистити поля"
          onCancel={() => setMethodicChange(null)}
          onConfirm={() => {
            setMethodicAndReset(methodicChange);
            setMethodicChange(null);
          }}
        />
      )}
    </>
  );
}

export default function TestResultForm(props) {
  return <RespondentDocumentDraft form={TestResultFormFields} {...props} />;
}
