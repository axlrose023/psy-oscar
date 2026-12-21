import { GuideTrigger } from "../help/Guide.jsx";
import ConclusionRulesEditor from "./ConclusionRulesEditor.jsx";
import QuestionnaireSourceCheck from "./QuestionnaireSourceCheck.jsx";
import QuestionChoices from "./QuestionChoices.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";
import { useEffect, useId, useRef, useState } from "react";
import { questionnaires } from "../api/index.js";
import Icon from "./Icon.jsx";
import { manualPayload } from "../lib/questionnaire-authoring.js";

const PAGE_SIZE = 20;
const OPTION_TEMPLATES = [
  ["Так", "Ні"],
  ["Правильно", "Неправильно"],
];

function QuestionPageControls({ total, page, setPage }) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return null;
  return (
    <nav
      className="editor-question-pages"
      aria-label="Сторінки запитань конструктора"
    >
      <button
        type="button"
        className="btn ghost small"
        disabled={page === 0}
        onClick={() => setPage(page - 1)}
      >
        ← Попередні
      </button>
      <label className="field">
        <span className="field-label">Діапазон запитань</span>
        <select
          className="select"
          value={page}
          onChange={(e) => setPage(Number(e.target.value))}
        >
          {Array.from({ length: pages }, (_, i) => (
            <option key={i} value={i}>
              {i * PAGE_SIZE + 1}–{Math.min((i + 1) * PAGE_SIZE, total)} із{" "}
              {total}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn ghost small"
        disabled={page === pages - 1}
        onClick={() => setPage(page + 1)}
      >
        Наступні →
      </button>
    </nav>
  );
}

const newQuestion = (
  options = [
    { value: "yes", label: "Так" },
    { value: "no", label: "Ні" },
  ],
) => ({
  id: `q_${crypto.randomUUID()}`,
  text: "",
  options: options.map((option) => ({ ...option })),
});
export default function QuestionnaireEditor({
  methodics,
  definition,
  versionId,
  checksum,
  manual = false,
  initialMethodic,
  authoring,
  initialIssues = [],
  onClose,
  onSaved,
  onActivate,
}) {
  const [tab, setTab] = useState("general");
  const formId = useId();
  const [form, setForm] = useState(() =>
    definition
      ? {
          ...definition,
          version: versionId
            ? definition.version
            : manual
              ? ""
              : `${definition.version}-new-${Date.now().toString(36)}`,
        }
      : {
          methodic_id: initialMethodic?.id || "",
          code: `questionnaire-${crypto.randomUUID().slice(0, 8)}`,
          version: manual ? "" : "1",
          title: initialMethodic?.name || "",
          source: "",
          content: { instructions: "", questions: [newQuestion()] },
          scoring: {
            engine: "weighted_sum_v1",
            scales: [{ id: "total", label: "Загальний бал", weights: {} }],
          },
          warnings: [],
        },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [scaleIndex, setScaleIndex] = useState(0);
  const [dirty, setDirty] = useState(false),
    [confirmClose, setConfirmClose] = useState(false);
  const [questionPage, setQuestionPage] = useState(0);
  const [questionSearch, setQuestionSearch] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [showBulk, setShowBulk] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState(null);
  const [previewAnswers, setPreviewAnswers] = useState({});
  const [manualId] = useState(() =>
    manual ? versionId || crypto.randomUUID() : null,
  );
  const [stored, setStored] = useState(() =>
    manual && versionId ? { checksum, authoring } : null,
  );
  const [stale, setStale] = useState(false);
  const [replaceDraft, setReplaceDraft] = useState(false);
  const [issues, setIssues] = useState(initialIssues);
  const issuesRef = useRef(null);
  const formRef = useRef(null);
  useEffect(() => {
    if (manual && formRef.current) formRef.current.scrollTop = 0;
  }, [manual, tab]);
  useEffect(() => {
    if (tab === "preview" && issues.length) issuesRef.current?.focus();
  }, [tab, issues]);
  const chosenMethodic =
    methodics.find((m) => m.id === form.methodic_id) || initialMethodic;
  const change = (next) => {
    setForm(next);
    setDirty(true);
    setError("");
    setIssues([]);
  };
  const field = (name, value) => change({ ...form, [name]: value });
  const questions = form.content.questions,
    scales = form.scoring.scales;
  const questionNeedle =
    tab === "questions" ? questionSearch.trim().toLocaleLowerCase() : "";
  const matching = questions
    .map((q, i) => ({ q, i }))
    .filter(
      ({ q, i }) =>
        !questionNeedle ||
        q.text.toLocaleLowerCase().includes(questionNeedle) ||
        String(i + 1) === questionNeedle,
    );
  const visiblePage = Math.min(
    questionPage,
    Math.max(0, Math.ceil(matching.length / PAGE_SIZE) - 1),
  );
  const visibleQuestions = matching.slice(
    visiblePage * PAGE_SIZE,
    (visiblePage + 1) * PAGE_SIZE,
  );
  const setQuestions = (next) =>
    change({ ...form, content: { ...form.content, questions: next } });
  const setScales = (next) =>
    change({ ...form, scoring: { ...form.scoring, scales: next } });
  const question = (i, value) =>
    setQuestions(questions.map((q, n) => (n === i ? value : q)));
  const scale = scales[scaleIndex] || scales[0];
  const rules = form.scoring.conclusions || [];
  function setWeights(weights) {
    setScales(scales.map((s, i) => (i === scaleIndex ? { ...s, weights } : s)));
  }
  function applyTemplate(index, options) {
    const { id } = questions[index];
    const keep = new Set(options.map(({ value }) => value));
    change({
      ...form,
      content: {
        ...form.content,
        questions: questions.map((q, i) =>
          i === index ? { ...q, options } : q,
        ),
      },
      scoring: {
        ...form.scoring,
        scales: scales.map((s) => {
          const weights = s.weights[id];
          if (!weights) return s;
          return {
            ...s,
            weights: {
              ...s.weights,
              [id]: Object.fromEntries(
                Object.entries(weights).filter(([option]) => keep.has(option)),
              ),
            },
          };
        }),
      },
    });
  }
  function chooseTemplate(index, labels) {
    const q = questions[index];
    if (
      q.options.length === labels.length &&
      labels.every((label, i) => q.options[i].label === label)
    )
      return;
    const options = labels.map(
      (label) =>
        q.options.find((option) => option.label === label) || {
          value: `opt_${crypto.randomUUID()}`,
          label,
        },
    );
    const removesScoredOption = q.options.some(
      ({ value }) =>
        !options.some((option) => option.value === value) &&
        scales.some(
          (s) => String(s.weights[q.id]?.[value] ?? "").trim() !== "",
        ),
    );
    if (removesScoredOption) setPendingTemplate({ index, options });
    else applyTemplate(index, options);
  }
  function weightFields(q, index) {
    return q.options.map((o, n) => (
      <label key={o.value}>
        <span>{o.label || `Варіант ${n + 1} без назви`}</span>
        <input
          className="input"
          type={manual ? "text" : "number"}
          inputMode={manual ? "decimal" : undefined}
          step={manual ? undefined : "any"}
          min={manual ? undefined : -1000000000}
          max={manual ? undefined : 1000000000}
          aria-label={`Вага: запитання ${index + 1}, ${o.label || `варіант ${n + 1}`}`}
          value={scale.weights[q.id]?.[o.value] ?? (manual ? "" : 0)}
          onChange={(e) =>
            setWeights({
              ...scale.weights,
              [q.id]: { ...scale.weights[q.id], [o.value]: e.target.value },
            })
          }
        />
      </label>
    ));
  }
  function moveQuestion(index, offset) {
    const reordered = [...questions];
    [reordered[index], reordered[index + offset]] = [
      reordered[index + offset],
      reordered[index],
    ];
    setQuestions(reordered);
    setQuestionPage(Math.floor((index + offset) / PAGE_SIZE));
  }
  function addBulkQuestions() {
    const lines = bulkText
      .split(/\r?\n/)
      .map((text) => text.trim())
      .filter(Boolean);
    if (!lines.length) return;
    if (
      questions.length + lines.length > 1000 ||
      lines.some((text) => text.length > 10000)
    ) {
      setError(
        "Перевірте довжину тексту й кількість запитань. Обмеження — 1000 запитань.",
      );
      return;
    }
    const previous = questions.at(-1);
    setQuestions([
      ...questions,
      ...lines.map((text) => ({
        ...newQuestion(previous.options),
        text,
      })),
    ]);
    setQuestionSearch("");
    setQuestionPage(Math.floor(questions.length / PAGE_SIZE));
    setShowBulk(false);
    setBulkText("");
  }
  function locateIssue(issue) {
    setTab(issue.section);
    if (issue.question != null) {
      setQuestionSearch("");
      setQuestionPage(Math.floor(issue.question / PAGE_SIZE));
    }
    if (issue.scale != null) setScaleIndex(issue.scale);
    requestAnimationFrame(() => {
      const root = formRef.current;
      const selector =
        issue.question == null
          ? "input:not([type=hidden]), textarea, select"
          : `[data-editor-question="${issue.question}"] :is(textarea, input:not([type=checkbox]))`;
      root?.querySelector(selector)?.focus();
    });
  }
  function setRules(next) {
    change({ ...form, scoring: { ...form.scoring, conclusions: next } });
  }
  function renameScale(value) {
    const oldId = scales[scaleIndex].id;
    change({
      ...form,
      scoring: {
        ...form.scoring,
        scales: scales.map((s, i) =>
          i === scaleIndex ? { ...s, id: value } : s,
        ),
        conclusions: rules.map((rule) => ({
          ...rule,
          conditions: rule.conditions.map((c) =>
            c.scale_id === oldId ? { ...c, scale_id: value } : c,
          ),
        })),
      },
    });
  }
  function removeScale() {
    if (
      rules.some((rule) => rule.conditions.some((c) => c.scale_id === scale.id))
    ) {
      setError(
        "Шкала використовується в умовах висновку. Спочатку змініть або видаліть ці умови.",
      );
      setTab("conclusions");
      return;
    }
    setScales(scales.filter((_, i) => i !== scaleIndex));
    setScaleIndex(0);
  }

  function close() {
    if (dirty) setConfirmClose(true);
    else onClose();
  }
  async function loadCurrentDraft() {
    setReplaceDraft(false);
    setBusy(true);
    try {
      const current = await questionnaires.manualDraft(manualId);
      setForm(current.definition);
      setStored(current);
      setIssues(current.issues || []);
      setQuestionSearch("");
      setQuestionPage(0);
      setScaleIndex(0);
      setDirty(false);
      setStale(false);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (manual) {
      if (!form.methodic_id) {
        setTab("general");
        setError("Оберіть методику з каталогу.");
        return;
      }
      setBusy(true);
      try {
        const result = await questionnaires.saveManualDraft(
          manualId,
          manualPayload(form, stored?.checksum),
        );
        setStored(result);
        setForm((previous) => ({ ...previous, version: result.version }));
        setDirty(false);
        setIssues(result.issues || []);
        onSaved(result);
      } catch (err) {
        setError(err.message);
        if (stored && err.status === 409) setStale(true);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (
      !form.methodic_id ||
      !form.title.trim() ||
      !form.source.trim() ||
      !form.content.instructions.trim() ||
      !form.version.trim()
    ) {
      setTab("general");
      setError("Заповніть методику, назву, редакцію, джерело та інструкцію.");
      return;
    }
    if (
      form.content.allow_answer_edit &&
      !form.content.answer_edit_source?.trim()
    ) {
      setTab("general");
      setError(
        "Вкажіть фрагмент джерела, який дозволяє змінювати підтверджені відповіді.",
      );
      return;
    }
    const incomplete = questions.findIndex(
      (q) => !q.text.trim() || q.options.some((o) => !o.label.trim()),
    );
    if (incomplete >= 0) {
      setQuestionPage(Math.floor(incomplete / PAGE_SIZE));
      setTab("questions");
      setError(
        `Заповніть текст і варіанти відповіді запитання ${incomplete + 1}.`,
      );
      return;
    }
    if (
      scales.some((s) => !s.id.trim() || !s.label.trim()) ||
      new Set(scales.map((s) => s.id.trim())).size !== scales.length
    ) {
      setTab("scales");
      setError("Кожна шкала повинна мати назву та унікальний код.");
      return;
    }
    if (
      rules.some(
        (rule) =>
          !rule.title.trim() ||
          !rule.text.trim() ||
          rule.conditions.some(
            (c) =>
              !scales.some((s) => s.id === c.scale_id) ||
              (c.min == null && c.max == null) ||
              (c.min != null && c.max != null && c.min > c.max),
          ),
      )
    ) {
      setTab("conclusions");
      setError("Перевірте текст висновку, шкали та межі кожної умови.");
      return;
    }
    const payload = {
      ...form,
      title: form.title.trim(),
      source: form.source.trim(),
      scoring: {
        engine:
          rules.length || form.scoring.engine === "weighted_sum_v2"
            ? "weighted_sum_v2"
            : "weighted_sum_v1",
        conclusions: rules.map((rule) => ({
          ...rule,
          title: rule.title.trim(),
          text: rule.text.trim(),
          conditions: rule.conditions.map((c) => ({
            ...c,
            scale_id: c.scale_id.trim(),
          })),
        })),
        scales: scales.map((s) => ({
          ...s,
          id: s.id.trim(),
          label: s.label.trim(),
          weights: Object.fromEntries(
            questions.map((q) => [
              q.id,
              Object.fromEntries(
                q.options.map((o) => [
                  o.value,
                  Number(s.weights[q.id]?.[o.value] || 0),
                ]),
              ),
            ]),
          ),
        })),
      },
    };
    setBusy(true);
    try {
      if (versionId)
        await questionnaires.updateDraft(versionId, {
          ...payload,
          expected_checksum: checksum,
        });
      else await questionnaires.importVersion(payload);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  const tabs = [
    ["general", manual ? "Відомості" : "Загальна інформація"],
    ["questions", `Запитання (${questions.length})`],
    ["scales", `Шкали (${scales.length})`],
    ["conclusions", `Висновки (${rules.length})`],
    ["preview", "Перевірка"],
  ];
  const canActivate =
    manual && tab === "preview" && stored?.authoring?.checked && !dirty;
  const scalePicker = (
    <label className="field">
      <span className="field-label">Шкала</span>
      <select
        className="select"
        value={scaleIndex}
        onChange={(e) => setScaleIndex(Number(e.target.value))}
      >
        {scales.map((s, i) => (
          <option key={i} value={i}>
            {s.label || `Шкала ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );
  const scaleName = (
    <label className="field">
      <span className="field-label">Назва шкали</span>
      <input
        className="input"
        maxLength={300}
        value={scale.label}
        onChange={(e) =>
          setScales(
            scales.map((s, i) =>
              i === scaleIndex ? { ...s, label: e.target.value } : s,
            ),
          )
        }
      />
    </label>
  );
  const addScale = (
    <button
      type="button"
      className="btn ghost"
      disabled={scales.length >= 100}
      onClick={() => {
        setScales([
          ...scales,
          {
            id: manual
              ? `scale_${crypto.randomUUID().slice(0, 8)}`
              : `scale_${scales.length + 1}`,
            label: "Нова шкала",
            weights: {},
          },
        ]);
        setScaleIndex(scales.length);
      }}
    >
      Додати шкалу
    </button>
  );
  const footer = (
    <div className="drawer-footer">
      <div className="hint">
        {questions.length} запитань · {scales.length} шкал
        {manual && stored && !dirty && (
          <span role="status"> · Чернетку збережено</span>
        )}
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={close}
        >
          Скасувати
        </button>
        {canActivate ? (
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() =>
              onActivate({
                id: manualId,
                methodic_id: form.methodic_id,
                title: form.title,
                version: form.version,
                source: form.source,
                total: questions.length,
                status: "draft",
                warnings: form.warnings,
                checksum: stored.checksum,
                authoring: stored.authoring,
              })
            }
          >
            Активувати редакцію
          </button>
        ) : (
          <button
            type="submit"
            form={formId}
            className="btn primary"
            disabled={busy}
          >
            {busy ? "Збереження…" : "Зберегти чернетку"}
          </button>
        )}
      </div>
    </div>
  );
  return (
    <>
      <UnsavedNavigationGuard when={dirty} />
      <div className="scrim" />
      <aside
        className={`drawer questionnaire-editor${manual ? " manual-editor" : ""}`}
      >
        <div className="drawer-head">
          <span className="drawer-title">
            {versionId || stored
              ? "Редагування чернетки"
              : definition
                ? "Нова редакція опитувальника"
                : manual
                  ? "Додати електронний тест"
                  : "Створити опитувальник"}
          </span>
          <GuideTrigger topic="catalog" />
          <button
            className="drawer-close"
            disabled={busy}
            aria-label="Закрити"
            onClick={close}
          >
            ×
          </button>
        </div>
        {manual && chosenMethodic && (
          <div className="editor-methodic-context">
            <strong>{chosenMethodic.name}</strong>
            <span>
              {stored ? `Чернетка · ${form.version}` : "Нова редакція"}
            </span>
          </div>
        )}
        <div className="tabbar">
          {tabs.map(([id, title]) => (
            <button
              type="button"
              key={id}
              className={`tab ${tab === id ? "active" : ""}`}
              aria-current={tab === id ? "step" : undefined}
              onClick={() => setTab(id)}
            >
              {title}
            </button>
          ))}
        </div>
        <form
          id={formId}
          ref={formRef}
          className="drawer-body"
          onSubmit={save}
          aria-busy={busy}
        >
          <fieldset disabled={busy} className="form-fields-reset">
            {(["questions", "scales"].includes(tab) ||
              (!manual && tab === "preview")) && (
              <QuestionPageControls
                total={matching.length}
                page={visiblePage}
                setPage={setQuestionPage}
              />
            )}
            {error && (
              <p className="ef-error" role="alert">
                {error}
              </p>
            )}
            {manual && stale && (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => setReplaceDraft(true)}
              >
                Відкрити актуальну чернетку
              </button>
            )}
            {issues.length > 0 && tab === "preview" && (
              <ul
                className="editor-issues"
                ref={issuesRef}
                tabIndex={-1}
                aria-label="Що потрібно доповнити"
              >
                {issues.map((issue, i) => (
                  <li key={i}>
                    <button
                      className="text-btn"
                      type="button"
                      onClick={() => locateIssue(issue)}
                    >
                      {issue.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {tab === "general" && (
              <>
                <p className="hint">
                  {versionId
                    ? "Зміни зберігаються у поточній чернетці. Опубліковані редакції та історичні результати залишаються незмінними."
                    : "Нова редакція зберігається як чернетка. Наявні призначення та результати залишаться у своїх редакціях."}
                </p>
                {(!manual || (!initialMethodic && !stored && !definition)) && (
                  <label className="field">
                    <span className="field-label">Методика з каталогу</span>
                    <select
                      className="select"
                      value={form.methodic_id}
                      onChange={(e) => {
                        const methodicId = e.target.value;
                        if (!manual) field("methodic_id", methodicId);
                        else {
                          const assignName =
                            !form.title.trim() ||
                            form.title === chosenMethodic?.name;
                          change({
                            ...form,
                            methodic_id: methodicId,
                            title: assignName
                              ? methodics.find(
                                  (methodic) => methodic.id === methodicId,
                                )?.name || ""
                              : form.title,
                          });
                        }
                      }}
                    >
                      <option value="">Оберіть методику</option>
                      {methodics
                        .filter(
                          (m) =>
                            !manual ||
                            (!m.manual_test_restriction &&
                              m.is_active !== false),
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <label className="field">
                  <span className="field-label">Назва для респондента</span>
                  <input
                    className="input"
                    maxLength={300}
                    value={form.title}
                    onChange={(e) => field("title", e.target.value)}
                  />
                </label>
                <div className={manual ? "" : "editor-two-cols"}>
                  {!manual && (
                    <label className="field">
                      <span className="field-label">Код методики</span>
                      <input
                        className="input"
                        pattern="(?:[a-z0-9_]|-){1,80}"
                        title="Від 1 до 80 символів: малі латинські літери, цифри, дефіс або підкреслення"
                        maxLength={80}
                        value={form.code}
                        onChange={(e) => field("code", e.target.value)}
                      />
                    </label>
                  )}
                  <label className="field">
                    <span className="field-label">Редакція</span>
                    <input
                      className="input"
                      maxLength={80}
                      value={form.version}
                      placeholder={
                        manual ? "Присвоюється під час збереження" : undefined
                      }
                      onChange={(e) => field("version", e.target.value)}
                    />
                  </label>
                </div>
                <label className="field">
                  <span className="field-label">Джерело та автор редакції</span>
                  <textarea
                    className="textarea"
                    maxLength={3000}
                    value={form.source}
                    onChange={(e) => field("source", e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">
                    Інструкція для респондента
                  </span>
                  <textarea
                    className="textarea"
                    rows={6}
                    maxLength={30000}
                    value={form.content.instructions}
                    onChange={(e) =>
                      change({
                        ...form,
                        content: {
                          ...form.content,
                          instructions: e.target.value,
                        },
                      })
                    }
                  />
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={!!form.content.allow_answer_edit}
                    onChange={(e) =>
                      change({
                        ...form,
                        content: {
                          ...form.content,
                          allow_answer_edit: e.target.checked,
                        },
                      })
                    }
                  />
                  <span>
                    Джерело методики дозволяє змінювати підтверджені відповіді
                  </span>
                </label>
                <p className="hint">
                  За замовчуванням відповіді підтверджуються послідовно кнопкою
                  «Далі» і не редагуються. Дозвіл на редагування має бути явно
                  зазначений у джерелі.
                </p>
                {form.content.allow_answer_edit && (
                  <label className="field">
                    <span className="field-label">
                      Дозвіл на редагування з джерела
                    </span>
                    <textarea
                      className="textarea"
                      maxLength={3000}
                      value={form.content.answer_edit_source || ""}
                      onChange={(e) =>
                        change({
                          ...form,
                          content: {
                            ...form.content,
                            answer_edit_source: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                )}
              </>
            )}
            {tab === "questions" && (
              <>
                <p className="hint">
                  Одна відповідь на кожне запитання. Зберігайте точні
                  формулювання й порядок із джерела методики.
                </p>
                {manual && (
                  <div className="editor-question-tools">
                    <label className="field">
                      <span className="field-label">Знайти запитання</span>
                      <input
                        className="input"
                        placeholder="Номер або текст"
                        value={questionSearch}
                        onChange={(e) => {
                          setQuestionSearch(e.target.value);
                          setQuestionPage(0);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn ghost small"
                      aria-expanded={showBulk}
                      onClick={() => setShowBulk(!showBulk)}
                    >
                      Вставити список
                    </button>
                  </div>
                )}
                {showBulk && (
                  <div className="editor-question">
                    <label className="field">
                      <span className="field-label">
                        Одне запитання на рядок
                      </span>
                      <textarea
                        className="textarea"
                        rows={5}
                        value={bulkText}
                        onChange={(e) => setBulkText(e.target.value)}
                      />
                    </label>
                    <p className="hint">
                      Варіанти беруться з останнього запитання. Перевірте
                      список, перш ніж додати його.
                    </p>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={addBulkQuestions}
                      disabled={!bulkText.trim()}
                    >
                      Додати запитання зі списку
                    </button>
                  </div>
                )}
                {!matching.length && (
                  <p className="hint" role="status">
                    Запитань не знайдено.
                  </p>
                )}
                {visibleQuestions.map(({ q, i }) => {
                  return (
                    <section
                      className="editor-question"
                      key={q.id}
                      data-editor-question={i}
                    >
                      <div className="editor-question-heading">
                        <h3>Запитання {i + 1}</h3>
                        <div className="editor-question-actions">
                          {manual && (
                            <>
                              <button
                                type="button"
                                className="btn ghost small"
                                disabled={i === 0}
                                onClick={() => moveQuestion(i, -1)}
                                aria-label={`Перемістити запитання ${i + 1} вище`}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="btn ghost small"
                                disabled={i === questions.length - 1}
                                onClick={() => moveQuestion(i, 1)}
                                aria-label={`Перемістити запитання ${i + 1} нижче`}
                              >
                                ↓
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="text-btn danger"
                            disabled={questions.length === 1}
                            onClick={() =>
                              setQuestions(questions.filter((_, n) => n !== i))
                            }
                          >
                            Видалити
                          </button>
                        </div>
                      </div>
                      <label className="field">
                        <span className="field-label">
                          Текст запитання {i + 1}
                        </span>
                        <textarea
                          className="textarea"
                          value={q.text}
                          maxLength={10000}
                          onChange={(e) =>
                            question(i, { ...q, text: e.target.value })
                          }
                        />
                      </label>
                      {manual && (
                        <div className="editor-option-heading">
                          <h4>Варіанти відповіді</h4>
                          <select
                            className="select"
                            aria-label={`Шаблон відповідей для запитання ${i + 1}`}
                            value=""
                            onChange={(e) =>
                              chooseTemplate(
                                i,
                                OPTION_TEMPLATES[Number(e.target.value)],
                              )
                            }
                          >
                            <option value="" disabled>
                              Заповнити за шаблоном
                            </option>
                            {OPTION_TEMPLATES.map((labels, index) => (
                              <option key={index} value={index}>
                                {labels.join(" / ")}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="editor-option-list">
                        {q.options.map((o, n) => {
                          const optionId = `${formId}-option-${i}-${n}`;
                          return (
                            <div className="editor-option" key={o.value}>
                              <label className="field-label" htmlFor={optionId}>
                                Варіант {n + 1}
                              </label>
                              <input
                                className="input"
                                id={optionId}
                                value={o.label}
                                maxLength={300}
                                onChange={(e) =>
                                  question(i, {
                                    ...q,
                                    options: q.options.map((item, j) =>
                                      j === n
                                        ? { ...item, label: e.target.value }
                                        : item,
                                    ),
                                  })
                                }
                              />
                              <button
                                type="button"
                                className="btn ghost editor-remove-button"
                                aria-label={`Видалити варіант ${n + 1} запитання ${i + 1}`}
                                disabled={q.options.length <= 2}
                                onClick={() =>
                                  question(i, {
                                    ...q,
                                    options: q.options.filter(
                                      (_, j) => j !== n,
                                    ),
                                  })
                                }
                              >
                                <Icon name="close" size={16} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        className="btn ghost small"
                        disabled={q.options.length >= 20}
                        onClick={() =>
                          question(i, {
                            ...q,
                            options: [
                              ...q.options,
                              {
                                value: `opt_${crypto.randomUUID()}`,
                                label: "",
                              },
                            ],
                          })
                        }
                      >
                        Додати варіант
                      </button>
                    </section>
                  );
                })}
                <button
                  className="btn ghost"
                  type="button"
                  disabled={questions.length >= 1000}
                  onClick={() => {
                    setQuestions([
                      ...questions,
                      newQuestion(
                        manual ? questions.at(-1).options : undefined,
                      ),
                    ]);
                    setQuestionSearch("");
                    setQuestionPage(Math.floor(questions.length / PAGE_SIZE));
                  }}
                >
                  <Icon name="plus" />
                  Додати запитання
                </button>
              </>
            )}
            {tab === "scales" && (
              <>
                {!manual && (
                  <p className="hint">
                    Підрахунок: зважена сума відповідей. Введіть ваги зі
                    схваленого ключа. Сирий бал не перетворюється на T-бал без
                    окремого адаптера норм.
                  </p>
                )}
                {manual ? (
                  <div className="editor-scale-settings">
                    {scalePicker}
                    {scaleName}
                    {addScale}
                  </div>
                ) : (
                  <>
                    <div className="qt-toolbar">
                      {scalePicker}
                      {addScale}
                    </div>
                    <div className="editor-two-cols">
                      <label className="field">
                        <span className="field-label">Код шкали</span>
                        <input
                          className="input"
                          maxLength={80}
                          value={scale.id}
                          onChange={(e) => renameScale(e.target.value)}
                        />
                      </label>

                      {scaleName}
                    </div>
                  </>
                )}
                {manual && (
                  <>
                    <div className="editor-weights-heading">
                      <div>
                        <h3>Бали за відповіді</h3>
                        <p className="hint">
                          Заповніть поля за ключем методики. Якщо відповідь дає
                          нуль балів, введіть 0.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn ghost small"
                        disabled={questions.every((q) =>
                          Object.hasOwn(scale.weights, q.id),
                        )}
                        onClick={() =>
                          setWeights({
                            ...Object.fromEntries(
                              questions.map((q) => [q.id, null]),
                            ),
                            ...scale.weights,
                          })
                        }
                      >
                        Решта запитань поза шкалою
                      </button>
                    </div>
                    <div className="editor-weight-list">
                      {visibleQuestions.map(({ q, i }) => {
                        const excluded = scale.weights[q.id] === null;
                        return (
                          <article
                            className="editor-weight-question"
                            key={q.id}
                            data-editor-question={i}
                          >
                            <div className="editor-weight-heading">
                              <h4>
                                <span>{i + 1}.</span> {q.text || "Без тексту"}
                              </h4>
                              <label className="editor-exclude">
                                <input
                                  type="checkbox"
                                  checked={excluded}
                                  onChange={(e) =>
                                    setWeights({
                                      ...scale.weights,
                                      [q.id]: e.target.checked ? null : {},
                                    })
                                  }
                                />
                                Поза шкалою
                              </label>
                            </div>
                            {!excluded && (
                              <div className="editor-weight-answers">
                                {weightFields(q, i)}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
                {!manual && (
                  <div className="qt-table-wrap">
                    <table className="tbl editor-weights">
                      <thead>
                        <tr>
                          <th>Запитання</th>
                          <th>Вага кожного варіанта</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleQuestions.map(({ q, i }) => (
                          <tr key={q.id} data-editor-question={i}>
                            <td>
                              {i + 1}. {q.text || "Без тексту"}
                            </td>
                            <td>{weightFields(q, i)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {scales.length > 1 && (
                  <button
                    type="button"
                    className="text-btn danger"
                    onClick={removeScale}
                  >
                    Видалити шкалу
                  </button>
                )}
              </>
            )}
            {tab === "conclusions" && (
              <ConclusionRulesEditor
                rules={rules}
                scales={scales}
                onChange={setRules}
              />
            )}
            {tab === "preview" && (
              <>
                <h2>{form.title || "Назва опитувальника"}</h2>
                <p className="test-instruction-text">
                  {form.content.instructions || "Інструкція не заповнена"}
                </p>
                <p>
                  {questions.length} запитань · {scales.length} шкал · редакція{" "}
                  {form.version}
                </p>
                {manual ? (
                  stored && !dirty && issues.length === 0 ? (
                    <QuestionnaireSourceCheck
                      key={stored.checksum}
                      id={manualId}
                      checksum={stored.checksum}
                      questions={questions}
                      scales={scales}
                      conclusions={rules}
                      checked={!!stored.authoring?.checked}
                      busy={busy}
                      setChecking={setBusy}
                      onIssues={setIssues}
                      onChecked={(check) => {
                        const next = {
                          ...stored,
                          authoring: {
                            ...stored.authoring,
                            checked: check.matched,
                            reference: check.reference,
                          },
                        };
                        setStored(next);
                        onSaved(next);
                      }}
                    />
                  ) : (
                    <p className="qt-notice">
                      {stored && !dirty
                        ? "Доповніть поля зі списку, щоб звірити контрольний приклад."
                        : "Збережіть чернетку, щоб звірити контрольний приклад."}
                    </p>
                  )
                ) : (
                  <p className="qt-notice">
                    Перед активацією перевірте джерело, ключі, порядок запитань
                    та контрольний приклад.
                  </p>
                )}
                {manual && (
                  <details className="editor-question-preview">
                    <summary>Переглянути як респондент</summary>
                    <QuestionPageControls
                      total={matching.length}
                      page={visiblePage}
                      setPage={setQuestionPage}
                    />
                    {visibleQuestions.map(({ q, i }) => (
                      <section
                        className="test-card test-question-card"
                        key={q.id}
                      >
                        <p className="hint">
                          Запитання {i + 1} із {questions.length}
                        </p>
                        <h3 className="test-question-heading">
                          {q.text || "Текст не заповнено"}
                        </h3>
                        <fieldset className="test-answer-options">
                          <legend className="qt-sr-only">
                            Запитання {i + 1}
                          </legend>
                          <QuestionChoices
                            question={q}
                            prefix="preview"
                            selected={previewAnswers[q.id]}
                            onSelect={(value) =>
                              setPreviewAnswers((previous) => ({
                                ...previous,
                                [q.id]: value,
                              }))
                            }
                          />
                        </fieldset>
                      </section>
                    ))}
                  </details>
                )}
                {!manual &&
                  visibleQuestions.map(({ q, i }) => (
                    <section className="editor-preview" key={q.id}>
                      <h3>
                        {i + 1}. {q.text || "Текст не заповнено"}
                      </h3>
                      {q.options.map((o) => (
                        <div key={o.value}>
                          ○ {o.label || "Варіант не заповнено"}
                        </div>
                      ))}
                    </section>
                  ))}
              </>
            )}
            {!manual && footer}
          </fieldset>
        </form>
        {manual && footer}
      </aside>
      {confirmClose && (
        <ConfirmDialog
          title="Є незбережені зміни"
          message="Введені зміни буде втрачено після закриття редактора."
          confirmText="Закрити без збереження"
          cancelText="Продовжити редагування"
          danger
          onConfirm={onClose}
          onCancel={() => setConfirmClose(false)}
        />
      )}
      {replaceDraft && (
        <ConfirmDialog
          title="Оновити чернетку?"
          message="Завантажена редакція замінить зміни, які ще не збережені у цій вкладці."
          confirmText="Завантажити редакцію"
          onConfirm={loadCurrentDraft}
          onCancel={() => setReplaceDraft(false)}
        />
      )}
      {pendingTemplate && (
        <ConfirmDialog
          title="Замінити варіанти відповіді?"
          message="Бали видалених варіантів буде скинуто в усіх шкалах. Після заміни внесіть бали для нових варіантів."
          confirmText="Застосувати шаблон"
          onConfirm={() => {
            applyTemplate(pendingTemplate.index, pendingTemplate.options);
            setPendingTemplate(null);
          }}
          onCancel={() => setPendingTemplate(null)}
        />
      )}
    </>
  );
}
