import { useEffect, useState } from "react";
import { workspace } from "../api/index.js";
import { AFFIRMATIONS } from "../data.js";
import {
  formatPlanningDate,
  kyivCalendarDay,
} from "../lib/planning-calendar.js";
import "./workspace-organizer.css";

const periods = { day: "День", week: "Тиждень", month: "Місяць", year: "Рік" };

function dailySaying(userId, day) {
  // The same account sees one selection on both desktops throughout the Kyiv day.
  let seed = 2166136261;
  for (const char of userId + day)
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return AFFIRMATIONS[(seed >>> 0) % AFFIRMATIONS.length].split("\n")[0];
}

export default function WorkspaceOrganizer({ userId }) {
  return userId ? <Organizer key={userId} userId={userId} /> : null;
}

function Organizer({ userId }) {
  const setting = `psy_organizer_period:${userId}`;
  const [period, setPeriod] = useState(() => {
    try {
      const saved = localStorage.getItem(setting);
      if (Object.hasOwn(periods, saved)) return saved;
    } catch {
      /* The period can still be selected for this session. */
    }
    return "week";
  });
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [today, setToday] = useState(kyivCalendarDay);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(kyivCalendarDay()), 60_000);
    const refresh = () => setRetry((n) => n + 1);
    window.addEventListener("oscar:day-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("oscar:day-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    let active = true;
    workspace
      .activity(userId)
      .then((result) => {
        if (active) {
          setData(result);
          setError(false);
        }
      })
      .catch(() => {
        if (active) {
          setData(null);
          setError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [userId, retry, today]);

  const selected = period === "day" && !data?.team ? "week" : period;
  const own = data?.items.find((person) => person.id === userId);

  return (
    <>
      <section className="care-card organizer-activity">
        <h2>Проведені заходи</h2>
        {data && own ? (
          <>
            <div className="organizer-summary">
              <label>
                <span className="sr-only">Період статистики</span>
                <select
                  className="select"
                  value={selected}
                  onChange={(event) => {
                    const next = event.target.value;
                    setPeriod(next);
                    try {
                      localStorage.setItem(setting, next);
                    } catch {
                      /* Session only. */
                    }
                  }}
                >
                  {Object.entries(periods)
                    .filter(([key]) => key !== "day" || data.team)
                    .map(([key, title]) => (
                      <option key={key} value={key}>
                        {title}
                      </option>
                    ))}
                </select>
              </label>
              <span>
                Мої заходи <strong>{own[selected]}</strong>
              </span>
            </div>
            <small className="hint">
              Поточний {periods[selected].toLowerCase()} станом на{" "}
              {formatPlanningDate(data.as_of)}
            </small>
            {data.team && (
              <details>
                <summary>За психологами</summary>
                <ul>
                  {data.items.map((person) => (
                    <li key={person.id}>
                      <span>{person.name}</span>
                      <b>{person[selected]}</b>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : error ? (
          <p className="ef-error" role="alert">
            Не вдалося завантажити статистику.{" "}
            <button
              type="button"
              className="text-btn"
              onClick={() => setRetry((n) => n + 1)}
            >
              Повторити
            </button>
          </p>
        ) : (
          <p className="hint" role="status">
            Завантаження…
          </p>
        )}
      </section>
      <aside className="organizer-saying" aria-label="Вислів дня">
        <small>Вислів дня</small>
        <p>{dailySaying(userId, today)}</p>
      </aside>
    </>
  );
}
