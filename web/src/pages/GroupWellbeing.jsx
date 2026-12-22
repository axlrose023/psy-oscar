import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { groupWellbeing } from "../api/index.js";
import { OscarLogo } from "../components/Icon.jsx";
import "../questionnaires.css";
import "../wellbeing.css";

function unavailableReason(error) {
  if (error.status === 409) return "Збір відповідей уже завершено.";
  if (error.status === 404)
    return "Посилання на опитування недійсне. Зверніться до організатора.";
  return error.message;
}

export default function GroupWellbeing() {
  const { hash } = useLocation();
  return <GroupForm key={hash} code={hash.slice(1)} />;
}

function GroupForm({ code }) {
  const [form, setForm] = useState(null);
  const [position, setPosition] = useState(-1);
  const [answers, setAnswers] = useState({});
  const [selected, setSelected] = useState(null);
  const [pending, setPending] = useState(null);
  const [state, setState] = useState("loading");
  const [error, setError] = useState("");
  const heading = useRef(null);
  const questionStart = useRef(null);
  const nextButton = useRef(null);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    if (!/^[a-f0-9]{64}$/.test(code))
      return () => {
        active = false;
      };
    groupWellbeing
      .form(code)
      .then((value) => {
        if (!active) return;
        setForm(value);
        setState(value.submitted ? "done" : "ready");
      })
      .catch((err) => {
        if (!active) return;
        setError(unavailableReason(err));
        setState("error");
      });
    return () => {
      active = false;
    };
  }, [code]);

  const questions = form?.questions;
  const question = questions?.[position];
  const last = question && position === questions.length - 1;
  const invalid = !/^[a-f0-9]{64}$/.test(code);
  const screenState = state === "saving" ? "ready" : state;
  const submitFailed = !!question && state === "ready" && !!error;

  useEffect(() => {
    questionStart.current?.scrollIntoView?.({ block: "start" });
    heading.current?.focus({ preventScroll: !!questionStart.current });
  }, [position, screenState]);
  useEffect(() => {
    if (!submitFailed) return;
    nextButton.current?.scrollIntoView?.({ block: "nearest" });
    nextButton.current?.focus({ preventScroll: true });
  }, [submitFailed]);

  async function next(event) {
    event.preventDefault();
    if (selected === null || state !== "ready" || submitting.current) return;
    const complete = pending || { ...answers, [question.id]: selected };
    if (!last) {
      setAnswers(complete);
      setSelected(null);
      setPosition(position + 1);
      return;
    }
    submitting.current = true;
    setError("");
    setState("saving");
    try {
      await groupWellbeing.submit(code, complete);
      setPending(null);
      setAnswers({});
      setSelected(null);
      setState("done");
    } catch (err) {
      if (err.status === 404 || err.status === 409) {
        setPending(null);
        setAnswers({});
        setSelected(null);
        setError(unavailableReason(err));
        setState("error");
      } else {
        const uncertain = !err.status || err.status === 408 || err.status >= 500;
        setPending(uncertain ? complete : null);
        setError(
          uncertain ? "Надсилання не підтверджено. Спробуйте ще раз." : err.message,
        );
        setState("ready");
      }
    } finally {
      submitting.current = false;
    }
  }

  return (
    <div className="test-screen wellbeing-screen">
      <header className="test-header">
        <OscarLogo />
        <span className="test-header-label">Анонімне опитування</span>
      </header>
      <main className="test-main">
        {state === "loading" && !invalid && (
          <p role="status">Завантаження опитування…</p>
        )}
        {(state === "error" || invalid) && (
          <section className="test-state">
            <h1 tabIndex={-1} ref={heading} aria-describedby="wellbeing-unavailable">
              Опитування недоступне
            </h1>
            <p id="wellbeing-unavailable">
              {invalid
                ? "Відкрийте одноразове посилання, яке Вам передали."
                : error}
            </p>
          </section>
        )}
        {state === "done" && (
          <section className="test-state">
            <h1 tabIndex={-1} ref={heading}>
              Анкету прийнято
            </h1>
            <p>Дякуємо за участь. Можете закрити цю вкладку.</p>
          </section>
        )}
        {state === "ready" && position < 0 && (
          <section className="test-question-card">
            <h1 tabIndex={-1} ref={heading}>
              {form.title}
            </h1>
            <p>
              Оберіть один варіант у кожному з {questions.length} запитань.
              Участь добровільна. Результати переглядають у зведеному вигляді
              після завершення збору.
            </p>
            <button
              type="button"
              className="test-button test-button-primary"
              onClick={() => setPosition(0)}
            >
              Почати
            </button>
          </section>
        )}
        {question && (state === "ready" || state === "saving") && (
          <form onSubmit={next} className="test-question-card">
            <header className="test-question-start" ref={questionStart}>
              <p className="test-question-label" id="wellbeing-question-position">
                Запитання {position + 1} із {questions.length}
              </p>
              <h2 tabIndex={-1} ref={heading} aria-describedby="wellbeing-question-position">
                {question.text}
              </h2>
            </header>
            <fieldset
              className="test-answer-options"
              key={question.id}
              disabled={state === "saving" || !!pending}
            >
              <legend className="qt-sr-only">Оберіть одну відповідь</legend>
              {question.options.map((option, index) => (
                <label
                  key={option}
                  className={selected === index ? "is-selected" : ""}
                >
                  <input
                    type="radio"
                    name={question.id}
                    checked={selected === index}
                    onChange={() => setSelected(index)}
                  />
                  <span className="test-option-indicator" aria-hidden="true" />
                  <span>{option}</span>
                </label>
              ))}
            </fieldset>
            {error && (
              <p className="test-error" id="wellbeing-submit-error" role="alert">
                {error}
              </p>
            )}
            <div className="test-navigation">
              <button
                ref={nextButton}
                type="submit"
                className="test-button test-button-primary"
                aria-describedby={submitFailed ? "wellbeing-submit-error" : undefined}
                disabled={selected === null || state === "saving"}
              >
                {state === "saving"
                  ? "Надсилаємо…"
                  : pending
                    ? "Повторити надсилання"
                    : last
                      ? "Надіслати анкету"
                      : "Далі"}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
