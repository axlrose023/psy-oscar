export function DraftStatus({ draft, restore }) {
  if (!draft.active) return null;
  if (draft.state?.error)
    return (
      <p className="hint" role="status">
        Чернетка · {draft.state.error}{" "}
        <button type="button" className="text-btn" onClick={draft.reload}>
          Перевірити знову
        </button>
      </p>
    );
  if (draft.state?.offer)
    return (
      <p className="hint" role="status">
        Є ваша збережена чернетка.{" "}
        <button
          type="button"
          className="text-btn"
          onClick={() => draft.restore(restore)}
        >
          Відновити чернетку
        </button>
        {" · "}
        <button type="button" className="text-btn" onClick={draft.useCurrent}>
          {draft.dirty ? "Залишити свій ввід" : "Відкинути чернетку"}
        </button>
      </p>
    );
  if (!draft.dirty) return null;
  return (
    <p className="hint" role="status">
      {draft.saved ? "Чернетку збережено на сервері" : "Збереження чернетки…"}
    </p>
  );
}
