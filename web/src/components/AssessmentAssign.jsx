import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { editionLabel } from "../lib/test-labels.js";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { workflow } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";
import RespondentPicker from "./RespondentPicker.jsx";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";
import { markRecent } from "../lib/clinical-workflow.jsx";

export default function AssessmentAssign({
  versions,
  respondentId,
  initialName,
  initialDirection,
  initialNormVersion,
  initialNormGroup,
  returnState,
  eventId,
  eventDirection,
  onClose,
  onTemplateSaved,
}) {
  const navigate = useNavigate();
  const [items, setItems] = useState(
      () => versions.map((version) => ({
        version,
        norm_group: version.id === initialNormVersion &&
          Object.hasOwn(version.norm_groups || {}, initialNormGroup) ? initialNormGroup : "",
      })),
    ),
    [person, setPerson] = useState(respondentId || ""),
    [name, setName] = useState(initialName || "Обстеження"),
    [direction, setDirection] = useState(initialDirection || "ppv");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [destination, setDestination] = useState(null),
    [saveTemplate, setSaveTemplate] = useState(false),
    [requestId, setRequestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (!destination) return;
    const state = returnState?.returnTo
      ? { returnTo: returnState.returnTo, returnState: returnState.returnState }
      : undefined;
    navigate(`/assessments/${destination}`, { state });
  }, [destination, navigate, returnState]);
  function change(fn) {
    fn();
    setRequestId(crypto.randomUUID());
  }
  function move(index, delta) {
    change(() =>
      setItems((old) => {
        const next = [...old];
        [next[index], next[index + delta]] = [next[index + delta], next[index]];
        return next;
      }),
    );
  }
  const guidanceAction = useGuidanceAction();
  async function assign(e) {
    const confirm = guidanceAction("assessment.assign");
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await workflow.assign({
        name,
        respondent_id: person,
        ...(eventId ? { event_id: eventId } : { activity_type: direction }),
        request_id: requestId,
        save_template: saveTemplate,
        items: items.map((i) => ({
          version_id: i.version.id,
          norm_group: i.norm_group || null,
        })),
      });
      if (result.id) confirm({ assessment: result.id, person, event: eventId });
      items.forEach((i) => markRecent(i.version.methodic_id));
      if (saveTemplate) onTemplateSaved?.();
      setDestination(result.id);
      setBusy(false);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <AdaptiveDrawer
      title="Призначити набір методик" guideTopic="assign" guideCapabilities={{ bundleAssign: true }}
      onClose={onClose}
      busy={busy}
    >
      <form className="drawer-body assessment-assign" onSubmit={assign}>
        <GuideSlot ambient goals="test" number={3} person={respondentId}
          action={!person ? "Виберіть респондента." : "Звірте назву, порядок і норми методик. Натисніть «Призначити обстеження»."} />
        <UnsavedNavigationGuard when={!destination && busy} />
        <p className="hint">
          Респондент проходитиме методики послідовно. Перед кожною відкриється
          її інструкція.
        </p>
        {error && (
          <p role="alert" className="ef-error">
            {error}
          </p>
        )}
        <RespondentPicker
          activeOnly
          focusOnMount={!respondentId}
          value={person}
          disabled={!!respondentId || busy}
          onChange={(value) => change(() => {
            if (person && value !== person)
              setItems((current) => current.map((item) => ({ ...item, norm_group: "" })));
            setPerson(value);
          })}
        />
        <label className="field">
          <span className="field-label">Назва обстеження</span>
          <input
            className="input"
            required
            data-autofocus={respondentId ? true : undefined}
            maxLength={200}
            value={name}
            disabled={busy}
            onChange={(e) => change(() => setName(e.target.value))}
          />
        </label>
        <label className="field">
          <span className="field-label">Напрям роботи</span>
          <select
            className="select"
            value={eventId ? eventDirection || "" : direction}
            disabled={busy || !!eventId}
            onChange={(e) => change(() => setDirection(e.target.value))}
          >
            {eventId && !eventDirection && (
              <option value="">Напрям заходу</option>
            )}
            {ACTIVITY_TYPES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <h3>
          Порядок методик <span className="hint">{items.length}</span>
        </h3>
        <ol className="assessment-choice-list">
          {items.map((item, index) => (
            <li key={item.version.id}>
              <span className="assessment-position">{index + 1}</span>
              <div>
                <strong>{item.version.title}</strong>
                <small className="hint">
                  {item.version.total} запитань · Редакція{" "}
                  {editionLabel(item.version.version)}
                </small>
                {item.version.warnings?.length > 0 && (
                  <span className="workspace-warning">
                    Є методичні зауваження
                  </span>
                )}
                {Object.keys(item.version.norm_groups || {}).length > 0 && (
                  <label className="field">
                    <span className="field-label">Таблиця норм</span>
                    <select
                      className="select"
                      required
                      disabled={busy}
                      value={item.norm_group}
                      onChange={(e) =>
                        change(() =>
                          setItems((old) =>
                            old.map((v, i) =>
                              i === index
                                ? { ...v, norm_group: e.target.value }
                                : v,
                            ),
                          ),
                        )
                      }
                    >
                      <option value="">Оберіть за даними респондента</option>
                      {Object.entries(item.version.norm_groups).map(
                        ([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                )}
              </div>
              <div className="assessment-reorder">
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label={`Підняти методику ${index + 1}`}
                  disabled={busy || index === 0}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label={`Опустити методику ${index + 1}`}
                  disabled={busy || index === items.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
              </div>
            </li>
          ))}
        </ol>
        {!initialName && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={saveTemplate}
              disabled={busy}
              onChange={(e) => change(() => setSaveTemplate(e.target.checked))}
            />
            Зберегти цей набір для наступних обстежень
          </label>
        )}
        <div className="workspace-form-footer">
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={onClose}
          >
            Скасувати
          </button>
          <button
            className="btn primary"
            disabled={busy || !person || !name.trim()}
          >
            {busy ? "Призначаємо…" : "Призначити обстеження"}
          </button>
        </div>
      </form>
    </AdaptiveDrawer>
  );
}
