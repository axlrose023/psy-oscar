import { useEffect, useRef, useState } from "react";
import { selection } from "../api/index.js";
import { fmtDate } from "../lib/people.js";
import ConfirmDialog from "./ConfirmDialog.jsx";

export function CaseDocumentHeading({ context }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className="ef-block">
      <p ref={heading} tabIndex={-1}><strong>Справа {context.number}</strong> · {context.case.person}</p>
      {context.conflict && (
        <button className="btn ghost" onClick={context.refresh}>
          Перечитати опис справи
        </button>
      )}
      {context.refreshError && <p role="alert">{context.refreshError}</p>}
      {context.reviewed && (
        <p role="status">Опис справи оновлено. Перевірте зв’язки перед збереженням.</p>
      )}
    </div>
  );
}

export function CaseMaterialSelect({ label, items, value, onChange }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <select className="select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {value && !items.some((item) => item.id === value) && (
          <option disabled value={value}>Зв’язок більше недоступний</option>
        )}
        <option value="">{items.length ? "Без прив’язки" : "В описі немає записів"}</option>
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {fmtDate(item.dated?.slice(0, 10))} · {item.title || label} · {item.id.slice(-6)}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function RespondentDocumentDraft({ form: Form, ...props }) {
  const [revision, setRevision] = useState(0);
  const [confirmChange, setConfirmChange] = useState(false);

  if (props.caseContext) return <CaseDocumentDraft form={Form} {...props} />;

  function restart() {
    setConfirmChange(false);
    setRevision(value => value + 1);
  }

  return (
    <>
      <Form
        {...props}
        key={revision}
        initialRespondentId={revision ? undefined : props.initialRespondentId}
        initialEventId={revision ? undefined : props.initialEventId}
        focusRespondent={revision > 0}
        changeRespondent={hasInput => hasInput ? setConfirmChange(true) : restart()}
      />
      {confirmChange && (
        <ConfirmDialog
          title="Змінити респондента?"
          message="Для іншої людини відкриється порожня форма. Введені дані цього запису буде втрачено."
          confirmText="Змінити респондента"
          onCancel={() => setConfirmChange(false)}
          onConfirm={restart}
        />
      )}
    </>
  );
}


function CaseDocumentDraft({ form: Form, caseContext, onClose, ...props }) {
  const [current, setCurrent] = useState(caseContext.case);
  const [confirmClose, setConfirmClose] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [retry, setRetry] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const pending = useRef(null);
  const running = useRef(false);

  async function save(payload) {
    if (running.current || conflict) return;
    running.current = true;
    pending.current ??= {
      kind: caseContext.kind,
      revision: current.revision,
      request_id: crypto.randomUUID(),
      payload,
    };
    try {
      const result = await selection.createMaterial(current.id, pending.current);
      if (result.case?.id !== current.id) throw new Error("Не вдалося підтвердити збереження у цій справі.");
      pending.current = null;
      setRetry(false);
      caseContext.onSaved(result);
    } catch (err) {
      if (err.status >= 400 && err.status < 500) {
        pending.current = null;
        setRetry(false);
        if (err.status === 409) setConflict(true);
        if (err.status === 404)
          throw new Error("Справу або команду створення матеріалу не знайдено. Перевірте доступ і версію Oscar.", { cause: err });
        throw err;
      }
      setRetry(true);
      throw new Error("Результат збереження невідомий. Повторне надсилання підтвердить початковий запис. Редагування стане доступним, якщо сервер відхилить запит.", { cause: err });
    } finally {
      running.current = false;
    }
  }

  async function refresh() {
    setRefreshError("");
    try {
      const updated = await selection.read(current.id);
      if (updated.review_only || !updated.can_write || updated.archived ||
          !["open", "paused"].includes(updated.state) || updated.annual?.blocked) {
        setRefreshError("У поточній редакції справи створення матеріалу недоступне.");
        return;
      }
      setCurrent(updated);
      setConflict(false);
      setReviewed(true);
    } catch (err) {
      setRefreshError(err.message);
    }
  }

  return (
    <>
      <Form
        {...props}
        caseContext={{
          ...caseContext, case: current, conflict, reviewed, refresh, refreshError, retry,
          save,
          items: (kind) => current.materials.filter((item) => item.kind === kind),
        }}
        onClose={() => { if (!running.current) setConfirmClose(true); }}
      />
      {confirmClose && (
        <ConfirmDialog
          title="Закрити форму матеріалу?"
          message={retry ? "Після закриття перевірте опис справи, щоб дізнатися результат збереження." : "Введені у форму дані буде втрачено."}
          confirmText="Закрити форму"
          onCancel={() => setConfirmClose(false)}
          onConfirm={onClose}
        />
      )}
    </>
  );
}
