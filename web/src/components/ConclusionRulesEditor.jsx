import Icon from "./Icon.jsx";

export default function ConclusionRulesEditor({ rules, scales, onChange }) {
  const update = (index, next) =>
    onChange(rules.map((rule, i) => (i === index ? next : rule)));
  return (
    <>
      <p className="hint">
        Умови застосовуються до сирих балів. Обидві межі діапазону включні. У
        результаті зберігаються всі висновки, умови яких виконано.
        Використовуйте лише правила з джерела методики.
      </p>
      {!rules.length && (
        <div className="qt-empty">
          <h3>Автоматизованих висновків немає</h3>
          <p>
            Можна залишити лише шкали та оцінку психолога або додати перевірені
            правила.
          </p>
        </div>
      )}
      {rules.map((rule, index) => (
        <section className="editor-question" key={rule.id}>
          <div className="editor-question-heading">
            <h3>Висновок {index + 1}</h3>
            <button
              type="button"
              className="text-btn danger"
              onClick={() => onChange(rules.filter((_, i) => i !== index))}
            >
              Видалити висновок
            </button>
          </div>
          <label className="field">
            <span className="field-label">Назва автоматизованого висновку</span>
            <input
              className="input"
              maxLength={300}
              value={rule.title}
              onChange={(e) =>
                update(index, { ...rule, title: e.target.value })
              }
            />
          </label>
          <label className="field">
            <span className="field-label">Текст за джерелом методики</span>
            <textarea
              className="textarea"
              maxLength={10000}
              value={rule.text}
              onChange={(e) => update(index, { ...rule, text: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field-label">Логіка умов</span>
            <select
              className="select"
              value={rule.mode || "all"}
              onChange={(e) => update(index, { ...rule, mode: e.target.value })}
            >
              <option value="all">Усі умови одночасно (І)</option>
              <option value="any">Хоча б одна умова (АБО)</option>
            </select>
          </label>
          {rule.conditions.map((condition, i) => (
            <div className="conclusion-condition" key={i}>
              <label className="field">
                <span className="field-label">Шкала умови {i + 1}</span>
                <select
                  className="select"
                  value={condition.scale_id}
                  onChange={(e) =>
                    update(index, {
                      ...rule,
                      conditions: rule.conditions.map((c, n) =>
                        n === i ? { ...c, scale_id: e.target.value } : c,
                      ),
                    })
                  }
                >
                  {scales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              {["min", "max"].map((bound) => (
                <label className="field" key={bound}>
                  <span className="field-label">
                    {bound === "min" ? "Від (включно)" : "До (включно)"}
                  </span>
                  <input
                    className="input"
                    type="number"
                    step="any"
                    min={-1e12}
                    max={1e12}
                    value={condition[bound] ?? ""}
                    onChange={(e) =>
                      update(index, {
                        ...rule,
                        conditions: rule.conditions.map((c, n) =>
                          n === i
                            ? {
                                ...c,
                                [bound]:
                                  e.target.value === ""
                                    ? undefined
                                    : Number(e.target.value),
                              }
                            : c,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                className="btn ghost editor-remove-button"
                aria-label={`Видалити умову ${i + 1}`}
                disabled={rule.conditions.length === 1}
                onClick={() =>
                  update(index, {
                    ...rule,
                    conditions: rule.conditions.filter((_, n) => n !== i),
                  })
                }
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          ))}
          <p className="hint">
            Порожня межа означає відсутність обмеження з цього боку. Для кожної
            умови потрібна щонайменше одна межа.
          </p>
          <button
            className="btn ghost small"
            type="button"
            disabled={rule.conditions.length >= 50}
            onClick={() =>
              update(index, {
                ...rule,
                conditions: [...rule.conditions, { scale_id: scales[0].id }],
              })
            }
          >
            Додати умову
          </button>
        </section>
      ))}
      <button
        type="button"
        className="btn ghost"
        disabled={rules.length >= 100}
        onClick={() =>
          onChange([
            ...rules,
            {
              id: `conclusion_${crypto.randomUUID().slice(0, 8)}`,
              title: "",
              text: "",
              mode: "all",
              conditions: [{ scale_id: scales[0].id }],
            },
          ])
        }
      >
        Додати автоматизований висновок
      </button>
    </>
  );
}
