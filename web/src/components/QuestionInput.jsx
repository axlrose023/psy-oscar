export function Stimulus({ question }) {
  return question.image ? (
    <img
      className="question-stimulus"
      src={question.image}
      alt={question.block ? `Матриця ${question.id}` : "Рисунок до завдання"}
    />
  ) : null;
}

export function WrittenAnswer({ question, value = "", onChange }) {
  if (question.kind === "points") {
    const [a, b] = value.split("-");
    return (
      <div className="test-points">
        {[a, b].map((v, i) => (
          <label key={i}>
            {i ? "Друга точка" : "Перша точка"}
            <select
              className="select"
              value={v || ""}
              onChange={(e) =>
                onChange(
                  i
                    ? `${a || ""}-${e.target.value}`
                    : `${e.target.value}-${b || ""}`,
                )
              }
            >
              <option value="">Оберіть номер</option>
              {Array.from({ length: 14 }, (_, n) => String(n + 1)).map((n) => (
                <option key={n} disabled={n === (i ? a : b)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    );
  }
  return (
    <label>
      Ваша відповідь
      <input
        className="input"
        type="text"
        maxLength={80}
        value={value}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
