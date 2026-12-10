import { useEffect, useState } from "react";
import { questionnaires, workflow } from "../api/index.js";

import { Stimulus, WrittenAnswer } from "./QuestionInput.jsx";

export default function PaperAnswers({ methodicId, value, onChange }) {
  const [versions, setVersions] = useState([]);
  const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState("");
  const pageSize = 12;
  useEffect(() => {
    let active = true;
    questionnaires
      .catalog()
      .then((rows) => {
        if (active)
          setVersions(
            rows.filter(
              (v) => v.methodic_id === methodicId && v.status === "published",
            ),
          );
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [methodicId]);
  useEffect(() => {
    if (!value.version_id) return;
    let active = true;
    workflow
      .preview(value.version_id, { page, page_size: pageSize })
      .then((data) => {
        if (active) setSheet({ ...data, page });
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [value.version_id, page]);
  const version = versions.find((v) => v.id === value.version_id);
  const visible = sheet && sheet.id === value.version_id && sheet.page === page;
  return (
    <section className="ef-block">
      <label className="field">
        <span className="field-label">Редакція паперового бланка</span>
        <select
          className="select"
          value={value.version_id || ""}
          onChange={(e) => {
            setPage(1);
            setSheet(null);
            setError("");
            onChange({
              version_id: e.target.value,
              answers: {},
              norm_group: "",
            });
          }}
        >
          <option value="">Оберіть редакцію</option>
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.version} · {v.total} запитань
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {version && Object.keys(version.norm_groups || {}).length > 0 && (
        <label className="field">
          Таблиця норм
          <select
            className="select"
            value={value.norm_group}
            onChange={(e) => onChange({ ...value, norm_group: e.target.value })}
          >
            <option value="">Оберіть таблицю</option>
            {Object.entries(version.norm_groups).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {version && (
        <p>
          Перенесено {Object.keys(value.answers).length} із {version.total}
        </p>
      )}
      {visible &&
        sheet.items.map((q, i) => (
          <div className="field" key={q.id}>
            <span className="field-label">
              {q.block && q.block + " · "}
              {(page - 1) * pageSize + i + 1}. {q.text}
            </span>
            <Stimulus question={q} />
            {q.kind ? (
              <WrittenAnswer
                question={q}
                value={value.answers[q.id]}
                onChange={(v) =>
                  onChange({
                    ...value,
                    answers: { ...value.answers, [q.id]: v },
                  })
                }
              />
            ) : (
              <select
                aria-label={q.text}
                className="select"
                value={value.answers[q.id] ?? ""}
                onChange={(e) => {
                  const answers = { ...value.answers };
                  if (e.target.value === "") delete answers[q.id];
                  else answers[q.id] = e.target.value;
                  onChange({ ...value, answers });
                }}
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
      {version && version.total > pageSize && (
        <div className="ef-footer-actions">
          <button
            type="button"
            className="btn ghost small"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Попередні
          </button>
          <button
            type="button"
            className="btn ghost small"
            disabled={page * pageSize >= version.total}
            onClick={() => setPage((p) => p + 1)}
          >
            Наступні
          </button>
        </div>
      )}
    </section>
  );
}
