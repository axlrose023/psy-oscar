import { useGuidance, useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "./DateField.jsx";
import { useState, useEffect } from "react";
import { useLocation, useParams, Link } from "react-router-dom";
import { assignments, care } from "../api/index.js";
import { fmtDate } from "../lib/people.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";

const releaseFields = {
  observation: "Спостереження",
  goals: "Цілі на дату прийому",
  intervention: "Інтервенції",
  conclusion: "Висновок",
  homework: "Домашнє завдання",
};

function kyivDate(offset = 0) {
  const iso = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Kyiv",
  }).format(new Date());
  const day = new Date(iso + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

export function ResponsibilityPage() {
  const { kind, id } = useParams();
  const location = useLocation();
  const origin = kind === "plans" ? safeReturn(location.state?.returnTo, null) : null;
  const [record, setRecord] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    assignments
      .mandateContext(kind, id)
      .then((r) => {
        if (active) setRecord(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [kind, id]);
  async function reload() {
    try {
      setRecord(await assignments.mandateContext(kind, id));
    } catch (e) {
      if (kind !== "plans" || (e.status !== 403 && e.status !== 404)) throw e;
      setRecord(null);
      setError(e.message);
    }
  }
  return (
    <section className="page care-page care-stack">
      <Link className="text-btn" to={origin || "/psychologists"} state={location.state?.returnState}>
        {origin ? "Повернутися" : "До психологів"}
      </Link>
      <GuideTrigger topic="transfer" capabilities={{ transferWrite: !!(record?.transfer_options?.length || record?.handover_options?.length) }} />
      <h1>
        {kind === "plans"
          ? "Відповідальний за план допомоги"
          : "Відповідальний за адаптацію"}
      </h1>
      {error ? (
        <p role="alert">{error}</p>
      ) : record?.id === id ? (
        <>
          <p>
            {record.person} · {record.responsible}
          </p>
          <SubjectTransfer
            kind={kind}
            subject={record}
            onChange={reload}
            showUnavailable={kind === "plans"}
          />
        </>
      ) : (
        <p role="status">Завантаження…</p>
      )}
    </section>
  );
}

export default function SubjectTransfer({ kind, subject, onChange, showUnavailable = false }) {
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  const [recipient, setRecipient] = useState(""),
    [selected, select] = useState({}),
    [start, setStart] = useState(() => kyivDate(1)),
    [end, setEnd] = useState(""),
    [basis, setBasis] = useState("");
  const [busy, working] = useState(false),
    [error, fail] = useState(null),
    [notice, inform] = useState(""),
    [requestId, newRequest] = useState(() => crypto.randomUUID());
  const options = subject.transfer_options || [],
    prepare = subject.handover_options || [];
  const [mode, switchMode] = useState(options.length ? "transfer" : "prepare");
  const isPlan = kind === "plans";
  const mandate = subject.mandate;
  if (!options.length && !prepare.length && !(isPlan && mandate)) return showUnavailable
    ? <p className="hint">Для цього плану немає доступних дій передачі. Уточніть повноваження та доступних отримувачів у керівника.</p>
    : null;
  const preparing = prepare.length > 0 && (mode === "prepare" || !options.length);
  const candidates = preparing ? prepare : options;
  const handoverStatus = options.find((option) => option.id === recipient)?.handover_status;
  const prepareLabel = isPlan ? "Підготувати відомості" : "Підготувати матеріали";
  const transferLabel = isPlan ? "Оформити передачу" : "Підтвердити передачу";
  async function run(action, message, transfer = false) {
    const confirm = guidanceAction("transfer.confirm");
    working(true);
    fail(null);
    inform("");
    try {
      await action();
      if (transfer) confirm({ transfer: subject.id });
      newRequest(crypto.randomUUID());
      select({});
      setRecipient("");
      inform(message);
      await onChange();
    } catch (e) {
      fail(e);
    } finally {
      working(false);
    }
  }
  async function refreshAfterConflict() {
    working(true);
    try {
      await onChange();
      newRequest(crypto.randomUUID());
      fail(null);
    } catch (e) {
      fail(e);
    } finally {
      working(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    if (preparing) {
      const contacts = (subject.schedule || [])
        .filter((r) => Object.hasOwn(selected, r.event_id))
        .map((r) => ({
          event_id: r.event_id,
          revision: r.revision,
          fields: selected[r.event_id],
        }));
      return run(
        () =>
          care.handover(subject.id, {
            request_id: requestId,
            revision: subject.revision,
            recipient_id: recipient,
            contacts,
          }),
        "Відомості підготовлено для обраного психолога.",
      );
    }
    return run(
      () =>
        assignments.issueMandate(kind, subject.id, {
          request_id: requestId,
          expected_revision: subject.revision,
          recipient_id: recipient,
          start_date: start,
          end_date: end,
          basis,
        }),
      "Доручення збережено.", true,
    );
  }
  return (
    <details className="care-card">
      <summary>{isPlan ? "Передача плану" : "Передача відповідальності"}</summary>
      <div className="care-stack">
        <GuideSlot ambient goals="transfer" record="transfer" recordId={subject.id} bindRecord
          enabled={!preparing && (options.length > 0 || !!guidance?.run?.confirmed["transfer.confirm"])}
          action={guidance?.run?.confirmed["transfer.confirm"]
            ? "Доручення збережено. Звірте відповідального й дату."
            : "Оберіть психолога. Заповніть «Початок», «Закінчення» і «Підстава передачі», потім підтвердьте."} />
        {mandate && (
          <div className="care-actions">
            <span>
              {mandate.review_reason
                ? "Передача потребує перевірки"
                : mandate.applied_at ? "Чинне доручення" : "Заплановано передачу"}{" "}
              · {fmtDate(mandate.start_date)} – {fmtDate(mandate.end_date)}
            </span>
            <button
              type="button"
              className="btn ghost small"
              disabled={busy}
              onClick={() =>
                run(
                  () => assignments.revokeMandate(kind, subject.id, mandate.id),
                  "Доручення відкликано.",
                )
              }
            >
              Відкликати доручення
            </button>
          </div>
        )}
        {isPlan && mandate?.review_reason && <p role="status">{mandate.review_reason}</p>}
        {prepare.length > 0 && options.length > 0 && (
          <label className="field">
            Дія
            <select
              className="select"
              value={preparing ? "prepare" : "transfer"}
              onChange={(e) => {
                switchMode(e.target.value);
                setRecipient("");
              }}
            >
              <option value="transfer">{isPlan ? transferLabel : "Оформити доручення"}</option>
              <option value="prepare">{prepareLabel}</option>
            </select>
          </label>
        )}
        {candidates.length > 0 && (!mandate || mandate.applied_at || mandate.review_reason || preparing) && (
          <form className="care-stack" onSubmit={submit}>
            <GuideTrigger topic="transfer" capabilities={{ transferGuidance: options.length > 0 && !preparing, transferWrite: true }} />
            <fieldset disabled={busy} className="care-stack">
              <label className="field">
                Психолог, якому передають роботу
                <select
                  className="select"
                  required
                  value={recipient}
                  aria-label="Психолог, якому передають роботу"
                  onChange={(e) => setRecipient(e.target.value)}
                >
                  <option value="">Оберіть психолога</option>
                  {candidates.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              {preparing ? (
                <div className="care-stack">
                  <p>
                    Позначте проведені вами прийоми та відомості, які отримає
                    цей психолог після передачі плану.
                  </p>
                  <p>
                    Керівник обох психологів оформлює передачу через «Передача планів» у розділі «Психологи».
                    Якщо план зміниться, підготуйте відомості повторно.
                  </p>
                  {(subject.schedule || [])
                    .filter(
                      (r) => !r.released && r.staff_id === subject.primary_id,
                    )
                    .map((r) => (
                      <div key={r.event_id}>
                        <label className="care-check">
                          <input
                            type="checkbox"
                            checked={Object.hasOwn(selected, r.event_id)}
                            onChange={(e) => {
                              const next = { ...selected };
                              if (e.target.checked) next[r.event_id] = [];
                              else delete next[r.event_id];
                              select(next);
                            }}
                          />
                          {r.date} {r.time} · {r.staff}
                        </label>
                        {Object.hasOwn(selected, r.event_id) && (
                          <div className="care-actions">
                            {Object.entries(releaseFields)
                              .filter(([k]) => r[k])
                              .map(([k, label]) => (
                                <label key={k} className="care-check">
                                  <input
                                    type="checkbox"
                                    checked={selected[r.event_id].includes(k)}
                                    onChange={(e) =>
                                      select({
                                        ...selected,
                                        [r.event_id]: e.target.checked
                                          ? [...selected[r.event_id], k]
                                          : selected[r.event_id].filter(
                                              (v) => v !== k,
                                            ),
                                      })
                                    }
                                  />
                                  {label}
                                </label>
                              ))}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              ) : (
                <>
                  {isPlan && recipient && (
                    <p role="status">
                      {handoverStatus === "ready"
                        ? "Для обраного психолога є відомості поточної редакції."
                        : handoverStatus === "stale"
                          ? "План змінено. Попросіть відповідального підготувати відомості повторно або оформіть передачу без відомостей про прийоми."
                          : "Для обраного психолога немає підготовлених відомостей про прийоми."}
                      {start > kyivDate() && " Для запланованої передачі редакцію перевірять на дату виконання."}
                    </p>
                  )}
                  <div className="care-fields">
                    <label>
                      Початок
                      <DateField aria-label="Початок"
                        required
                        min={kyivDate()}
                        value={start}
                        onChange={(iso) => setStart(iso)}
                      />
                    </label>
                    <label>
                      Закінчення
                      <DateField aria-label="Закінчення"
                        required
                        min={start}
                        value={end}
                        onChange={(iso) => setEnd(iso)}
                      />
                    </label>
                  </div>
                  <label>
                    Підстава передачі
                    <textarea
                      className="input"
                      required
                      maxLength={500}
                      value={basis}
                      onChange={(e) => setBasis(e.target.value)}
                    />
                  </label>
                </>
              )}
              <button
                className="btn primary care-inline-action"
                disabled={
                  !recipient || (preparing && !Object.keys(selected).length)
                }
              >
                {preparing ? prepareLabel : transferLabel}
              </button>
            </fieldset>
          </form>
        )}
        {error && (
          <div>
            <p role="alert">{error.message}</p>
            {isPlan && error.status === 409 && (
              <button className="btn ghost small" type="button" disabled={busy}
                onClick={refreshAfterConflict}>
                Перечитати редакцію і права
              </button>
            )}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
