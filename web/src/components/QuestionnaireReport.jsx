import { ACTIVITY_TYPES } from "../data.js";
import Icon from "./Icon.jsx";
import { reportWarnings } from "../lib/report-presentation.js";
import { fmtDate } from "../lib/people.js";
import { reviewLabels, specialistStatus, validityLabels } from "../lib/test-labels.js";

const date = (s) =>
  s ? new Date(s).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" }) : "—";
const checkStatuses = {
  exceeded: "Поріг перевищено",
  not_exceeded: "Поріг не перевищено",
  unavailable: "T-бал недоступний",
  unspecified: "Числовий поріг не задано",
};

function TProfile({ report }) {
  const scales = report.graph_scale_ids.map(
    (id) => report.scales.find((s) => s.id === id) || { id, t: null },
  );
  const maxT =
    Math.ceil(Math.max(120, ...scales.map((s) => s.t ?? 0)) / 20) * 20;
  const x = (i) => 58 + i * 60;
  const y = (t) => 215 - (t / maxT) * 175;
  const ticks = Array.from({ length: maxT / 20 + 1 }, (_, i) => i * 20);
  return (
    <section className="qt-panel qr-profile">
      <div className="qr-section-title">
        <span>02</span>
        <h2>Профіль T-балів</h2>
      </div>
      <p className="hint">
        Спочатку оцініть достовірність. Підвищення за базовими шкалами
        потребують інтерпретації психологом.
      </p>
      <div className="qr-chart-scroll">
        <svg
          className="qr-chart"
          viewBox="0 0 760 272"
          role="img"
          aria-label="T-профіль L, F, K та шкал 1–9. Пропущені T-бали не з’єднано. Точні значення наведено в таблиці нижче."
        >
          <rect x="32" y="30" width="176" height="190" rx="8" fill="#f0f3f6" />
          <text x="116" y="18" textAnchor="middle" className="qr-chart-caption">
            ДОСТОВІРНІСТЬ
          </text>
          <text x="476" y="18" textAnchor="middle" className="qr-chart-caption">
            БАЗОВІ ШКАЛИ
          </text>
          {ticks.map((t) => (
            <g key={t}>
              <text x="24" y={y(t) + 4} textAnchor="end">
                {t}
              </text>
              <line x1="34" y1={y(t)} x2="736" y2={y(t)} stroke="#e1e5eb" />
            </g>
          ))}
          <line
            x1="210"
            x2="736"
            y1={y(70)}
            y2={y(70)}
            stroke="#ba7e24"
            strokeDasharray="5 5"
          />
          <text x="736" y={y(70) - 6} textAnchor="end" fill="#97631a">
            70 T
          </text>
          {scales.map((s, i) => (
            <g key={s.id}>
              <text x={x(i)} y="239" textAnchor="middle">
                {s.id}
              </text>
              {s.t == null ? (
                <text x={x(i)} y="260" textAnchor="middle" fill="#8994a3">
                  —
                </text>
              ) : (
                <>
                  {i > 0 && scales[i - 1].t != null && (
                    <line
                      x1={x(i - 1)}
                      y1={y(scales[i - 1].t)}
                      x2={x(i)}
                      y2={y(s.t)}
                      stroke="#35698b"
                      strokeWidth="2"
                    />
                  )}
                  <circle cx={x(i)} cy={y(s.t)} r="4.5" fill="#35698b">
                    <title>
                      {s.label}: {s.t} T
                    </title>
                  </circle>
                  <text
                    x={x(i)}
                    y={y(s.t) - 10}
                    textAnchor="middle"
                    fill="#284d68"
                  >
                    {s.t}
                  </text>
                </>
              )}
            </g>
          ))}
        </svg>
      </div>
      <p className="hint qr-chart-note">
        Пунктир — орієнтир 70 T для базових шкал. Правила L і F наведено окремо
        вище. Пропуски означають відсутність T-бала, а не нуль. Шкалу 0 (Si)
        подано в таблиці: у тексті джерела вона не включена до переліку шкал
        графіка.
      </p>
      <div className="qr-peaks">
        <strong>Базові шкали вище 70 T</strong>
        {report.peaks.length ? (
          <div className="qr-chips">
            {report.peaks.map((s) => (
              <span key={s.id}>
                {s.label} <b>{s.t} T</b>
              </span>
            ))}
          </div>
        ) : (
          <p>Серед доступних T-балів перевищень немає.</p>
        )}
        <small>
          Це числові орієнтири для аналізу. Вони не є автоматичним діагнозом чи
          висновком про придатність.{" "}
          {report.missing_t.length > 0 &&
            "Профіль неповний: для частини шкал T-бали недоступні."}
        </small>
      </div>
    </section>
  );
}

export default function QuestionnaireReport({
  data,
  showTechnical = false,
  view,
}) {
  const report = data.report;
  if (!report) return null;
  const mbdo = report.kind === "mbdo";
  const warnings = reportWarnings(data);
  const exceeded =
    report.validity_checks?.filter((s) => s.status === "exceeded") || [];
  return (
    <div className={`qr-report${view ? ` qr-view-${view}` : ""}`}>
      <dl className="qr-meta">
        <div>
          <dt>Респондент</dt>
          <dd>{data.respondent_name}</dd>
        </div>
        <div>
          <dt>Дата обстеження</dt>
          <dd>{fmtDate(data.test_date)}</dd>
        </div>
        {data.version && <div>
          <dt>Код редакції</dt>
          <dd>{data.version}</dd>
        </div>}
        <div>
          <dt>Висновок психолога</dt>
          <dd>{reviewLabels[specialistStatus(data)]}</dd>
        </div>
        <div>
          <dt>Таблиця норм</dt>
          <dd>{data.norm_group_label || "Не застосовується"}</dd>
        </div>
        <div>
          <dt>
            {data.source_mode === "paper" ? "Джерело відповідей" : "Початок"}
          </dt>
          <dd>
            {data.source_mode === "paper"
              ? "Паперовий бланк"
              : date(data.started_at)}
          </dd>
        </div>
        <div>
          <dt>{data.source_mode === "paper" ? "Внесено" : "Завершення"}</dt>
          <dd>{date(data.submitted_at)}</dd>
        </div>
        <div>
          <dt>Відповіді</dt>
          <dd>
            {data.answered} із {data.total}
          </dd>
        </div>
        <div>
          <dt>Призначив психолог</dt>
          <dd>{data.assigned_by_name}</dd>
        </div>
        <div>
          <dt>Напрям</dt>
          <dd>
            {ACTIVITY_TYPES.find((a) => a.value === data.activity_type)
              ?.label || data.activity_type}
          </dd>
        </div>
      </dl>
      <section className="qt-panel qr-validity">
        <div className="qr-section-title">
          <span>01</span>
          <h2>{mbdo ? "Перевірка достовірності" : "Умови інтерпретації"}</h2>
        </div>
        {exceeded.length > 0 && (
          <div className="qr-alert" role="status">
            <strong>
              За правилом джерела результат вважається недостовірним:{" "}
              {exceeded.map((s) => s.id).join(", ")}.
            </strong>
            <p>
              Перед інтерпретацією базових шкал психолог має оцінити ці
              показники та обставини проходження.
            </p>
          </div>
        )}
        {mbdo && (
          <div className="qr-checks">
            {report.validity_checks.map((s) => (
              <article key={s.id} className={`qr-check qr-check-${s.status}`}>
                <h3>{s.label}</h3>
                <div className="qr-check-value">
                  {s.t ?? "—"}{" "}
                  <small>{s.t == null ? "T-бал відсутній" : "T"}</small>
                </div>
                <strong>{checkStatuses[s.status]}</strong>
                <p>
                  {s.threshold == null
                    ? "Джерело описує «дуже високий» K без числової межі. Автоматична оцінка не виконується."
                    : `Правило джерела: строго більше ${s.threshold} T — ознака недостовірності.`}
                </p>
              </article>
            ))}
          </div>
        )}
        <div className="qr-limitations">
          <strong>
            {validityLabels[data.calculation.validity] || validityLabels.not_evaluated}
          </strong>
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          {mbdo && (
            <p>
              Відсутність перевищення L/F сама по собі не підтверджує
              достовірність усього профілю.{" "}
              {report.missing_t.length > 0 &&
                `Недоступні T-бали шкал: ${report.missing_t.join(", ")}. Причини наведено нижче.`}
            </p>
          )}
          {!mbdo && (
            <p>
              Шкали розраховано за ключем обраної редакції. Професійний висновок
              вносить психолог.
            </p>
          )}
        </div>
      </section>
      {mbdo && <TProfile report={report} />}
      {report.profile_max && (
        <section className="qt-panel qr-raw-profile">
          <h2>Профіль шкал</h2>
          {report.scales.map((s) => (
            <div key={s.id}>
              <span>{s.label}</span>
              <meter
                min={0}
                max={report.profile_max}
                value={s.raw}
                aria-label={s.label}
              />
              <strong>
                {s.raw} / {report.profile_max}
              </strong>
            </div>
          ))}
        </section>
      )}
      <section
        id="result-scales"
        tabIndex={-1}
        className="qt-panel qr-scores result-section-anchor"
        aria-labelledby="result-scales-title"
      >
        <div className="qr-section-title">
          <span>{mbdo ? "03" : "02"}</span>
          <h2 id="result-scales-title">Результати за шкалами</h2>
        </div>
        {mbdo && (
          <p className="hint">
            Сирі збіги → поправка за K → скоригований бал → T-бал за обраною
            таблицею норм. Дробові поправки взято з таблиці джерела; пропуски не
            замінено іншими значеннями.
          </p>
        )}
        <div className="qt-table-wrap">
          <table className="tbl qr-score-table">
            <caption className="qt-sr-only">
              Бали за шкалами та обмеження розрахунку
            </caption>
            <thead>
              <tr>
                <th scope="col">Шкала</th>
                <th scope="col">
                  {report.derived?.length ? "Значення" : "Сирий бал"}
                </th>
                {mbdo && (
                  <>
                    <th scope="col">Поправка K</th>
                    <th scope="col">Скоригований</th>
                    <th scope="col">T-бал</th>
                  </>
                )}
                <th scope="col">Пояснення</th>
              </tr>
            </thead>
            <tbody>
              {report.scales.map((s) => (
                <tr key={s.id} className={s.issue ? "qr-row-incomplete" : ""}>
                  <th scope="row">{s.label}</th>
                  <td>
                    {s.raw ?? "—"}
                    {s.alternatives && (
                      <small>
                        ММ: {s.alternatives["5_variant_1"] ?? "—"}
                        <br />
                        Mf: {s.alternatives["5_variant_2"] ?? "—"}
                      </small>
                    )}
                  </td>
                  {mbdo && (
                    <>
                      <td>
                        {s.correction_rule
                          ? s.correction == null
                            ? "—"
                            : `+${s.correction}`
                          : "Не вводиться"}
                      </td>
                      <td>{s.corrected ?? "—"}</td>
                      <td className="qr-t-value">{s.t ?? "—"}</td>
                    </>
                  )}
                  <td>
                    {s.issue && <p>{s.issue}.</p>}
                    {s.correction_rule && <small>{s.correction_rule}.</small>}
                    {s.id === "5" && mbdo && (
                      <small>
                        Два варіанти ключа джерела. Відповідність ММ/Mf таблицям
                        норм не підтверджена; варіант не обрано автоматично.
                      </small>
                    )}
                    {!s.issue && !s.correction_rule && "—"}
                  </td>
                </tr>
              ))}
              {report.derived?.map((s) => (
                <tr key={`derived-${s.id}`}>
                  <th scope="row">
                    {s.label} ({s.unit})
                  </th>
                  <td>
                    {s.value == null ? "—" : s.value.toLocaleString("uk-UA")}
                  </td>
                  <td>{s.issue || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {showTechnical && (
        <details className="qr-source qt-no-print">
          <summary className="disclosure-control">
            <span>Технічні відомості</span>
            <Icon name="chevron" size={16} className="disclosure-chevron" />
          </summary>
          <p>
            <strong>{data.version}</strong>
          </p>
          <p>{data.source}</p>
          {data.warnings?.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <small>
            Контрольна сума редакції: <code>{data.checksum}</code>
          </small>
          {data.calculation.checksum && (
            <p>
              <small>
                Контрольна сума розрахунку:{" "}
                <code>{data.calculation.checksum}</code>
              </small>
            </p>
          )}
        </details>
      )}
    </div>
  );
}
