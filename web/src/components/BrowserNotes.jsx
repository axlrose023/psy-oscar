import { useEffect, useId, useState } from "react";
import { workspace } from "../api/index.js";
import "./workspace-organizer.css";

function previousNote(author) {
  let personal = localStorage.getItem(`psy_notes:${author}`);
  if (
    personal === null &&
    localStorage.getItem("psy_notes:legacy_claimed_by") === String(author)
  )
    personal = localStorage.getItem("psy_notes");
  return personal &&
    localStorage.getItem(`psy_organizer_imported:${author}`) !== personal
    ? personal
    : "";
}

function acknowledgeImport(author, previous) {
  // An old browser tab may write the source at any time. Only write a separate receipt.
  localStorage.setItem(`psy_organizer_imported:${author}`, previous);
}

function readDraft(key) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (typeof draft?.text === "string" && Number.isInteger(draft.version))
      return draft;
  } catch {
    // The server copy can still be opened when session storage is unavailable.
  }
  return null;
}

function appendNote(text, previous) {
  if (!text || text === previous) return previous;
  if (text.endsWith("\n\n" + previous)) return text;
  return text + "\n\n" + previous;
}

export default function BrowserNotes({ userId }) {
  // Account changes must discard all mounted state, including in-flight reads.
  return userId ? <PersonalNotes key={userId} author={userId} /> : null;
}

function PersonalNotes({ author }) {
  const id = useId();
  const draftKey = `psy_organizer_draft:${author}`;
  const [remote, setRemote] = useState(null);
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [previous, setPrevious] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      let note = await workspace.note(author);
      if (!active) return;
      let old = "";
      try {
        old = previousNote(author);
        if (
          !localStorage.getItem("psy_notes:legacy_claimed_by") &&
          localStorage.getItem("psy_notes")
        )
          setWarning(
            "Нотатки старої версії без позначеного автора залишилися у цьому браузері.",
          );
      } catch {
        setWarning("Не вдалося прочитати попередні нотатки з цього браузера.");
      }
      if (old && note.version === 0) {
        try {
          note = await workspace.saveNote(author, { version: 0, text: old });
        } catch (err) {
          if (!active) return;
          if (err.status === 409) note = await workspace.note(author);
          else
            setError(
              "Не вдалося перенести нотатки. Початковий текст збережено в браузері.",
            );
        }
      }
      if (!active) return;
      if (old && note.text === old) {
        try {
          acknowledgeImport(author, old);
          old = previousNote(author);
        } catch {
          setWarning(
            "Нотатки збережено на сервері. Копія залишилась у браузері.",
          );
        }
      }
      setPrevious(old);
      setRemote(note);
    }
    load().catch(() => {
      if (active) setError("Не вдалося завантажити особисті нотатки.");
    });
    return () => {
      active = false;
    };
  }, [author, attempt]);

  const text = draft?.text ?? remote?.text ?? "";
  const dirty = remote && text !== remote.text;
  const conflict = dirty && draft.version !== remote.version;

  function edit(next) {
    setDraft(next);
    try {
      if (next) sessionStorage.setItem(draftKey, JSON.stringify(next));
      else sessionStorage.removeItem(draftKey);
    } catch {
      setWarning(
        "Браузер не зберіг чернетку. Збережіть нотатки перед виходом.",
      );
    }
  }

  async function save(importing) {
    const next = importing ? appendNote(text, previous) : text;
    setBusy(true);
    setError("");
    try {
      const saved = await workspace.saveNote(author, {
        version: remote.version,
        text: next,
      });
      setRemote(saved);
      setDraft(null);
      try {
        const stored = readDraft(draftKey);
        if (stored?.version === draft?.version && stored?.text === draft?.text)
          sessionStorage.removeItem(draftKey);
      } catch {
        setWarning("Нотатки збережено. Браузер залишив копію чернетки.");
      }
      if (importing) {
        try {
          acknowledgeImport(author, previous);
          setPrevious(previousNote(author));
        } catch {
          setWarning(
            "Нотатки збережено на сервері. Копія залишилась у браузері.",
          );
        }
      }
    } catch (err) {
      if (err.status === 409) {
        try {
          setRemote(await workspace.note(author));
          setError(
            importing
              ? "Збережений текст змінився. Перегляньте його перед перенесенням."
              : "Нотатки змінилися в іншому вікні. Звірте обидва тексти.",
          );
        } catch {
          setError("Не вдалося прочитати нову версію. Повторіть збереження.");
        }
      } else {
        setError(
          err.status === 422
            ? "Перевірте текст нотаток. Максимум 5 000 000 символів, без нульового символу."
            : "Не вдалося зберегти нотатки. Текст залишився у вікні.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="care-card organizer-notes">
      <h2>
        <label htmlFor={id}>Особисті нотатки</label>
      </h2>
      {remote ? (
        <>
          {conflict && (
            <div className="organizer-conflict">
              <strong>Збережений текст з іншого вікна</strong>
              <p>{remote.text || "Порожня нотатка"}</p>
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => {
                  edit(null);
                  setError("");
                }}
              >
                Використати збережений текст
              </button>
            </div>
          )}
          <textarea
            id={id}
            rows={3}
            className="input"
            value={text}
            disabled={busy}
            onChange={(e) =>
              edit({
                version: dirty ? draft.version : remote.version,
                text: e.target.value,
              })
            }
            placeholder="Ідеї та нагадування для себе"
          />
          {dirty ? (
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => save(false)}
            >
              {busy
                ? "Збереження…"
                : conflict
                  ? "Зберегти мій текст після звірки"
                  : "Зберегти нотатки"}
            </button>
          ) : (
            <small className="hint" role="status">
              {remote.version
                ? "Збережено у вашому обліковому записі"
                : "Доступні лише вам"}
            </small>
          )}
          {previous && (
            <div className="organizer-import">
              <p>
                У цьому браузері є попередні нотатки вашого облікового запису.
              </p>
              <button
                type="button"
                className="btn small"
                disabled={busy || dirty}
                onClick={() => save(true)}
              >
                Додати до збережених нотаток
              </button>
            </div>
          )}
        </>
      ) : (
        !error && <p role="status">Завантаження…</p>
      )}
      {error && (
        <p className="ef-error" role="alert">
          {error}{" "}
          {!remote && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setError("");
                setAttempt((v) => v + 1);
              }}
            >
              Повторити завантаження
            </button>
          )}
        </p>
      )}
      {warning && (
        <p className="hint" role="status">
          {warning}
        </p>
      )}
    </section>
  );
}
