import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { feedbackSession, productFeedbackApi } from "../api/index.js";
import { feedbackModules } from "../lib/product-feedback.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import Icon from "./Icon.jsx";
import "./product-feedback.css";

const moduleRoutes = [
  ["/selection", "ppv"],
  ["/planning/ppsp", "ppsp"],
  ["/care", "support"],
  ["/workspace/caseload", "support"],
  ["/respondents", "people"],
  ["/adaptation", "adaptation"],
  ["/planning", "planning"],
  ["/testing", "testing"],
  ["/questionnaires", "testing"],
  ["/assessments", "testing"],
  ["/reports", "reports"],
  ["/tasks", "tasks"],
  ["/recovery", "recovery"],
];

const FeedbackContext = createContext(null);
const day = 24 * 60 * 60 * 1000;
const feedbackButtonId = "workspace-feedback-button";

function focusFeedbackButton() {
  document.getElementById(feedbackButtonId)?.focus({ preventScroll: true });
}

function reminderTime(key) {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

export function FeedbackButton() {
  const feedback = useContext(FeedbackContext);
  if (!feedback) return null;
  return (
    <button type="button" className="topbar-feedback" id={feedbackButtonId} onClick={feedback.show}>
      <Icon name="message" size={16} />
      Відгук
    </button>
  );
}

export function FeedbackDashboardInvite() {
  const feedback = useContext(FeedbackContext);
  const [enteredAt] = useState(() => Date.now());
  if (!feedback || enteredAt < feedback.remindAt) return null;
  return (
    <aside className="feedback-dashboard-invite" aria-label="Відгук про Oscar">
      <span className="feedback-invite-icon"><Icon name="message" size={19} /></span>
      <div>
        <h2>Що варто покращити в Oscar?</h2>
        <p>Напишіть власнику напряму. Достатньо одного речення про помилку, кнопку чи незручний крок.</p>
      </div>
      <div className="feedback-dashboard-actions">
        <button type="button" className="btn ghost" onClick={feedback.show}>Написати відгук</button>
        <button type="button" className="text-btn" onClick={feedback.defer}>Нагадайте пізніше</button>
      </div>
    </aside>
  );
}

export function ProductFeedback({ accountId, binding, children }) {
  const { pathname } = useLocation();
  const reminderKey = `psy_workspace:${accountId}:feedback-remind-at`;
  const [remindAt, setRemindAt] = useState(() => reminderTime(reminderKey));
  const [form, setForm] = useState(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const [status, setStatus] = useState("draft");
  const [error, setError] = useState("");
  const request = useRef(null);
  const success = useRef(null);
  const helpId = useId();
  const privacyId = useId();
  const errorId = useId();
  const busy = status === "sending";
  const sent = status === "sent";
  const stale = status === "stale";
  const invalid = status === "invalid";

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    function syncReminder(event) {
      if (event.key === reminderKey || event.key === null) setRemindAt(reminderTime(reminderKey));
    }
    window.addEventListener("storage", syncReminder);
    return () => window.removeEventListener("storage", syncReminder);
  }, [reminderKey]);
  useEffect(() => {
    if (!form?.session) return;
    function sessionChanged(event) {
      if (event.key !== "psy_token" || form.session === feedbackSession()) return;
      request.current?.abort();
      setOpen(false);
      setForm(null);
      setPending(null);
      setStatus("draft");
      setError("");
    }
    window.addEventListener("storage", sessionChanged);
    return () => window.removeEventListener("storage", sessionChanged);
  }, [form?.session]);
  useEffect(() => {
    if (sent) success.current?.focus();
  }, [sent]);

  function postpone(days) {
    const next = Date.now() + days * day;
    setRemindAt(next);
    try {
      localStorage.setItem(reminderKey, String(next));
    } catch {
      // Keep the pause for this workspace session if browser storage is unavailable.
    }
  }

  function defer() {
    focusFeedbackButton();
    postpone(2);
  }

  function show() {
    const session = feedbackSession();
    if (form?.session !== session) {
      setForm({
        session,
        binding,
        message: "",
        module: moduleRoutes.find(([route]) =>
          pathname === route || pathname.startsWith(route + "/")
        )?.[1] || "",
      });
      setPending(null);
      setStatus("draft");
      setError("");
    }
    setOpen(true);
  }

  function close() {
    if (request.current) return;
    setOpen(false);
    if (sent) {
      setStatus("draft");
      setForm(null);
      requestAnimationFrame(focusFeedbackButton);
    }
  }

  function edit(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setStatus("draft");
    setError("");
  }

  async function send() {
    if (request.current || stale || !form.message.trim()) return;
    if (!form.session || form.session !== feedbackSession() || form.binding !== binding) {
      setStatus("stale");
      setError("Сесію або отримувача змінено. Оновіть сторінку й відкрийте форму знову.");
      return;
    }
    const payload = pending || {
      request_id: crypto.randomUUID(),
      binding: form.binding,
      module: form.module || null,
      message: form.message.trim(),
    };
    const controller = new AbortController();
    request.current = controller;
    setPending(payload);
    setStatus("sending");
    setError("");
    try {
      await productFeedbackApi.submit(payload, form.session, controller.signal);
      if (controller.signal.aborted) return;
      if (form.session !== feedbackSession()) {
        setOpen(false);
        setStatus("draft");
        setPending(null);
        setForm(null);
        return;
      }
      setForm(null);
      setPending(null);
      postpone(7);
      setStatus("sent");
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 422 || failure.status === 403 || failure.status === 409) {
        setPending(null);
        setStatus(failure.status === 409 ? "stale" : failure.status === 422 ? "invalid" : "draft");
        setError(failure.message);
      } else {
        setStatus("retry");
        setError("Не вдалося підтвердити доставку. Текст залишився у формі.");
      }
    } finally {
      request.current = null;
    }
  }

  return (
    <FeedbackContext.Provider value={{ show, defer, remindAt }}>
      {children}
      {open && (
        <ConfirmDialog
          className="product-feedback-dialog"
          title={sent ? "Відгук надіслано" : "Відгук про Oscar"}
          confirmText={sent ? "Повернутися до роботи" : busy ? "Надсилаємо…" : pending ? "Спробувати ще раз" : "Надіслати"}
          cancelText={sent ? null : "Повернутися"}
          disabled={!sent && (busy || stale || !form?.message.trim())}
          cancelDisabled={busy}
          onCancel={close}
          onConfirm={sent ? close : send}
        >
          {sent ? (
            <div className="feedback-success">
              <Icon name="check" size={18} />
              <p ref={success} tabIndex={-1}>Дякуємо! Повідомлення у вхідних Oscar.</p>
            </div>
          ) : (
            <div className="feedback-fields">
              <p>Напишіть напряму власнику Oscar. Відгук можна надіслати без погодження з керівником.</p>
              <label className="field">
                <span className="field-label">Опис</span>
                <textarea
                  className="textarea"
                  value={form.message}
                  rows={3}
                  maxLength={3000}
                  required
                  readOnly={Boolean(pending) || stale}
                  data-dialog-initial-focus
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? `${helpId} ${privacyId} ${errorId}` : `${helpId} ${privacyId}`}
                  onChange={(event) => edit("message", event.target.value)}
                />
              </label>
              <p className="hint" id={helpId}>
                Наприклад, «Зберігайте фільтр, коли я повертаюся до списку справ».
              </p>
              {error && <p id={errorId} className="feedback-error" role="alert">{error}</p>}
              <label className="field feedback-module">
                <span className="field-label">Розділ</span>
                <select
                  className="select"
                  value={form.module}
                  disabled={Boolean(pending) || stale}
                  onChange={(event) => edit("module", event.target.value)}
                >
                  <option value="">Без розділу</option>
                  {Object.entries(feedbackModules).map(([value, name]) =>
                    <option key={value} value={value}>{name}</option>
                  )}
                </select>
              </label>
              <div id={privacyId} className="feedback-privacy hint">
                <Icon name="lock" size={15} />
                <p>Ваше ім’я до відгуку не додається. Уникайте імен, ІПН, висновків та інших даних респондентів.</p>
              </div>
            </div>
          )}
        </ConfirmDialog>
      )}
    </FeedbackContext.Provider>
  );
}
