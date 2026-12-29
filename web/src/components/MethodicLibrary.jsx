import { GuideSlot } from "../help/Guidance.jsx";
import { editionLabel } from "../lib/test-labels.js";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { METHODIC_CATEGORIES } from "../data.js";
import useListView from "../hooks/useListView.js";
import { accountKey, readIds } from "../lib/clinical-workflow.jsx";
import { workflow } from "../api/index.js";
import Icon from "./Icon.jsx";
import StableResults from "./StableResults.jsx";
import MethodicPreview from "./MethodicPreview.jsx";
import AssessmentAssign from "./AssessmentAssign.jsx";
import { recordActivation } from "../lib/record-activation.js";

const versionLabel = {
  published: "Активна",
  draft: "Чернетка",
  retired: "Архівна",
};
const paperNotes = {
  Сонді:
    "Потрібен оригінальний комплект портретів для електронного пред’явлення.",
  Люшер: "Електронна палітра й порядок повторного вибору потребують звірки.",
  ШАР: "У ключі потрібно уточнити належність пунктів 2 і 7.",
  "Готовність до ризику":
    "Доступне внесення показників з оформленого паперового протоколу.",
};
export default function MethodicLibrary({
  catalog,
  methodics,
  bundle,
  loading,
  respondentId,
  eventId,
  eventDirection,
  isAdmin,
  authoringEnabled,
  editionNotice,
  clearEditionNotice,
  onAssign,
  onEdit,
  onCreate,
  onExport,
  onStatus,
}) {
  const navigate = useNavigate();
  const { state: originState } = useLocation();
  const [filters, updateFilters] = useListView("library", {
    q: "",
    category: "",
    mode: "",
    view: "all",
  });
  function setFilters(patch) {
    clearEditionNotice?.();
    updateFilters(patch);
  }
  const [favorites, setFavorites] = useState(() => readIds("favorites")),
    [storageError, setStorageError] = useState(""),
    [preview, setPreview] = useState(null),
    [checked, setChecked] = useState(() => Object.keys(bundle?.choices || {})),
    [choices, setChoices] = useState(bundle?.choices || {}),
    [assignment, setAssignment] = useState(null),
    [templates, setTemplates] = useState(null),
    [templateError, setTemplateError] = useState(""),
    [showTemplates, setShowTemplates] = useState(false),
    [templateRetry, setTemplateRetry] = useState(0);
  const recent = readIds("recent");
  useEffect(() => {
    if (!showTemplates) return;
    let active = true;
    workflow
      .templates()
      .then((d) => {
        if (active) {
          setTemplates(d);
          setTemplateError("");
        }
      })
      .catch((e) => {
        if (active) setTemplateError(e.message);
      });
    return () => {
      active = false;
    };
  }, [showTemplates, templateRetry]);
  const records = useMemo(
    () =>
      methodics.map((m) => ({
        ...m,
        versions: catalog.filter((v) => v.methodic_id === m.id),
      })),
    [methodics, catalog],
  );
  const filtered = records
    .filter((m) => {
      const electronic = m.versions.some((v) => v.status === "published" && !v.publication_hold);
      const justActivated = m.versions.some(
        (v) => v.id === editionNotice && v.status === "published",
      );
      return (
        `${m.name} ${m.short_name || ""}`
          .toLocaleLowerCase()
          .includes(filters.q.toLocaleLowerCase()) &&
        (!filters.category || m.category === filters.category) &&
        (!filters.mode ||
          (filters.mode === "electronic") === electronic ||
          justActivated) &&
        (filters.view === "all" ||
          (filters.view === "favorites"
            ? favorites.includes(m.id)
            : recent.includes(m.id)))
      );
    })
    .sort((a, b) =>
      filters.view === "recent"
        ? recent.indexOf(a.id) - recent.indexOf(b.id)
        : a.name.localeCompare(b.name, "uk"),
    );
  function favorite(id) {
    const next = favorites.includes(id)
      ? favorites.filter((v) => v !== id)
      : [...favorites, id];
    setFavorites(next);
    try {
      localStorage.setItem(accountKey("favorites"), JSON.stringify(next));
      setStorageError("");
    } catch {
      setStorageError(
        "Браузер не зберіг обране. Вибір діє до перезавантаження.",
      );
    }
  }
  function selectedVersion(record) {
    return (
      record.versions.find((v) => v.id === editionNotice) ||
      record.versions.find((v) => v.id === choices[record.id]) ||
      record.versions.find((v) => v.status === "published") ||
      record.versions[0]
    );
  }
  const publishedById = useMemo(
    () => new Map(catalog.filter((v) => v.status === "published" && !v.publication_hold).map((v) => [v.id, v])),
    [catalog],
  );
  const selectedVersions = checked
    .map((id) => publishedById.get(choices[id]))
    .filter(Boolean);
  const selectedIds = selectedVersions.map((v) => v.methodic_id);
  return (
    <div className="methodic-library">
      <div className="library-settings-link">
        <button
          className="text-btn"
          onClick={() => navigate("/testing?tab=methodics")}
        >
          Налаштування назв і шкал <Icon name="settings" size={15} />
        </button>
      </div>
      <div className="workspace-section-head">
        <div className="workspace-segments">
          {[
            ["all", "Усі"],
            ["favorites", "Обрані"],
            ["recent", "Нещодавні"],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={filters.view === id}
              className={filters.view === id ? "active" : ""}
              onClick={() => setFilters({ view: id })}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className="btn ghost small"
          onClick={() => setShowTemplates((v) => !v)}
          aria-expanded={showTemplates}
        >
          <Icon name="book" size={16} />
          Мої набори
        </button>
      </div>
      {showTemplates && (
        <section className="workspace-template-panel">
          <h3>Збережені набори</h3>
          {templateError ? (
            <p role="alert" className="ef-error">
              {templateError}{" "}
              <button
                className="text-btn"
                onClick={() => setTemplateRetry((n) => n + 1)}
              >
                Оновити
              </button>
            </p>
          ) : !templates || loading ? (
            <p role="status">Завантаження…</p>
          ) : !templates.length ? (
            <p className="hint">
              Оберіть кілька методик нижче. Під час призначення можна зберегти
              їх як набір.
            </p>
          ) : (
            templates.map((t) => {
              const versions = t.version_ids.map((id) => publishedById.get(id));
              const unavailable = versions.some((v) => !v);
              return (
                <div className="workspace-template-row" key={t.id}>
                  <span>
                    <strong>{t.name}</strong>
                    <small>
                      {unavailable
                        ? "Є неактивна редакція. Оберіть чинні редакції в каталозі, щоб створити новий набір."
                        : `Методик: ${versions.length}`}
                    </small>
                  </span>
                  <button
                    className="btn ghost small"
                    disabled={unavailable}
                    onClick={() => setAssignment({ versions, name: t.name })}
                  >
                    Призначити
                  </button>
                  <button
                    className="text-btn"
                    aria-label={`Приховати набір ${t.name}`}
                    onClick={async () => {
                      try {
                        await workflow.archiveTemplate(t.id);
                        setTemplateRetry((n) => n + 1);
                      } catch (e) {
                        setTemplateError(e.message);
                      }
                    }}
                  >
                    Приховати
                  </button>
                </div>
              );
            })
          )}
        </section>
      )}
      <div className="workspace-library-filters">
        <label className="field">
          <span className="field-label">Пошук методики</span>
          <div className="workspace-search">
            <Icon name="search" size={18} />
            <input
              className="input"
              placeholder="Назва або скорочення"
              maxLength={200}
              value={filters.q}
              onChange={(e) => setFilters({ q: e.target.value })}
            />
          </div>
        </label>
        <label className="field">
          <span className="field-label">Категорія</span>
          <select
            className="select"
            value={filters.category}
            onChange={(e) => setFilters({ category: e.target.value })}
          >
            <option value="">Усі категорії</option>
            {METHODIC_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Формат</span>
          <select
            className="select"
            value={filters.mode}
            onChange={(e) => setFilters({ mode: e.target.value })}
          >
            <option value="">Усі методики</option>
            <option value="electronic">Електронне проходження</option>
            <option value="manual">Ручне внесення</option>
          </select>
        </label>
      </div>
      {storageError && (
        <p className="hint" role="status">
          {storageError}
        </p>
      )}
      <GuideSlot ambient goals="test" number={2}
        action={bundle ? "Позначте потрібні методики кнопкою «До набору». Потім виберіть «Призначити набір»."
          : "Знайдіть методику. Натисніть «Призначити» або оберіть кілька методик для набору."} />
      {bundle && <p className="hint">Позначте потрібні методики «До набору», потім натисніть «Призначити набір».</p>}
      <StableResults holdScroll pending={loading}>
      {loading ? (
        <p role="status">Завантаження каталогу…</p>
      ) : !filtered.length ? (
        <div className="workspace-empty">
          <h3>Методик не знайдено</h3>
          <p>Змініть пошук або фільтри.</p>
          <button
            className="btn ghost small"
            onClick={() =>
              setFilters({ q: "", category: "", mode: "", view: "all" })
            }
          >
            Показати всі
          </button>
        </div>
      ) : (
        <>
          <p className="hint workspace-result-count">
            {filtered.length} методик
          </p>
          <div className="methodic-card-grid">
            {filtered.map((m) => {
              const v = selectedVersion(m),
                published = v?.status === "published";
              const canAuthor =
                isAdmin && authoringEnabled && !m.manual_test_restriction;
              const manualDraft = v?.status === "draft" && !!v.authoring;
              return (
                <article
                  {...recordActivation(
                    m,
                    v && !manualDraft ? () => setPreview(v) : undefined,
                    `Переглянути методику: ${m.name}`,
                  )}
                  className={`methodic-card ${v && !manualDraft ? "has-preview" : ""} ${selectedIds.includes(m.id) ? "is-selected" : ""} ${v?.id && v.id === editionNotice ? "edition-updated" : ""}`}
                  key={m.id}
                >
                  <div className="methodic-card-top">
                    <span className="workspace-eyebrow">
                      {METHODIC_CATEGORIES.find((c) => c.value === m.category)
                        ?.label || "Методика"}
                    </span>
                    <button
                      className={`workspace-favorite ${favorites.includes(m.id) ? "active" : ""}`}
                      aria-label={`${favorites.includes(m.id) ? "Вилучити з обраного" : "Додати в обране"}: ${m.name}`}
                      aria-pressed={favorites.includes(m.id)}
                      onClick={() => favorite(m.id)}
                    >
                      <Icon name="star" size={18} />
                    </button>
                  </div>
                  <h2>
                    {m.short_name && (
                      <span className="methodic-abbreviation">
                        {m.short_name}
                      </span>
                    )}
                    {m.name}
                  </h2>
                  <p className="methodic-format">
                    {published && !v.publication_hold ? (
                      <>
                        <Icon name="survey" size={16} />
                        {v.total} запитань · Електронне проходження
                      </>
                    ) : v ? (
                      <>
                        <Icon name="book" size={16} />
                        {versionLabel[v.status]} · {v.total} запитань
                      </>
                    ) : (
                      <>
                        <Icon name="edit" size={16} />
                        Ручне внесення результату
                      </>
                    )}
                  </p>
                  {v?.warnings?.length > 0 && (
                    <p className="workspace-warning">Є методичні зауваження</p>
                  )}
                  {manualDraft && v.authoring.saved_at && (
                    <p className="hint">
                      Збережено{" "}
                      {new Date(v.authoring.saved_at).toLocaleString("uk-UA", {
                        timeZone: "Europe/Kyiv",
                      })}
                      {v.authoring.saved_by ? ` · ${v.authoring.saved_by}` : ""}
                    </p>
                  )}
                  {!published && paperNotes[m.short_name] && (
                    <p className="hint">{paperNotes[m.short_name]}</p>
                  )}
                  {m.versions.length > 1 && (
                    <label className="field methodic-edition">
                      <span className="field-label">Редакція</span>
                      <select
                        className="select"
                        value={v.id}
                        onChange={(e) => {
                          clearEditionNotice?.();
                          setChoices((old) => ({
                            ...old,
                            [m.id]: e.target.value,
                          }));
                          setChecked((old) => old.filter((id) => id !== m.id));
                        }}
                      >
                        {m.versions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {versionLabel[item.status]} · {editionLabel(item.version)} ·{" "}
                            {item.total} запитань
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="methodic-card-bottom">
                    {published && !v.publication_hold ? (
                      <>
                        <label className="methodic-select">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(m.id)}
                            disabled={
                              !selectedIds.includes(m.id) && selectedIds.length >= 20
                            }
                            onChange={(e) => {
                              const add = e.target.checked;
                              if (add) setChoices((old) => ({ ...old, [m.id]: v.id }));
                              setChecked(add ? [...selectedIds, m.id] : selectedIds.filter((id) => id !== m.id));
                            }}
                          />
                          <span>До набору</span>
                        </label>
                        <button
                          className="btn primary small"
                          onClick={() => onAssign(v, Object.fromEntries(selectedVersions.map((item) => [item.methodic_id, item.id])))}
                        >
                          Призначити
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="hint">
                          {v
                            ? versionLabel[v.status]
                            : "Електронного тесту ще немає"}
                        </span>
                        <button
                          className="btn ghost small"
                          onClick={() =>
                            navigate(
                              `/testing?tab=results&new=1${respondentId ? `&respondent=${respondentId}` : ""}&methodic=${m.id}`,
                            )
                          }
                        >
                          Внести результат
                        </button>
                        {canAuthor && !v && (
                          <button
                            className="btn primary small"
                            onClick={() => onCreate(m)}
                          >
                            Додати електронний тест
                          </button>
                        )}
                        {canAuthor && manualDraft && (
                          <button
                            className="btn primary small"
                            onClick={() => onEdit(v)}
                          >
                            Продовжити чернетку
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {(v || (isAdmin && m.manual_test_restriction)) && (
                    <details className="methodic-details">
                      <summary>Докладніше</summary>
                      <div>
                        {v && !manualDraft && (
                          <>
                            <button
                              className="text-btn"
                              onClick={() => setPreview(v)}
                            >
                              Переглянути інструкцію й запитання
                            </button>
                            <p className="hint">
                              Норми:{" "}
                              {Object.values(v.norm_groups || {}).join(", ") ||
                                "Без нормативного перетворення"}
                            </p>
                          </>
                        )}
                        {isAdmin && m.manual_test_restriction && (
                          <p className="hint">{m.manual_test_restriction}</p>
                        )}
                        {isAdmin && v && (
                          <div className="catalog-actions">
                            {v.publication_hold && (
                              <p className="hint">{v.publication_hold}</p>
                            )}
                            {!v.packaged &&
                              !manualDraft &&
                              !m.manual_test_restriction &&
                              (authoringEnabled || v.status === "draft") && (
                                <button
                                  className="text-btn"
                                  onClick={() => onEdit(v)}
                                >
                                  {v.status === "draft"
                                    ? "Редагувати чернетку"
                                    : "Нова редакція"}
                                </button>
                              )}
                            {!manualDraft && (
                              <button
                                className="text-btn"
                                onClick={() => onExport(v)}
                              >
                                Експорт JSON
                              </button>
                            )}
                            {manualDraft && !v.authoring.checked && (
                              <p className="hint">
                                Для активації звірте контрольний приклад.
                              </p>
                            )}
                            <button
                              className="text-btn"
                              disabled={
                                !published &&
                                (!!v.publication_hold ||
                                  !!(
                                    v.authoring &&
                                    (!authoringEnabled || !v.authoring.checked)
                                  ))
                              }
                              onClick={() => onStatus(v)}
                            >
                              {published ? "Архівувати" : "Активувати"}
                            </button>
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
      </StableResults>
      {selectedVersions.length > 0 && (
        <div className="methodic-selection-bar" role="status">
          <span>
            Обрано <strong>{selectedVersions.length}</strong> методик
          </span>
          <button className="text-btn" onClick={() => setChecked([])}>
            Очистити
          </button>
          <button
            className="btn primary"
            onClick={() =>
              setAssignment({
                versions: selectedVersions,
              })
            }
          >
            Призначити набір <Icon name="chevron" size={16} />
          </button>
        </div>
      )}
      {preview && (
        <MethodicPreview
          key={preview.id}
          version={preview}
          onClose={() => setPreview(null)}
        />
      )}
      {assignment && (
        <AssessmentAssign
          versions={assignment.versions}
          initialDirection={bundle?.direction}
          initialNormVersion={assignment.name ? undefined : bundle?.normVersion}
          initialNormGroup={bundle?.normGroup}
          returnState={originState}
          eventId={eventId}
          eventDirection={eventDirection}
          initialName={assignment.name}
          respondentId={respondentId}
          onClose={() => setAssignment(null)}
          onTemplateSaved={() => setTemplateRetry((n) => n + 1)}
        />
      )}
    </div>
  );
}
