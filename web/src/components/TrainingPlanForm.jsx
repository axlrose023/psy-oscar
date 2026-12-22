import { GuideSlot } from "../help/Guidance.jsx";
import { useState } from "react";
import { training } from "../api/index.js";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";

export default function TrainingPlanForm({ unitListId, year, initial, onClose, onSaved }) {
  const [values, setValues] = useState(
      initial || {
        year,
        unit: "",
        topic: "",
        planned_units: "",
        unit_minutes: "",
      },
    ),
    [original] = useState(values),
    [confirmClose, setConfirmClose] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const change = (key, value) => setValues((v) => ({ ...v, [key]: value }));
  const dirty = Object.keys(values).some(key => String(values[key] ?? "") !== String(original[key] ?? ""));
  const close = () => dirty ? setConfirmClose(true) : onClose();
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const body = {
      year: Number(values.year),
      unit: values.unit,
      topic: values.topic,
      planned_units: Number(values.planned_units),
      unit_minutes: values.unit_minutes ? Number(values.unit_minutes) : null,
    };
    try {
      if (initial)
        await training.updatePlan(initial.id, {
          ...body,
          revision: initial.revision,
        });
      else await training.createPlan(body);
      onSaved(body.year);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <AdaptiveDrawer
      guideTopic="training" guideCapabilities={{ trainingPlan: true }}
      title={initial ? "Змінити річний план" : "Додати тему до річного плану"}
      onClose={close}
      busy={busy}
    >
      <UnsavedNavigationGuard when={dirty && !busy} />
      <form className="drawer-body" onSubmit={save}>
        {error && (
          <p className="ef-error" role="alert">
            {error}
          </p>
        )}
        <GuideSlot ambient goals="training" number={2} action="Вкажіть рік, підрозділ, тему й навчальні години. Збережіть тему плану." />
        <p className="hint">
          Внесіть підрозділ, тему та обсяг із програми підготовки.
        </p>
        {[
          ["year", "Рік", "number", 4],
          ["unit", "Підрозділ", "text", 200],
          ["topic", "Тема заняття", "text", 300],
          ["planned_units", "План на рік, навч. год", "number", 8],
          [
            "unit_minutes",
            "Хвилин у навчальній годині за програмою",
            "number",
            4,
          ],
        ].map(([key, label, type, max]) => (
          <label className="field" key={key}>
            <span className="field-label">{label}</span>
            <input
              className="input"
              type={type}
              list={key === "unit" ? unitListId : undefined}
              required={key !== "unit_minutes"}
              maxLength={type === "text" ? max : undefined}
              min={key === "year" ? 2000 : key === "unit_minutes" ? 1 : "0.01"}
              max={
                key === "year" ? 2200 : key === "unit_minutes" ? 1440 : 100000
              }
              step={key === "planned_units" ? "0.01" : "1"}
              disabled={busy || (initial?.details_locked && key !== "planned_units")}
              value={values[key] ?? ""}
              onChange={(e) => change(key, e.target.value)}
            />
          </label>
        ))}
        <p className="hint">
          Якщо за темою вже внесені заняття, змінюється лише плановий обсяг.
          Попередні значення залишаються в історії.
        </p>
        <div className="workspace-form-footer">
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={close}
          >
            Скасувати
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? "Зберігаємо…" : "Зберегти план"}
          </button>
        </div>
      </form>
      {confirmClose && <ConfirmDialog title="Закрити тему без збереження?"
        message="Внесені зміни до річного плану буде втрачено." confirmText="Відкинути зміни"
        cancelText="Продовжити редагування" danger onCancel={() => setConfirmClose(false)} onConfirm={onClose} />}
    </AdaptiveDrawer>
  );
}
