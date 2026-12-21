import { GuideTrigger } from "../help/Guide.jsx";
import LinkedRecordSelect from "./LinkedRecordSelect.jsx";
import RespondentDocumentDraft, { CaseDocumentHeading, CaseMaterialSelect } from "./RespondentDocumentDraft.jsx";
import CaseLink from "./CaseLink.jsx";
import { useState, useEffect, useRef } from "react";
import { testing as testingApi } from "../api/index.js";
import { PROTOCOL_ITEMS } from "../data.js";
import { certificateLabel } from "../lib/clinical-document-options.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import HistoryLog from "./HistoryLog.jsx";
import RespondentPicker from "./RespondentPicker.jsx";
import DateField from "./DateField.jsx";

const singleLink = (items) => items?.length === 1 ? items[0].id : "";

function todayIso() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

/**
 * Протокол ППВ (додаток 10) — опис комплектності зібраних матеріалів.
 * Аудіо/відео зберігаються поза системою: Інструкція вимагає фіксувати
 * назву файлу та обліковий номер комп'ютера.
 */
function PpvProtocolFormFields({
  caseContext,
  changeRespondent,
  focusRespondent,
  protocolId,
  initialRespondentId,
  currentUser,
  onClose,
  onSaved,
  onDeleted,
}) {
  const isNew = !protocolId;

  const [loading, setLoading] = useState(isNew ? false : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(false);

  const dateInput = useRef(null);
  const errorRef = useRef(null);

  // помилка вгорі, кнопка внизу — прокручуємо до повідомлення, щоб його не пропустили
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [error]);

  const [respondentId, setRespondentId] = useState(initialRespondentId || "");
  const [certificateId, setCertificateId] = useState(() => singleLink(caseContext?.items("certificate")));
  const [protocolDate, setProtocolDate] = useState(todayIso());
  const [items, setItems] = useState({});
  const [mediaFileName, setMediaFileName] = useState("");
  const [mediaComputer, setMediaComputer] = useState("");
  const [additionalInfo, setAdditionalInfo] = useState("");
  const [owner, setOwner] = useState(null);

  const [storedCertificate, setStoredCertificate] = useState(null);

  const canEdit =
    isNew || currentUser?.role === "admin" || owner?.id === currentUser?.id;
  const ownerName = owner
    ? [owner.last_name, owner.first_name].filter(Boolean).join(" ")
    : "";



  useEffect(() => {
    if (isNew) return;
    const t = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      testingApi
        .getProtocol(protocolId)
        .then((p) => {
          setOwner(p.psychologist || null);
          setStoredCertificate(p.certificate);
          setRespondentId(p.respondent?.id || "");
          setCertificateId(p.certificate_id || "");
          setProtocolDate(p.protocol_date || todayIso());
          setItems(p.items || {});
          setMediaFileName(p.media_file_name || "");
          setMediaComputer(p.media_computer_number || "");
          setAdditionalInfo(p.additional_info || "");
        })
        .catch((err) =>
          setError("Не вдалося завантажити протокол: " + err.message),
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(t);
  }, [protocolId, isNew]);

  function setItem(key, patch) {
    setItems((prev) => ({
      ...prev,
      [key]: { present: false, note: "", ...(prev[key] || {}), ...patch },
    }));
  }

  const collected = PROTOCOL_ITEMS.filter((i) => items[i.key]?.present).length;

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
    if (!protocolDate) {
      setError("Вкажіть дату протоколу");
      return;
    }

    setSaving(true);
    setError(null);
    // надсилаємо лише відомі позиції — бекенд відхиляє сторонні ключі
    const payloadItems = {};
    PROTOCOL_ITEMS.forEach(({ key }) => {
      const value = items[key];
      if (value && (value.present || (value.note || "").trim())) {
        payloadItems[key] = {
          present: !!value.present,
          note: (value.note || "").trim() || null,
        };
      }
    });
    const shared = {
      certificate_id: certificateId || null,
      protocol_date: protocolDate,
      items: Object.keys(payloadItems).length ? payloadItems : null,
      media_file_name: mediaFileName.trim() || null,
      media_computer_number: mediaComputer.trim() || null,
      additional_info: additionalInfo.trim() || null,
    };
    try {
      if (caseContext) {
        await caseContext.save({ respondent_id: respondentId, ...shared });
        return;
      }
      const saved = isNew
        ? await testingApi.createProtocol({ respondent_id: respondentId, ...shared })
        : await testingApi.updateProtocol(protocolId, shared);
      onSaved?.({ tab: "protocols", id: saved?.id });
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
      await testingApi.deleteProtocol(protocolId);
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
              {isNew ? "Новий протокол ППВ" : "Протокол ППВ"}
            </span>
            {!isNew && (
              <span className="ef-head-id">{protocolId?.slice(-8)}</span>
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
          <CaseLink kind="protocol" id={protocolId} onOpen={onClose}/>
          {loading && <div className="ef-loading">Завантаження…</div>}
          {error && (
            <div className="ef-error" ref={errorRef}>
              {error}
            </div>
          )}

          {!loading && (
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
                  Протокол склав інший психолог
                  {ownerName ? ` (${ownerName})` : ""} — доступ лише для
                  перегляду.
                </div>
              )}

              <div className="ef-block">
                <div className="ef-block-label">Респондент</div>
                <RespondentPicker
                  value={respondentId}
                  onChange={setRespondentId}
                  focusOnMount={focusRespondent}
                  onClear={() => changeRespondent(
                    certificateId || Object.keys(items).length || mediaFileName || mediaComputer || additionalInfo || protocolDate !== todayIso()
                  )}
                  disabled={!isNew || !!caseContext}
                />
              </div>

              <div className="ef-block">
                <div className="ef-block-label">Протокол</div>
                <div className="form-meta-grid">
                  <label className="field">
                    <span className="field-label">
                      Дата протоколу <span className="req">*</span>
                    </span>
                    <DateField inputRef={dateInput} aria-label="Дата протоколу"
                      value={protocolDate}
                      onChange={(v) => setProtocolDate(v)}
                    />
                  </label>
                  {caseContext ? (
                    <CaseMaterialSelect label="Довідка про результати ППВ" items={caseContext.items("certificate")}
                      value={certificateId} onChange={setCertificateId} />
                  ) : <LinkedRecordSelect
                    label="Довідка про результати ППВ" respondentId={respondentId}
                    list={testingApi.listCertificates} dateField="certificate_date" format={certificateLabel} stored={storedCertificate}
                    value={certificateId} onChange={setCertificateId}
                  />}
                </div>
              </div>

              <div className="ef-block">
                <div className="ef-block-label">
                  Склад матеріалів · зібрано {collected} з{" "}
                  {PROTOCOL_ITEMS.length}
                </div>
                <div className="protocol-materials">
                  {PROTOCOL_ITEMS.map(({ key, label }) => {
                    const value = items[key] || {};
                    return (
                      <div key={key} className="protocol-material-row">
                        <label
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 8,
                            fontSize: 13.5,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={!!value.present}
                            onChange={(e) =>
                              setItem(key, { present: e.target.checked })
                            }
                            style={{ marginTop: 3 }}
                          />
                          <span>{label}</span>
                        </label>
                        <input
                          className="input"
                          aria-label={`Примітка: ${label}`}
                          maxLength={500}
                          placeholder="Примітка: реквізити, дата, з ким проведено…"
                          value={value.note || ""}
                          onChange={(e) =>
                            setItem(key, { note: e.target.value })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="ef-block">
                <div className="ef-block-label">Аудіо-/відеофіксація</div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 12,
                  }}
                >
                  <label className="field">
                    <span className="field-label">Назва файлу</span>
                    <input
                      className="input"
                      maxLength={300}
                      placeholder="ppv_2026-07-23.mp4"
                      value={mediaFileName}
                      onChange={(e) => setMediaFileName(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      Обліковий номер комп'ютера
                    </span>
                    <input
                      className="input"
                      maxLength={100}
                      placeholder="АРМ-12/УДО"
                      value={mediaComputer}
                      onChange={(e) => setMediaComputer(e.target.value)}
                    />
                  </label>
                </div>
                <div className="hint">
                  Самі записи зберігаються на сервері підрозділу ППВ —
                  Інструкція вимагає фіксувати їх реквізити.
                </div>
              </div>

              <div className="ef-block">
                <div className="ef-block-label">Додаткова інформація</div>
                <label className="field">
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={3000}
                    placeholder="Інші матеріали, з ким проведено, дата виконання, номенклатурна справа…"
                    value={additionalInfo}
                    onChange={(e) => setAdditionalInfo(e.target.value)}
                  />
                  <div className="hint">{additionalInfo.length} / 3000</div>
                </label>
              </div>

              {!isNew && (
                <HistoryLog
                  load={() => testingApi.protocolHistory(protocolId)}
                  deps={[protocolId]}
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
          title="Видалити протокол ППВ?"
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

export default function PpvProtocolForm(props) {
  return <RespondentDocumentDraft form={PpvProtocolFormFields} {...props} />;
}
