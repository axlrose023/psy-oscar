import DateField from "../components/DateField.jsx";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DraftStatus } from "../components/ProfessionalDraft.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { selection } from "../api/index.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { encodeScan } from "../lib/scans.js";
import { downloadBase64 } from "../lib/downloads.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import Icon from "../components/Icon.jsx";
import RespondentPicker from "../components/RespondentPicker.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";

const states = {
  open: "Відкрита",
  paused: "Призупинена",
  closed: "Завершена",
  refused: "Участь припинено",
};
const stages = ["Підготовка", "I", "II", "III", "IV", "V"];
const actions = {
  create: "Зареєстровано справу",
  referral: "Уточнено направлення",
  attach: "Долучено матеріал",
  move_in: "Матеріал перенесено до справи",
  move_out: "Матеріал перенесено в іншу справу",
  file: "Долучено документ",
  registration: "Зареєстровано довідку",
  consent: "Зареєстровано згоду",
  refuse: "Відмова від участі",
  withdraw: "Участь припинено",
  pause: "Справу призупинено",
  resume: "Розгляд поновлено",
  stage: "Зафіксовано проведений етап",
  close: "Справу завершено",
  transfer: "Змінено відповідального",
  minutes: "Зареєстровано рішення комісії",
  annual_review: "Перевірено попередній висновок",
  outgoing_referral: "Оформлено направлення на позачерговий огляд",
  repeat_basis: "Зареєстровано підставу повторного звернення",
};
const decisions = {
  consent: "Зафіксувати згоду",
  refuse: "Зафіксувати відмову",
  withdraw: "Зафіксувати припинення участі",
  pause: "Призупинити",
  resume: "Поновити",
  stage: "Записати проведений етап",
  close: "Завершити справу",
  transfer: "Передати чинному психологу",
  minutes: "Зареєструвати підписаний протокол комісії",
  annual_review: "Перевірити попередній висновок",
  outgoing_referral: "Оформити направлення на позачерговий огляд",
  repeat_basis: "Записати підставу повторної процедури",
};
const materials = {
  event: "Захід календаря",
  interview: "Бесіда",
  assessment: "Набір тестів",
  attempt: "Тестування",
  result: "Результат тесту",
  certificate: "Довідка",
  protocol: "Протокол",
};
const isRegisteredForm = (kind) =>
  ["certificate", "signed_final", "signed_stage"].includes(kind);
const fileKinds = {
  referral: "Направлення",
  consent: "Волевиявлення респондента",
  representative: "Документ законного представника",
  autobiography: "Автобіографія",
  questionnaire: "Анкета",
  examination: "Матеріали обстеження",
  interview: "Матеріали бесіди",
  external_conclusion: "Попередній висновок іншого підрозділу",
  signed_final: "Підсумкова довідка Г.II",
  signed_stage: "Довідка другого етапу Г.III",
  protocol: "Підписаний протокол",
  other: "Інший документ",
};
function formTitle(file) {
  const label = fileKinds[file.kind];
  return label && isRegisteredForm(file.kind) && file.title !== label
    ? label + " · " + file.title
    : file.title;
}
const number = (item) =>
  item.referral.number
    ? "№ " + item.referral.number
    : "від " + fmtDate(item.opened) + " · " + item.id.slice(-6);
const materialName = (x) =>
  [
    materials[x.kind],
    x.dated && fmtDate(x.dated.slice(0, 10)),
    x.title,
    x.id.slice(-6),
  ]
    .filter(Boolean)
    .join(" · ");
const options = (list) =>
  Object.entries(list).map(([key, text]) => (
    <option key={key} value={key}>
      {text}
    </option>
  ));
const getValues = (form) => Object.fromEntries(new FormData(form));
function ReferralFields({ data = {}, dateProps }) {
  return (
    <fieldset className="care-fields">
      <label>
        Дата направлення
        <DateField aria-label="Дата направлення"
          name="dated"
          defaultValue={data.dated || ""}
          {...dateProps}
        />
      </label>
      <label>
        Номер направлення
        <input
          className="input"
          name="number"
          maxLength={200}
          defaultValue={data.number || ""}
        />
      </label>
      <label>
        Хто направив
        <input
          className="input"
          name="source"
          maxLength={200}
          defaultValue={data.source || ""}
        />
      </label>
      <label>
        Вид діяльності за направленням
        <input
          className="input"
          name="description"
          maxLength={200}
          defaultValue={data.description || ""}
        />
      </label>
      <label className="care-check">
        <input type="checkbox" name="by_phone" defaultChecked={data.by_phone} />
        Запис телефоном
      </label>
    </fieldset>
  );
}
function referral(form) {
  const d = getValues(form);
  return {
    dated: d.dated || null,
    number: d.number,
    source: d.source,
    description: d.description,
    by_phone: !!d.by_phone,
  };
}
function Header({ title, children }) {
  return (
    <header className="care-heading">
      <h1 className="page-title">{title}</h1>
      {children}
    </header>
  );
}

function CaseStatus({ state }) {
  return (
    <span className={`case-status case-status-${state}`}>{states[state]}</span>
  );
}

function CaseRegistrations() {
  const [items, load] = useState([]),
    [chosen, choose] = useState(null),
    [key, newKey] = useState(""),
    [registeredNumber, setRegisteredNumber] = useState(""),
    [err, error] = useState(""),
    [busy, working] = useState(false);
  useEffect(() => {
    let live = true;
    selection
      .pending()
      .then((r) => {
        if (live) load(r);
      })
      .catch((e) => {
        if (live) error(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!items.length && !err && !registeredNumber) return null;
  return (
    <section className="care-card care-stack">
      <h2>Довідки до реєстрації</h2>
      {registeredNumber && (
        <p role="status">Довідку зареєстровано за № {registeredNumber}.</p>
      )}
      {items.map((r) => (
        <button
          className="care-row"
          key={r.id}
          disabled={busy}
          onClick={() => {
            choose(r);
            newKey(crypto.randomUUID());
            setRegisteredNumber("");
            error("");
          }}
        >
          {formTitle(r)} · {r.recipient} · {fmtDate(r.issued)}
        </button>
      ))}
      {err && <p role="alert">{err}</p>}
      {chosen && (
        <form
          key={chosen.id}
          className="care-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = getValues(e.currentTarget);
            working(true);
            error("");
            try {
              await selection.register(chosen.id, {
                ...fields,
                request_id: key,
              });
              load((old) => old.filter((r) => r.id !== chosen.id));
              choose(null);
              setRegisteredNumber(fields.number.trim());
            } catch (x) {
              error(x.message);
            } finally {
              working(false);
            }
          }}
        >
          <button
            className="btn ghost"
            type="button"
            onClick={async () => {
              try {
                const f = await selection.packet(chosen.id);
                downloadBase64(f.data, f.mime, f.filename);
              } catch (e) {
                error(e.message);
              }
            }}
          >
            Переглянути підписаний скан
          </button>
          {chosen.can_write && (
            <>
              <div className="care-fields">
                <label>
                  Реєстраційний номер
                  <input className="input" name="number" required />
                </label>
                <label>
                  Дата реєстрації
                  <DateField aria-label="Дата реєстрації"
                    name="registered"
                    defaultValue={todayLocal()}
                    min={chosen.issued}
                    max={todayLocal()}
                    required
                  />
                </label>
              </div>
              <button className="btn primary" disabled={busy}>
                Зареєструвати довідку
              </button>
            </>
          )}
        </form>
      )}
    </section>
  );
}

function RelatedCases({ person, current, transfer = false }) {
  const [data, load] = useState([]),
    [err, error] = useState("");
  useEffect(() => {
    let live = true;
    async function find(state) {
      let all = [],
        page,
        offset = 0;
      do {
        page = await selection.list({ respondent_id: person, state, offset });
        all = all.concat(page.items);
        offset += 25;
      } while (live && page.more);
      return all;
    }
    Promise.all(
      (transfer ? ["open", "paused"] : ["closed", "refused"]).map(find),
    )
      .then((parts) => {
        if (live)
          load(
            parts
              .flat()
              .filter((c) => c.id !== current)
              .sort((a, b) => b.opened.localeCompare(a.opened)),
          );
      })
      .catch((e) => {
        if (live) error(e.message);
      });
    return () => {
      live = false;
    };
  }, [person, transfer, current]);
  if (err) return <p role="alert">{err}</p>;
  if (!data.length)
    return transfer ? <p>Інших доступних відкритих справ немає.</p> : null;
  return (
    <label>
      {transfer ? "Справа призначення" : "Попередня справа"}
      <select
        aria-label="Попередня справа"
        className="select"
        name={transfer ? "target" : "previous_id"}
        required={transfer}
      >
        <option value="">
          {transfer ? "Оберіть справу" : "Первинна процедура"}
        </option>
        {data.map((c) => (
          <option key={c.id} value={transfer ? c.id + "|" + c.revision : c.id}>
            {number(c)} · {fmtDate(c.opened)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CaseJournal() {
  const [params, setParams] = useSearchParams(),
    navigate = useNavigate();
  const person = params.get("respondent") || "",
    state = params.get("state") || "",
    offset = Math.max(0, Number(params.get("offset")) || 0);
  const since = params.get("since") || "",
    until = params.get("until") || "";
  const [list, setList] = useState(null),
    [err, error] = useState(""),
    [create, show] = useState(false),
    [owner, setOwner] = useState(person),
    [busy, working] = useState(false),
    [id, setId] = useState(() => crypto.randomUUID()),
    [dirty, mark] = useState(false);
  const ownerFilter = params.get("owner") || "";
  const query = params.toString();
  const [requestError, setRequestError] = useState("");
  useEffect(() => {
    let live = true;
    selection
      .list({
        respondent_id: person || undefined,
        owner_id: ownerFilter || undefined,
        state: state || undefined,
        since: since || undefined,
        until: until || undefined,
        offset,
      })
      .then((r) => {
        if (live) {
          setList(r);
          error("");
        }
      })
      .catch((e) => {
        if (live) {
          error(e.message);
          setList(null);
        }
      });
    return () => {
      live = false;
    };
  }, [person, state, since, until, offset, ownerFilter]);
  function filter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "offset") next.delete("offset");
    setParams(next, { replace: true });
  }
  async function save(e) {
    e.preventDefault();
    const form = e.currentTarget;
    working(true);
    setRequestError("");
    try {
      const c = await selection.create(id, {
        respondent_id: owner,
        previous_id: form.elements.previous_id?.value || null,
        referral: referral(form),
      });
      mark(false);
      show(false);
      navigate("/selection/" + c.id, {
        state: { journal: "/selection?" + query },
      });
    } catch (x) {
      setRequestError(x.message);
    } finally {
      working(false);
    }
  }
  function begin() {
    setId(crypto.randomUUID());
    setOwner(person);
    setRequestError("");
    show(true);
  }
  return (
    <div className="page selection-page selection-journal">
      <Header title="Справи ППВ">
        {list?.can_create && !create && (
          <button className="btn primary" onClick={begin}>
            Зареєструвати справу
          </button>
        )}
      </Header>
      <CaseRegistrations />
      {create && (
        <form
          className="care-card care-stack selection-create"
          onSubmit={save}
          onChange={() => mark(true)}
        >
          <h2>Реєстрація направлення</h2>
          <RespondentPicker
            value={owner}
            onChange={(v) => {
              setOwner(v);
              mark(true);
            }}
            disabled={!!person}
          />
          <ReferralFields dateProps={{ onChange: () => mark(true) }} />
          {owner && <RelatedCases key={owner} person={owner} />}
          {requestError && <p role="alert">{requestError}</p>}
          <div className="care-actions">
            <button className="btn primary" disabled={!owner || busy}>
              Зберегти справу
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                show(false);
                mark(false);
              }}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
      <UnsavedNavigationGuard when={dirty && !busy} />
      {!create && (
        <div className="case-filters" role="group" aria-label="Фільтри справ">
          <RespondentPicker
            required={false}
            label="Респондент"
            value={person}
            onChange={(v) => filter("respondent", v)}
            hint=""
          />
          {!!list?.owners.length && (
            <label className="field case-filter-owner">
              <span className="field-label">Відповідальний психолог</span>
              <select
                className="select"
                value={ownerFilter}
                onChange={(e) => filter("owner", e.target.value)}
              >
                <option value="">Усі</option>
                {list.owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field case-filter-state">
            <span className="field-label">Стан</span>
            <select
              className="select"
              value={state}
              onChange={(e) => filter("state", e.target.value)}
            >
              <option value="">Усі</option>
              {options(states)}
            </select>
          </label>
          <div className="case-filter-dates">
            {[
              ["since", "Від", since],
              ["until", "До", until],
            ].map(([key, label, value]) => (
              <label className="field" key={key}>
                <span className="field-label">{label}</span>
                <DateField aria-label={label}
                  value={value}
                  onChange={(iso) => filter(key, iso)}
                />
              </label>
            ))}
          </div>
        </div>
      )}
      {err && (
        <p className="case-list-message" role="alert">
          {err}
        </p>
      )}
      {!list && !err && (
        <p className="case-list-message" role="status">
          Завантаження…
        </p>
      )}
      {list && !list.items.length && (
        <p className="case-list-message">Справ за цим відбором немає.</p>
      )}
      {!!list?.items.length && (
        <ul className="case-list" aria-label="Справи ППВ">
          {list.items.map((c) => (
            <li key={c.id}>
              <Link
                className="case-list-link"
                to={"/selection/" + c.id}
                state={{ journal: "/selection?" + query }}
              >
                <span className="case-list-person">
                  <strong>{c.person}</strong>
                  <span>{number(c)}</span>
                </span>
                <span className="case-list-progress">
                  <CaseStatus state={c.state} />
                  <span>{c.stage ? "Етап " + stages[c.stage] : stages[0]}</span>
                </span>
                <span className="case-list-owner">{c.owner}</span>
                <Icon name="chevron" size={17} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(offset > 0 || list?.more) && (
        <div className="care-actions">
          <button
            className="btn ghost"
            disabled={!offset}
            onClick={() => filter("offset", offset - 25)}
          >
            Назад
          </button>
          <button
            className="btn ghost"
            disabled={!list?.more}
            onClick={() => filter("offset", offset + 25)}
          >
            Далі
          </button>
        </div>
      )}
    </div>
  );
}

function SourceField({ id, kind, choose }) {
  const [items, setItems] = useState(null),
    [err, error] = useState(""),
    [offset, setOffset] = useState(0);
  useEffect(() => {
    let live = true;
    selection
      .available(id, kind, offset)
      .then((x) => {
        if (live) {
          setItems(x);
          error("");
        }
      })
      .catch((e) => {
        if (live) error(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, kind, offset]);
  return (
    <>
      {err && <p role="alert">{err}</p>}
      {items?.items.length ? (
        <label>
          Матеріал
          <select
            aria-label="Матеріал"
            className="select"
            required
            name="material_id"
            defaultValue=""
            onChange={() => choose(true)}
          >
            <option value="">Оберіть запис</option>
            {items.items.map((x) => (
              <option key={x.id} value={x.id}>
                {fmtDate(x.dated.slice(0, 10))} · {x.title || materials[kind]} ·{" "}
                {x.id.slice(-6)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>{items ? "Доступних записів цього виду немає." : "Завантаження…"}</p>
      )}
      {(offset > 0 || items?.more) && (
        <div className="care-actions">
          <button
            type="button"
            disabled={!offset}
            onClick={() => setOffset(offset - 25)}
          >
            Назад
          </button>
          <button
            type="button"
            disabled={!items?.more}
            onClick={() => setOffset(offset + 25)}
          >
            Далі
          </button>
        </div>
      )}
    </>
  );
}

export function CaseDetail({ actions: openMaterial }) {
  const { id } = useParams(),
    location = useLocation(),
    navigate = useNavigate();
  const [data, load] = useState(null),
    [err, error] = useState(""),
    [mode, setMode] = useState(""),
    [dirty, mark] = useState(false),
    [busy, work] = useState(false),
    [key, setKey] = useState(() => crypto.randomUUID()),
    [kind, setKind] = useState("event"),
    [act, setAct] = useState(""),
    [fk, setFk] = useState("referral"),
    [conflict, setConflict] = useState(null),
    [notice, notify] = useState("");
  useEffect(() => {
    let live = true;
    selection
      .read(id)
      .then((r) => {
        if (live) {
          load(r);
          error("");
        }
      })
      .catch((e) => {
        if (live) error(e.message);
      });
    return () => {
      live = false;
    };
  }, [id]);
  const formRef = useRef(null);
  const [draftFields, setDraftFields] = useState({});
  const draftMode = mode === "referral" || mode === "action";
  const personalDraft = useProfessionalDraft(
    mode === "referral"
      ? "case-referral"
      : data?.review_only
        ? "case-review"
        : "case-action",
    id,
    data?.revision,
    draftFields,
    dirty && Object.keys(draftFields).length > 0,
    draftMode && !!data?.can_write,
  );
  function captureDraft(form, changed = {}) {
    mark(true);
    if (!draftMode) return;
    if (mode === "referral") setDraftFields({ ...referral(form), ...changed });
    else {
      const values = getValues(form);
      const fields = Object.fromEntries(
        [
          "action",
          "occurred",
          "basis",
          "recipient",
          "review_note",
          "signatories",
        ]
          .filter((name) => typeof values[name] === "string")
          .map((name) => [name, values[name]]),
      );
      setDraftFields({ ...fields, ...changed });
    }
  }
  function restoreDraft(fields) {
    if (mode === "action") {
      if (!allowed.includes(fields.action)) {
        error("Дія у чернетці більше недоступна для цієї справи.");
        return false;
      }
      flushSync(() => setAct(fields.action));
    }
    for (const [name, value] of Object.entries(fields)) {
      const input = formRef.current?.elements.namedItem(name);
      if (!input || ["action", "dated", "occurred"].includes(name)) continue;
      if (input.type === "checkbox") input.checked = !!value;
      else input.value = value ?? "";
    }
    captureDraft(formRef.current, fields);
  }
  const journal = location.state?.journal;
  function edit(m) {
    setMode(m);
    setDraftFields({});
    setConflict(null);
    setKey(crypto.randomUUID());
    setAct("");
    setKind("event");
    setFk("referral");
    mark(false);
    error("");
    notify("");
  }
  async function submit(e) {
    e.preventDefault();
    const f = e.currentTarget,
      d = getValues(f),
      cmd = { revision: data.revision, request_id: key };
    work(true);
    error("");
    try {
      let updated;
      if (mode === "referral")
        updated = await selection.edit(id, { ...cmd, referral: referral(f) });
      else if (mode === "move") {
        const [target_id, revision] = d.target.split("|");
        const [kind, material_id] = d.material.split("|");
        updated = await selection.move(id, {
          ...cmd,
          kind,
          material_id,
          target_id,
          target_revision: Number(revision),
          basis: d.basis,
        });
      } else if (mode === "link")
        updated = await selection.attach(id, {
          ...cmd,
          kind,
          material_id: d.material_id,
        });
      else if (mode === "file")
        updated = await selection.file(id, {
          ...cmd,
          kind: fk,
          title: d.title,
          pages: Number(d.pages),
          number: d.number || "",
          issued: d.issued,
          recipient: d.recipient || "",
          registrar_id: d.registrar_id || null,
          ...(fk === "external_conclusion" && {
            origin_unit: d.origin_unit,
            issued_by: d.issued_by,
            examined_activity: d.examined_activity,
          }),
          ...(d.source_certificate_id && {
            source_certificate_id: d.source_certificate_id,
          }),
          scan: await encodeScan(d.scan),
        });
      else
        updated = await selection.action(id, {
          ...cmd,
          action: act,
          occurred: d.occurred,
          basis: d.basis || "",
          ...(act === "annual_review" && {
            review_note: d.review_note,
            review_outcome: d.review_outcome,
            checked_version: data.annual.version,
          }),
          ...(act === "stage" &&
            data.stage === 1 && {
              documents_checked: !!d.documents_checked,
              activity_checked: !!d.activity_checked,
            }),
          ...(act === "outgoing_referral" && { recipient: d.recipient }),
          signatories:
            act === "minutes"
              ? d.signatories
                  .split("\n")
                  .map((v) => v.trim())
                  .filter(Boolean)
              : [],
          conflicts_checked: !!d.conflicts_checked,
          recording: d.recording || "unrecorded",
          document_id: d.document_id || null,
        });
      load(updated);
      edit("");
      notify("Запис збережено");
    } catch (x) {
      error(x.message);
      if (x.status === 409) {
        try {
          const current = await selection.read(id);
          if (
            current.revision !== data.revision ||
            current.annual?.version !== data.annual?.version
          )
            setConflict(current);
        } catch (readError) {
          error(readError.message);
        }
      }
    } finally {
      work(false);
    }
  }
  async function download(promise) {
    try {
      const f = await promise;
      downloadBase64(f.data, f.mime, f.filename);
    } catch (e) {
      error(e.message);
    }
  }
  if (!data)
    return (
      <div className="page selection-page">
        <p role={err ? "alert" : "status"}>{err || "Завантаження справи…"}</p>
      </div>
    );
  const editable = data.can_write && ["open", "paused"].includes(data.state);
  const endParticipation =
    data.consent.decision === "consent" ? "withdraw" : "refuse";
  let allowed =
    data.state === "paused"
      ? ["resume", endParticipation]
      : [
          "consent",
          endParticipation,
          "pause",
          "outgoing_referral",
          data.stage < 5 ? "stage" : "close",
        ];
  if (data.can_transfer) {
    allowed.push("transfer", "minutes");
  }
  if (data.can_review || data.can_transfer) {
    if (data.annual?.has_current) allowed.push("annual_review");
    if (data.previous_id || data.annual?.review_outcome === "allow")
      allowed.push("repeat_basis");
  }
  if (data.annual?.blocked)
    allowed = allowed.filter(
      (key) =>
        [
          "refuse",
          "withdraw",
          "pause",
          "transfer",
          "annual_review",
          "repeat_basis",
        ].includes(key) &&
        (key !== "repeat_basis" || data.annual.review_outcome === "allow"),
    );
  if (data.review_only)
    allowed = allowed.filter((key) =>
      ["annual_review", "repeat_basis"].includes(key),
    );
  const docKinds = {
    minutes: ["protocol", "other"],
    repeat_basis: ["protocol", "other"],
    stage: ["referral", "examination", "interview", "protocol", "other"],
    close: ["protocol"],
    consent: ["consent"],
    withdraw: ["consent"],
    refuse: ["consent"],
  };
  const book = journal?.startsWith("/selection?")
    ? journal
    : "/selection?respondent=" + data.respondent_id;
  const origin = safeReturn(location.state?.returnTo, null);
  const caseOrigin = {
    returnTo: location.pathname + location.search,
    returnState: location.state,
  };
  function backLabel() {
    if (!origin) return "До журналу справ";
    if (location.state?.fromReport) return "До звіту";
    if (origin.startsWith("/respondents/")) return "До картки респондента";
    if (origin.startsWith("/selection/")) return "До справи";
    return "Повернутися";
  }
  const typed = {
    interview: openMaterial?.onOpenInterview,
    result: openMaterial?.onOpenResult,
    certificate: openMaterial?.onOpenCertificate,
    protocol: openMaterial?.onOpenProtocol,
    event: openMaterial?.onOpenEvent,
  };
  return (
    <div className="page selection-page selection-detail">
      <Link
        className="selection-back"
        to={origin || book}
        state={origin ? location.state?.returnState : undefined}
      >
        <Icon name="chevron" size={15} />{" "}
        {backLabel()}
      </Link>
      <Header title={"Справа " + number(data)}>
        <Link
          className="btn ghost case-person-link"
          to={"/respondents/" + data.respondent_id + "?section=certificates"}
        >
          <Icon name="user" size={17} /> <span>{data.person}</span>
          <Icon name="chevron" size={15} />
        </Link>
      </Header>
      <section className="care-card case-summary" aria-label="Відомості справи">
        <div className="care-actions">
          <CaseStatus state={data.state} />
          <strong>
            {data.stage ? "Зафіксовано етап " + stages[data.stage] : stages[0]}
          </strong>
        </div>
        <dl className="case-summary-details">
          <div>
            <dt>Відповідальний психолог</dt>
            <dd>{data.owner}</dd>
          </div>
          <div>
            <dt>Направлення</dt>
            <dd>
              {data.referral.number || "Номер ще не вказано"}
              {data.referral.dated && " · " + fmtDate(data.referral.dated)}
              {data.referral.by_phone && " · Запис телефоном"}
            </dd>
            {data.referral.source && <dd>{data.referral.source}</dd>}
            {data.referral.description && <dd>{data.referral.description}</dd>}
          </div>
          {!data.review_only && (
            <div>
              <dt>Участь</dt>
              <dd>
                {data.consent.decision
                  ? actions[data.consent.decision]
                  : "Волевиявлення ще не зареєстровано"}
              </dd>
            </div>
          )}
        </dl>
        {data.annual?.has_current && (
          <div className="feedback info" role="status">
            <strong>
              Попередній висновок ППВ від {fmtDate(data.annual.latest)}
            </strong>
            <p>
              {data.annual.blocked
                ? data.annual.review_outcome === "allow"
                  ? "Долучіть підписану підставу повторної процедури."
                  : data.annual.review_outcome === "stop"
                    ? "За рішенням керівника повторну процедуру зупинено."
                    : "Перед продовженням потрібна перевірка уповноваженого керівника."
                : "Підставу повторної процедури зареєстровано."}
            </p>
          </div>
        )}
        {data.previous_id && (
          <Link to={"/selection/" + data.previous_id} state={caseOrigin}>
            Попередня справа
          </Link>
        )}
        {editable && !mode && allowed.length > 0 && (
          <div className="care-actions">
            <button className="btn primary" onClick={() => edit("action")}>
              Внести запис
            </button>
            {!data.review_only && (
              <button className="btn ghost" onClick={() => edit("referral")}>
                Уточнити направлення
              </button>
            )}
          </div>
        )}
      </section>
      {mode && (
        <form
          className="care-card care-stack"
          onSubmit={submit}
          ref={formRef}
          onChange={(e) => {
            if (!e.target.closest(".datefield")) captureDraft(e.currentTarget);
          }}
        >
          <h2>
            {
              {
                action: "Запис про процедуру",
                referral: "Реквізити направлення",
                file: "Долучити підписаний документ",
                link: "Долучити матеріал з Oscar",
                move: "Перенести матеріал до іншої справи",
              }[mode]
            }
          </h2>
          {draftMode && (
            <DraftStatus draft={personalDraft} restore={restoreDraft} />
          )}
          {mode === "referral" && <ReferralFields data={data.referral} dateProps={{
            value: "dated" in draftFields ? draftFields.dated || "" : data.referral?.dated || "",
            onChange: (dated) => captureDraft(formRef.current, { dated: dated || null }),
          }} />}
          {mode === "action" && (
            <>
              <label>
                Дія
                <select
                  aria-label="Дія"
                  name="action"
                  className="select"
                  required
                  value={act}
                  onChange={(e) => setAct(e.target.value)}
                >
                  <option value="">Оберіть дію</option>
                  {allowed.map((a) => (
                    <option key={a} value={a}>
                      {decisions[a]}
                      {a === "stage" ? " " + stages[data.stage + 1] : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Дата запису
                <DateField aria-label="Дата запису"
                  required
                  min={data.opened}
                  max={todayLocal()}
                  name="occurred"
                  value={draftFields.occurred ?? todayLocal()}
                  onChange={(occurred) => captureDraft(formRef.current, { occurred })}
                />
              </label>
              {act === "annual_review" && (
                <>
                  <label>
                    Рішення
                    <select
                      name="review_outcome"
                      className="select"
                      required
                      defaultValue=""
                    >
                      <option value="">Оберіть рішення</option>
                      <option value="allow">
                        Дозволити документований повтор
                      </option>
                      <option value="stop">Зупинити повторну процедуру</option>
                    </select>
                  </label>
                  <label>
                    Примітка до перевірки
                    <input
                      className="input"
                      name="review_note"
                      maxLength={100}
                    />
                  </label>
                </>
              )}
              {act === "outgoing_referral" && (
                <label>
                  Куди або кому направлено
                  <input
                    className="input"
                    name="recipient"
                    maxLength={200}
                    required
                  />
                </label>
              )}
              {act === "stage" && data.stage === 1 && (
                <fieldset>
                  <legend>Допуск до етапу II</legend>
                  <label className="care-check">
                    <input type="checkbox" name="documents_checked" required />
                    Комплект документів перевірено
                  </label>
                  <label className="care-check">
                    <input type="checkbox" name="activity_checked" required />
                    Попередній ППВ за видом діяльності перевірено
                  </label>
                </fieldset>
              )}
              {docKinds[act] && (
                <label>
                  Документ у справі
                  <select
                    aria-label="Документ у справі"
                    key={act}
                    className="select"
                    name="document_id"
                    required
                    defaultValue=""
                  >
                    <option value="">Оберіть документ</option>
                    {data.files
                      .filter((x) => docKinds[act].includes(x.kind))
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {formTitle(x)} · {fmtDate(x.issued)}
                        </option>
                      ))}
                  </select>
                  {!data.files.some((x) => docKinds[act].includes(x.kind)) && (
                    <small>
                      Спочатку долучіть відповідний документ до опису справи.
                    </small>
                  )}
                </label>
              )}
              {act === "minutes" && (
                <>
                  <label>
                    Підписанти протоколу, по одному на рядок
                    <textarea
                      className="input"
                      name="signatories"
                      rows="3"
                      required
                    />
                  </label>
                  <label className="care-check">
                    <input type="checkbox" name="conflicts_checked" required />
                    Перевірено відсутність конфлікту інтересів
                  </label>
                </>
              )}
              {act === "consent" && (
                <label>
                  Згода на аудіо- та відеофіксацію
                  <select
                    aria-label="Згода на аудіо- та відеофіксацію"
                    className="select"
                    name="recording"
                    defaultValue="unrecorded"
                  >
                    <option value="unrecorded">Не вказано</option>
                    <option value="agreed">Надано окрему згоду</option>
                    <option value="declined">Відмова від фіксації</option>
                  </select>
                </label>
              )}
              {act !== "annual_review" && (
                <label>
                  Підстава
                  <input
                    className="input"
                    name="basis"
                    maxLength={200}
                    required={[
                      "stage",
                      "pause",
                      "transfer",
                      "minutes",
                      "repeat_basis",
                      "outgoing_referral",
                    ].includes(act)}
                  />
                </label>
              )}
            </>
          )}
          {mode === "move" && (
            <>
              <label>
                Матеріал з опису
                <select
                  className="select"
                  name="material"
                  required
                  defaultValue=""
                >
                  <option value="">Оберіть матеріал</option>
                  {data.materials.map((x) => (
                    <option key={x.kind + x.id} value={x.kind + "|" + x.id}>
                      {materialName(x)}
                    </option>
                  ))}
                </select>
              </label>
              <RelatedCases person={data.respondent_id} current={id} transfer />
              <label>
                Підстава перенесення
                <input
                  className="input"
                  required
                  maxLength={200}
                  name="basis"
                />
              </label>
            </>
          )}
          {mode === "link" && (
            <>
              <label>
                Вид матеріалу
                <select
                  aria-label="Вид матеріалу"
                  className="select"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  {options(materials)}
                </select>
              </label>
              <SourceField key={kind} id={id} kind={kind} choose={mark} />
            </>
          )}
          {mode === "file" && (
            <>
              <div className="care-fields">
                <label>
                  Вид документа
                  <select
                    aria-label="Вид документа"
                    className="select"
                    value={fk}
                    onChange={(e) => setFk(e.target.value)}
                  >
                    {Object.entries(fileKinds).map(([value, label]) => (
                      <option
                        key={value}
                        value={value}
                        disabled={
                          (isRegisteredForm(value) &&
                            !data.registrars.length) ||
                          (data.annual?.blocked &&
                            ![
                              "external_conclusion",
                              "protocol",
                              "consent",
                              "representative",
                              "referral",
                              "other",
                            ].includes(value))
                        }
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                  {!data.registrars.length && (
                    <span className="hint">
                      Для передання підписаної довідки Г.II або Г.III потрібен
                      призначений діловод.
                    </span>
                  )}
                </label>
                {isRegisteredForm(fk) &&
                  data.materials.some((m) => m.kind === "certificate") && (
                    <label>
                      Пов’язаний висновок ППВ
                      <select
                        className="select"
                        name="source_certificate_id"
                        defaultValue=""
                      >
                        <option value="">Не встановлено</option>
                        {data.materials
                          .filter((m) => m.kind === "certificate")
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {materialName(m)}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                {fk === "external_conclusion" && (
                  <>
                    <label>
                      Підрозділ, що видав висновок
                      <input
                        className="input"
                        name="origin_unit"
                        required
                        maxLength={200}
                      />
                    </label>
                    <label>
                      Вид діяльності у висновку
                      <input
                        className="input"
                        name="examined_activity"
                        maxLength={200}
                      />
                    </label>
                    <label>
                      Хто видав, якщо вказано
                      <input
                        className="input"
                        name="issued_by"
                        maxLength={200}
                      />
                    </label>
                  </>
                )}
                <label>
                  Назва
                  <input
                    className="input"
                    name="title"
                    required
                    maxLength={200}
                  />
                </label>
                <label>
                  Дата документа
                  <DateField aria-label="Дата документа"
                    max={todayLocal()}
                    name="issued"
                    onChange={() => mark(true)}
                    defaultValue={todayLocal()}
                    required
                  />
                </label>
                <label>
                  Обліковий номер
                  <input
                    className="input"
                    name="number"
                    disabled={isRegisteredForm(fk)}
                  />
                </label>
                <label>
                  Кількість сторінок
                  <input
                    className="input"
                    type="number"
                    name="pages"
                    min="1"
                    max="9999"
                    required
                  />
                </label>
                {isRegisteredForm(fk) && (
                  <label>
                    Передати діловоду
                    <select
                      aria-label="Передати діловоду"
                      className="select"
                      name="registrar_id"
                      required
                      defaultValue=""
                    >
                      <option value="">Оберіть діловода</option>
                      {data.registrars.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {isRegisteredForm(fk) && (
                  <label>
                    Отримувач
                    <input className="input" required name="recipient" />
                  </label>
                )}
              </div>
              <label>
                Скан PDF або JPEG
                <input
                  name="scan"
                  type="file"
                  accept="application/pdf,image/jpeg"
                  required
                />
              </label>
            </>
          )}
          {conflict && (
            <section className="care-stack">
              <strong>
                Актуальна редакція {conflict.revision} ·{" "}
                {states[conflict.state]}
              </strong>
              <span>
                {conflict.history.at(-1)?.author} ·{" "}
                {actions[conflict.history.at(-1)?.action]}
              </span>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  load(conflict);
                  setConflict(null);
                  setKey(crypto.randomUUID());
                  error("");
                  if (!["open", "paused"].includes(conflict.state)) edit("");
                }}
              >
                Прийняти актуальну редакцію
              </button>
            </section>
          )}
          {err && <p role="alert">{err}</p>}
          <div className="care-actions">
            <button className="btn primary" disabled={busy || !!conflict}>
              Зберегти запис
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => edit("")}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
      <UnsavedNavigationGuard
        when={dirty && !busy && (mode !== "referral" || !personalDraft.saved)}
      />
      {!mode && err && <p role="alert">{err}</p>}
      {notice && <p role="status">{notice}</p>}
      <section className="care-card case-inventory">
        <h2>Опис справи</h2>
        {!data.files.length && !data.materials.length && (
          <p className="case-inventory-empty">
            Документів і матеріалів ще немає.
          </p>
        )}
        {data.files.map((x) => (
          <button
            key={x.id}
            className="care-row"
            onClick={() => download(selection.original(id, x.id))}
          >
            {formTitle(x)} · {fmtDate(x.issued)} · {x.pages} стор.{" "}
            {x.number && " · № " + x.number}
            {x.awaiting && " · Передано на реєстрацію"}
            {x.origin_unit &&
              " · " +
                [x.origin_unit, x.examined_activity, x.issued_by]
                  .filter(Boolean)
                  .join(" · ")}
          </button>
        ))}
        {data.materials.map((x) => (
          <div key={x.kind + x.id}>
            {typed[x.kind] || ["assessment", "attempt"].includes(x.kind) ? (
              <button
                className="btn ghost"
                onClick={() =>
                  x.kind === "assessment"
                    ? navigate("/assessments/" + x.id, {
                        state: caseOrigin,
                      })
                    : x.kind === "attempt"
                      ? navigate("/questionnaires/" + x.id, {
                          state: caseOrigin,
                        })
                      : typed[x.kind](x.id)
                }
              >
                {materialName(x)}
              </button>
            ) : (
              <span>{materialName(x)}</span>
            )}
          </div>
        ))}
        {!data.review_only && (
          <div className="case-inventory-actions">
            {editable && !mode && (
              <div className="care-actions">
                <button className="btn ghost" onClick={() => edit("file")}>
                  Долучити скан
                </button>
                {data.can_transfer && !!data.materials.length && (
                  <button className="btn ghost" onClick={() => edit("move")}>
                    Перенести матеріал
                  </button>
                )}
                <button
                  className="btn ghost"
                  disabled={data.annual?.blocked}
                  onClick={() => edit("link")}
                >
                  Обрати матеріал з Oscar
                </button>
              </div>
            )}
            <div className="care-actions">
              <button
                className="btn ghost"
                onClick={() => download(selection.form(id, "I"))}
              >
                Бланк згоди Г.I
              </button>
              <button
                className="btn ghost"
                onClick={() => download(selection.form(id, "IV"))}
              >
                Проєкт протоколу Г.IV
              </button>
            </div>
          </div>
        )}
      </section>
      <details className="care-card case-history">
        <summary>Історія справи</summary>
        {data.history
          .slice()
          .reverse()
          .map((e) => (
            <p key={e.revision}>
              {fmtDate(e.occurred)} · {actions[e.action]} · {e.author}
              {e.review_outcome &&
                (e.review_outcome === "allow"
                  ? " · Дозволено"
                  : " · Зупинено")}{" "}
              {e.review_note} {e.recipient}
              {e.basis && " · " + e.basis}
              {e.signatories?.length > 0 && " · " + e.signatories.join(", ")}
            </p>
          ))}
      </details>
    </div>
  );
}
