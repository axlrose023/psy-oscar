import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "./DateField.jsx";
import StableResults from "./StableResults.jsx";
import LoadError from "./LoadError.jsx";
import FilePicker from "./FilePicker.jsx";
import { encodeScan } from "../lib/scans.js";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { careCertificates } from "../api/index.js";
import { downloadBase64 } from "../lib/downloads.js";
import { focusElsewhere } from "../lib/focus.js";
import useRetryLoad from "../lib/use-retry-load.js";
import { certificateTime, fmtDate, todayLocal } from "../lib/people.js";

export default function CareCertificates({ visit, onIssued, disabled, registryReturn }) {
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  const [registrar, setRegistrar] = useState(""),
    [sent, setSent] = useState(null);
  const dispatch =
    visit.registration_unavailable ? null :
      sent?.revision === visit.revision ? sent.data : visit.registration_sent;
  const canRegister = dispatch && !dispatch.issued &&
    (sent?.revision === visit.revision ? sent.data.can_register : visit.can_register) &&
    !visit.archived && !visit.certificate_excluded && visit.can_write !== false;
  const [opened, open] = useState(false),
    [recipient, setRecipient] = useState(""),
    [number, setNumber] = useState(""),
    [date, setDate] = useState(todayLocal),
    [file, setFile] = useState(null),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState(""),
    [registryStale, setRegistryStale] = useState(false);
  const [requestId, newRequest] = useState(() => crypto.randomUUID());
  async function register(e) {
    e.preventDefault();
    const confirm = guidanceAction("registry.commit");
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
      if (r.number || r.id) confirm({ visit: visit.event_id });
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
      if (e.status === 409 && e.message.startsWith("Редакцію змінено")) setRegistryStale(true);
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
    !dispatch &&
    !visit.registration_unavailable
  )
    return null;
  return (
    <section className="care-card">
      <div className="care-actions">
        <h2>Реєстрація довідок</h2>
        <GuideTrigger topic="registry" capabilities={{ registryGuidance: canRegister && !registryStale, careSend: !dispatch && visit.registrars?.length > 0, careRegister: canRegister && !registryStale }} />
      </div>
      <GuideSlot goals="registry" record="visit" recordId={visit.event_id} bindRecord
        enabled={canRegister && !registryStale || !!guidance?.run?.confirmed["registry.commit"]}
        action={guidance?.run?.confirmed["registry.commit"] ? "Примірник зареєстровано. Звірте його номер нижче."
          : opened ? "Долучіть підписаний скан, внесіть реквізити й підтвердьте реєстрацію."
          : "Натисніть «Зареєструвати підписану довідку»."} />
      {visit.registration_unavailable ? (
        <p role="status">Статус реєстрації не вдалося оновити. Оновіть сторінку.</p>
      ) : !dispatch && visit.occurred && !visit.archived && !visit.certificate_excluded && (
        <p role="status">Поточну редакцію не передано</p>
      )}
      {dispatch && !visit.certificate_excluded && (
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
            Виданий примірник · № {c.number} · {fmtDate(c.date)} · {c.recipient}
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
      {canRegister && !registryStale && !opened && (
          <button
            disabled={disabled}
            className="btn ghost"
            onClick={() => open(true)}
          >
            Зареєструвати підписану довідку
          </button>
        )}
      {canRegister && !registryStale && opened && (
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
              <DateField aria-label="Дата видачі"
                required
                min={visit.occurred}
                max={todayLocal()}
                value={date}
                onChange={(iso) => setDate(iso)}
              />
            </label>
          </div>
          <label>
            Скан підписаної довідки
            <FilePicker
              aria-label="Скан підписаної довідки"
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
      {registryStale && registryReturn && (
        <Link className="btn ghost small" to={registryReturn}>До робочого столу</Link>
      )}
    </section>
  );
}

const pendingCertificates = () => careCertificates.pending();
export function CareRegistrationQueue() {
  const request = useRetryLoad(pendingCertificates);
  return <CareRegistrationQueueList request={request} />;
}

export function CareRegistrationQueueList({ request, showEmpty = false }) {
  const location = useLocation();
  const queue = useRef(null);
  const { data, error, loading, retried, retry } = request;
  const rows = data || [];
  useEffect(() => {
    if (location.hash === "#care-registration" && !focusElsewhere(queue.current)) queue.current.focus();
  }, [location.hash, data]);
  if (!showEmpty && !rows.length && !error && !retried && location.hash !== "#care-registration") return null;
  return (
    <section className="care-card care-stack" id="care-registration" ref={queue} tabIndex={-1}>
      <h2>Довідки Г.IX до реєстрації</h2>
      <StableResults label="Довідки Г.IX до реєстрації" className="care-stack" pending={loading}>
      {error && <LoadError message={error} onRetry={retry} />}
      {loading && <p role="status">Завантаження довідок…</p>}
      {data && !rows.length && <p>Довідок до реєстрації немає.</p>}
      {rows.map((r) => (
        <Link
          className="care-row"
          key={r.event_id}
          to={`/care/visits/${r.event_id}?registration=${r.revision}`}
          state={{ returnTo: location.pathname + location.search + "#care-registration" }}
        >
          {r.person} · {fmtDate(r.date)} · {certificateTime(r, rows.some((other) =>
            other.event_id !== r.event_id &&
            other.person === r.person && other.date === r.date &&
            other.start_time?.slice(0, 5) === r.start_time?.slice(0, 5) &&
            other.end_time?.slice(0, 5) === r.end_time?.slice(0, 5)
          ))}
        </Link>
      ))}
      </StableResults>
    </section>
  );
}
