import { useState, useEffect, useCallback } from "react";
import { users } from "../api/index.js";
import { ACTIVITY_TYPES } from "../data.js";
import DateField from "./DateField.jsx";

const ITEM_TYPE_LABELS = {
  event: "Подія",
  test_result: "Результат тестування",
  interview: "Психодіагностична бесіда",
  certificate: "Довідка про результати ППВ",
};

function activityLabel(value) {
  const found = ACTIVITY_TYPES.find((a) => a.value === value);
  return found ? found.label : value || "—";
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

function fullName(u) {
  if (!u) return "";
  return [u.last_name, u.first_name, u.patronymic].filter(Boolean).join(" ");
}

export default function WorkloadView({ psychologist, onClose }) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState("date_desc");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    setError(null);
    users.getWorkload(psychologist.id, {
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      sort,
    })
      .then((res) => setData(res))
      .catch((err) => setError(err.message));
  }, [psychologist.id, dateFrom, dateTo, sort]);

  useEffect(() => {
    const t = window.setTimeout(load, 0);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" style={{ maxWidth: 720 }}>
        <div className="drawer-head">
          <span className="drawer-title">Навантаження · {fullName(psychologist) || psychologist.username}</span>
          <button className="drawer-close" onClick={onClose}>×</button>
        </div>

        <div className="drawer-body">
          {error && (
            <div style={{ marginBottom: 12, padding: "8px 14px", background: "#FDECEA", color: "#C0392B", borderRadius: 6, fontSize: 13 }}>
              {error}
            </div>
          )}

          <div className="filterbar">
            <label className="field">
              <span className="field-label">Дата від</span>
              <DateField aria-label="Дата від" value={dateFrom} onChange={(v) => setDateFrom(v)} />
            </label>
            <label className="field">
              <span className="field-label">Дата до</span>
              <DateField aria-label="Дата до" value={dateTo} onChange={(v) => setDateTo(v)} />
            </label>
            <label className="field">
              <span className="field-label">Сортування</span>
              <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="date_desc">За датою (спочатку нові)</option>
                <option value="date_asc">За датою (спочатку старі)</option>
                <option value="activity_type">За напрямом ПЗ</option>
              </select>
            </label>
          </div>

          {data === null && !error && (
            <div style={{ padding: 48, textAlign: "center", fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-faint)" }}>
              Завантаження…
            </div>
          )}

          {data !== null && data.items.length === 0 && (
            <div style={{ padding: "40px 24px", textAlign: "center", color: "var(--text-faint)", fontSize: 13 }}>
              — немає заходів за обраний період —
            </div>
          )}

          {data !== null && data.items.length > 0 && (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Тип</th>
                  <th>Напрям ПЗ</th>
                  <th>Респондент</th>
                  <th>Опис</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item, idx) => (
                  <tr key={idx}>
                    <td>{fmtDate(item.date)}</td>
                    <td>{ITEM_TYPE_LABELS[item.item_type] || item.item_type}</td>
                    <td>{activityLabel(item.activity_type)}</td>
                    <td>{item.respondent_name || "—"}</td>
                    <td>{item.summary || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {data !== null && (
            <div style={{ marginTop: 12, fontSize: 12, color: "var(--text-faint)" }}>
              Всього заходів: <b>{data.total}</b>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
