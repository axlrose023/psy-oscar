import DateField from "./DateField.jsx";
import FilePicker from "./FilePicker.jsx";
import { useState, useEffect, useCallback } from "react";
import { trainingExtras as api } from "../api/index.js";
import { encodeScan } from "../lib/scans.js";
import { downloadBase64 } from "../lib/downloads.js";
import { fmtDate } from "../lib/people.js";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";
import Icon from "./Icon.jsx";

function useResource(read, id) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [version, reload] = useState(0);
  useEffect(() => {
    let active = true;
    read(id)
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, read, version]);
  const refresh = useCallback(() => reload((v) => v + 1), []);
  async function perform(fn) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await fn();
      refresh();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { data, error, busy, perform, refresh };
}
function Status({ resource: r }) {
  if (r.error)
    return (
      <p role="alert" className="ef-error">
        {r.error}{" "}
        <button type="button" className="text-btn" onClick={r.refresh}>
          Оновити дані
        </button>
      </p>
    );
  if (!r.data) return <p role="status">Завантаження…</p>;
  return null;
}
export function Materials({ plan, onClose }) {
  const r = useResource(api.materials, plan.id);
  const [kind, setKind] = useState("note"),
    [mid, setMid] = useState(() => crypto.randomUUID());
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    if (
      await r.perform(async () =>
        api.addMaterial(plan.id, mid, {
          kind,
          title: fields.get("title"),
          value: fields.get("value") || "",
          scan: kind === "file" ? await encodeScan(fields.get("scan")) : "",
        }),
      )
    ) {
      form.reset();
      setKind("note");
      setMid(crypto.randomUUID());
    }
  }
  return (
    <AdaptiveDrawer title="Матеріали теми" guideTopic="training" onClose={onClose} busy={r.busy}>
      <div className="drawer-body training-extras">
        <h3>{plan.topic}</h3>
        <p className="hint">
          {plan.unit} · {plan.year}
        </p>
        <Status resource={r} />
        {r.data && (
          <>
            {!r.data.items.length && <p>Матеріалів ще немає.</p>}
            {r.data.items.map((m) => (
              <article key={m.id} className="training-person">
                <strong>{m.title}</strong>
                {m.kind === "link" ? (
                  <a href={m.value} target="_blank" rel="noreferrer">
                    Відкрити посилання
                  </a>
                ) : m.kind === "file" ? (
                  <button
                    className="text-btn"
                    disabled={r.busy}
                    onClick={() =>
                      r.perform(async () => {
                        const f = await api.file(plan.id, m.id);
                        downloadBase64(f.data, f.mime, f.filename);
                      })
                    }
                  >
                    Завантажити файл
                  </button>
                ) : (
                  <p className="training-note">{m.value}</p>
                )}
              </article>
            ))}
            {r.data.can_write && (
              <form onSubmit={submit} className="training-extra-form">
                <h3>Додати матеріал</h3>
                <label className="field">
                  Вид матеріалу
                  <select
                    className="select"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="note">Конспект</option>
                    <option value="link">Посилання</option>
                    <option value="file">Файл</option>
                  </select>
                </label>
                <label className="field">
                  Назва
                  <input
                    required
                    className="input"
                    name="title"
                    maxLength={200}
                  />
                </label>
                {kind === "file" ? (
                  <label className="field">
                    Файл PDF або JPEG, до 10 МБ
                    <FilePicker
                      aria-label="Файл PDF або JPEG, до 10 МБ"
                      required
                      name="scan"
                      accept="application/pdf,image/jpeg"
                    />
                  </label>
                ) : (
                  <label className="field">
                    {kind === "note" ? "Текст конспекту" : "Вебадреса"}
                    {kind === "note" ? (
                      <textarea
                        className="textarea"
                        required
                        name="value"
                        maxLength={5000}
                      />
                    ) : (
                      <input
                        className="input"
                        type="url"
                        required
                        name="value"
                        maxLength={5000}
                      />
                    )}
                  </label>
                )}
                <button className="btn primary" disabled={r.busy}>
                  Додати матеріал
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </AdaptiveDrawer>
  );
}
const states = {
  pending: "Очікує виконання",
  overdue: "Прострочено",
  done: "Виконано",
  late: "Виконано після строку",
  cancelled: "Скасовано",
};
function Assignment({ r, data }) {
  const [tid, setTid] = useState(() => crypto.randomUUID());
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    const done = await r.perform(async () => {
      const recipients = f.getAll("recipients");
      if (!recipients.length) throw new Error("Оберіть хоча б одного учасника");
      await api.assign(data.event_id, tid, {
        description: f.get("description"),
        deadline: f.get("deadline"),
        recipients,
      });
    });
    if (done) {
      form.reset();
      setTid(crypto.randomUUID());
    }
  }
  return (
    <form className="training-extra-form training-homework-form" onSubmit={submit}>
      <h4>Призначити завдання</h4>
      <label className="field">
        <span className="field-label">Завдання</span>
        <textarea
          name="description"
          className="textarea"
          required
          maxLength={3000}
        />
      </label>
      <label className="field">
        <span className="field-label">Виконати до</span>
        <DateField aria-label="Виконати до"
          name="deadline"
          required
          min={data.date}
        />
      </label>
      <fieldset className="form-choices">
        <legend>Учасники заняття</legend>
        {data.attendance
          .filter((p) => p.invited !== false)
          .map((p) => (
            <label className="check-row" key={p.respondent_id}>
              <input
                name="recipients"
                type="checkbox"
                value={p.respondent_id}
              />
              <span>{p.name}</span>
            </label>
          ))}
      </fieldset>
      <button className="btn primary small" disabled={r.busy}>
        Призначити
      </button>
    </form>
  );
}
function Evaluation({ r, session }) {
  const { feedback: f, form } = r.data;
  if (!form && !f)
    return (
      <p className="hint">
        Внесення оцінок відкриється після підтвердження бланка закладу.
      </p>
    );
  const expand = (counts) =>
    Object.entries(counts || {})
      .flatMap(([score, n]) => Array(n).fill(score))
      .join(", ");
  const canEdit =
    form &&
    r.data.can_write &&
    session.recorded &&
    !session.needs_update &&
    session.event_status === "completed" &&
    (!f ||
      (f.source === form.reference &&
        f.lower === form.scale_min &&
        f.collection === form.collection));
  async function submit(e) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    await r.perform(async () => {
      function bins(name) {
        const value = fields.get(name).trim();
        const tokens = value ? value.split(/[\s,;]+/) : [];
        const counts = {};
        for (const token of tokens) {
          const n = Number(token);
          if (!/^\d+$/.test(token) || n < form.scale_min || n > 10)
            throw new Error("Перевірте оцінки за шкалою бланка");
          counts[n] = (counts[n] || 0) + 1;
        }
        return counts;
      }
      await api.feedback(session.event_id, {
        revision: f?.revision || 0,
        source: form.reference,
        lower: form.scale_min,
        collection: form.collection,
        topic_counts: bins("topic"),
        leader_counts: bins("leader"),
      });
    });
  }
  return (
    <>
      {f && (
        <div>
          <p>
            {f.source} · {f.lower}–10 балів
          </p>
          {[
            ["Оцінок теми", f.topic_counts],
            ["Оцінок керівника", f.leader_counts],
          ].map(([label, counts]) => {
            const total = Object.values(counts).reduce((n, k) => n + k, 0);
            return (
              <p key={label}>
                {label}: {total}.{" "}
                {!total
                  ? "Немає відповіді."
                  : !canEdit &&
                    Object.entries(counts)
                      .sort(([a], [b]) => Number(a) - Number(b))
                      .map(([score, n]) => `${score} × ${n}`)
                      .join(", ")}
              </p>
            );
          })}
        </div>
      )}
      {canEdit && (
        <form
          key={f?.revision || 0}
          className="training-extra-form"
          onSubmit={submit}
        >
          <p>
            {form.reference} ·{" "}
            {form.collection === "named"
              ? "Іменний бланк"
              : "Бланк без зазначення імені"}{" "}
            · {form.scale_min}–10 балів
          </p>
          <p className="hint">
            Внесіть оцінки із зібраних бланків через кому. Порожнє поле означає
            відсутність відповідей.
          </p>
          {[
            ["topic", "Оцінки теми"],
            ["leader", "Оцінки керівника"],
          ].map(([key, title]) => (
            <label className="field" key={key}>
              {title}
              <input
                className="input"
                name={key}
                defaultValue={expand(f?.[key + "_counts"])}
              />
            </label>
          ))}
          <button disabled={r.busy} className="btn primary small">
            Зберегти підсумок
          </button>
        </form>
      )}
    </>
  );
}
function Details({ session }) {
  const r = useResource(api.details, session.event_id);
  return (
    <div className="training-extras">
      <Status resource={r} />
      {r.data && (
        <>
          {r.data.tasks.length === 0 && <p>Завдань ще немає.</p>}
          {r.data.tasks.map((t) => (
            <section key={t.id} className="training-person">
              <strong>{t.description}</strong>
              <p>Виконати до {fmtDate(t.deadline)}</p>
              {t.people.map((p) => (
                <div className="training-mark" key={p.id}>
                  <span>
                    {p.name} · {states[p.status]}{" "}
                    {p.completed && fmtDate(p.completed)}
                  </span>
                  {r.data.can_write && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        r.perform(() =>
                          api.mark(session.event_id, t.id, p.id, {
                            revision: p.revision,
                            completed: f.get("completed"),
                          }),
                        );
                      }}
                    >
                      <DateField
                        name="completed"
                        aria-label={"Дата виконання — " + p.name}
                        min={session.date}
                        defaultValue={p.completed || ""}
                        required
                      />
                      <button className="btn ghost small" disabled={r.busy}>
                        {p.completed ? "Уточнити дату" : "Відмітити виконання"}
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </section>
          ))}
          {r.data.can_write &&
            session.attendance.some((p) => p.invited !== false) && (
              <Assignment r={r} data={session} />
            )}
          <h4>Відгуки про заняття</h4>
          <Evaluation r={r} session={session} />
        </>
      )}
    </div>
  );
}
export function SessionExtras({ session }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="training-unit-details training-session-extras"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="disclosure-control">
        Домашні завдання та відгуки
        <Icon className="disclosure-chevron" name="chevron" size={16} />
      </summary>
      {open && <Details session={session} />}
    </details>
  );
}
