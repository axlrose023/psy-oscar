import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { users, testing, questionnaires } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import { personLabel, fmtDate } from "../lib/people.js";
import {
  reportSourceLabel,
  reportWarnings,
} from "../lib/report-presentation.js";
import {
  loadRespondentResults,
  reportRecords,
} from "../lib/respondent-report.js";
import useListView from "../hooks/useListView.js";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";

const number = (value) =>
  value === null || value === undefined
    ? "—"
    : typeof value === "number"
      ? new Intl.NumberFormat("uk-UA", { maximumSignificantDigits: 10 }).format(
          value,
        )
      : String(value);
const dateTime = (value) =>
  value
    ? new Date(value).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
    : "—";
const validity = {
  indeterminate: "Потрібна методична перевірка",
  invalid: "Є ознаки недостовірності",
  valid: "Оцінено за правилами методики",
  not_evaluated: "Достовірність не оцінено автоматично",
};

export function ReportRecord({ record, detail, onOpenResult, returnTo }) {
  const automatic = !!record.attempt_id;
  const mbdo = detail?.report?.kind === "mbdo";
  const warnings = detail ? reportWarnings(detail) : [];
  const exceeded =
    detail?.report?.validity_checks?.filter((c) => c.status === "exceeded") ||
    [];
  return (
    <article className="respondent-report-record">
      <header>
        <div>
          <h2>{record.methodic?.name || detail?.title || "Методика"}</h2>
          <p>
            {fmtDate(record.test_date)} ·{" "}
            {ACTIVITY_TYPES.find((a) => a.value === record.activity_type)
              ?.label || record.activity_type}{" "}
            · {personLabel(record.psychologist)}
          </p>
        </div>
        {automatic ? (
          <Link
            className="text-btn qt-no-print"
            to={`/questionnaires/${record.attempt_id}`}
            state={{ returnTo }}
          >
            Відкрити результат <Icon name="chevron" size={14} />
          </Link>
        ) : (
          <button
            className="text-btn qt-no-print"
            onClick={() => onOpenResult?.(record.id)}
          >
            Відкрити результат <Icon name="chevron" size={14} />
          </button>
        )}
      </header>
      {automatic ? (
        <>
          <p className="report-record-meta">
            {detail.norm_group_label || "Без нормативного перетворення"} ·
            Редакція {detail.version} · Відповідей {detail.answered} /{" "}
            {detail.total}
          </p>
          <p className="report-validity">
            {validity[detail.calculation?.validity] ||
              "Достовірність не оцінено автоматично"}
          </p>
          {exceeded.length > 0 && (
            <p className="report-validity-alert">
              За правилами джерела перевищено пороги достовірності:{" "}
              {exceeded.map((s) => s.id).join(", ")}. Деталі — в результаті
              методики.
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="report-limitations">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="report-scale-details">
            <div className="qt-table-wrap">
              <table className="tbl">
                <caption className="sr-only">
                  Шкали: {record.methodic?.name}
                </caption>
                <thead>
                  <tr>
                    <th>Шкала</th>
                    <th>Сирий бал</th>
                    {mbdo && (
                      <>
                        <th>Поправка K</th>
                        <th>Скориг. бал</th>
                        <th>T-бал</th>
                      </>
                    )}
                    <th>Пояснення</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.report.scales.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{s.label}</th>
                      <td>
                        {number(s.raw)}
                        {s.alternatives && (
                          <small className="sub">
                            ММ: {number(s.alternatives["5_variant_1"])}; Mf:{" "}
                            {number(s.alternatives["5_variant_2"])}
                          </small>
                        )}
                      </td>
                      {mbdo && (
                        <>
                          <td>
                            {s.correction_rule
                              ? number(s.correction)
                              : "Не вводиться"}
                          </td>
                          <td>{number(s.corrected)}</td>
                          <td>{number(s.t)}</td>
                        </>
                      )}
                      <td>
                        {[s.issue, s.correction_rule]
                          .filter(Boolean)
                          .join(". ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {detail.calculation?.conclusions?.length > 0 && (
            <div className="report-automatic-conclusions">
              <h3>За правилами методики</h3>
              {detail.calculation.conclusions.map((c) => (
                <p key={c.id}>
                  <strong>{c.title}.</strong> {c.text}
                </p>
              ))}
            </div>
          )}
          {detail.observations && (
            <p className="preserve-lines">
              <strong>Спостереження:</strong> {detail.observations}
            </p>
          )}
          <div className="report-clinician-conclusion">
            <h3>Висновок психолога</h3>
            <p className="preserve-lines">
              {detail.conclusion || "Висновок ще не внесено"}
            </p>
            {detail.reviewed_at && (
              <small>
                Збережено {dateTime(detail.reviewed_at)} ·{" "}
                {detail.reviewed_by_name}
              </small>
            )}
          </div>
          {detail.source && (
            <p className="report-record-source">
              Джерело: {reportSourceLabel(detail.source)}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="report-record-meta">
            Ручне внесення ·{" "}
            {record.is_valid === false
              ? "Позначено як недостовірний"
              : "Без позначки недостовірності"}
          </p>
          <div className="report-scale-details">
            <div className="qt-table-wrap">
              <table className="tbl">
                <caption className="sr-only">
                  Шкали: {record.methodic?.name}
                </caption>
                <thead>
                  <tr>
                    <th>Шкала / показник</th>
                    <th>Збережене значення</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(record.scale_results || {}).map(
                    ([key, value]) => (
                      <tr key={key}>
                        <th scope="row">{key}</th>
                        <td>{number(value)}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
              {!Object.keys(record.scale_results || {}).length && (
                <p className="hint">Показники не внесені.</p>
              )}
            </div>
          </div>
          {record.notes && (
            <p className="preserve-lines">
              <strong>Примітки психолога:</strong> {record.notes}
            </p>
          )}
        </>
      )}
    </article>
  );
}
export default function RespondentReportPage({ onOpenResult }) {
  const { id } = useParams();
  const location = useLocation();
  const [view, setView] = useListView("report", {
    from: "",
    to: "",
    activity: "",
  });
  const [records, setRecords] = useState(null),
    [person, setPerson] = useState(null),
    [details, setDetails] = useState(null),
    [error, setError] = useState(""),
    [detailError, setDetailError] = useState(""),
    [retry, setRetry] = useState(0),
    [showScales, setShowScales] = useState(false),
    [progress, setProgress] = useState(0),
    [generatedAt, setGeneratedAt] = useState(null),
    [printError, setPrintError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([
      users.get(id),
      loadRespondentResults(testing.listResults, id, () => active),
    ])
      .then(([p, results]) => {
        if (active) {
          setPerson(p);
          setRecords(results);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, retry]);
  const selected = reportRecords(records || [], view);
  const selectionKey = JSON.stringify(selected.map((r) => r.id));
  const invalidPeriod = !!view.from && !!view.to && view.from > view.to;
  useEffect(() => {
    let active = true;
    async function load() {
      const chosen = new Set(JSON.parse(selectionKey));
      const automatic = (records || []).filter(
        (r) => chosen.has(r.id) && r.attempt_id,
      );
      const result = {};
      try {
        for (let i = 0; i < automatic.length; i += 4) {
          if (!active) return;
          const batch = await Promise.all(
            automatic.slice(i, i + 4).map(async (r) => {
              const d = await questionnaires.detail(r.attempt_id);
              if (
                d.respondent_id !== id ||
                d.status !== "scored" ||
                !d.report?.scales
              )
                throw new Error(
                  "Один із результатів недоступний. Оновіть звіт.",
                );
              return [r.attempt_id, d];
            }),
          );
          for (const [key, d] of batch) result[key] = d;
          if (active) setProgress(Math.min(i + 4, automatic.length));
        }
        if (active) {
          setDetails({ key: selectionKey, items: result });
          setDetailError("");
          setGeneratedAt(new Date().toISOString());
        }
      } catch (e) {
        if (active) setDetailError(e.message);
      }
    }
    if (records && !error && !invalidPeriod) load();
    return () => {
      active = false;
    };
  }, [records, selectionKey, retry, id, error, invalidPeriod]);
  const ready =
    records &&
    details?.key === selectionKey &&
    !error &&
    !detailError &&
    !invalidPeriod;
  function refresh() {
    setRecords(null);
    setDetails(null);
    setError("");
    setDetailError("");
    setProgress(0);
    setRetry((n) => n + 1);
  }
  function print() {
    setPrintError("");
    try {
      window.print();
    } catch {
      setPrintError("Не вдалося відкрити друк. Спробуйте ще раз.");
    }
  }
  return (
    <div
      className={`page respondent-report ${showScales ? "with-scales" : ""}`}
    >
      <div className="respondent-report-toolbar qt-no-print">
        <Link className="btn ghost" to={`/respondents/${id}`}>
          <Icon name="arrow" size={15} />
          До досьє
        </Link>
        <Link className="btn ghost" to={`/respondents/${id}/report/summary`}>
          Зведений звіт респондента
        </Link>
        <button
          className="btn primary"
          disabled={!ready || !selected.length}
          onClick={print}
        >
          <Icon name="print" size={16} />
          Друк / PDF
        </button>
      </div>
      <header className="respondent-report-heading">
        <h1>Звіт за тестуванням</h1>
        <h2>{person ? personLabel(person) : "Завантаження…"}</h2>
        {generatedAt && (
          <p className="report-print-meta">
            Сформовано {dateTime(generatedAt)}. Результати в межах доступу
            психолога.
          </p>
        )}
        <p>
          {view.from ? fmtDate(view.from) : "Від першого запису"} —{" "}
          {view.to ? fmtDate(view.to) : "до останнього запису"}
          {view.activity
            ? ` · ${ACTIVITY_TYPES.find((a) => a.value === view.activity)?.label || view.activity}`
            : " · усі напрями"}
        </p>
      </header>
      <div className="filterbar respondent-report-filters qt-no-print">
        <label className="field">
          <span className="field-label">Від</span>
          <DateField value={view.from} onChange={(from) => setView({ from })} />
        </label>
        <label className="field">
          <span className="field-label">До</span>
          <DateField value={view.to} onChange={(to) => setView({ to })} />
        </label>
        <label className="field">
          <span className="field-label">Напрям роботи</span>
          <select
            className="select"
            value={view.activity}
            onChange={(e) => setView({ activity: e.target.value })}
          >
            <option value="">Усі напрями</option>
            {ACTIVITY_TYPES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="report-show-scales">
          <input
            type="checkbox"
            checked={showScales}
            onChange={(e) => setShowScales(e.target.checked)}
          />
          Показати шкали
        </label>
        <button className="btn ghost small" onClick={refresh}>
          Оновити
        </button>
      </div>
      {invalidPeriod && (
        <p role="alert" className="ef-error">
          Початок періоду має передувати завершенню.
        </p>
      )}
      {(error || detailError) && (
        <p role="alert" className="ef-error">
          {error || detailError}{" "}
          <button className="text-btn" onClick={refresh}>
            Повторити
          </button>
        </p>
      )}
      {printError && (
        <p role="alert" className="ef-error">
          {printError}
        </p>
      )}
      {!ready && !error && !detailError && !invalidPeriod && (
        <p role="status">
          Готуємо результати…{" "}
          {progress > 0 && `Перевірено ${progress} електронних проходжень.`}
        </p>
      )}
      {ready && (
        <>
          <p className="report-scope-note">
            {selected.length} результатів ·{" "}
            {new Set(selected.map((r) => r.methodic?.id)).size} методик.
            Наведено окремі збережені результати за обраний період. Загальний
            висновок ППВ оформлюється психологом у довідці.
          </p>
          {!selected.length && (
            <p role="status" className="workspace-empty">
              За обраний період результатів немає.
            </p>
          )}
          {selected.map((r) => (
            <ReportRecord
              key={r.id}
              record={r}
              detail={details.items[r.attempt_id]}
              onOpenResult={onOpenResult}
              returnTo={location.pathname + location.search}
            />
          ))}
          <footer className="respondent-report-footer qt-no-print">
            Сформовано {dateTime(generatedAt)}. Показано результати, доступні
            вашому обліковому запису. Під час друку включаються всі збережені
            шкали та зауваження.
          </footer>
        </>
      )}
    </div>
  );
}
