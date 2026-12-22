import { useEffect, useRef, useState } from "react";
import { supervised } from "../api/index.js";
import Icon, { OscarLogo } from "../components/Icon.jsx";
import { Stimulus, WrittenAnswer } from "../components/QuestionInput.jsx";
import QuestionChoices from "../components/QuestionChoices.jsx";
import { hasAnswer } from "../components/questionnaire-answer.js";
import "../questionnaires.css";

export default function SupervisedTestPage() {
  const [data, setData] = useState(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [password, setPassword] = useState("");
  const [returnError, setReturnError] = useState("");
  const [returnBusy, setReturnBusy] = useState(false);
  const [choice, setChoice] = useState(null);
  const [fontSize, setFontSize] = useState(34);
  const [remaining, setRemaining] = useState(null);
  const [understood, setUnderstood] = useState(false);
  const [consent, setConsent] = useState(false);
  const viewId = useRef(null);
  const timing = useRef(null);
  const main = useRef(null);
  const heading = useRef(null);
  const assessmentStart = useRef(null);
  const questionStart = useRef(null);
  const confirmButton = useRef(null);
  const finishTrigger = useRef(null);
  const passwordField = useRef(null);
  const requestInFlight = useRef(false);
  const returning = useRef(false);
  const questions = data?.content?.questions || [];
  const q = questions[index];
  const answered = data?.answered || 0;
  const allowEdit =
    !!data?.content?.allow_answer_edit &&
    !!data?.content?.answer_edit_source?.trim();
  const confirmed = q && data?.answers?.[q.id] !== undefined;
  const selected =
    choice && choice.questionId === q?.id
      ? choice.value
      : data?.answers?.[q?.id];
  const hasDraft =
    !!q && selected !== undefined && selected !== data?.answers?.[q.id];
  const locked =
    busy ||
    pending !== null ||
    (data?.status === "in_progress" && data?.deadline_at && remaining === 0);
  const finished = data?.status === "scored";
  const readyForReturn =
    (finished && !data.assessment_progress?.has_next) ||
    data?.status === "cancelled";
  const progress = data?.total ? Math.round((answered / data.total) * 100) : 0;
  const missing = questions
    .map((question, i) => (data.answers[question.id] === undefined ? i : -1))
    .filter((i) => i >= 0);
  const range = Math.floor(index / 60);
  const canRetry = !!pending && !busy;
  const lastQuestion = index === questions.length - 1;
  const syncMessage = busy
    ? "Збереження…"
    : pending
      ? "Збереження не підтверджено"
      : error
        ? "Потребує уваги"
        : hasDraft
          ? "Відповідь ще не підтверджено"
          : !data
            ? "Завантаження…"
            : finished
              ? "Тестування завершено"
              : data.status === "cancelled"
                ? "Тестування зупинено"
                : answered
                  ? "Збережено"
                  : data.status === "assigned"
                    ? "Готово до початку"
                    : "Очікуємо відповідь";
  useEffect(() => {
    let active = true;
    supervised
      .current()
      .then((d) => {
        if (!active) return;
        setData(d);
        const first = d.content?.questions.findIndex(
          (question) => d.answers[question.id] === undefined,
        );
        const editable =
          d.content?.allow_answer_edit && d.content?.answer_edit_source?.trim();
        setIndex(
          first >= 0
            ? first
            : editable
              ? 0
              : Math.max(0, (d.content?.questions.length || 1) - 1),
        );
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!locked && !hasDraft) return;
    const prevent = (e) => {
      if (returning.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [locked, hasDraft]);
  useEffect(() => {
    if (dialog === "psychologist") passwordField.current?.focus();
  }, [dialog]);
  useEffect(() => {
    if (!heading.current) return;
    const start = questionStart.current && (assessmentStart.current || questionStart.current);
    if (start) {
      start.scrollIntoView?.({ block: "start" });
    } else {
      main.current.scrollTop = 0;
    }
    heading.current.focus({ preventScroll: true });
  }, [q?.id, data?.id, data?.status]);
  useEffect(() => {
    if (!canRetry) return;
    confirmButton.current?.scrollIntoView?.({ block: "nearest" });
    confirmButton.current?.focus({ preventScroll: true });
  }, [canRetry]);
  const questionId = q?.id;
  const timed =
    data?.content?.record_response_time &&
    data.status === "in_progress" &&
    !confirmed;
  const attemptId = data?.id;
  const revision = data?.revision;
  useEffect(() => {
    if (!timed || !questionId) return;
    viewId.current ??= crypto.randomUUID();
    const observation = { interrupted: false, request: null };
    timing.current = observation;
    function visible() {
      if (document.hidden) observation.interrupted = true;
      else if (!observation.request) {
        observation.request = supervised
          .present(questionId, {
            revision,
            attempt_id: attemptId,
            view_id: viewId.current,
          })
          .catch(() => {
            observation.interrupted = true;
          });
      }
    }
    visible();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [attemptId, questionId, revision, timed]);
  const deadline = data?.deadline_at;
  const running = data?.status === "in_progress";
  useEffect(() => {
    if (!deadline || !running) return;
    let active = true;
    let syncing = false;
    async function tick() {
      const seconds = Math.max(
        0,
        Math.ceil((Date.parse(deadline) - Date.now()) / 1000),
      );
      setRemaining(seconds);
      if (seconds || syncing) return;
      syncing = true;
      try {
        const latest = await supervised.current();
        if (active && latest.status === "scored") {
          setData(latest);
          setPending(null);
          setChoice(null);
          setDialog(null);
          setError("");
        }
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        syncing = false;
      }
    }
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deadline, running]);
  async function decline() {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setDialog(null);
    try {
      setData(await supervised.decline(data.revision, data.id));
      setChoice(null);
      setPending(null);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  async function start() {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      setData(
        await supervised.start(
          data.content.requires_consent
            ? { understood, consent, attempt_id: data.id }
            : undefined,
        ),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  async function answer(value, questionId = q.id) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    finishTrigger.current = null;
    setPending({ value, questionId });
    setBusy(true);
    setError("");
    try {
      const observation = timed ? timing.current : null;
      if (observation?.request) await observation.request;
      const r = await supervised.answer(questionId, {
        ...(timed
          ? {
              attempt_id: data.id,
              view_id: viewId.current,
              interrupted:
                !!pending || !observation?.request || observation.interrupted,
            }
          : {}),
        answer: value,
        revision: data.revision,
      });
      let answers = { ...data.answers, [questionId]: value };
      if (r.answered !== Object.keys(answers).length) {
        const current = await supervised.current();
        if (current.id !== data.id || current.status !== "in_progress") {
          setData(current);
          setPending(null);
          setChoice(null);
          return;
        }
        answers = current.answers;
        r.revision = current.revision;
        r.answered = current.answered;
      }
      setData((d) => ({
        ...d,
        revision: r.revision,
        answered: r.answered,
        answers,
      }));
      setPending(null);
      setChoice(null);
      const next = questions.findIndex(
        (item) => answers[item.id] === undefined,
      );
      if (next >= 0) setIndex(next);
      else if (allowEdit && index < questions.length - 1) setIndex(index + 1);
      else setDialog("submit");
    } catch (e) {
      if ([401, 403, 410].includes(e.status)) {
        setPending(null);
        setError(
          "Відповідь не збережено. Сеанс потребує відновлення психологом.",
        );
      } else if (e.status === 409) {
        try {
          const current = await supervised.current();
          setData(current);
          if (current.answers?.[questionId] === value) {
            setPending(null);
            setChoice(null);
            setError("");
            const next = questions.findIndex(
              (item) => current.answers[item.id] === undefined,
            );
            if (next >= 0) setIndex(next);
            else setDialog("submit");
          } else {
            setPending(null);
            setChoice(null);
            const next = questions.findIndex(
              (item) => current.answers[item.id] === undefined,
            );
            if (next >= 0) setIndex(next);
            setError(
              "Відповіді оновилися в іншій вкладці. Перевірте поточний варіант і повторіть вибір.",
            );
          }
        } catch (refreshError) {
          setError(refreshError.message);
        }
      } else setError("Збереження відповіді не підтверджено. " + e.message);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      setData(
        await supervised.submit({
          revision: data.revision,
          ...(data.content?.requires_consent ? { attempt_id: data.id } : {}),
        }),
      );
      setDialog(null);
    } catch (e) {
      setError(e.message);
      setDialog(null);
      if (e.status === 409) {
        try {
          setData(await supervised.current());
        } catch {
          /* Keep the original error and saved screen. */
        }
      }
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  async function nextMethodic() {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await supervised.next(data.id);
      setData(next);
      setUnderstood(false);
      setConsent(false);
      setChoice(null);
      setPending(null);
      const first = next.content?.questions.findIndex(
        (q) => next.answers[q.id] === undefined,
      );
      const editable =
        next.content?.allow_answer_edit &&
        next.content?.answer_edit_source?.trim();
      setIndex(
        first >= 0
          ? first
          : editable
            ? 0
            : Math.max(0, (next.content?.questions.length || 1) - 1),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  async function returnToPsychologist(e) {
    e.preventDefault();
    setReturnBusy(true);
    setReturnError("");
    try {
      returning.current = true;
      await supervised.returnToPsychologist(password);
    } catch (e) {
      returning.current = false;
      setReturnError(e.message);
      setPassword("");
      setReturnBusy(false);
    }
  }
  const navigateQuestion = (i) => {
    if (!locked && !hasDraft && allowEdit && answered === data?.total)
      setIndex(i);
  };
  function confirmAnswer() {
    if (locked || !hasAnswer(q, selected)) return;
    if (!confirmed || hasDraft) answer(selected);
    else if (allowEdit && index < questions.length - 1)
      navigateQuestion(index + 1);
    else requestFinish();
  }
  const requestFinish = (event) => {
    if (locked) return;
    finishTrigger.current = event?.currentTarget || confirmButton.current;
    setDialog(missing.length ? "missing" : "submit");
  };
  return (
    <div
      className={`test-screen supervised-screen${readyForReturn ? " test-return" : ""}`}
      style={{ "--question-font": `${fontSize}px` }}
    >
      <header className="test-header">
        <OscarLogo />
        <span className="test-header-label">Психодіагностичне тестування</span>
        <span
          className="test-sync"
          role="status"
          data-attention={!!error || !!pending || hasDraft}
        >
          <Icon
            name={locked || error || !data || hasDraft ? "cloud" : "check"}
            size={17}
          />{" "}
          {syncMessage}
        </span>
      </header>
      <main className="test-main" ref={main}>
        {!data && !error && (
          <div className="test-state" role="status">
            Готуємо тестування…
          </div>
        )}
        {error && !pending && (
          <div className="test-error" role="alert">
            <strong>Потрібна увага</strong>
            <p>{error}</p>
          </div>
        )}
        {data?.assessment_progress && !finished && (
          <p className="test-assessment-progress test-question-start" ref={assessmentStart}>
            Методика {data.assessment_progress.position} із{" "}
            {data.assessment_progress.total}
          </p>
        )}
        {data?.status === "assigned" && (
          <>
            <div className="test-title">
              <span className="test-eyebrow">Перед початком</span>
              <h1 ref={heading} tabIndex={-1}>{data.title}</h1>
            </div>
            <section className="test-card test-instructions">
              <h2>Інструкція до тестування</h2>
              <p className="test-instruction-text">
                {data.content.instructions}
              </p>
              {data.content.requires_consent && (
                <fieldset className="test-consent">
                  <legend>Участь у тестуванні</legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={understood}
                      onChange={(e) => setUnderstood(e.target.checked)}
                    />
                    Я прочитав(-ла) і зрозумів(-ла) інструкцію
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    Я погоджуюся пройти цю методику
                  </label>
                  <button
                    className="test-text-button"
                    onClick={() => {
                      setUnderstood(false);
                      setConsent(false);
                      setDialog("clarify");
                    }}
                  >
                    Потрібне пояснення
                  </button>
                </fieldset>
              )}
              <div className="test-instruction-footer">
                <span>{data.total} запитань</span>
                <button
                  className="test-button test-button-primary"
                  disabled={
                    busy ||
                    (data.content.requires_consent && !(understood && consent))
                  }
                  onClick={start}
                >
                  Розпочати тестування <Icon name="play" size={16} />
                </button>
              </div>
            </section>
          </>
        )}
        {data?.status === "in_progress" && q && (
          <div className="test-layout">
            <div className="test-question-area">
              <div className="test-question-top test-question-start" ref={questionStart}>
                <span id="test-question-position">
                  {q.block ? (
                    <>
                      {q.block} · Запитання{" "}
                      <strong>
                        {
                          questions
                            .slice(0, index + 1)
                            .filter((item) => item.block === q.block).length
                        }
                      </strong>{" "}
                      із{" "}
                      {
                        questions.filter((item) => item.block === q.block)
                          .length
                      }
                    </>
                  ) : (
                    <>
                      Запитання <strong>{index + 1}</strong> із {data.total}
                    </>
                  )}
                </span>
                <button
                  className="test-text-button"
                  disabled={locked}
                  onClick={() => setDialog("instructions")}
                >
                  <Icon name="help" size={16} /> Інструкція
                </button>
              </div>
              {data.deadline_at && remaining !== null && (
                <p className="test-eyebrow">
                  Залишилося {Math.floor(remaining / 60)}:
                  {String(remaining % 60).padStart(2, "0")}
                </p>
              )}
              <section className="test-card test-question-card">
                <h1
                  ref={heading}
                  tabIndex={-1}
                  aria-describedby="test-question-position"
                  className="test-question-heading"
                >
                  {q.text}
                </h1>
                <Stimulus question={q} />
                <fieldset
                  key={q.id}
                  className="test-answer-options"
                  disabled={locked || (confirmed && !allowEdit)}
                >
                  <legend className="qt-sr-only">
                    Оберіть відповідь на запитання {index + 1}
                  </legend>
                  {q.kind && (
                    <WrittenAnswer
                      question={q}
                      value={selected}
                      onChange={(value) =>
                        setChoice({ questionId: q.id, value })
                      }
                    />
                  )}
                  <QuestionChoices
                    question={q}
                    selected={selected}
                    onSelect={(value) => setChoice({ questionId: q.id, value })}
                  />
                </fieldset>
                <div className="test-save-status" aria-live="polite">
                  {busy
                    ? "Зберігаємо відповідь…"
                    : pending
                      ? null
                      : hasDraft
                        ? lastQuestion
                          ? "Відповідь обрано. Натисніть «Підтвердити й завершити»."
                          : "Варіант обрано. Натисніть «Далі», щоб підтвердити відповідь."
                        : confirmed
                          ? allowEdit
                            ? "✓ Відповідь підтверджено"
                            : "✓ Відповідь підтверджено. Зміна відповіді недоступна."
                          : "Оберіть відповідь, потім натисніть «Далі». Пропускати запитання не можна."}
                </div>
              </section>
              {canRetry && error && (
                <p id="test-answer-error" className="test-error test-answer-error" role="alert">
                  {error}
                </p>
              )}
              <div className="test-navigation">
                {allowEdit && answered === data.total && (
                  <button
                    className="test-button test-button-secondary"
                    disabled={!index || locked || hasDraft}
                    onClick={() => navigateQuestion(index - 1)}
                  >
                    ← Попереднє
                  </button>
                )}
                <button
                  ref={confirmButton}
                  className="test-button test-button-primary test-confirm-answer"
                  aria-describedby={canRetry && error ? "test-answer-error" : undefined}
                  disabled={!canRetry && (locked || !hasAnswer(q, selected))}
                  onClick={canRetry
                    ? () => answer(pending.value, pending.questionId)
                    : confirmAnswer}
                >
                  {busy
                    ? "Зберігаємо…"
                    : canRetry
                      ? "Повторити збереження"
                      : lastQuestion
                        ? confirmed && !hasDraft
                          ? "Завершити тестування"
                          : "Підтвердити й завершити"
                        : "Далі →"}
                </button>
              </div>
              {lastQuestion &&
                missing.length > 0 &&
                missing[0] < index && (
                  <div className="test-missing">
                    <span>Залишилося відповісти: {missing.length}</span>
                    <button
                      className="test-text-button"
                      disabled={locked || hasDraft}
                      onClick={() => setIndex(missing[0])}
                    >
                      До пропущеного запитання →
                    </button>
                  </div>
                )}
            </div>
            <aside className="test-navigator" aria-label="Навігація тестування">
              <h2>{data.title}</h2>
              <div className="test-progress-label">
                <span>
                  Відповідей {answered} / {data.total}
                </span>
                <strong>{progress}% виконано</strong>
              </div>
              <div
                className="test-progress-track"
                role="progressbar"
                aria-label="Збережені відповіді"
                aria-valuenow={answered}
                aria-valuemin={0}
                aria-valuemax={data.total}
              >
                <span style={{ width: `${progress}%` }} />
              </div>
              {questions.length > 60 && (
                <div className="test-nav-range">
                  <label htmlFor="question-range">Запитання</label>
                  <select
                    id="question-range"
                    value={range}
                    disabled={
                      locked ||
                      hasDraft ||
                      !allowEdit ||
                      answered !== data.total
                    }
                    onChange={(e) =>
                      navigateQuestion(Number(e.target.value) * 60)
                    }
                  >
                    {Array.from(
                      { length: Math.ceil(questions.length / 60) },
                      (_, i) => (
                        <option key={i} value={i}>
                          {i * 60 + 1}–
                          {Math.min((i + 1) * 60, questions.length)}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              )}
              <div className="test-number-grid">
                {questions
                  .slice(range * 60, (range + 1) * 60)
                  .map((question, i) => {
                    const n = range * 60 + i;
                    const done = data.answers[question.id] !== undefined;
                    return (
                      <button
                        key={question.id}
                        className={`${done ? "answered" : ""} ${n === index ? "current" : ""}`}
                        aria-label={`Запитання ${n + 1}, ${done ? "відповідь збережена" : "без відповіді"}`}
                        aria-current={n === index ? "step" : undefined}
                        disabled={
                          locked ||
                          hasDraft ||
                          !allowEdit ||
                          answered !== data.total
                        }
                        onClick={() => navigateQuestion(n)}
                      >
                        {n + 1}
                      </button>
                    );
                  })}
              </div>
              <div className="test-grid-legend">
                <span>
                  <i className="current" />
                  Поточне
                </span>
                <span>
                  <i className="done" />З відповіддю
                </span>
                <span>
                  <i />
                  Без відповіді
                </span>
              </div>
              <p className="test-sequence-hint">
                Запитання проходяться послідовно.{" "}
                {allowEdit
                  ? "Перевірка відповідей доступна після заповнення всіх пунктів."
                  : "Підтверджені відповіді не редагуються."}
              </p>
              {allowEdit && answered === data.total && !lastQuestion && (
                <button
                  className="test-button test-button-primary"
                  disabled={locked || hasDraft}
                  onClick={requestFinish}
                >
                  Завершити тестування
                </button>
              )}
              <div className="test-settings">
                <div className="test-font-buttons">
                  <span>Розмір тексту</span>
                  <button
                    aria-label="Зменшити текст"
                    disabled={fontSize <= 28}
                    onClick={() => setFontSize((s) => s - 2)}
                  >
                    A−
                  </button>
                  <button
                    aria-label="Збільшити текст"
                    disabled={fontSize >= 44}
                    onClick={() => setFontSize((s) => s + 2)}
                  >
                    A+
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}
        {finished && (
          <section className="test-card test-complete" role="status">
            <div className="test-complete-icon" aria-hidden="true">
              ✓
            </div>
            <h1 ref={heading} tabIndex={-1}>
              {data.assessment_progress?.has_next
                ? "Методику завершено"
                : "Тестування завершено"}
            </h1>
            <p>Дякуємо, ваші відповіді збережено.</p>
            {data.assessment_progress?.has_next ? (
              <>
                <p className="test-complete-note">
                  Завершено {data.assessment_progress.completed} із{" "}
                  {data.assessment_progress.total} методик. Можна зробити
                  перерву перед наступною.
                </p>
                <button
                  className="test-button test-button-primary"
                  disabled={busy}
                  onClick={nextMethodic}
                >
                  {busy ? "Відкриваємо…" : "До наступної методики"}
                  <Icon name="chevron" size={17} />
                </button>
              </>
            ) : (
              <p className="test-complete-note">
                Поверніть пристрій психологу.
              </p>
            )}
          </section>
        )}
        {data?.status === "cancelled" && (
          <section className="test-card test-complete">
            <h1 ref={heading} tabIndex={-1}>Тестування зупинено</h1>
            <p>Поверніть пристрій психологу.</p>
          </section>
        )}
      </main>
      <footer className="test-footer">
        {data?.content?.requires_consent &&
          ["assigned", "in_progress"].includes(data.status) && (
            <button
              className="test-text-button"
              disabled={locked}
              onClick={() => setDialog("decline")}
            >
              Відмовитися від тестування
            </button>
          )}
        <button
          className="test-staff-button"
          disabled={locked}
          onClick={() => {
            setDialog("psychologist");
            setReturnError("");
            setPassword("");
          }}
        >
          <Icon name="lock" size={16} />
          Для психолога
        </button>
      </footer>
      {dialog && (
        <div className="test-modal-backdrop">
          <section
            className="test-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="test-dialog-title"
          >
            {dialog === "clarify" && (
              <>
                <h2 id="test-dialog-title">Запросіть психолога</h2>
                <p>Після пояснення ще раз ознайомтеся з інструкцією.</p>
                <button
                  className="test-button test-button-primary"
                  data-dialog-cancel
                  onClick={() => setDialog(null)}
                >
                  До інструкції
                </button>
              </>
            )}
            {dialog === "decline" && (
              <>
                <h2 id="test-dialog-title">Припинити тестування?</h2>
                <p>
                  Підтверджені відповіді залишаться збереженими. Результат цієї
                  методики не буде розраховано.
                </p>
                {data?.assessment_progress && <p>Наступні нерозпочаті методики цього набору також буде скасовано. Уже завершені результати збережуться.</p>}
                <div className="test-modal-actions">
                  <button
                    className="test-button test-button-secondary"
                    data-dialog-cancel
                    onClick={() => setDialog(null)}
                  >
                    Повернутися
                  </button>
                  <button
                    className="test-button test-button-primary"
                    onClick={decline}
                  >
                    Припинити тестування
                  </button>
                </div>
              </>
            )}
            {dialog === "psychologist" && (
              <form onSubmit={returnToPsychologist}>
                <h2 id="test-dialog-title">Повернення до кабінету</h2>
                <p>Введіть пароль психолога, який запустив тестування.</p>
                {hasDraft && (
                  <p className="test-modal-error">
                    Обраний варіант ще не підтверджено. Після повернення до
                    кабінету цей вибір не буде збережено.
                  </p>
                )}
                <label className="test-password-label">
                  Пароль психолога
                  <input
                    ref={passwordField}
                    className="test-password-input"
                    type="password"
                    autoComplete="off"
                    required
                    value={password}
                    disabled={returnBusy}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                {returnError && (
                  <p className="test-modal-error" role="alert">
                    {returnError}
                  </p>
                )}
                <div className="test-modal-actions">
                  <button
                    type="button"
                    className="test-button test-button-secondary"
                    data-dialog-cancel
                    disabled={returnBusy}
                    onClick={() => {
                      setDialog(null);
                      setPassword("");
                    }}
                  >
                    До тестування
                  </button>
                  <button
                    className="test-button test-button-primary"
                    disabled={returnBusy || !password}
                  >
                    {returnBusy ? "Перевіряємо…" : "Відкрити кабінет"}
                  </button>
                </div>
                {!data && (
                  <button
                    type="button"
                    className="test-text-button"
                    onClick={() => supervised.loginForPsychologist()}
                  >
                    Повторний вхід психолога
                  </button>
                )}
              </form>
            )}
            {dialog === "instructions" && (
              <>
                <h2 id="test-dialog-title">Інструкція до тестування</h2>
                <p className="test-instruction-text">
                  {data.content.instructions}
                </p>
                <button
                  className="test-button test-button-primary"
                  data-dialog-cancel
                  onClick={() => setDialog(null)}
                >
                  Продовжити тестування
                </button>
              </>
            )}
            {dialog === "missing" && (
              <>
                <h2 id="test-dialog-title">Є запитання без відповіді</h2>
                <p>
                  Щоб завершити тестування, надайте ще {missing.length}{" "}
                  відповідей.
                </p>
                <div className="test-modal-actions">
                  <button
                    className="test-button test-button-secondary"
                    data-dialog-cancel
                    onClick={() => setDialog(null)}
                  >
                    Повернутися
                  </button>
                  <button
                    className="test-button test-button-primary"
                    onClick={() => {
                      setDialog(null);
                      setChoice(null);
                      setIndex(missing[0]);
                    }}
                  >
                    До першого пропуску
                  </button>
                </div>
              </>
            )}
            {dialog === "submit" && (
              <>
                <h2 id="test-dialog-title">Завершити тестування?</h2>
                <p>
                  {data.assessment_progress?.has_next
                    ? "Усі відповіді підтверджено. Завершити цю методику? Після збереження можна перейти до наступної."
                    : "Усі відповіді підтверджено. Завершити тестування та запросити психолога?"}
                </p>
                <div className="test-modal-actions">
                  <button
                    className="test-button test-button-secondary"
                    data-dialog-cancel
                    disabled={busy}
                    onClick={() => {
                      setDialog(null);
                      (finishTrigger.current || confirmButton.current)?.focus();
                    }}
                  >
                    {allowEdit ? "Перевірити відповіді" : "Повернутися"}
                  </button>
                  <button
                    className="test-button test-button-primary"
                    disabled={busy}
                    onClick={submit}
                  >
                    {busy ? "Зберігаємо…" : "Завершити"}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
