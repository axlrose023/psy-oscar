import { encodeScan } from "../lib/scans.js";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";
import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { adaptation } from "../api/index.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { downloadBase64 } from "../lib/downloads.js";

const verdicts = [
  "добре",
  "задовільно",
  "потребує додаткового часу для успішної адаптації",
  "не адаптувався",
];
const labels = {
  provisional: "Орієнтовний строк",
  unknown: "Потрібна дата зарахування",
  completed: "Завершено",
  due: "Триває плановий період",
  overdue: "Прострочено",
  future: "Заплановано",
};
const notes = {
  interview: "Бесіда",
  diagnostics: "Результати психологічної діагностики",
  observation: "Спостереження психолога",
  recommendation: "Рекомендації",
  materials: "Додаткові матеріали",
};
const download = (f) =>
  downloadBase64(
    f.data,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    f.filename,
  );
const title = (n) =>
  n === 1
    ? "Перший етап"
    : n === 2
      ? "Другий етап"
      : `Додатковий етап ${n - 2}`;
function Window({ stage }) {
  return (
    <span>
      {stage.starts
        ? fmtDate(stage.starts) + " — " + fmtDate(stage.ends)
        : labels.unknown}
    </span>
  );
}
function Stage({
  period: p,
  stage: s,
  onSave,
  onOpenEvent,
  permissions,
  onDraft,
}) {
  const [value, setValue] = useState(s.notes),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState(""),
    [key, setKey] = useState(() => crypto.randomUUID());
  const [day, setDay] = useState(todayLocal),
    [file, setFile] = useState(null),
    [registrar, setRegistrar] = useState(permissions.registrars[0]?.id || ""),
    [recipient, setRecipient] = useState(""),
    [time, setTime] = useState(""),
    [endTime, setEndTime] = useState("");
  const locked = !!s.completed || p.closed || !permissions.can_write;
  const dirty = JSON.stringify(value) !== JSON.stringify(s.notes);
  const disabled = busy || dirty;
  useEffect(() => {
    onDraft(s.id, dirty);
    return () => onDraft(s.id, false);
  }, [s.id, dirty, onDraft]);
  function field(k, v) {
    setValue((n) => ({ ...n, [k]: v }));
    setErr("");
  }
  async function run(fn) {
    if (busy) return;
    setErr("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function record(e) {
    e.preventDefault();
    const finish = e.nativeEvent.submitter?.value === "finish";
    await run(async () =>
      onSave(
        await adaptation.stage(p.id, s.id, {
          notes: value,
          revision: s.revision,
          finish,
        }),
      ),
    );
  }
  async function action(e) {
    e.preventDefault();
    await run(async () => {
      if (mode === "meeting") {
        const r = await adaptation.meeting(p.id, s.id, {
          request_id: key,
          date: day,
          start_time: time || null,
          end_time: endTime || null,
        });
        await onSave();
        onOpenEvent(r.event_id);
      } else {
        await adaptation.scan(p.id, s.id, {
          request_id: key,
          revision: s.revision,
          recipient,
          registrar_id: registrar,
          scan: await encodeScan(file),
        });
        await onSave();
      }
      setMode("");
      setKey(crypto.randomUUID());
    });
  }
  const applicable = p.first_contract || s.ordinal > 2 || s.completed;
  return (
    <div className="care-stack">
      {applicable && (
        <div className="care-stack">
          <p>
            Плановий період · <Window stage={s} />
          </p>
          {s.reason && <p>{s.reason}</p>}
          {!!s.meetings.length && (
            <div className="care-stack">
              <h3>Зустрічі</h3>
              {s.meetings.map((m) => (
                <button
                  key={m.id}
                  className="care-row"
                  onClick={() => onOpenEvent(m.id)}
                >
                  {fmtDate(m.date)} {m.start_time?.slice(0, 5)}
                  {s.starts && (m.date < s.starts || m.date > s.ends)
                    ? " · поза плановим періодом"
                    : ""}{" "}
                  · Відкрити захід
                </button>
              ))}
            </div>
          )}
          <form className="care-stack" onSubmit={record}>
            <fieldset disabled={locked || busy} className="care-stack">
              <div className="care-fields">
                {[
                  ["first_day", "Фактичний початок"],
                  ["last_day", "Фактичне завершення"],
                ].map(([k, l]) => (
                  <label key={k}>
                    {l}
                    <input
                      className="input"
                      type="date"
                      value={value[k] || ""}
                      onChange={(e) => field(k, e.target.value || null)}
                    />
                  </label>
                ))}
              </div>
              {s.ordinal === 2 && (
                <label>
                  Дата проведеної співбесіди
                  <input
                    className="input"
                    type="date"
                    value={value.interview_day || ""}
                    onChange={(e) =>
                      field("interview_day", e.target.value || null)
                    }
                  />
                </label>
              )}
              {Object.entries(notes).map(([k, l]) => (
                <label key={k}>
                  {l}
                  <textarea
                    className="input"
                    aria-label={l}
                    maxLength={5000}
                    rows={2}
                    value={value[k]}
                    onChange={(e) => field(k, e.target.value)}
                  />
                </label>
              ))}
              <details>
                <summary>Оцінка безпосереднього керівника</summary>
                <div className="care-fields">
                  <label>
                    Керівник
                    <input
                      className="input"
                      value={value.manager}
                      onChange={(e) => field("manager", e.target.value)}
                    />
                  </label>
                  <label>
                    Дата оцінки
                    <input
                      className="input"
                      type="date"
                      value={value.manager_date || ""}
                      onChange={(e) =>
                        field("manager_date", e.target.value || null)
                      }
                    />
                  </label>
                </div>
                <label>
                  Зміст оцінки
                  <textarea
                    className="input"
                    value={value.evaluation}
                    onChange={(e) => field("evaluation", e.target.value)}
                  />
                </label>
              </details>
              <label>
                Висновок психолога
                <select
                  aria-label="Висновок психолога"
                  className="select"
                  value={value.verdict}
                  onChange={(e) => field("verdict", e.target.value)}
                >
                  <option value="">Оберіть висновок</option>
                  {verdicts.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </fieldset>
            {!locked && (
              <div className="care-actions">
                <button className="btn primary" disabled={busy}>
                  Зберегти етап
                </button>
                <button className="btn ghost" disabled={busy} value="finish">
                  Завершити етап
                </button>
              </div>
            )}
          </form>
          <div className="care-actions">
            {!locked && (
              <button
                className="btn ghost"
                disabled={disabled}
                onClick={() => setMode("meeting")}
              >
                Запланувати зустріч
              </button>
            )}
            <button
              className="btn ghost"
              disabled={disabled}
              onClick={() =>
                run(async () =>
                  download(await adaptation.preview(p.id, s.id, "XII")),
                )
              }
            >
              Індивідуальна картка
            </button>
            {s.completed && (
              <button
                className="btn ghost"
                disabled={disabled}
                onClick={() =>
                  run(async () =>
                    download(await adaptation.preview(p.id, s.id, "XIII")),
                  )
                }
              >
                Проєкт довідки
              </button>
            )}
            {s.completed &&
              permissions.can_write &&
              permissions.registrars.length > 0 && (
                <button
                  className="btn ghost"
                  disabled={disabled}
                  onClick={() => setMode("issue")}
                >
                  Передати підписану довідку
                </button>
              )}
          </div>
          {mode && (
            <form className="care-stack" onSubmit={action}>
              <div className="care-fields">
                {mode === "meeting" && (
                  <label>
                    Дата зустрічі
                    <input
                      type="date"
                      className="input"
                      required
                      value={day}
                      onChange={(e) => setDay(e.target.value)}
                    />
                  </label>
                )}
                {mode === "meeting" ? (
                  <>
                    {[
                      [time, setTime, "Початок", endTime],
                      [endTime, setEndTime, "Завершення", time],
                    ].map(([v, fn, l, other]) => (
                      <label key={l}>
                        {l}
                        <input
                          className="input"
                          type="time"
                          required={!!other}
                          value={v}
                          onChange={(e) => fn(e.target.value)}
                        />
                      </label>
                    ))}
                  </>
                ) : (
                  <>
                    <label>
                      Психолог-діловод
                      <select
                        className="select"
                        required
                        value={registrar}
                        onChange={(e) => setRegistrar(e.target.value)}
                      >
                        {permissions.registrars.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Підписаний скан
                      <input
                        type="file"
                        required
                        accept="application/pdf,image/jpeg"
                        onChange={(e) => setFile(e.target.files[0])}
                      />
                    </label>
                    <label>
                      Отримувач
                      <input
                        className="input"
                        required
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="care-actions">
                <button className="btn primary" disabled={busy}>
                  {mode === "meeting"
                    ? "Створити зустріч"
                    : "Передати на реєстрацію"}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setMode("")}
                >
                  Скасувати
                </button>
              </div>
            </form>
          )}
          {s.pending_scans.map((scan) => (
            <p key={scan.id} role="status">
              Передано на реєстрацію · {scan.recipient}
            </p>
          ))}
          {s.documents.map((d) => (
            <div key={d.id} className="care-actions">
              <button
                className="btn ghost"
                onClick={() =>
                  run(async () =>
                    download(await adaptation.issued(p.id, s.id, d.id)),
                  )
                }
              >
                Довідка № {d.number} · {fmtDate(d.issued)} · {d.recipient}
              </button>
              <button
                className="btn ghost"
                onClick={() =>
                  run(async () => {
                    const f = await adaptation.signed(p.id, s.id, d.id);
                    downloadBase64(f.data, f.mime, f.filename);
                  })
                }
              >
                Підписаний скан
              </button>
            </div>
          ))}
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
function StageRow({ stage, period, expanded, ...props }) {
  const [open, setOpen] = useState(!!expanded),
    [loaded, setLoaded] = useState(null),
    [err, setError] = useState("");
  const heading = useRef(null);
  useEffect(() => {
    if (expanded && heading.current) {
      heading.current.parentElement.open = true;
      heading.current.scrollIntoView({ block: "nearest" });
      heading.current?.focus({ preventScroll: true });
    }
  }, [expanded]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    adaptation
      .notes(period.id, stage.id)
      .then((v) => {
        if (live) {
          setLoaded(v);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, period.id, stage.id, stage.revision]);
  const applicable =
    period.first_contract || stage.ordinal > 2 || stage.completed;
  return (
    <details
      id={"stage-" + stage.id}
      open={open}
      className="care-card adaptation-stage"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary ref={heading}>
        <strong>{title(stage.ordinal)}</strong> ·{" "}
        {applicable ? labels[stage.status] : "Не застосовується"}
        {stage.completed && " · " + fmtDate(stage.completed)}
        {applicable && !stage.completed && stage.starts && (
          <>
            {" "}
            · <Window stage={stage} />
          </>
        )}
      </summary>
      {err && <p role="alert">{err}</p>}
      {applicable &&
        (open || loaded) &&
        (loaded?.revision === stage.revision ? (
          <Stage
            key={stage.revision}
            stage={{ ...stage, notes: loaded.notes }}
            period={period}
            {...props}
          />
        ) : (
          <p role="status">Завантаження етапу…</p>
        ))}
    </details>
  );
}
function PeriodForm({ person, p, done, cancel }) {
  const [id] = useState(() => p?.id || crypto.randomUUID()),
    [enrolled, date] = useState(p?.enrolled || ""),
    [basis, setBasis] = useState(p?.basis || ""),
    [first, applicable] = useState(p?.first_contract ?? true),
    [closed, setClosed] = useState(p?.closed || false),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="care-card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await adaptation.period(person, id, {
            enrolled: enrolled || null,
            basis,
            first_contract: first,
            revision: p?.revision || 0,
            closed,
          });
          await done();
          cancel();
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>{p ? "Реквізити періоду" : "Новий період адаптації"}</h3>
      <div className="care-fields">
        <label>
          Дата зарахування
          <input
            className="input"
            type="date"
            value={enrolled}
            onChange={(e) => date(e.target.value)}
          />
        </label>
        <label>
          Підстава дати зарахування
          <input
            className="input"
            required={!!enrolled}
            value={basis}
            onChange={(e) => setBasis(e.target.value)}
          />
        </label>
      </div>
      <label className="care-check">
        <input
          type="checkbox"
          checked={first}
          onChange={(e) => applicable(e.target.checked)}
        />
        Перший контракт
      </label>
      {p && (
        <label className="care-check">
          <input
            type="checkbox"
            checked={closed}
            onChange={(e) => setClosed(e.target.checked)}
          />
          Завершити період
        </label>
      )}
      {err && <p role="alert">{err}</p>}
      <div className="care-actions">
        <button className="btn primary" disabled={busy}>
          Зберегти період
        </button>
        <button type="button" onClick={cancel} className="btn ghost">
          Скасувати
        </button>
      </div>
    </form>
  );
}
function Extra({ p, done, cancel }) {
  const [id] = useState(() => crypto.randomUUID()),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="care-card"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await adaptation.extra(p.id, id, {
            ...Object.fromEntries(data),
            revision: p.revision,
          });
          await done();
          cancel();
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Додатковий етап</h3>
      <label>
        Підстава
        <input className="input" name="reason" required />
      </label>
      <div className="care-fields">
        <label>
          Початок
          <input type="date" className="input" name="starts" required />
        </label>
        <label>
          Завершення
          <input type="date" className="input" name="ends" required />
        </label>
      </div>
      {err && <p role="alert">{err}</p>}
      <div className="care-actions">
        <button className="btn primary" disabled={busy}>
          Додати етап
        </button>
        <button type="button" className="btn ghost" onClick={cancel}>
          Скасувати
        </button>
      </div>
    </form>
  );
}
export function AdaptationSection({ respondentId, onOpenEvent }) {
  const [data, setData] = useState(null),
    [err, setErr] = useState(""),
    [editing, setEditing] = useState(null),
    [extra, setExtra] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const onDraft = useCallback((id, dirty) => {
    setDrafts((ids) => {
      if (ids.includes(id) === dirty) return ids;
      return dirty ? [...ids, id] : ids.filter((item) => item !== id);
    });
  }, []);
  const query = new URLSearchParams(window.location.search),
    selected = query.get("stage");
  useEffect(() => {
    let live = true;
    adaptation
      .list(respondentId)
      .then((v) => {
        if (live) setData(v);
      })
      .catch((e) => {
        if (live) setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [respondentId]);
  async function reload(updated) {
    if (updated?.id) {
      setData((d) => ({
        ...d,
        items: d.items.map((p) => (p.id === updated.id ? updated : p)),
      }));
    } else setData(await adaptation.list(respondentId));
  }
  if (err) return <p role="alert">{err}</p>;
  if (!data) return <p role="status">Завантаження…</p>;
  return (
    <section className="care-stack">
      <UnsavedNavigationGuard when={drafts.length > 0} />
      <div className="care-heading">
        <h2>Адаптація</h2>
        {data.can_create && !data.items.some((p) => !p.closed) && (
          <button
            className="btn primary small"
            onClick={() => setEditing("new")}
          >
            Додати період
          </button>
        )}
      </div>
      {editing === "new" && (
        <PeriodForm
          person={respondentId}
          done={reload}
          cancel={() => setEditing(null)}
        />
      )}
      {!data.items.length && !editing && (
        <p>Зареєстрованих періодів адаптації немає.</p>
      )}
      {data.items.map((p) => (
        <div className="care-stack adaptation-period" key={p.id}>
          <div className="care-heading adaptation-period-heading">
            <div>
              <h3>
                {p.enrolled
                  ? "Зарахування · " + fmtDate(p.enrolled)
                  : labels.unknown}
                {p.closed ? " · завершено" : ""}
              </h3>
              <p>Відповідальний психолог · {p.responsible}</p>
            </div>
            {data.can_write && !p.closed && (
              <button
                className="btn ghost small"
                onClick={() => setEditing(p.id)}
              >
                Реквізити періоду
              </button>
            )}
          </div>
          {editing === p.id && data.can_create && !p.closed && (
            <button
              className="btn ghost care-inline-action"
              onClick={async () => {
                try {
                  await reload(await adaptation.transfer(p.id, p.revision));
                } catch (e) {
                  setErr(e.message);
                }
              }}
            >
              Передати чинному закріпленому психологу
            </button>
          )}
          {editing === p.id && (
            <PeriodForm
              person={respondentId}
              p={p}
              done={reload}
              cancel={() => setEditing(null)}
            />
          )}
          {p.stages.map((s) => (
            <StageRow
              key={s.id}
              period={p}
              stage={s}
              onOpenEvent={onOpenEvent}
              onSave={reload}
              onDraft={onDraft}
              permissions={data}
              expanded={selected === s.id}
            />
          ))}
          {data.can_write &&
            !p.closed &&
            (extra === p.id ? (
              <Extra p={p} done={reload} cancel={() => setExtra(null)} />
            ) : (
              <button
                className="btn ghost care-inline-action"
                onClick={() => setExtra(p.id)}
              >
                Додатковий етап
              </button>
            ))}
        </div>
      ))}
    </section>
  );
}
export function AdaptationQueue() {
  const [open, setOpen] = useState(false),
    [view, setView] = useState("all"),
    [offset, setOffset] = useState(0),
    [data, setData] = useState(null),
    [err, setErr] = useState("");
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return;
    let live = true;
    adaptation
      .queue(view, offset)
      .then((v) => {
        if (live) {
          setData(v);
          setErr("");
        }
      })
      .catch((e) => {
        if (live) setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, view, offset]);
  return (
    <details
      className="care-card"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Строки адаптації</summary>
      <label>
        Період
        <select
          className="select"
          value={view}
          onChange={(e) => {
            setView(e.target.value);
            setOffset(0);
            setData(null);
          }}
        >
          <option value="all">Усі відкриті етапи</option>
          <option value="due">Поточні</option>
          <option value="future">Майбутні</option>
          <option value="provisional">Орієнтовні строки</option>
          <option value="overdue">Прострочені</option>
        </select>
      </label>
      {err && <p role="alert">{err}</p>}
      {data?.items.map((s) => (
        <button
          key={s.period_id + s.stage}
          className="care-row"
          onClick={() =>
            navigate(
              `/respondents/${s.respondent_id}?section=adaptation&stage=${s.id}`,
            )
          }
        >
          {s.person} · {title(s.stage)} · {labels[s.status]}
          {s.ends && " · " + fmtDate(s.ends)}
        </button>
      ))}
      {data && !data.items.length && <p>Етапів за цим відбором немає.</p>}
      {(offset > 0 || data?.more) && (
        <div className="care-actions">
          <button disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button disabled={!data?.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
    </details>
  );
}

export function AdaptationRegister() {
  const [list, setList] = useState([]),
    [err, setError] = useState(""),
    [item, choose] = useState(null),
    [key, setKey] = useState(null),
    [busy, saving] = useState(false);
  useEffect(() => {
    let live = true;
    adaptation
      .pending()
      .then((r) => {
        if (live) setList(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!list.length && !err) return null;
  return (
    <section className="care-card">
      <h3>Реєстрація довідок адаптації</h3>
      {err && <p role="alert">{err}</p>}
      {list.map((r) => (
        <button
          className="care-row"
          key={r.id}
          onClick={() => {
            choose(r);
            setKey(crypto.randomUUID());
          }}
        >
          {r.last_name} {r.first_name} · {r.recipient}
        </button>
      ))}
      {item && (
        <form
          className="care-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            saving(true);
            try {
              await adaptation.issue(item.period_id, item.stage_id, {
                request_id: key,
                scan_id: item.id,
                recipient: item.recipient,
                revision: item.revision,
                ...Object.fromEntries(data),
              });
              setList((old) => old.filter((r) => r.id !== item.id));
              choose(null);
              setError("");
            } catch (e) {
              setError(e.message);
            } finally {
              saving(false);
            }
          }}
        >
          <button
            type="button"
            className="btn ghost"
            onClick={async () => {
              try {
                const f = await adaptation.received(item.id);
                downloadBase64(f.data, f.mime, f.filename);
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            Переглянути підписаний скан
          </button>
          {item.can_register && (
            <div className="care-fields">
              <label>
                Номер у журналі ДСК
                <input className="input" name="number" required />
              </label>
              <label>
                Дата видачі
                <input
                  className="input"
                  name="issued"
                  type="date"
                  required
                  defaultValue={todayLocal()}
                />
              </label>
            </div>
          )}
          <div className="care-actions">
            {item.can_register && (
              <button className="btn primary" disabled={busy}>
                Підтвердити реєстрацію
              </button>
            )}
            <button
              type="button"
              className="btn ghost"
              onClick={() => choose(null)}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
