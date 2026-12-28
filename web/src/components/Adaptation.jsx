import { useReadKey } from "../hooks/useListView.js";
import { readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "./FilterLoading.jsx";
import { useGuidance } from "../help/guidance-context.js";
import { useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "./DateField.jsx";
import StableResults from "./StableResults.jsx";
import LoadError from "./LoadError.jsx";
import FilePicker from "./FilePicker.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import { DraftStatus } from "./ProfessionalDraft.jsx";
import SubjectTransfer from "./SubjectTransfer.jsx";
import { encodeScan } from "../lib/scans.js";
import UnsavedNavigationGuard from "./UnsavedNavigationGuard.jsx";
import { useState, useEffect, useCallback, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { adaptationStagePath } from "../lib/clinical-workflow.jsx";
import { StatusBadge } from "./StatusBadge.jsx";
import { adaptation } from "../api/index.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { useRetryFocus } from "../lib/focus.js";
import useRetryLoad from "../lib/use-retry-load.js";
import { downloadBase64 } from "../lib/downloads.js";

const verdicts = [
  "добре",
  "задовільно",
  "потребує додаткового часу для успішної адаптації",
  "не адаптувався",
];
const labels = {
  provisional: "Орієнтовний строк",
  unknown: "Потрібна дата зарахування",
  completed: "Завершено",
  due: "Триває плановий період",
  overdue: "Прострочено",
  future: "Заплановано",
};
const notes = {
  interview: "Бесіда",
  diagnostics: "Результати психологічної діагностики",
  observation: "Спостереження психолога",
  recommendation: "Рекомендації",
  materials: "Додаткові матеріали",
};
const download = (f) =>
  downloadBase64(
    f.data,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    f.filename,
  );
const title = (n) =>
  n === 1
    ? "Перший етап"
    : n === 2
      ? "Другий етап"
      : `Додатковий етап ${n - 2}`;
function Window({ stage }) {
  return (
    <span>
      {stage.starts
        ? fmtDate(stage.starts) + " — " + fmtDate(stage.ends)
        : labels.unknown}
    </span>
  );
}
function CompletedStage({ record }) {
  const actual = [record.first_day, record.last_day].filter(Boolean).map(fmtDate);
  const manager = [record.manager, record.manager_date && fmtDate(record.manager_date), record.evaluation]
    .filter(Boolean).join(" · ");
  const fields = [
    ["Висновок психолога", record.verdict],
    ["Фактичний період", actual.join(" — ")],
    ["Дата проведеної співбесіди", record.interview_day && fmtDate(record.interview_day)],
    ...Object.entries(notes).map(([key, label]) => [label, record[key]]),
    ["Оцінка безпосереднього керівника", manager],
  ];
  return (
    <dl className="adaptation-result">
      {fields.filter(([, value]) => value).map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}
function Stage({
  period: p,
  stage: s,
  onSave,
  onOpenEvent,
  permissions,
  onDraft,
  documentId,
  guiding,
}) {
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
  const [value, setValue] = useState(s.notes),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState(""),
    [key, setKey] = useState(() => crypto.randomUUID());
  const [day, setDay] = useState(todayLocal),
    [file, setFile] = useState(null),
    [registrar, setRegistrar] = useState(
      permissions.registrars.length === 1 ? permissions.registrars[0].id : "",
    ),
    [recipient, setRecipient] = useState(""),
    [time, setTime] = useState(""),
    [endTime, setEndTime] = useState("");
  const locked = !!s.completed || p.closed || !permissions.can_write;
  const dirty = JSON.stringify(value) !== JSON.stringify(s.notes);
  const personalDraft = useProfessionalDraft("stage", s.id, s.revision, value, dirty, !locked && (p.first_contract || s.ordinal > 2));
  const pending = dirty && !personalDraft.saved;
  const disabled = busy || dirty;
  useEffect(() => {
    onDraft(s.id, pending);
    return () => onDraft(s.id, false);
  }, [s.id, pending, onDraft]);
  function field(k, v) {
    setValue((n) => ({ ...n, [k]: v }));
    setErr("");
  }
  async function run(fn) {
    if (busy) return;
    setErr("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function record(e) {
    e.preventDefault();
    const finish = e.nativeEvent.submitter?.value === "finish";
    const confirm = guidanceAction("stage.save");
    await run(async () => {
      const updated = await adaptation.stage(p.id, s.id, {
        notes: value, revision: s.revision, finish,
      });
      const confirmed = updated.stages?.find((stage) => stage.id === s.id);
      if (confirmed && confirmed.revision !== s.revision && (!finish || confirmed.completed))
        confirm({ period: p.id, stage: s.id });
      await onSave(updated);
    });
  }
  async function action(e) {
    e.preventDefault();
    await run(async () => {
      if (mode === "meeting") {
        const r = await adaptation.meeting(p.id, s.id, {
          request_id: key,
          date: day,
          start_time: time || null,
          end_time: endTime || null,
        });
        await onSave();
        onOpenEvent(r.event_id);
      } else {
        await adaptation.scan(p.id, s.id, {
          request_id: key,
          revision: s.revision,
          recipient,
          registrar_id: registrar,
          scan: await encodeScan(file),
        });
        await onSave();
      }
      setMode("");
      setKey(crypto.randomUUID());
    });
  }
  const applicable = p.first_contract || s.ordinal > 2 || s.completed;
  return (
    <div className="care-stack">
      {applicable && (
        <div className="care-stack">

          <GuideSlot ambient goals="adapt" number={3} enabled={guiding} priority={25}
            record="stage" recordId={s.id} bindRecord
            target={locked || busy || (guidance?.run?.confirmed["stage.save"] && !dirty) ? undefined : "stage.save"}
            action={guidance?.run?.confirmed["stage.save"] && !dirty
              ? s.completed ? "Етап завершено. Звірте дату у записі." : "Етап збережено. Звірте запис у цьому періоді."
              : locked ? "Перегляньте дані етапу та його стан."
              : "Щоб продовжити пізніше, натисніть «Зберегти етап». Для «Завершити етап» заповніть «Фактичний початок», «Фактичне завершення» та «Висновок психолога»."} />
          {s.completed && <CompletedStage record={s.notes} />}
          <div className="care-heading">
            <p>Плановий період · <Window stage={s} /></p>
            <GuideTrigger topic={s.completed ? "registry" : "adaptation"} capabilities={{
              adaptationStage: !locked,
              adaptationSend: !!s.completed && permissions.can_write && permissions.registrars.length > 0,
            }} />
          </div>
          {s.reason && <p>{s.reason}</p>}
          {!!s.meetings.length && (
            <div className="care-stack">
              <h3>Зустрічі</h3>
              {s.meetings.map((m) => (
                <button
                  key={m.id}
                  className="care-row"
                  onClick={() => onOpenEvent(m.id)}
                >
                  {fmtDate(m.date)} {m.start_time?.slice(0, 5)}
                  {s.starts && (m.date < s.starts || m.date > s.ends)
                    ? " · поза плановим періодом"
                    : ""}{" "}
                  · Відкрити захід <StatusBadge status={m.status} />
                </button>
              ))}
            </div>
          )}
          {!s.completed && <form className="care-stack" onSubmit={record}>
            <DraftStatus draft={personalDraft} restore={(fields) => setValue({ ...s.notes, ...fields })} />
            <fieldset disabled={locked || busy} className="care-stack">
              <div className="care-fields">
                {[
                  ["first_day", "Фактичний початок"],
                  ["last_day", "Фактичне завершення"],
                ].map(([k, l]) => (
                  <label key={k}>
                    {l}
                    <DateField aria-label={l}
                      value={value[k] || ""}
                      onChange={(iso) => field(k, iso || null)}
                    />
                  </label>
                ))}
              </div>
              {s.ordinal === 2 && (
                <label>
                  Дата проведеної співбесіди
                  <DateField aria-label="Дата проведеної співбесіди"
                    value={value.interview_day || ""}
                    onChange={(iso) =>
                      field("interview_day", iso || null)
                    }
                  />
                </label>
              )}
              {Object.entries(notes).map(([k, l]) => (
                <label key={k}>
                  {l}
                  <textarea
                    className="input"
                    aria-label={l}
                    maxLength={5000}
                    rows={2}
                    value={value[k]}
                    onChange={(e) => field(k, e.target.value)}
                  />
                </label>
              ))}
              <details>
                <summary>Оцінка безпосереднього керівника</summary>
                <div className="care-fields">
                  <label>
                    Керівник
                    <input
                      className="input"
                      value={value.manager}
                      onChange={(e) => field("manager", e.target.value)}
                    />
                  </label>
                  <label>
                    Дата оцінки
                    <DateField aria-label="Дата оцінки"
                      value={value.manager_date || ""}
                      onChange={(iso) =>
                        field("manager_date", iso || null)
                      }
                    />
                  </label>
                </div>
                <label>
                  Зміст оцінки
                  <textarea
                    className="input"
                    value={value.evaluation}
                    onChange={(e) => field("evaluation", e.target.value)}
                  />
                </label>
              </details>
              <label>
                Висновок психолога
                <select
                  aria-label="Висновок психолога"
                  className="select"
                  value={value.verdict}
                  onChange={(e) => field("verdict", e.target.value)}
                >
                  <option value="">Оберіть висновок</option>
                  {verdicts.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </fieldset>
            {!locked && (
              <div className="care-actions">
                <button data-guide="stage.save" className="btn primary" disabled={busy}>
                  Зберегти етап
                </button>
                <button className="btn ghost" disabled={busy} value="finish">
                  Завершити етап
                </button>
              </div>
            )}
          </form>}
          <div className="care-actions">
            {!locked && (
              <button
                className="btn ghost"
                disabled={disabled}
                onClick={() => setMode("meeting")}
              >
                Запланувати зустріч
              </button>
            )}
            <button
              className="btn ghost"
              disabled={disabled}
              onClick={() =>
                run(async () =>
                  download(await adaptation.preview(p.id, s.id, "XII")),
                )
              }
            >
              Індивідуальна картка
            </button>
            {s.completed && (
              <button
                className="btn ghost"
                disabled={disabled}
                onClick={() =>
                  run(async () =>
                    download(await adaptation.preview(p.id, s.id, "XIII")),
                  )
                }
              >
                Проєкт довідки
              </button>
            )}
            {s.completed &&
              permissions.can_write &&
              permissions.registrars.length > 0 && (
                <button
                  className="btn ghost"
                  disabled={disabled}
                  onClick={() => setMode("issue")}
                >
                  Передати підписану довідку
                </button>
              )}
          </div>
          {mode && (
            <form className="care-stack" onSubmit={action}>
              <div className="care-fields">
                {mode === "meeting" && (
                  <label>
                    Дата зустрічі
                    <DateField aria-label="Дата зустрічі"
                      required
                      value={day}
                      onChange={(iso) => setDay(iso)}
                    />
                  </label>
                )}
                {mode === "meeting" ? (
                  <>
                    {[
                      [time, setTime, "Початок", endTime],
                      [endTime, setEndTime, "Завершення", time],
                    ].map(([v, fn, l, other]) => (
                      <label key={l}>
                        {l}
                        <input
                          className="input"
                          type="time"
                          required={!!other}
                          value={v}
                          onChange={(e) => fn(e.target.value)}
                        />
                      </label>
                    ))}
                  </>
                ) : (
                  <>
                    <label>
                      Психолог-діловод
                      <select
                        aria-label="Психолог-діловод"
                        className="select"
                        required
                        value={registrar}
                        onChange={(e) => setRegistrar(e.target.value)}
                      >
                        <option value="" disabled>Оберіть діловода</option>
                        {permissions.registrars.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Підписаний скан
                      <FilePicker
                        aria-label="Підписаний скан"
                        required
                        accept="application/pdf,image/jpeg"
                        onChange={(e) => setFile(e.target.files[0])}
                      />
                    </label>
                    <label>
                      Отримувач
                      <input
                        className="input"
                        required
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="care-actions">
                <button className="btn primary" disabled={busy}>
                  {mode === "meeting"
                    ? "Створити зустріч"
                    : "Передати на реєстрацію"}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setMode("")}
                >
                  Скасувати
                </button>
              </div>
            </form>
          )}
          {s.pending_scans.map((scan) => (
            <p key={scan.id} role="status">
              Передано на реєстрацію · {scan.recipient}
            </p>
          ))}
          {s.documents.map((d) => (
            <div key={d.id} className="care-actions">
              <button
                id={d.id === documentId ? "adaptation-issued-" + d.id : undefined}
                className="btn ghost"
                onClick={() =>
                  run(async () =>
                    download(await adaptation.issued(p.id, s.id, d.id)),
                  )
                }
              >
                Довідка № {d.number} · {fmtDate(d.issued)} · {d.recipient}
              </button>
              <button
                className="btn ghost"
                onClick={() =>
                  run(async () => {
                    const f = await adaptation.signed(p.id, s.id, d.id);
                    downloadBase64(f.data, f.mime, f.filename);
                  })
                }
              >
                Підписаний скан
              </button>
            </div>
          ))}
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
function StageRow({ stage, period, expanded, documentId, guiding, onGuideStage, ...props }) {
  const [open, setOpen] = useState(!!expanded),
    [loaded, setLoaded] = useState(null),
    [err, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const heading = useRef(null);
  useEffect(() => {
    if (expanded && heading.current) {
      heading.current.parentElement.open = true;
      if (!documentId) {
        heading.current.scrollIntoView?.({ block: "nearest" });
        heading.current.focus({ preventScroll: true });
      }
    }
  }, [expanded, documentId]);
  const ready = loaded?.revision === stage.revision;
  useEffect(() => {
    if (!expanded || !documentId || !ready || !open) return;
    const target = document.getElementById("adaptation-issued-" + documentId);
    target?.scrollIntoView?.({ block: "center" });
    target?.focus({ preventScroll: true });
  }, [expanded, documentId, ready, open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    adaptation
      .notes(period.id, stage.id)
      .then((v) => {
        if (live) {
          setLoaded(v);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, period.id, stage.id, stage.revision, retry]);
  const applicable =
    period.first_contract || stage.ordinal > 2 || stage.completed;
  return (
    <details
      id={"stage-" + stage.id}
      open={open}
      className="care-card adaptation-stage"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary ref={heading} onClick={() => onGuideStage(stage.id)}>
        <strong>{title(stage.ordinal)}</strong> ·{" "}
        {applicable ? labels[stage.status] : "Не застосовується"}
        {stage.completed && " · " + fmtDate(stage.completed)}
        {applicable && !stage.completed && stage.starts && (
          <>
            {" "}
            · <Window stage={stage} />
          </>
        )}
      </summary>
      <StableResults label={title(stage.ordinal)} className="care-stack" pending={open && applicable && !ready && !err}>
      {err && <LoadError message={err} onRetry={() => { setError(""); setRetry((v) => v + 1); }} />}
      {applicable &&
        (open || loaded) &&
        (ready ? (
          <Stage
            key={stage.revision}
            stage={{ ...stage, notes: loaded.notes }}
            period={period}
            documentId={documentId}
            guiding={open && guiding}
            {...props}
          />
        ) : !err && (
          <p role="status">Завантаження етапу…</p>
        ))}
      </StableResults>
    </details>
  );
}
function PeriodForm({ person, p, source, done, cancel }) {
  const guidanceAction = useGuidanceAction();
  const [id] = useState(() => p?.id || crypto.randomUUID()),
    [enrolled, date] = useState(p?.enrolled || source?.enrolled || ""),
    [basis, setBasis] = useState(p?.basis || source?.basis || ""),
    [first, applicable] = useState(p?.first_contract ?? true),
    [closed, setClosed] = useState(p?.closed || false),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="care-card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const confirm = guidanceAction("period.create");
          await adaptation.period(person, id, {
            enrolled: enrolled || null,
            basis,
            first_contract: first,
            revision: p?.revision || 0,
            closed,
          });
          if (!p) confirm({ period: id, person });
          await done();
          cancel();
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <GuideSlot ambient goals="adapt" number={2} priority={25} person={person} target="period.save"
        action="Звірте дату зарахування й підставу. Натисніть «Зберегти період»." />
      <h3>{p ? "Реквізити періоду" : "Новий період адаптації"}</h3>
      <div className="care-fields">
        <label>
          Дата зарахування
          <DateField aria-label="Дата зарахування"
            value={enrolled}
            onChange={(iso) => date(iso)}
          />
        </label>
        <label>
          Підстава дати зарахування
          <input
            className="input"
            required={!!enrolled}
            value={basis}
            onChange={(e) => setBasis(e.target.value)}
          />
        </label>
      </div>
      <label className="care-check">
        <input
          type="checkbox"
          checked={first}
          onChange={(e) => applicable(e.target.checked)}
        />
        Перший контракт
      </label>
      {p && (
        <label className="care-check">
          <input
            type="checkbox"
            checked={closed}
            onChange={(e) => setClosed(e.target.checked)}
          />
          Завершити період
        </label>
      )}
      {err && <p role="alert">{err}</p>}
      <div className="care-actions">
        <button data-guide="period.save" className="btn primary" disabled={busy}>
          Зберегти період
        </button>
        <button type="button" onClick={cancel} className="btn ghost">
          Скасувати
        </button>
      </div>
    </form>
  );
}
function Extra({ p, done, cancel }) {
  const [id] = useState(() => crypto.randomUUID()),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="care-card"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await adaptation.extra(p.id, id, {
            ...Object.fromEntries(data),
            revision: p.revision,
          });
          await done();
          cancel();
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Додатковий етап</h3>
      <label>
        Підстава
        <input className="input" name="reason" required />
      </label>
      <div className="care-fields">
        <label>
          Початок
          <DateField aria-label="Початок" name="starts" required />
        </label>
        <label>
          Завершення
          <DateField aria-label="Завершення" name="ends" required />
        </label>
      </div>
      {err && <p role="alert">{err}</p>}
      <div className="care-actions">
        <button className="btn primary" disabled={busy}>
          Додати етап
        </button>
        <button type="button" className="btn ghost" onClick={cancel}>
          Скасувати
        </button>
      </div>
    </form>
  );
}
export function AdaptationSection({ respondentId, periodId, revision = 0, onOpenEvent }) {
  const [pickedStage, setPickedStage] = useState(null);
  const guidance = useGuidance();
  const [data, setData] = useState(null),
    [err, setErr] = useState(""),
    [retry, setRetry] = useState(0),
    [editing, setEditing] = useState(null),
    [extra, setExtra] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const onDraft = useCallback((id, dirty) => {
    setDrafts((ids) => {
      if (ids.includes(id) === dirty) return ids;
      return dirty ? [...ids, id] : ids.filter((item) => item !== id);
    });
  }, []);
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  const selected = query.get("stage");
  const selectedDocument = periodId ? query.get("document") : null;
  const load = useCallback(async () => {
    if (!periodId) return adaptation.list(respondentId);
    const period = await adaptation.getPeriod(periodId);
    return { items:[period], can_create:false, can_write:period.can_write, registrars:period.registrars };
  }, [respondentId, periodId]);
  useEffect(() => {
    let live = true;
    let request = 0;
    async function refresh() {
      const current = ++request;
      try {
        const v = await load();
        if (live && request === current) {
          setData(v);
          setErr("");
        }
      } catch (e) {
        if (live && request === current) {
          if ([401, 403, 404].includes(e.status)) setData(null);
          setErr(e.message);
        }
      }
    }
    refresh();
    window.addEventListener("oscar:day-updated", refresh);
    return () => {
      live = false;
      window.removeEventListener("oscar:day-updated", refresh);
    };
  }, [load, retry, revision]);
  async function reload(updated) {
    if (updated?.id) {
      setData((d) => ({
        ...d,
        items: d.items.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)),
      }));
    } else setData(await load());
  }
  const heading = useRef(null);
  const focusAfterRetry = useRetryFocus(!!data && !err, () => heading.current);
  const errorNotice = err && (
    <p role="alert">{err}{" "}
      <button className="text-btn" onClick={() => { focusAfterRetry(); setRetry((v) => v + 1); }}>Повторити</button>
    </p>
  );
  if (!data) return errorNotice || <p role="status">Завантаження…</p>;
  const emptyPeriodHelp = !data.can_write ? "Зареєстрованих періодів адаптації немає. Створення періоду адаптації зараз вимкнено в налаштуваннях системи."
    : data.can_create ? "Зареєстрованих періодів адаптації немає."
    : "Період ще не відкрито. Зверніться до адміністратора, який має право відкривати періоди адаптації. Після відкриття поверніться до «Адаптація» в досьє цієї людини.";
  const selectedStage = periodId && data.items[0].stages.find((s) => s.id === selected);
  return (
    <section className="care-stack">
      <UnsavedNavigationGuard when={drafts.length > 0} />
      {errorNotice}
      {periodId && (selected || selectedDocument) &&
        (!selectedStage || (selectedDocument && !selectedStage.documents.some((d) => d.id === selectedDocument))) && (
          <p role="alert">Запис недоступний.</p>
        )}
      <div className="care-heading">
        {periodId ? (
          <div>
            <h1 className="list-h1" ref={heading} tabIndex={-1}>Період адаптації</h1>
            <p>{data.items[0].person}</p>
          </div>
        ) : <h2 ref={heading} tabIndex={-1}>Адаптація</h2>}
        <GuideSlot ambient goals="adapt" number={2} person={respondentId} enabled={!editing} priority={15}
          record="period" recordId={periodId} bindRecord
          target={data.can_create && !data.items.some((p) => !p.closed) ? "period.new" : undefined}
          action={err ? "Перевірте повідомлення та повторіть завантаження."
            : data.items.length ? "Звірте період і розкрийте потрібний етап."
            : data.can_create ? "Скористайтеся кнопкою відкриття періоду." : "Перевірте повідомлення про доступ до періоду нижче."}
          expected={guidance?.run?.confirmed["period.create"] && data.items.some((p) => p.id === guidance.run.records.period) ? "Період збережено." : undefined} />
        <GuideTrigger topic="adaptation" capabilities={{
          adaptationCreate: data.can_create && !data.items.some((p) => !p.closed),
          adaptationWrite: data.can_write && data.items.some((p) => !p.closed),
          adaptationStage: data.can_write && data.items.some((p) => !p.closed && p.stages.some((s) => !s.completed)),
        }} />
        {data.can_create && !data.items.some((p) => !p.closed) && (
          <button
            className="btn primary small"
            data-guide="period.new"
            onClick={() => setEditing("new")}
          >
            {data.first_contract ? "Відкрити період за першим контрактом" : "Додати період"}
          </button>
        )}
      </div>
      {editing === "new" && (
        <PeriodForm
          person={respondentId}
          source={data.first_contract}
          done={reload}
          cancel={() => setEditing(null)}
        />
      )}
      {!data.items.length && !editing && (
        <p>{emptyPeriodHelp}</p>
      )}
      {data.items.map((p) => (
        <div className="care-stack adaptation-period" key={p.id}>
          <div className="care-heading adaptation-period-heading">
            <div>
              <h3>
                {p.enrolled
                  ? "Зарахування · " + fmtDate(p.enrolled)
                  : labels.unknown}
                {p.closed ? " · завершено" : ""}
              </h3>
              <p>Відповідальний психолог · {p.responsible}</p>
            </div>
            {data.can_write && !p.closed && (
              <button
                className="btn ghost small"
                onClick={() => setEditing(p.id)}
              >
                Реквізити періоду
              </button>
            )}
          </div>
          {periodId && p.transfer_options?.length > 0 && <SubjectTransfer kind="periods" subject={p} onChange={()=>reload()} />}
          {editing === p.id && data.can_create && !p.closed && (
            <button
              className="btn ghost care-inline-action"
              onClick={async () => {
                try {
                  await reload(await adaptation.transfer(p.id, p.revision));
                } catch (e) {
                  setErr(e.message);
                }
              }}
            >
              Передати чинному закріпленому психологу
            </button>
          )}
          {editing === p.id && (
            <PeriodForm
              person={p.respondent_id || respondentId}
              p={p}
              done={reload}
              cancel={() => setEditing(null)}
            />
          )}
          {p.stages.map((s) => (
            <StageRow
              key={s.id}
              period={p}
              stage={s}
              onOpenEvent={onOpenEvent}
              onSave={reload}
              onDraft={onDraft}
              permissions={data}
              expanded={selected === s.id}
              guiding={(pickedStage || selected) === s.id}
              onGuideStage={(stage) => { setPickedStage(stage); guidance?.selectStage(p.id, stage); }}
              documentId={selected === s.id ? selectedDocument : null}
            />
          ))}
          {data.can_write &&
            !p.closed &&
            (extra === p.id ? (
              <Extra p={p} done={reload} cancel={() => setExtra(null)} />
            ) : (
              <button
                className="btn ghost care-inline-action"
                onClick={() => setExtra(p.id)}
              >
                Додатковий етап
              </button>
            ))}
        </div>
      ))}
    </section>
  );
}
export function AdaptationList() {
  return <div className="page process-day">
    <header className="process-page-head"><h1>Адаптація</h1></header>
    <AdaptationQueue initiallyOpen />
    <AdaptationRegister />
  </div>;
}

export function AdaptationQueue({ initiallyOpen = false }) {
  const location = useLocation(), previous = location.state?.adaptationQueue;
  const [open, setOpen] = useState(initiallyOpen || !!previous),
    [view, setView] = useState(previous?.view || "all"),
    [offset, setOffset] = useState(previous?.offset || 0),
    [retry, setRetry] = useState(0),
    [response, setResponse] = useState(null);
  const key = useReadKey(`${open}:${view}:${offset}:${retry}`);
  const current = response?.key === key ? response : null;
  const data = current?.data;
  const err = current?.error;
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return;
    let live = true;
    adaptation
      .queue(view, offset)
      .then((v) => {
        if (live) setResponse({ key, data: v });
      })
      .catch((e) => {
        if (live) setResponse({ key, error: readErrorMessage(e) });
      });
    return () => {
      live = false;
    };
  }, [open, view, offset, key]);
  return (
    <div>
    <GuideSlot ambient goals="adapt" number={1} target={open ? undefined : "adapt.queue"}
      action={!open ? "Розкрийте «Строки адаптації»."
        : err ? "Натисніть «Повторити», щоб завантажити чергу."
        : "Оберіть період і відкрийте рядок потрібної людини й етапу."} />
    <details
      className="care-card"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary data-guide="adapt.queue">Строки адаптації</summary>
      <label>
        Період
        <select
          className="select"
          value={view}
          onChange={(e) => {
            setView(e.target.value);
            setOffset(0);
          }}
        >
          <option value="all">Усі відкриті етапи</option>
          <option value="due">Поточні</option>
          <option value="future">Майбутні</option>
          <option value="provisional">Орієнтовні строки</option>
          <option value="overdue">Прострочені</option>
        </select>
      </label>
      <StableResults label="Етапи адаптації" keepRows={open && response?.data?.items.length} holdScroll={initiallyOpen} className="care-stack" pending={open && !current}>
      {err && <LoadError message={err} onRetry={() => setRetry(retry + 1)} />}
      {open && !current && (
        <FilterLoading empty={response?.data?.items.length === 0 && <p>Етапів за цим відбором немає.</p>}>
          Завантаження черги…
        </FilterLoading>
      )}
      {data?.items.map((s) => (
        <button
          key={s.period_id + s.stage}
          className="care-row"
          onClick={() =>
            navigate(adaptationStagePath(s.period_id, s.id), {
              state: {
                returnTo: location.pathname + location.search,
                returnState: { ...location.state, adaptationQueue: { view, offset } },
              },
            })
          }
        >
          {s.person} · {title(s.stage)} · {labels[s.status]}
          {s.ends && " · " + fmtDate(s.ends)}
        </button>
      ))}
      {data && !data.items.length && <p>Етапів за цим відбором немає.</p>}
      {(offset > 0 || data?.more) && (
        <div className="care-actions">
          <button data-results-nav type="button" className="btn ghost small" disabled={!offset} onClick={() => setOffset(offset - 20)}>
            Назад
          </button>
          <button data-results-nav type="button" className="btn ghost small" disabled={!data?.more} onClick={() => setOffset(offset + 20)}>
            Далі
          </button>
        </div>
      )}
      </StableResults>
    </details>
    </div>
  );
}

const pendingCertificates = () => adaptation.pending();
export function AdaptationRegister() {
  const guidanceAction = useGuidanceAction();
  const { data, error: loadError, loading, retried, retry, update } = useRetryLoad(pendingCertificates);
  const list = data || [];
  const [err, setError] = useState(""),
    [registered, setRegistered] = useState(""),
    [item, choose] = useState(null),
    [key, setKey] = useState(null),
    [busy, saving] = useState(false);
  if (!list.length && !loadError && !retried && !err && !registered) return null;
  return (
    <section className="care-card">
      <h3>Реєстрація довідок адаптації</h3>
      {list.length > 0 && <GuideTrigger topic="registry" capabilities={{ adaptationRegister: !!item?.can_register, registryGuidance: !!item?.can_register }} />}
      <GuideSlot goals="registry" record="certificate" recordId={item?.id}
        action={registered ? "Довідку зареєстровано. Звірте номер."
          : "Перевірте підписаний скан. Вкажіть дату й номер та підтвердьте реєстрацію."} />
      {registered && <p role="status">Довідку зареєстровано за № {registered}.</p>}
      {err && <p role="alert">{err}</p>}
      <StableResults label="Довідки адаптації до реєстрації" pending={loading}>
      {loadError && <LoadError message={loadError} onRetry={retry} />}
      {loading && <p role="status">Завантаження довідок…</p>}
      {data && !list.length && !registered && <p>Довідок до реєстрації немає.</p>}
      {list.map((r) => (
        <button
          className="care-row"
          key={r.id}
          disabled={busy}
          onClick={() => {
            choose(r);
            setRegistered("");
            setError("");
            setKey(crypto.randomUUID());
          }}
        >
          {r.last_name} {r.first_name} · {r.recipient}
        </button>
      ))}
      </StableResults>
      {item && (
        <form
          key={item.id}
          className="care-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            saving(true);
            try {
              const confirm = guidanceAction("registry.commit");
              await adaptation.issue(item.period_id, item.stage_id, {
                request_id: key,
                scan_id: item.id,
                recipient: item.recipient,
                revision: item.revision,
                ...Object.fromEntries(data),
              });
              confirm({ certificate: item.id });
              update((old) => old.filter((r) => r.id !== item.id));
              setRegistered(String(data.get("number")).trim());
              choose(null);
              setError("");
            } catch (e) {
              setError(e.message);
            } finally {
              saving(false);
            }
          }}
        >
          <button
            type="button"
            className="btn ghost"
            onClick={async () => {
              try {
                const f = await adaptation.received(item.id);
                downloadBase64(f.data, f.mime, f.filename);
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            Переглянути підписаний скан
          </button>
          {item.can_register && (
            <div className="care-fields">
              <label>
                Номер у журналі ДСК
                <input className="input" name="number" required />
              </label>
              <label>
                Дата видачі
                <DateField aria-label="Дата видачі"
                  name="issued"
                  required
                  defaultValue={todayLocal()}
                />
              </label>
            </div>
          )}
          <div className="care-actions">
            {item.can_register && (
              <button className="btn primary" disabled={busy}>
                Підтвердити реєстрацію
              </button>
            )}
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => choose(null)}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
