import { useEffect, useState } from "react";
import { care } from "../api/index.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { StatusBadge } from "./StatusBadge.jsx";

export function AppointmentForm({ respondentId, previous, planId, controlReason, onOpen, onCancel }) {
  const [date, setDate] = useState(todayLocal),
    [start, setStart] = useState(""),
    [end, setEnd] = useState("");
  const [key] = useState(() => crypto.randomUUID()),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const v = await care.start(respondentId, {
        request_id: key,
        date,
        start_time: start || null,
        end_time: end || null,
        previous_id: previous || null,
        ...(planId ? { plan_id: planId } : {}),
        ...(controlReason ? { control_reason: controlReason } : {}),
      });
      onOpen(v.event_id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="care-card" onSubmit={submit}>
      <h3>{previous ? "Наступний контакт" : "Новий прийом"}</h3>
      <div className="care-fields">
        <label>
          Дата
          <input
            className="input"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Початок
          <input
            className="input"
            type="time"
            required={!!end}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          Завершення
          <input
            className="input"
            type="time"
            required={!!start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="care-actions">
        <button disabled={busy} className="btn primary">
          Створити прийом
        </button>
        <button type="button" onClick={onCancel} className="btn ghost">
          Скасувати
        </button>
      </div>
    </form>
  );
}
export function CareHistory({ respondentId, onOpen }) {
  const [offset, setOffset] = useState(0),
    [page, setPage] = useState(null),
    [err, setErr] = useState(""),
    [creating, setCreating] = useState(false);
  useEffect(() => {
    let live = true;
    care
      .history(respondentId, offset)
      .then((v) => {
        if (live) {
          setPage(v);
          setErr("");
        }
      })
      .catch((e) => {
        if (live) setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [respondentId, offset]);
  if (err) return <p role="alert">{err}</p>;
  if (!page) return <p role="status">Завантаження прийомів…</p>;
  const appointment = (r) => (
    <>
      <span>
        {fmtDate(r.date)} {r.start_time?.slice(0, 5)}
      </span>
      <StatusBadge status={r.status} />
    </>
  );
  return (
    <section className="care-stack">
      <div className="dossier-section-heading">
        <h2>Супровід</h2>
        {page.can_write && !creating && (
          <button
            className="btn primary small"
            onClick={() => setCreating(true)}
          >
            Додати прийом
          </button>
        )}
      </div>
      {creating && (
        <AppointmentForm
          respondentId={respondentId}
          onOpen={onOpen}
          onCancel={() => setCreating(false)}
        />
      )}
      {page.next && (
        <div className="care-card">
          <h3>Найближчий контакт</h3>
          <button className="care-row" onClick={() => onOpen(page.next.id)}>
            {appointment(page.next)}
          </button>
        </div>
      )}
      {page.active_plan_event && (
        <button
          className="btn ghost care-inline-action"
          onClick={() => onOpen(page.active_plan_event)}
        >
          Відкрити чинний план допомоги
        </button>
      )}
      <h3>Прийоми</h3>
      {page.items.map((r) => (
        <button key={r.id} className="care-row" onClick={() => onOpen(r.id)}>
          {appointment(r)}
        </button>
      ))}
      {!page.items.length && <p>Прийомів поки немає.</p>}
      {(offset > 0 || page.more) && (
        <div className="care-actions">
          <button disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button disabled={!page.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
    </section>
  );
}
