import { GuideTrigger } from "../help/Guide.jsx";
import { scaleResultLabel } from "../lib/test-labels.js";
import useRecordPage from "../hooks/useRecordPage.js";
import RecordPager from "./RecordPager.jsx";
import LinkedRecordSelect from "./LinkedRecordSelect.jsx";
import { certificateLabel, interviewLabel, eventLabel } from "../lib/clinical-document-options.js";
import RespondentDocumentDraft, { CaseDocumentHeading, CaseMaterialSelect } from "./RespondentDocumentDraft.jsx";
import CaseLink from "./CaseLink.jsx";
import { useState, useEffect, useRef } from "react";
import { testing as testingApi, events as eventsApi } from "../api/index.js";
import { SERVICE_ACTIVITIES } from "../data.js";
import { fmtDate } from "../lib/people.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import HistoryLog from "./HistoryLog.jsx";
import RespondentPicker from "./RespondentPicker.jsx";
import DateField from "./DateField.jsx";

const VERDICT_OPTIONS = [
  { value: "recommended", label: "Рекомендований" },
  {
    value: "recommended_with_conditions",
    label: "Рекомендований за умов кадрової зацікавленості",
  },
  { value: "not_recommended", label: "Не рекомендований" },
];

const singleLink = (items) => items?.length === 1 ? items[0].id : "";

function todayIso() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

function PpvCertificateFormFields({
  caseContext,
  changeRespondent,
  focusRespondent,
  certificateId,
  initialRespondentId,
  initialEventId,
  currentUser,
  onClose,
  onSaved,
  onDeleted,
}) {
  const isNew = !certificateId;

  const [loading, setLoading] = useState(isNew ? false : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(false);

  const dateInput = useRef(null);
  const errorRef = useRef(null);

  // помилка вгорі, кнопка внизу — прокручуємо до повідомлення, щоб його не пропустили
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [error]);

  const [respondentId, setRespondentId] = useState(initialRespondentId || "");
  const [eventId, setEventId] = useState(() => initialEventId || singleLink(caseContext?.items("event")));
  const [interviewId, setInterviewId] = useState(() => singleLink(caseContext?.items("interview")));
  const [certificateDate, setCertificateDate] = useState(todayIso());
  const [basisAndPurpose, setBasisAndPurpose] = useState("");
  const [psychologicalPortrait, setPsychologicalPortrait] = useState("");
  const [contraindications, setContraindications] = useState("");
  const [verdict, setVerdict] = useState("");
  const [recommendedActivity, setRecommendedActivity] = useState("");
  const [legalReference, setLegalReference] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [isRepeat, setIsRepeat] = useState(false);
  const [previousCertificateId, setPreviousCertificateId] = useState("");
  const [commissionDecision, setCommissionDecision] = useState("");
  const [owner, setOwner] = useState(null);
  const [storedLinks, setStoredLinks] = useState({});

  const canEdit =
    isNew || currentUser?.role === "admin" || owner?.id === currentUser?.id;
  const ownerName = owner
    ? [owner.last_name, owner.first_name].filter(Boolean).join(" ")
    : "";

  const results = useRecordPage(testingApi.listResults, !caseContext && respondentId ? { respondent_id: respondentId } : null, 12);
  const invalid = useRecordPage(testingApi.listResults, !caseContext && respondentId ? { respondent_id: respondentId, invalid_only: true } : null, 1);

  // Load existing certificate for editing
  useEffect(() => {
    if (isNew) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      testingApi
        .getCertificate(certificateId)
        .then((c) => {
          setOwner(c.psychologist || null);
          setStoredLinks({ interview: c.interview, previous: c.previous_certificate });
          setRespondentId(c.respondent?.id || "");
          setEventId(c.event_id || "");
          setInterviewId(c.interview_id || "");
          setCertificateDate(c.certificate_date || todayIso());
          setBasisAndPurpose(c.basis_and_purpose || "");
          setPsychologicalPortrait(c.psychological_portrait || "");
          setContraindications(c.contraindications || "");
          setVerdict(c.verdict || "");
          setRecommendedActivity(c.recommended_activity || "");
          setLegalReference(c.legal_reference || "");
          setRecommendations(c.recommendations || "");
          setIsRepeat(!!c.is_repeat);
          setPreviousCertificateId(c.previous_certificate_id || "");
          setCommissionDecision(c.commission_decision || "");
        })
        .catch((err) =>
          setError("Не вдалося завантажити довідку: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [certificateId, isNew]);

  // Інструкція: довідка складається за результатами 3-го етапу (бесіди) і має
  // містити підстави, портрет і посилання на пункт Інструкції. Не блокуємо
  // збереження чернетки, але показуємо, чого бракує для реєстрації.
  const missing = [
    !interviewId && "не прив'язано психодіагностичну бесіду (3-й етап ППВ)",
    !basisAndPurpose.trim() && "не заповнено підстави та мету",
    !psychologicalPortrait.trim() && "не заповнено психологічний портрет",
    !legalReference.trim() && "не вказано посилання на пункт Інструкції",
    !recommendedActivity.trim() && "не вказано вид службової діяльності",
    isRepeat &&
      !previousCertificateId &&
      "для повторного ППВ не вказано попередню довідку",
  ].filter(Boolean);


  async function save() {
    if (caseContext?.retry) {
      setSaving(true);
      try {
        await caseContext.save();
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
      return;
    }
    if (dateInput.current?.reportValidity() === false) return;
    if (!respondentId) {
      setError("Оберіть респондента");
      return;
    }
    if (!certificateDate) {
      setError("Вкажіть дату довідки");
      return;
    }
    if (!verdict) {
      setError("Оберіть висновок");
      return;
    }

    setSaving(true);
    setError(null);
    // респондента в існуючій довідці не міняємо
    const shared = {
      event_id: eventId || null,
      interview_id: interviewId || null,
      certificate_date: certificateDate,
      basis_and_purpose: basisAndPurpose.trim() || null,
      psychological_portrait: psychologicalPortrait.trim() || null,
      contraindications: contraindications.trim() || null,
      verdict,
      recommended_activity: recommendedActivity.trim() || null,
      legal_reference: legalReference.trim() || null,
      recommendations: recommendations.trim() || null,
      is_repeat: isRepeat,
      previous_certificate_id: isRepeat ? previousCertificateId || null : null,
      commission_decision: commissionDecision.trim() || null,
    };
    try {
      if (caseContext) {
        await caseContext.save({ respondent_id: respondentId, ...shared });
        return;
      }
      const saved = isNew
        ? await testingApi.createCertificate({ respondent_id: respondentId, ...shared })
        : await testingApi.updateCertificate(certificateId, shared);
      onSaved?.({ tab: "certificates", id: saved?.id });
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
      await testingApi.deleteCertificate(certificateId);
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
      <aside className={caseContext ? "drawer case-material-drawer" : "drawer"}>
        <div className="drawer-head">
          <div className="ef-head-left">
            <span className="ef-head-title">
              {isNew
                ? "Нова довідка про результати ППВ"
                : "Довідка про результати ППВ"}
            </span>
            {!isNew && (
              <span className="ef-head-id">{certificateId?.slice(-8)}</span>
            )}
          </div>
          <div className="ef-head-right">
            <GuideTrigger topic="selection-materials" capabilities={{ materialWrite: canEdit }} />
            <button className="drawer-close" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {caseContext && <CaseDocumentHeading context={caseContext} />}
          <CaseLink kind="certificate" id={certificateId} onOpen={onClose}/>
          {loading && <div className="ef-loading">Завантаження…</div>}

          {error && (
            <div className="ef-error" ref={errorRef}>
              {error}
            </div>
          )}

          {!loading && (
            <>
            <fieldset
              disabled={!canEdit || !!caseContext && (saving || caseContext.retry)}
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
                    eventId || interviewId || basisAndPurpose || psychologicalPortrait || contraindications || verdict ||
                    recommendedActivity || legalReference || recommendations || isRepeat || previousCertificateId || commissionDecision || certificateDate !== todayIso()
                  )}
                  disabled={!isNew || !!caseContext}
                />
              </div>

              {missing.length > 0 && (
                <details
                  className="ppv-readiness"
                  open={!isNew}
                  style={{
                    margin: "0 0 14px",
                    padding: "10px 14px",
                    background: "#FFF7E6",
                    border: "1px solid #F0D9A8",
                    borderRadius: 6,
                    fontSize: 12,
                    lineHeight: 1.6,
                  }}
                >
                  <summary>Що залишилось заповнити ({missing.length})</summary>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    {missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </details>
              )}

              {/* ── Підстава ── */}
              <div className="ef-block">
                <div className="ef-block-label">Довідка</div>
                <div className="form-meta-grid">
                  <label className="field">
                    <span className="field-label">
                      Дата довідки <span className="req">*</span>
                    </span>
                    <DateField inputRef={dateInput} aria-label="Дата довідки"
                      value={certificateDate}
                      onChange={(v) => setCertificateDate(v)}
                    />
                  </label>
                  {caseContext ? (
                    <CaseMaterialSelect label="Психодіагностична бесіда (3-й етап)" items={caseContext.items("interview")}
                      value={interviewId} onChange={setInterviewId} />
                  ) : <LinkedRecordSelect
                    label="Психодіагностична бесіда (3-й етап)" respondentId={respondentId}
                    list={testingApi.listInterviews} dateField="interview_date" format={interviewLabel} stored={storedLinks.interview}
                    value={interviewId} onChange={setInterviewId}
                  />}
                </div>
                {caseContext ? (
                    <CaseMaterialSelect label="Захід" items={caseContext.items("event")}
                      value={eventId} onChange={setEventId} />
                  ) : <LinkedRecordSelect
                    label="Захід" respondentId={respondentId}
                    list={eventsApi.list} format={eventLabel} empty="— Без прив’язки до заходу —"
                    value={eventId} onChange={setEventId}
                  />}
                <label className="field">
                  <span className="field-label">
                    Підстави та мета проведення ППВ
                  </span>
                  <textarea
                    className="textarea"
                    rows={4}
                    maxLength={5000}
                    placeholder="Підстави, кількість етапів, дата (період) проведення, методи та форми дослідження…"
                    value={basisAndPurpose}
                    onChange={(e) => setBasisAndPurpose(e.target.value)}
                  />
                  <div className="hint">{basisAndPurpose.length} / 5000</div>
                </label>
              </div>

            </fieldset>
              {!!caseContext?.items("result").length && (
                <div className="ef-block">
                  <div className="ef-block-label">Результати в описі справи</div>
                  <ul>
                    {caseContext.items("result").map((result) => (
                      <li key={result.id}>{fmtDate(result.dated)} · {result.title} · {result.id.slice(-6)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {/* ── Результати тестування цього респондента ── */}
              {(results.total > 0 || results.loading || results.error || invalid.error) && (
                <div className="ef-block">
                  <div className="ef-block-label">
                    Результати тестування респондента
                  </div>
                  <table className="tbl" style={{ fontSize: 12 }}>
                    <tbody>
                      {results.items.map((r) => (
                        <tr key={r.id}>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {fmtDate(r.test_date)}
                          </td>
                          <td>{r.methodic?.short_name || r.methodic?.name}</td>
                          <td>
                            {r.scale_results
                              ? Object.entries(r.scale_results)
                                  .map(([k, v]) => `${r.attempt_id ? scaleResultLabel(k) : k}: ${v}`)
                                  .join(", ")
                              : "—"}
                            {r.is_valid === false && (
                              <span
                                style={{ color: "#C0392B", fontWeight: 600 }}
                              >
                                {" "}
                                · недостовірно
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <RecordPager records={results} label="Результати тестування" />
                  {invalid.error && <div role="alert" className="hint">Не вдалося перевірити кількість недостовірних результатів. <button type="button" className="text-btn" onClick={invalid.retry}>Повторити</button></div>}
                  {invalid.total > 0 && (
                    <div className="hint" style={{ color: "#C0392B" }}>
                      Недостовірних результатів: {invalid.total} —
                      Інструкція вимагає окремо зазначити їх у довідці.
                    </div>
                  )}
                </div>
              )}

            <fieldset disabled={!canEdit || !!caseContext && (saving || caseContext.retry)} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {/* ── Психологічний портрет ── */}
              <div className="ef-block">
                <div className="ef-block-label">Психологічний портрет</div>
                <label className="field">
                  <span className="field-label">
                    Загальна характеристика особистості
                  </span>
                  <textarea
                    className="textarea"
                    rows={5}
                    maxLength={5000}
                    placeholder="Особливості основних нервових процесів, адаптаційні можливості, когнітивні функції, самооцінка, мотивація…"
                    value={psychologicalPortrait}
                    onChange={(e) => setPsychologicalPortrait(e.target.value)}
                  />
                  <div className="hint">
                    {psychologicalPortrait.length} / 5000
                  </div>
                </label>
                <label className="field">
                  <span className="field-label">
                    Протипоказання та критичні показники
                  </span>
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={3000}
                    placeholder="Встановлені протипоказання (додаток 1) та критичні значення (додаток 2)…"
                    value={contraindications}
                    onChange={(e) => setContraindications(e.target.value)}
                  />
                  <div className="hint">{contraindications.length} / 3000</div>
                </label>
              </div>

              {/* ── Висновок ── */}
              <div className="ef-block">
                <div className="ef-block-label">Висновок</div>
                <label className="field">
                  <span className="field-label">
                    Висновок про професійно-психологічну придатність{" "}
                    <span className="req">*</span>
                  </span>
                  <select
                    className="select"
                    value={verdict}
                    onChange={(e) => setVerdict(e.target.value)}
                  >
                    <option value="">Оберіть висновок психолога</option>
                    {VERDICT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Вид службової діяльності</span>
                  <input
                    className="input"
                    list="service-activities"
                    maxLength={300}
                    placeholder="Оберіть зі списку (додаток 5 наказу № 88) або впишіть свій…"
                    value={recommendedActivity}
                    onChange={(e) => setRecommendedActivity(e.target.value)}
                  />
                  <datalist id="service-activities">
                    {SERVICE_ACTIVITIES.map((a) => (
                      <option key={a} value={a} />
                    ))}
                  </datalist>
                </label>
                <label className="field">
                  <span className="field-label">Посилання на Інструкцію</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={3000}
                    placeholder="Напр.: підпункт 1 пункту 3 розділу V Інструкції, затвердженої наказом УДО від 03.02.2025 № 88/дск…"
                    value={legalReference}
                    onChange={(e) => setLegalReference(e.target.value)}
                  />
                  <div className="hint">{legalReference.length} / 3000</div>
                </label>
                <label className="field">
                  <span className="field-label">Рекомендації</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={3000}
                    placeholder="Рекомендації керівникам для врахування в індивідуальній роботі…"
                    value={recommendations}
                    onChange={(e) => setRecommendations(e.target.value)}
                  />
                  <div className="hint">{recommendations.length} / 3000</div>
                </label>
              </div>

              {/* ── Повторне ППВ ── */}
              <div className="ef-block">
                <div className="ef-block-label">Повторне ППВ</div>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={isRepeat}
                    onChange={(e) => setIsRepeat(e.target.checked)}
                  />
                  <span className="check-row-text">
                    <span className="check-row-title">
                      Це повторне проведення ППВ
                    </span>
                    <span className="check-row-sub">
                      Відкриє поля для посилання на попередню довідку та рішення
                      комісії — без них повторна довідка не вважається готовою
                      до реєстрації.
                    </span>
                  </span>
                </label>
                {isRepeat && (
                  <>
                    {caseContext ? (
                    <CaseMaterialSelect label="Попередня довідка" items={caseContext.case.previous_certificates || []}
                      value={previousCertificateId} onChange={setPreviousCertificateId} />
                  ) : <LinkedRecordSelect
                    label="Попередня довідка" respondentId={respondentId}
                    list={testingApi.listCertificates} dateField="certificate_date" format={certificateLabel} exclude={certificateId}
                    stored={storedLinks.previous} value={previousCertificateId} onChange={setPreviousCertificateId}
                    empty="— Оберіть довідку —" hint="У повторній довідці вкажіть висновок попередньої довідки."
                  />}
                    <label className="field">
                      <span className="field-label">
                        Рішення комісії (скасування/підтвердження попереднього
                        висновку)
                      </span>
                      <textarea
                        className="textarea"
                        rows={3}
                        maxLength={3000}
                        placeholder="Комісія скасовує/підтверджує попередній висновок…"
                        value={commissionDecision}
                        onChange={(e) => setCommissionDecision(e.target.value)}
                      />
                      <div className="hint">
                        {commissionDecision.length} / 3000
                      </div>
                    </label>
                  </>
                )}
              </div>

              {!isNew && (
                <HistoryLog
                  load={() => testingApi.certificateHistory(certificateId)}
                  deps={[certificateId]}
                />
              )}
            </fieldset>
            </>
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
                  disabled={saving || caseContext?.conflict}
                >
                  {saving ? "…" : caseContext?.retry ? "Повторити збереження" : caseContext ? "Зберегти й долучити" : "Зберегти"}
                </button>
              )}
            </div>
          </div>
        )}
      </aside>

      {deleteDialog && (
        <ConfirmDialog
          title="Видалити довідку про результати ППВ?"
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

export default function PpvCertificateForm(props) {
  return <RespondentDocumentDraft form={PpvCertificateFormFields} {...props} />;
}
