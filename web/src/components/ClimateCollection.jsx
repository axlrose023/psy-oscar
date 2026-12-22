import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { useEffect, useRef, useState } from "react";
import { groupStudies } from "../api/index.js";
import ConfirmDialog from "./ConfirmDialog.jsx";

const hex = (bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

async function makeBatch(count) {
  if (!crypto.subtle)
    throw new Error("Відкрийте Oscar через HTTPS або на localhost.");
  const links = Array.from({ length: count }, () =>
    hex(crypto.getRandomValues(new Uint8Array(32))),
  );
  const digests = await Promise.all(
    links.map(async (code) => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(code),
      );
      return hex(new Uint8Array(digest));
    }),
  );
  return {
    digests,
    text: links
      .map((code) => `${location.origin}/group-wellbeing#${code}`)
      .join("\n"),
  };
}

export default function ClimateCollection({ id }) {
  const [state, setState] = useState(null);
  const [count, setCount] = useState("10");
  const [links, setLinks] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const pending = useRef(null);
  const linksRef = useRef(null);
  const closeTrigger = useRef(null);
  const resultHeading = useRef(null);
  useEffect(() => {
    let active = true;
    groupStudies
      .climate(id)
      .then((value) => {
        if (active) setState(value);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const guidanceAction = useGuidanceAction();
  async function create(event) {
    const confirm = guidanceAction("climate.issue");
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      pending.current ??= await makeBatch(Number(count));
      const batch = pending.current;
      const next = await groupStudies.issueClimate(id, batch.digests);
      if (next.status === "open") confirm({ event: id });
      setState(next);
      setLinks(batch.text);
      pending.current = null;
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    const confirm = guidanceAction("climate.close");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await groupStudies.closeClimate(id);
      if (next.status === "closed") confirm({ event: id });
      setState(next);
      pending.current = null;
      setLinks("");
      setConfirm(false);
      requestAnimationFrame(() => resultHeading.current?.focus());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(links);
      setMessage("Посилання скопійовано");
    } catch {
      linksRef.current?.focus();
      linksRef.current?.select();
      setMessage("Посилання виділено для копіювання");
    }
  }

  return (
    <section className="ef-block group-study">
      <h3>Взаємини та психологічна підтримка</h3>
      <GuideSlot ambient goals="group" number={3} record="event" recordId={id} priority={24} enabled={!!state}
        action={state?.status === "closed" ? "Збір завершено. Перевірте доступний підсумок."
          : state?.can_issue ? "Вкажіть кількість і створіть окремі посилання. Скопіюйте їх перед закриттям."
          : state?.can_close ? "Коли збір завершено, виберіть «Завершити збір»." : "Перевірте повідомлення про стан збору."} />
      <GuideTrigger topic="group" capabilities={{ climateIssue: state?.can_issue, climateClose: state?.can_close }} />
      <p className="hint">
        Коротке анонімне опитування за окремими запитаннями додатка А. Зведення
        доступне після завершення збору.
      </p>
      {error && !confirm && (
        <p className="ef-error" role="alert">
          {error}
        </p>
      )}
      {!state && !error && <p role="status">Завантаження…</p>}
      {state?.status === "open" && <p role="status">Збір відкрито</p>}
      {state?.status === "paused" && (
        <p role="status">Захід закрито для нових відповідей.</p>
      )}
      {state?.can_issue && (
        <form className="wellbeing-issue" onSubmit={create}>
          <label className="field">
            <span className="field-label">Кількість одноразових посилань</span>
            <input
              className="input"
              type="number"
              min="1"
              max="200"
              required
              disabled={busy}
              value={count}
              onChange={(e) => {
                pending.current = null;
                setCount(e.target.value);
              }}
            />
          </label>
          <button type="submit" className="btn primary" disabled={busy}>
            Створити посилання
          </button>
        </form>
      )}
      {state?.status === "new" && !state.can_issue && (
        <p className="hint">
          Посилання можна створити для запланованого заходу.
        </p>
      )}
      {links && (
        <div>
          <label className="field">
            <span className="field-label">Посилання для учасників</span>
            <textarea
              className="textarea"
              ref={linksRef}
              value={links}
              readOnly
              rows={3}
            />
          </label>
          <p className="hint">
            Скопіюйте список перед закриттям картки та роздайте посилання без
            прив’язки до імен.
          </p>
          <button className="btn small" type="button" onClick={copy}>
            Скопіювати список
          </button>
          {message && <p role="status">{message}</p>}
        </div>
      )}
      {state?.can_close && (
        <button
          className="btn"
          type="button"
          ref={closeTrigger}
          onClick={() => {
            setError("");
            setConfirm(true);
          }}
          disabled={busy}
        >
          Завершити збір
        </button>
      )}
      {state?.status === "closed" && (
        <div className="wellbeing-summary">
          <h4 tabIndex={-1} ref={resultHeading}>
            Збір завершено
          </h4>
          <p>Отримано анкет · {state.received}</p>
          {state.questions.length === 0 && (
            <p className="hint">
              Розподіл відповідей приховано. Отримано менше ніж {state.minimum}{" "}
              анкет.
            </p>
          )}
          {state.questions.map((q) => (
            <details key={q.id}>
              <summary>{q.text}</summary>
              <dl>
                {q.options.map((o) => (
                  <div key={o.label}>
                    <dt>{o.label}</dt>
                    <dd>{o.count}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          title="Завершити збір анкет?"
          message="Після завершення посилання припинять приймати відповіді."
          confirmText="Завершити збір"
          cancelText="Продовжити збір"
          onCancel={() => {
            setConfirm(false);
            requestAnimationFrame(() => closeTrigger.current?.focus());
          }}
          onConfirm={close}
          disabled={busy}
        >
          {error && (
            <p className="ef-error" role="alert">
              {error}
            </p>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
