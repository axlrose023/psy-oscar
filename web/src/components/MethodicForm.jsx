import { GuideTrigger } from "../help/Guide.jsx";
import { useState } from "react";
import { testing as testingApi } from "../api/index.js";
import { METHODIC_CATEGORIES } from "../data.js";

/**
 * Каталог методик. Інструкція не обмежує перелік — психолог може додавати власні
 * («custom»). Нормативні категорії редагує лише адміністратор — це вирішує бекенд.
 */
export default function MethodicForm({ methodic, onClose, onSaved }) {
  const isNew = !methodic;

  const [name, setName]             = useState(methodic?.name || "");
  const [shortName, setShortName]   = useState(methodic?.short_name || "");
  const [category, setCategory]     = useState(methodic?.category || "custom");
  const [scalesText, setScalesText] = useState((methodic?.scales || []).join("\n"));
  const [isActive, setIsActive]     = useState(methodic?.is_active !== false);
  const [saving, setSaving]         = useState(false);
  const [error, setError]           = useState(null);

  async function save() {
    if (!name.trim()) { setError("Вкажіть назву методики"); return; }
    const scales = scalesText.split("\n").map((s) => s.trim()).filter(Boolean);
    setSaving(true);
    setError(null);
    try {
      if (isNew) {
        await testingApi.createMethodic({
          name: name.trim(),
          short_name: shortName.trim() || null,
          category,
          scales: scales.length ? scales : null,
        });
      } else {
        await testingApi.updateMethodic(methodic.id, {
          name: name.trim(),
          short_name: shortName.trim() || null,
          scales: scales.length ? scales : null,
          is_active: isActive,
        });
      }
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" style={{ maxWidth: 520 }}>
        <div className="drawer-head">
          <span className="drawer-title">{isNew ? "Нова методика" : "Методика"}</span>
          <GuideTrigger topic="catalog" capabilities={{ manualCatalog: true }} />
          <button className="drawer-close" onClick={onClose}>×</button>
        </div>

        <div className="drawer-body">
          {error && <div className="ef-error">{error}</div>}

          <label className="field">
            <span className="field-label">Повна назва <span className="req">*</span></span>
            <input className="input" maxLength={300} value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          <label className="field">
            <span className="field-label">Скорочення</span>
            <input className="input" maxLength={50} value={shortName} onChange={(e) => setShortName(e.target.value)} style={{ maxWidth: 200 }} />
          </label>

          {isNew && (
            <label className="field">
              <span className="field-label">Категорія</span>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} style={{ maxWidth: 240 }}>
                {METHODIC_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              <div className="hint">Психолог може створювати методики лише в категорії «Власні».</div>
            </label>
          )}

          <label className="field">
            <span className="field-label">Шкали — по одній на рядок</span>
            <textarea
              className="textarea"
              rows={8}
              placeholder={"Фактор A\nФактор B\nФактор C"}
              value={scalesText}
              onChange={(e) => setScalesText(e.target.value)}
            />
            <div className="hint">
              Порожньо — методика одношкальна, результат вводиться одним текстовим полем.
            </div>
          </label>

          {!isNew && (
            <label className="check-row">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              <span className="check-row-text">
                <span className="check-row-title">Активна</span>
                <span className="check-row-sub">
                  Вимкнена методика зникає зі списку при внесенні результатів,
                  але вже внесені за нею результати зберігаються.
                </span>
              </span>
            </label>
          )}
        </div>

        <div className="ef-footer">
          <div className="ef-footer-actions">
            <div style={{ flex: 1 }} />
            <button className="btn ghost" onClick={onClose} disabled={saving}>Скасувати</button>
            <button className="btn primary" onClick={save} disabled={saving}>{saving ? "…" : "Зберегти"}</button>
          </div>
        </div>
      </aside>
    </>
  );
}
