import { encodeScan } from "../lib/scans.js";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { careCertificates } from "../api/index.js";
import { downloadBase64 } from "../lib/downloads.js";
import { fmtDate, todayLocal } from "../lib/people.js";

export default function CareCertificates({ visit, onIssued, disabled }) {
  const [registrar, setRegistrar] = useState(""),
    [sent, setSent] = useState(null);
  const dispatch =
    sent?.revision === visit.revision ? sent.data : visit.registration_sent;
  const [opened, open] = useState(false),
    [recipient, setRecipient] = useState(""),
    [number, setNumber] = useState(""),
    [date, setDate] = useState(todayLocal),
    [file, setFile] = useState(null),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  const [requestId, newRequest] = useState(() => crypto.randomUUID());
  async function register(e) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const scan = await encodeScan(file);
      const r = await careCertificates.register(visit.event_id, {
        revision: visit.revision,
        request_id: requestId,
        recipient,
        number,
        registered_on: date,
        scan,
      });
      onIssued(r);
      if (dispatch)
        setSent({
          revision: visit.revision,
          data: { ...dispatch, issued: true },
        });
      newRequest(crypto.randomUUID());
      open(false);
      setRecipient("");
      setNumber("");
      setFile(null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function download(id, kind) {
    try {
      const f = await careCertificates.download(visit.event_id, id, kind);
      downloadBase64(
        f.data,
        f.mime ||
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        f.filename,
      );
    } catch (e) {
      setErr(e.message);
    }
  }
  if (
    !visit.certificates.length &&
    !visit.can_register &&
    !visit.registrars?.length &&
    !dispatch
  )
    return null;
  return (
    <section className="care-card">
      <h2>Реєстрація довідок</h2>
      {dispatch && (
        <p role="status">
          {dispatch.issued ? "Зареєстровано" : "Передано на реєстрацію"} ·{" "}
          {dispatch.registrar}
        </p>
      )}
      {!dispatch && !!visit.registrars?.length && (
        <form
          className="care-actions"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr("");
            try {
              const data = await careCertificates.send(visit.event_id, {
                registrar_id: registrar,
                revision: visit.revision,
              });
              setSent({ revision: visit.revision, data });
            } catch (ex) {
              setErr(ex.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            Діловод
            <select
              required
              className="select"
              value={registrar}
              aria-label="Діловод"
              onChange={(e) => setRegistrar(e.target.value)}
            >
              <option value="">Оберіть діловода</option>
              {visit.registrars.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn ghost small"
            disabled={busy || disabled || !registrar}
          >
            Передати Г.IX на реєстрацію
          </button>
        </form>
      )}
      {visit.certificates.map((c) => (
        <div key={c.id} className="care-actions">
          <span>
            № {c.number} · {fmtDate(c.date)} · {c.recipient}
          </span>
          <button
            className="btn ghost small"
            onClick={() => download(c.id, "document")}
          >
            Примірник
          </button>
          <button
            className="btn ghost small"
            onClick={() => download(c.id, "scan")}
          >
            Підписаний скан
          </button>
        </div>
      ))}
      {visit.can_register &&
        !dispatch?.issued &&
        (!sent || visit.registration_sent) &&
        visit.occurred &&
        !visit.archived &&
        !opened && (
          <button
            disabled={disabled}
            className="btn ghost"
            onClick={() => open(true)}
          >
            Зареєструвати підписану довідку
          </button>
        )}
      {opened && (
        <form className="care-stack" onSubmit={register}>
          <div className="care-fields">
            <label>
              Отримувач
              <input
                className="input"
                required
                maxLength={200}
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
              />
            </label>
            <label>
              Номер у журналі ДСК
              <input
                className="input"
                required
                maxLength={100}
                value={number}
                onChange={(e) => setNumber(e.target.value)}
              />
            </label>
            <label>
              Дата видачі
              <input
                className="input"
                required
                type="date"
                min={visit.occurred}
                max={todayLocal()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </div>
          <label>
            Скан підписаної довідки
            <input
              className="input"
              type="file"
              required
              accept="application/pdf,image/jpeg"
              onChange={(e) => setFile(e.target.files[0])}
            />
          </label>
          <div className="care-actions">
            <button className="btn primary" disabled={busy || disabled}>
              Підтвердити реєстрацію
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => open(false)}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
      {err && <p role="alert">{err}</p>}
    </section>
  );
}

export function CareRegistrationQueue() {
  const [rows, setRows] = useState([]),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    careCertificates
      .pending()
      .then((r) => {
        if (active) setRows(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!rows.length && !error) return null;
  return (
    <section className="care-card care-stack">
      <h2>Довідки Г.IX до реєстрації</h2>
      {rows.map((r) => (
        <Link
          className="care-row"
          key={r.event_id}
          to={"/care/visits/" + r.event_id}
          state={{ returnTo: "/" }}
        >
          {r.person} · {fmtDate(r.date)}
        </Link>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
