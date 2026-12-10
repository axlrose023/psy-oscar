import { useId, useState } from "react";

const LEGACY_KEY = "psy_notes";
const CLAIM_KEY = "psy_notes:legacy_claimed_by";

export default function BrowserNotes({ userId }) {
  const id = useId();
  const storageKey = `psy_notes:${userId}`;
  const [initial] = useState(() => {
    try {
      return {
        value: localStorage.getItem(storageKey) || "",
        legacy:
          !!localStorage.getItem(LEGACY_KEY) &&
          !localStorage.getItem(CLAIM_KEY),
        error: "",
      };
    } catch {
      return {
        value: "",
        legacy: false,
        error: "Сховище браузера недоступне. Нотатки не завантажено.",
      };
    }
  });
  const [value, setValue] = useState(initial.value);
  const [legacy, setLegacy] = useState(initial.legacy);
  const [error, setError] = useState(initial.error);
  const [savedAt, setSavedAt] = useState(null);
  const [loaded, setLoaded] = useState(!initial.error);

  function reload() {
    try {
      setValue(localStorage.getItem(storageKey) || "");
      setLegacy(
        !!localStorage.getItem(LEGACY_KEY) && !localStorage.getItem(CLAIM_KEY),
      );
      setLoaded(true);
      setError("");
    } catch {
      setError("Сховище браузера недоступне. Нотатки не завантажено.");
    }
  }

  function persist(next) {
    try {
      localStorage.setItem(storageKey, next);
      setSavedAt(new Date());
      setError("");
      return true;
    } catch {
      setError(
        "Не вдалося зберегти нотатки в браузері. Текст залишається на екрані. Скопіюйте його або повторіть збереження.",
      );
      return false;
    }
  }

  function restore() {
    try {
      const owner = localStorage.getItem(CLAIM_KEY);
      if (owner && owner !== String(userId)) {
        setLegacy(false);
        setError(
          "Попередні нотатки вже перенесені до іншого облікового запису в цьому браузері.",
        );
        return;
      }
      const previous = localStorage.getItem(LEGACY_KEY);
      if (!previous) {
        setLegacy(false);
        return;
      }
      const merged = value.endsWith(previous)
        ? value
        : value
          ? `${value}\n\n${previous}`
          : previous;
      setValue(merged);
      if (!persist(merged)) return;
      localStorage.setItem(CLAIM_KEY, String(userId));
      setLegacy(false);
    } catch {
      setError(
        "Не вдалося завершити перенесення. Початкові нотатки збережені у браузері; спробуйте ще раз.",
      );
    }
  }

  return (
    <div className="notes-card">
      <div className="notes-head">
        <label htmlFor={id}>Нотатки в цьому браузері</label>
        <span className="notes-saved" role="status">
          {error
            ? "Не збережено"
            : savedAt
              ? `збережено о ${savedAt.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })}`
              : "збереження під час введення"}
        </span>
      </div>
      {legacy && (
        <div className="notes-legacy">
          <p>
            Знайдено нотатки попередньої версії без зазначеного власника.
            Відновіть їх тут, якщо вони ваші. Наявний текст буде доповнено.
          </p>
          <button type="button" className="btn ghost small" onClick={restore}>
            Відновити попередні нотатки
          </button>
        </div>
      )}
      {error && (
        <div className="notes-storage-error" role="alert">
          {error}{" "}
          <button
            type="button"
            className="text-btn"
            onClick={() => (loaded ? persist(value) : reload())}
          >
            {loaded ? "Повторити збереження" : "Повторити завантаження"}
          </button>
        </div>
      )}
      <textarea
        id={id}
        disabled={!loaded}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          persist(e.target.value);
        }}
        placeholder="Швидкі нотатки, ідеї, нагадування…"
        style={{ minHeight: 120, resize: "vertical" }}
      />
    </div>
  );
}
