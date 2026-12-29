import { editionLabel } from "../lib/test-labels.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { questionnaires, workflow } from "../api/index.js";
import { hasAnswer } from "./questionnaire-answer.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { Stimulus, WrittenAnswer } from "./QuestionInput.jsx";

const pageSize = 12;

function EditionQuestions({ version, value, onChange }) {
  const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState(null);
  const [retry, setRetry] = useState(0);
  const range = useRef(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    let active = true;
    workflow.preview(version.id, { page, page_size: pageSize }).then(
      (data) => {
        if (active) setSheet({ page, items: data.items });
      },
      (err) => {
        if (active) setSheet({ page, error: err.message });
      },
    );
    return () => {
      active = false;
    };
  }, [version.id, page, retry]);

  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    range.current.focus({ preventScroll: true });
  }, [page, retry]);
  useLayoutEffect(() => {
    if (sheet?.page === page && document.activeElement === range.current)
      range.current.scrollIntoView?.({ block: "start" });
  }, [page, sheet]);

  function turn(next) {
    moveFocus.current = true;
    setSheet(null);
    setPage(next);
  }
  function answer(q, input) {
    const answers = { ...value.answers };
    const unfinished = { ...value.unfinished };
    delete answers[q.id];
    delete unfinished[q.id];
    if (hasAnswer(q, input)) answers[q.id] = input;
    else if (input) unfinished[q.id] = input;
    onChange({ ...value, answers, unfinished });
  }
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, version.total);
  const current = sheet?.page === page ? sheet : null;
  return (
    <>
      {Object.keys(version.norm_groups || {}).length > 0 && (
        <label className="field">
          Таблиця норм
          <select
            className="select"
            value={value.norm_group || ""}
            onChange={(e) => onChange({ ...value, norm_group: e.target.value })}
          >
            <option value="">Оберіть таблицю</option>
            {Object.entries(version.norm_groups).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {version.code === "raven" && <small className="hint">
            Оберіть норму за віком на дату обстеження. Якщо дата народження невідома, доступні сирі бали.
          </small>}
        </label>
      )}
      <p>
        Перенесено {Object.keys(value.answers).length} із {version.total}
      </p>
      <h3 className="paper-question-range" ref={range} tabIndex={-1}>
        Запитання {first}
        {first < last ? "–" + last : ""} із {version.total}
      </h3>
      {!current && <p role="status">Завантаження запитань…</p>}
      {current?.error && (
        <>
          <p role="alert">{current.error}</p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              moveFocus.current = true;
              setSheet(null);
              setRetry((n) => n + 1);
            }}
          >
            Повторити завантаження запитань
          </button>
        </>
      )}
      {current?.items?.map((q, i) => (
        <div
          className="field"
          key={q.id}
          role="group"
          aria-labelledby={"paper-question-" + q.id}
        >
          <span className="field-label" id={"paper-question-" + q.id}>
            {q.block && q.block + " · "}
            {first + i}. {q.text}
          </span>
          <Stimulus question={q} />
          {q.kind ? (
            <WrittenAnswer
              question={q}
              value={value.answers[q.id] ?? value.unfinished?.[q.id]}
              onChange={(input) => answer(q, input)}
            />
          ) : (
            <select
              aria-label={q.text}
              className="select"
              value={value.answers[q.id] ?? ""}
              onChange={(e) => answer(q, e.target.value)}
            >
              <option value="">Оберіть відповідь</option>
              {q.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
      {version.total > pageSize && (
        <div className="ef-footer-actions">
          <button
            type="button"
            className="btn ghost small"
            disabled={page === 1}
            onClick={() => turn(page - 1)}
          >
            Попередні
          </button>
          <button
            type="button"
            className="btn ghost small"
            disabled={page * pageSize >= version.total}
            onClick={() => turn(page + 1)}
          >
            Наступні
          </button>
        </div>
      )}
    </>
  );
}

export default function PaperAnswers({ methodicId, value, onChange }) {
  const [versions, setVersions] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pendingEdition, setPendingEdition] = useState(null);
  const editionSelect = useRef(null);
  const retried = useRef(false);
  useEffect(() => {
    if (!methodicId) return;
    let active = true;
    questionnaires.catalog().then(
      (rows) => {
        if (active)
          setVersions(
            rows.filter(
              (v) => v.methodic_id === methodicId && v.status === "published" && !v.publication_hold,
            ),
          );
      },
      (err) => {
        if (active) setError(err.message);
      },
    );
    return () => {
      active = false;
    };
  }, [methodicId, retry]);

  useEffect(() => {
    if (retried.current && versions) {
      retried.current = false;
      editionSelect.current?.focus();
    }
  }, [versions]);

  function select(id) {
    onChange({ version_id: id, answers: {}, norm_group: "" });
    setPendingEdition(null);
  }
  if (!methodicId) return null;
  const version = versions?.find((v) => v.id === value.version_id);
  return (
    <section className="ef-block">
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              retried.current = true;
              setError("");
              setRetry((n) => n + 1);
            }}
          >
            Повторити завантаження редакцій
          </button>
        </>
      ) : versions?.length === 0 ? (
        <p tabIndex={-1} ref={editionSelect}>
          Для цієї методики немає опублікованого бланка. Готові показники можна
          внести через поле «Джерело результату».
        </p>
      ) : (
        <label className="field">
          <span className="field-label">Редакція паперового бланка</span>
          <select
            className="select"
            ref={editionSelect}
            disabled={!versions}
            value={value.version_id || ""}
            onChange={(e) => {
              if (
                Object.keys(value.answers).length ||
                Object.keys(value.unfinished || {}).length
              )
                setPendingEdition(e.target.value);
              else select(e.target.value);
            }}
          >
            <option value="">
              {versions ? "Оберіть редакцію" : "Завантаження редакцій…"}
            </option>
            {versions?.map((v) => (
              <option key={v.id} value={v.id}>
                {editionLabel(v.version)} · {v.total} запитань
              </option>
            ))}
          </select>
        </label>
      )}
      {version && (
        <EditionQuestions
          key={version.id}
          version={version}
          value={value}
          onChange={onChange}
        />
      )}
      {pendingEdition !== null && (
        <ConfirmDialog
          title="Змінити редакцію бланка?"
          message="Після зміни редакції введені відповіді буде очищено."
          confirmText="Змінити й очистити відповіді"
          onCancel={() => setPendingEdition(null)}
          onConfirm={() => select(pendingEdition)}
        />
      )}
    </section>
  );
}
