import { useReadKey } from "../hooks/useListView.js";
import StableResults from "./StableResults.jsx";
import LoadError from "./LoadError.jsx";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "./DateField.jsx";
import { useEffect, useState } from "react";
import { care } from "../api/index.js";
import { accessUnchanged } from "../lib/request-errors.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { StatusBadge } from "./StatusBadge.jsx";

export function AppointmentForm({
  respondentId, previous, planId, control = false, title, onOpen, onCancel,
}) {
  const [date, setDate] = useState(todayLocal),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [controlReason, setControlReason] = useState("");
  const [key] = useState(() => crypto.randomUUID()),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const guidanceAction = useGuidanceAction();
  async function submit(e) {
    e.preventDefault();
    if (busy || (control && !controlReason.trim())) return;
    const confirm = guidanceAction("visit.create");
    const confirmContact = guidanceAction("plan.contact");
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
        ...(control ? { control_reason: controlReason.trim() } : {}),
      });
      confirm({ person: respondentId, visit: v.event_id });
      confirmContact({ person: respondentId, plan: planId, visit: previous, nextVisit: v.event_id });
      onOpen(v.event_id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="care-card" onSubmit={submit}>
      <GuideSlot ambient goals="visit plan" person={respondentId} number={4} priority={30} target="visit.when"
        action="Звірте дату й час. Натисніть «Створити прийом»." expected="Після збереження відкриється цей прийом." />
      <h3>{title || (control ? "Контрольний прийом" : previous ? "Наступний контакт" : "Новий прийом")}</h3>
      {control && (
        <label className="field">
          <span>Підстава контрольного прийому</span>
          <input
            className="input"
            required
            maxLength={200}
            value={controlReason}
            onChange={(e) => setControlReason(e.target.value)}
          />
        </label>
      )}
      <div className="care-fields">
        <label>
          Дата
          <div data-guide="visit.when" tabIndex={-1}><DateField aria-label="Дата"
            required
            value={date}
            onChange={(iso) => setDate(iso)}
          /></div>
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
        <button disabled={busy || (control && !controlReason.trim())} className="btn primary">
          Створити прийом
        </button>
        <button type="button" onClick={onCancel} className="btn ghost">
          Скасувати
        </button>
      </div>
    </form>
  );
}
export function CareHistory({ respondentId, revision = 0, onOpen }) {
  const [offset, setOffset] = useState(0),
    [retry, setRetry] = useState(0),
    [response, setResponse] = useState(null),
    [creating, setCreating] = useState(false);
  const key = useReadKey(`${respondentId}:${offset}:${revision}:${retry}`);
  const current = response?.key === key ? response : null;
  const page = current && !current.error ? current.data : null;
  const known = response?.respondentId === respondentId ? response.data : null;
  useEffect(() => {
    let live = true;
    care
      .history(respondentId, offset)
      .then((v) => {
        if (live) setResponse({ key, respondentId, data: v });
      })
      .catch((e) => {
        if (live) setResponse((old) => ({
          key, respondentId, error: e.message,
          data: accessUnchanged(e) && old?.respondentId === respondentId ? old.data : null,
        }));
      });
    return () => {
      live = false;
    };
  }, [respondentId, offset, key]);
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
        <GuideSlot ambient goals="visit plan" number={3} person={respondentId} enabled={!creating && !!page}
          record="person" recordId={respondentId} bindRecord target={page?.can_write ? "visit.new" : undefined}
          action={page?.can_write ? "Відкрийте наявний прийом або натисніть «Додати прийом»." : "Перевірте наявні прийоми й закріплення ПсС."} />
        <GuideTrigger topic="visit" capabilities={{ startVisit: page?.can_write }} />
        {known?.can_write && !creating && (
          <button
            className="btn primary small"
            data-guide="visit.new" disabled={!page}
            onClick={() => setCreating(true)}
          >
            Додати прийом
          </button>
        )}
      </div>
      {creating && known?.can_write && (
        <AppointmentForm
          respondentId={respondentId}
          onOpen={onOpen}
          onCancel={() => setCreating(false)}
        />
      )}
      <StableResults label="Прийоми" className="care-stack" scope={respondentId}
        keepRows={!response?.error && (known?.items.length || known?.next || known?.active_plan_id || known?.active_plan_event)} pending={!current}>
      {current?.error && <LoadError message={current.error} onRetry={() => setRetry(retry + 1)} />}
      {!current && <p role="status">Завантаження прийомів…</p>}
      {page && <>
      {page.next && (
        <div className="care-card">
          <h3>Найближчий контакт</h3>
          <button className="care-row" onClick={() => onOpen(page.next.id)}>
            {appointment(page.next)}
          </button>
        </div>
      )}
      {(page.active_plan_id || page.active_plan_event) && (
        <button
          className="btn ghost care-inline-action"
          onClick={() => page.active_plan_id
            ? onOpen(page.active_plan_id, "plans")
            : onOpen(page.active_plan_event)}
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
          <button data-results-nav type="button" className="btn ghost small" disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button data-results-nav type="button" className="btn ghost small" disabled={!page.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
      </>}
      </StableResults>
    </section>
  );
}
