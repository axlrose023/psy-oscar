import { GuideSlot } from "../help/Guidance.jsx";
import { useEffect, useState } from "react";
import { users } from "../api/index.js";
import { fmtKyivDateTime, personLabel } from "../lib/people.js";
import OpenWork from "./OpenWork.jsx";
import useOpenWork from "../lib/use-open-work.js";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";

export default function StaffAccessDrawer({
  user,
  access,
  onClose,
  onRestored,
}) {
  const { work, error: workError } = useOpenWork(!user.is_active ? user.id : null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    users
      .accessHistory(user.id)
      .then((result) => {
        if (active) setHistory(result);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id, retry]);
  async function restore() {
    setRestoring(true);
    setError("");
    try {
      await users.restoreAccess(user.id);
      onRestored();
    } catch (e) {
      setError(e.message);
      setRestoring(false);
    }
  }
  return (
    <AdaptiveDrawer title="Доступ до Oscar" guideTopic="staff" busy={restoring} onClose={onClose}>
      <div className="drawer-body">
        <GuideSlot ambient goals="staff" number={2}
          target={access?.suspended_at && !user.is_archived ? "staff.restore" : undefined}
          action={access?.suspended_at && !user.is_archived
            ? "Доступ призупинено через неактивність. Щоб дозволити вхід цьому працівнику, натисніть «Відновити доступ»."
            : "Звірте стан доступу обраного працівника."} />
        <h3>{personLabel(user)}</h3>
        {!user.is_active && <OpenWork work={work} error={workError} onNavigate={onClose} />}
        <p>Остання активність: {fmtKyivDateTime(access?.last_activity_at)}</p>
        {access?.warning && (
          <p>Можлива деактивація з {fmtKyivDateTime(access.deadline)}.</p>
        )}
        {access?.suspended_at && !user.is_archived && (
          <div className="staff-access-notice">
            <p>
              Доступ призупинено {fmtKyivDateTime(access.suspended_at)} через
              неактивність.
            </p>
            <p>Після відновлення психологу потрібно увійти знову.</p>
            <button
              className="btn primary"
              data-guide="staff.restore"
              onClick={restore}
              disabled={restoring}
            >
              {restoring ? "Відновлюємо…" : "Відновити доступ"}
            </button>
          </div>
        )}
        {error && (
          <p className="ef-error" role="alert">
            {error}{" "}
            <button
              className="text-btn"
              onClick={() => {
                setError("");
                setLoading(true);
                setRetry((n) => n + 1);
              }}
            >
              Оновити журнал
            </button>
          </p>
        )}
        <h3>Історія доступу</h3>
        {loading ? (
          <p role="status">Завантаження…</p>
        ) : !history.length && !error ? (
          <p className="hint">Подій ще немає.</p>
        ) : (
          <ul className="staff-access-history">
            {history.map((event) => (
              <li key={event.id}>
                <strong>
                  {event.action === "access_restored"
                    ? "Адміністратор відновив доступ"
                    : "Автоматична деактивація"}
                </strong>
                <div>{fmtKyivDateTime(event.occurred_at)}</div>
                {event.inactivity_days && (
                  <div>Поріг неактивності: {event.inactivity_days} дн.</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AdaptiveDrawer>
  );
}
