import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { assignments, care } from "../api/index.js";
import { fmtDate } from "../lib/people.js";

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
  return (
    <section className="page care-page care-stack">
      <Link className="text-btn" to="/psychologists">
        До психологів
      </Link>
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
            onChange={async () =>
              setRecord(await assignments.mandateContext(kind, id))
            }
          />
        </>
      ) : (
        <p role="status">Завантаження…</p>
      )}
    </section>
  );
}

export default function SubjectTransfer({ kind, subject, onChange }) {
  const [recipient, setRecipient] = useState(""),
    [selected, select] = useState({}),
    [start, setStart] = useState(() => kyivDate(1)),
    [end, setEnd] = useState(""),
    [basis, setBasis] = useState("");
  const [busy, working] = useState(false),
    [error, fail] = useState(""),
    [notice, inform] = useState(""),
    [requestId, newRequest] = useState(() => crypto.randomUUID());
  const options = subject.transfer_options || [],
    prepare = subject.handover_options || [];
  const [mode, switchMode] = useState(options.length ? "transfer" : "prepare");
  if (!options.length && !prepare.length) return null;
  const preparing = mode === "prepare",
    candidates = preparing ? prepare : options,
    mandate = subject.mandate;
  async function run(action, message) {
    working(true);
    fail("");
    inform("");
    try {
      await action();
      newRequest(crypto.randomUUID());
      select({});
      setRecipient("");
      inform(message);
      await onChange();
    } catch (e) {
      fail(e.message);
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
        "Матеріали підготовлено для обраного психолога.",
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
      "Доручення збережено.",
    );
  }
  return (
    <details className="care-card">
      <summary>Передача відповідальності</summary>
      <div className="care-stack">
        {mandate && (
          <div className="care-actions">
            <span>
              {mandate.applied_at ? "Чинне доручення" : "Заплановано передачу"}{" "}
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
        {prepare.length > 0 && options.length > 0 && (
          <label className="field">
            Дія
            <select
              className="select"
              value={mode}
              onChange={(e) => {
                switchMode(e.target.value);
                setRecipient("");
              }}
            >
              <option value="transfer">Оформити доручення</option>
              <option value="prepare">Підготувати матеріали</option>
            </select>
          </label>
        )}
        {(!mandate || mandate.applied_at || preparing) && (
          <form className="care-stack" onSubmit={submit}>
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
                  <div className="care-fields">
                    <label>
                      Початок
                      <input
                        className="input"
                        type="date"
                        required
                        min={kyivDate()}
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                    </label>
                    <label>
                      Закінчення
                      <input
                        className="input"
                        type="date"
                        required
                        min={start}
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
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
                {preparing ? "Підготувати матеріали" : "Підтвердити передачу"}
              </button>
            </fieldset>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
