import { useReadKey, useUrlParams } from "../hooks/useListView.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import LoadError from "../components/LoadError.jsx";
import { useGuidance, useGuidanceAction } from "../help/guidance-context.js";
import { selectionAssignmentHelp } from "../help/articles.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import DateField from "../components/DateField.jsx";
import FilePicker from "../components/FilePicker.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DraftStatus } from "../components/ProfessionalDraft.jsx";
import { useProfessionalDraft } from "../lib/use-professional-draft.js";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { selection } from "../api/index.js";
import { fmtDate, todayLocal } from "../lib/people.js";
import { accessUnchanged, readErrorMessage } from "../lib/request-errors.js";
import { focusElsewhere, useOpenedRow } from "../lib/focus.js";
import useRetryLoad from "../lib/use-retry-load.js";
import { encodeScan } from "../lib/scans.js";
import { downloadBase64 } from "../lib/downloads.js";
import { safeReturn } from "../lib/clinical-workflow.jsx";
import Icon from "../components/Icon.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import RespondentPicker from "../components/RespondentPicker.jsx";
import UnsavedNavigationGuard from "../components/UnsavedNavigationGuard.jsx";

const states = {
  open: "Відкрита",
  paused: "Призупинена",
  closed: "Завершена",
  refused: "Участь припинено",
};
const reviewActions = ["annual_review", "repeat_basis"];
const stages = ["Підготовка", "I", "II", "III", "IV", "V"];
const actions = {
  create: "Зареєстровано справу",
  referral: "Уточнено направлення",
  attach: "Долучено матеріал",
  material_created: "Створено й долучено матеріал",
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
  resume: "Поновити участь",
  stage: "Зафіксувати етап",
  close: "Закрити справу",
  transfer: "Передати чинному психологу",
  minutes: "Зареєструвати підписаний протокол комісії",
  annual_review: "Перевірити попередній висновок",
  outgoing_referral: "Оформити направлення на позачерговий огляд",
  repeat_basis: "Зафіксувати підставу повтору",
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
  certificate: "Довідка ППВ",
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
        <span>Дата направлення</span>
        <DateField aria-label="Дата направлення"
          name="dated"
          defaultValue={data.dated || ""}
          {...dateProps}
        />
      </label>
      <label>
        <span>Номер направлення</span>
        <input
          className="input"
          name="number"
          maxLength={200}
          defaultValue={data.number || ""}
        />
      </label>
      <label>
        <span>Хто направив</span>
        <input
          className="input"
          name="source"
          maxLength={200}
          defaultValue={data.source || ""}
        />
      </label>
      <label>
        <span>Вид діяльності за направленням</span>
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

function repeatStatus({ phase, has_basis_document, redecision }) {
  if (phase === "awaiting_decision")
    return redecision ? "Потрібне повторне рішення" : "Очікує рішення керівника";
  if (phase === "awaiting_basis")
    return has_basis_document
      ? "Очікує фіксації підстави керівником"
      : "Очікує підписаного протоколу";
  if (phase === "stopped") return "Повтор зупинено за рішенням керівника";
  if (phase === "cleared") return "Підставу зафіксовано";
  return null;
}

const pendingCertificates = () => selection.pending();
function CaseRegistrations() {
  const guidanceAction = useGuidanceAction();
  const { data, error: loadError, loading, retried, retry, update } = useRetryLoad(pendingCertificates);
  const items = data || [];
  const [chosen, choose] = useState(null),
    [key, newKey] = useState(""),
    [registeredNumber, setRegisteredNumber] = useState(""),
    [err, error] = useState(""),
    [busy, working] = useState(false);
  if (!items.length && !loadError && !retried && !err && !registeredNumber) return null;
  return (
    <section className="care-card care-stack">
      <h2>Довідки до реєстрації</h2>
      <GuideTrigger topic="registry" capabilities={{ selectionRegister: !!chosen?.can_write, registryGuidance: !!chosen?.can_write }} />
      <GuideSlot goals="registry" record="certificate" recordId={chosen?.id}
        action={registeredNumber ? "Довідку зареєстровано. Звірте номер."
          : "Звірте скан. Вкажіть номер і дату та натисніть «Зареєструвати довідку»."} />
      {registeredNumber && (
        <p role="status">Довідку зареєстровано за № {registeredNumber}.</p>
      )}
      <StableResults label="Довідки до реєстрації" className="care-stack" pending={loading}>
      {loadError && <LoadError message={loadError} onRetry={retry} />}
      {loading && <p role="status">Завантаження довідок…</p>}
      {data && !items.length && !registeredNumber && <p>Довідок до реєстрації немає.</p>}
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
      </StableResults>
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
              const confirm = guidanceAction("registry.commit");
              await selection.register(chosen.id, {
                ...fields,
                request_id: key,
              });
              confirm({ certificate: chosen.id });
              update((old) => old.filter((r) => r.id !== chosen.id));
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
        page = await selection.list({ respondent_id: person, state, offset, ordinary_only: true });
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
  const guidance = useGuidance();
  const guidedReview = guidance?.run?.goal.id === "review";
  const guidanceAction = useGuidanceAction();
  const [params, edit] = useUrlParams(),
    navigate = useNavigate(),
    location = useLocation();
  const person = params.get("respondent") || "",
    state = params.get("state") || "",
    offset = Math.max(0, Number(params.get("offset")) || 0);
  const since = params.get("since") || "",
    until = params.get("until") || "";
  const [result, setResult] = useState(null),
    [attempt, setAttempt] = useState(0),
    [registrationRequest, setRegistrationRequest] = useState(null),
    [owner, setOwner] = useState(person),
    [busy, working] = useState(false),
    [id, setId] = useState(() => crypto.randomUUID()),
    [dirty, mark] = useState(false);
  const ownerFilter = params.get("owner") || "";
  const review = params.get("review") || "";
  const query = params.toString();
  const request = useReadKey(JSON.stringify([person, ownerFilter, state, since, until, offset, review, attempt]));
  const list = result?.request === request ? result.list : null;
  const invalidPeriod = !!(since && until && since > until);
  const err = invalidPeriod ? "Дата «До» має бути не раніше дати «Від»."
    : result?.request === request ? result.error : "";
  const latestList = result?.latestList;
  // The toolbar belongs to the respondent. A click during a refresh belongs
  // to that read only: wait for its approval before mounting any form fields.
  const canCreate = result?.latestPerson === person && latestList?.can_create && latestList.writes_enabled !== false;
  const requested = registrationRequest === request;
  const checkingAccess = requested && !list && !err;
  const create = requested && canCreate && !!list;
  const emptyNotice = <p className="case-list-message">Справ за цим відбором немає.</p>;
  const listSection = useRef(null);
  const listTitle = useRef(null);
  // React detaches the ref before a permission-dependent filter disappears.
  const filterFocus = useCallback((node) => () => {
    if (node.contains(document.activeElement)) listTitle.current?.focus({ preventScroll: true });
  }, []);
  const focusedReturn = useRef(false);
  const [openedCase, rememberOpened] = useOpenedRow();
  const returnFrom = openedCase || location.state?.selectionReturn;
  const unavailableReview = review && list?.can_review_selection === false;
  const emptyPage = list && !list.items.length && offset > 0 && !!returnFrom && !unavailableReview;
  const [requestError, setRequestError] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pendingCreate, setPendingCreate] = useState(null);
  const submitting = useRef(false);
  const selectionPerson = location.state?.selectionPerson;
  const returnPath = safeReturn(location.state?.returnTo, null);
  const destination = returnPath ? new URL(returnPath, window.location.origin) : null;
  const fromPerson = typeof selectionPerson === "string"
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(selectionPerson)
    && destination?.origin === window.location.origin
    && (destination.pathname === "/respondents/" + selectionPerson
      || destination.pathname === "/respondents" && destination.searchParams.get("dossier") === selectionPerson);
  const registerButton = useRef(null);
  const focusRegistration = useCallback((node) => { node?.focus(); }, []);
  const registrationForm = useRef(null);
  useEffect(() => {
    if (invalidPeriod) return;
    let live = true;
    selection
      .list({
        respondent_id: person || undefined,
        owner_id: ownerFilter || undefined,
        state: state || undefined,
        since: since || undefined,
        until: until || undefined,
        offset,
        review: review || undefined,
      })
      .then((list) => {
        if (live) setResult({ request, list, latestList: list, latestPerson: person });
      })
      .catch((e) => {
        if (live) setResult((old) => ({
          ...old, request, list: null, error: readErrorMessage(e),
          latestList: accessUnchanged(e) || e.status === 422 ? old?.latestList : null,
        }));
      });
    return () => {
      live = false;
    };
  }, [request, person, state, since, until, offset, ownerFilter, review, invalidPeriod]);
  useEffect(() => {
    if (!emptyPage) return;
    const previous = Math.max(0, offset - 25);
    edit((next) => {
      if (previous) next.set("offset", previous);
      else next.delete("offset");
    }, { ...location.state, selectionReturn: { id: returnFrom.id } });
  }, [emptyPage, offset, edit, location.state, returnFrom]);
  useEffect(() => {
    if (!list || emptyPage || !returnFrom || focusedReturn.current) return;
    focusedReturn.current = true;
    if (focusElsewhere(listSection.current)) return;
    const rows = Array.from(listSection.current.querySelectorAll(".case-list-link"));
    const target = rows.find((row) => row.dataset.caseId === returnFrom.id)
      || rows[returnFrom.index]
      || listTitle.current;
    target.focus();
  }, [list, emptyPage, returnFrom]);
  function filter(key, value) {
    edit((next) => {
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== "offset") next.delete("offset");
    });
  }
  function resetRestrictedFilters() {
    edit((next) => {
      if (!latestList?.owners.length) next.delete("owner");
      if (!latestList?.can_review_selection) next.delete("review");
      next.delete("offset");
    });
  }
  function journalState(index = 0) {
    return {
      journal: "/selection?" + query,
      journalState: location.state,
      journalIndex: index,
    };
  }
  async function save(e) {
    e.preventDefault();
    if (!create || submitting.current) return;
    submitting.current = true;
    const confirm = guidanceAction("case.create");
    const form = e.currentTarget;
    const body = pendingCreate || {
      respondent_id: owner,
      previous_id: form.elements.previous_id?.value || null,
      referral: referral(form),
    };
    working(true);
    setRequestError(null);
    try {
      const c = await selection.create(id, body);
      confirm({ case: c.id });
      mark(false);
      setRegistrationRequest(null);
      rememberOpened({ id: c.id, index: 0 });
      navigate("/selection/" + c.id, {
        state: journalState(),
      });
    } catch (x) {
      const uncertain = !x.status || x.status >= 500;
      const needsAssignment = x.status === 403 && x.message === "Потрібне чинне закріплення за ППВ";
      // This denial precedes the server's lookup by key, so it cannot resolve an earlier lost response.
      setPendingCreate(uncertain ? body : needsAssignment ? pendingCreate : null);
      setRequestError({
        needsAssignment,
        message: needsAssignment ? selectionAssignmentHelp
          : uncertain ? "Результат збереження невідомий. Повторіть той самий запит." : x.message,
      });
    } finally {
      submitting.current = false;
      working(false);
    }
  }
  function begin() {
    if (checkingAccess) return;
    setId(crypto.randomUUID());
    setOwner(person);
    setRequestError(null);
    setPendingCreate(null);
    setRegistrationRequest(request);
  }
  function changeOwner(value) {
    flushSync(() => {
      setOwner(value);
      setRequestError(null);
      mark(true);
    });
    if (value) {
      registrationForm.current?.querySelector(".picker-chosen button")?.focus();
    }
  }
  function cancel() {
    flushSync(() => {
      setRegistrationRequest(null);
      mark(false);
    });
    registerButton.current?.focus();
  }
  return (
    <div className="page selection-page selection-journal">
      {fromPerson && (
        <Link className="selection-back" to={returnPath} state={location.state?.returnState}>
          <Icon name="chevron" size={15} /> До картки респондента
        </Link>
      )}
      <Header title="Справи ППВ">
        <GuideSlot ambient goals="case review" enabled={!create}
          target={!guidedReview && canCreate ? "case.create" : undefined}
          action={guidedReview ? "Виберіть «Повторне ППВ» та відкрийте потрібну справу в журналі."
            : !latestList && !err ? "Дочекайтеся завантаження журналу справ."
            : canCreate ? "Натисніть «Зареєструвати справу» або відкрийте наявну зі списку."
            : "Перевірте список. Якщо реєстрація недоступна, звірте закріплення ППВ та права."} />
        <GuideTrigger topic={review ? "selection-review" : "selection"} capabilities={{ selectionCreate: !!canCreate }} />
        {canCreate && !create && (
          <button data-guide="case.create" className="btn primary" ref={registerButton} disabled={!!err}
            aria-busy={checkingAccess || undefined} onClick={begin}
            onBlur={() => { if (checkingAccess) setRegistrationRequest(null); }}>
            {checkingAccess ? "Перевіряємо доступ…" : "Зареєструвати справу"}
          </button>
        )}
      </Header>
      <CaseRegistrations />
      {latestList?.writes_enabled === false && (
        <p className="feedback info" role="status">Запис справ призупинено</p>
      )}
      {create && (
        <form
          className="care-card care-stack selection-create"
          ref={registrationForm}
          aria-labelledby="selection-create-title"
          onSubmit={save}
          onChange={() => mark(true)}
        >
          <h2 id="selection-create-title" ref={focusRegistration} tabIndex={-1}>
            Реєстрація направлення
          </h2>
          <fieldset className="care-stack case-registration-fields" disabled={busy || !!pendingCreate}>
            <RespondentPicker
              value={owner}
              onChange={changeOwner}
              disabled={!!person}
            />
            <ReferralFields dateProps={{ onChange: () => mark(true) }} />
            {owner && <RelatedCases key={owner} person={owner} />}
            <p className="hint">Перевірка чинних висновків діє і без вибору попередньої справи.</p>
          </fieldset>
          <GuideSlot ambient goals="case" number={2} priority={25} target={owner && !requestError?.needsAssignment ? "case.save" : undefined}
            action={requestError?.needsAssignment ? "Перевірте повідомлення про закріплення ППВ."
              : pendingCreate ? "Натисніть «Повторити збереження», щоб підтвердити ту саму реєстрацію."
              : owner ? "Звірте реквізити направлення та натисніть «Зберегти справу»." : "Знайдіть і виберіть респондента у формі."}
            expected={!requestError?.needsAssignment ? "Після підтвердження відкриється зареєстрована справа." : undefined} />
          {requestError && <p role="alert">{requestError.message}</p>}
          <div className="care-actions">
            <button data-guide="case.save" className="btn primary" disabled={!owner || busy}>
              {pendingCreate ? "Повторити збереження" : "Зберегти справу"}
            </button>
            <button type="button" className="btn ghost" disabled={busy}
              onClick={() => dirty || pendingCreate ? setConfirmCancel(true) : cancel()}>
              Скасувати
            </button>
          </div>
        </form>
      )}
      {confirmCancel && (
        <ConfirmDialog title="Скасувати реєстрацію?"
          message={pendingCreate ? "Перевірте журнал, щоб дізнатися результат збереження." : "Введені реквізити буде втрачено."}
          confirmText="Закрити форму"
          onCancel={() => setConfirmCancel(false)}
          onConfirm={() => { setConfirmCancel(false); cancel(); }}
        />
      )}
      <UnsavedNavigationGuard when={(dirty || !!pendingCreate) && !busy} />
      {!create && (
        <div className="case-filters" role="group" aria-label="Фільтри справ">
          <RespondentPicker
            required={false}
            label="Респондент"
            value={person}
            onChange={(v) => filter("respondent", v)}
            hint=""
          />
          {!!latestList?.owners.length && (
            <label ref={filterFocus} className="field case-filter-owner">
              <span className="field-label">Відповідальний психолог</span>
              <select
                className="select"
                value={ownerFilter}
                onChange={(e) => filter("owner", e.target.value)}
              >
                <option value="">Усі</option>
                {latestList.owners.map((o) => (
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
          {latestList?.can_review_selection && (
            <label ref={filterFocus} className="field case-filter-review">
              <span className="field-label">Повторне ППВ</span>
              <select aria-label="Повторне ППВ" className="select" value={review} onChange={(e) => filter("review", e.target.value)}>
                <option value="">Усі справи</option>
                <option value="mine">На моєму контролі</option>
                <option value="decision">Очікує мого рішення</option>
              </select>
            </label>
          )}
          <div className="case-filter-dates">
            {[
              ["since", "Від", since],
              ["until", "До", until],
            ].map(([key, label, value]) => (
              <label className="field" key={key}>
                <span className="field-label">{label}</span>
                <DateField aria-label={label}
                  aria-invalid={invalidPeriod || undefined}
                  aria-describedby={invalidPeriod ? "case-filter-error" : undefined}
                  value={value}
                  onChange={(iso) => filter(key, iso)}
                />
              </label>
            ))}
          </div>
        </div>
      )}
      <section className="case-journal-list" aria-labelledby="case-journal-title" ref={listSection}>
        <h2 id="case-journal-title" tabIndex={-1} ref={listTitle}>Журнал справ</h2>
        <StableResults label="Перелік справ" holdScroll scope={person} previewItems={!invalidPeriod && result?.list?.items} pending={(!list || !!emptyPage) && !err}>
        {err && (
          <div className="care-actions">
            <p className="case-list-message" role="alert" id="case-filter-error">{err}</p>
            {!invalidPeriod && (
              <button data-results-nav className="btn ghost" onClick={() => setAttempt(attempt + 1)}>Повторити</button>
            )}
            {((review && !latestList?.can_review_selection) || (ownerFilter && !latestList?.owners.length)) && (
              <button data-results-nav className="btn ghost" onClick={resetRestrictedFilters}>Скинути недоступні фільтри</button>
            )}
          </div>
        )}
        {(!list || emptyPage) && !err && (
          <FilterLoading>Завантаження…</FilterLoading>
        )}
        {list && !list.items.length && !emptyPage && (
          <div className="care-actions">
            {emptyNotice}
            {review && !list.can_review_selection && (
              <button className="btn ghost" onClick={() => filter("review", "")}>Усі справи</button>
            )}
          </div>
        )}
        {!!list?.items.length && (
          <ul className="case-list" aria-labelledby="case-journal-title">
            {list.items.map((c, index) => (
              <li key={c.id}>
                <Link
                  className="case-list-link"
                  to={"/selection/" + c.id}
                  state={journalState(index)}
                  onClick={() => rememberOpened({ id: c.id, index })}
                  data-case-id={c.id}
                >
                  <span className="case-list-person">
                    <strong>{c.person}</strong>
                    <span>{number(c).replace(/^№ /, "№\u00a0")}{c.referral.number && " · " + fmtDate(c.opened)}</span>
                  </span>
                  <span className="case-list-progress">
                    <CaseStatus state={c.state} />
                    <span>{c.stage ? "Етап " + stages[c.stage] : stages[0]}</span>
                    {repeatStatus(c) && <span className="case-list-review">{repeatStatus(c)}</span>}
                  </span>
                  <span className="case-list-owner">
                    <span>Психолог</span>
                    {c.owner}
                  </span>
                  <Icon name="chevron" size={17} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list && !unavailableReview && (offset > 0 || list.more) && (
          <div className="care-actions">
            <button
              data-results-nav className="btn ghost"
              disabled={!offset}
              onClick={() => filter("offset", offset - 25)}
            >
              Назад
            </button>
            <button
              data-results-nav className="btn ghost"
              disabled={!list?.more}
              onClick={() => filter("offset", offset + 25)}
            >
              Далі
            </button>
          </div>
        )}
        </StableResults>
      </section>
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
            className="btn ghost small"
            disabled={!offset}
            onClick={() => setOffset(offset - 25)}
          >
            Назад
          </button>
          <button
            type="button"
            className="btn ghost small"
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
  const guidanceAction = useGuidanceAction();
  const guidance = useGuidance();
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
    [pendingAction, setPendingAction] = useState(null),
    [notice, notify] = useState(""),
    [chooseMaterial, setChooseMaterial] = useState(false),
    [materialOpen, setMaterialOpen] = useState(false),
    [savedMaterial, setSavedMaterial] = useState(null);
  const materialChoice = useRef(null);
  const inventoryTitle = useRef(null);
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
  const formTitleRef = useRef(null);
  const formTrigger = useRef(null);
  const savedMessage = useRef(null);
  useEffect(() => {
    if (savedMaterial) {
      (document.getElementById("case-material-" + savedMaterial) || inventoryTitle.current)?.focus();
    } else if (notice) savedMessage.current?.focus();
  }, [notice, savedMaterial]);
  useEffect(() => {
    if (chooseMaterial) materialChoice.current?.focus();
  }, [chooseMaterial]);
  useEffect(() => {
    if (mode) formTitleRef.current?.focus();
  }, [mode]);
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
      if (!editable || !allowed.includes(fields.action)) {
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
  const signedCertificateMode = mode === "signed-certificate";
  const fileMode = mode === "file" || signedCertificateMode;
  function createMaterial(kind) {
    setChooseMaterial(false);
    setSavedMaterial(null);
    notify("");
    setMaterialOpen(true);
    openMaterial.onCreateCaseMaterial({
      kind,
      case: data,
      number: number(data),
      onCancel: () => {
        setMaterialOpen(false);
        document.getElementById("case-create-material")?.focus();
      },
      onSaved: ({ case: updated, material_id }) => {
        if (updated.id !== id) return;
        setMaterialOpen(false);
        load(updated);
        const inInventory = updated.materials.some((item) => item.id === material_id);
        notify(inInventory ? "Матеріал збережено й долучено" : "Матеріал збережено. У поточному описі його вже немає.");
        if (inInventory) setSavedMaterial(material_id);
      },
    });
  }
  function edit(m, { action = "", file = "referral", trigger = m } = {}) {
    if (m) formTrigger.current = "case-" + trigger;
    setMode(m);
    setChooseMaterial(false);
    setSavedMaterial(null);
    setDraftFields({});
    setConflict(null);
    setKey(crypto.randomUUID());
    setAct(action);
    setKind("event");
    setFk(file);
    setPendingAction(null);
    mark(false);
    error("");
    notify("");
  }
  async function submit(e) {
    e.preventDefault();
    if (!editable || busy || conflict || (mode === "action" && !allowed.includes(act))) return;
    const confirm = guidanceAction("case.change");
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
      else if (fileMode)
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
      else {
        const body = pendingAction || {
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
        };
        if (reviewActions.includes(act)) setPendingAction(body);
        updated = await selection.action(id, body);
      }
      if (updated?.revision !== data.revision) confirm({ case: id });
      load(updated);
      edit("");
      notify("Запис збережено");
    } catch (x) {
      error(x.message);
      if (x.status >= 400 && x.status < 500) setPendingAction(null);
      if ([403, 404, 409].includes(x.status)) {
        try {
          const current = await selection.read(id);
          if (
            current.revision !== data.revision ||
            current.annual?.version !== data.annual?.version ||
            current.can_review !== data.can_review ||
            current.review_only !== data.review_only ||
            current.can_write !== data.can_write ||
            current.archived !== data.archived
          )
            setConflict(current);
        } catch (readError) {
          if (readError.status === 404) load(null);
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
  const active = !data.archived && ["open", "paused"].includes(data.state);
  const editable = data.can_write && active;
  const annual = data.annual;
  const status = active && annual ? repeatStatus(annual) : null;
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
  if (data.can_review) {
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
    allowed = allowed.filter((key) => reviewActions.includes(key));
  let nextStep;
  if (annual?.phase === "awaiting_decision" && data.can_review)
    nextStep = { action: "annual_review" };
  else if (annual?.phase === "awaiting_basis") {
    if (annual.has_basis_document && data.can_review) nextStep = { action: "repeat_basis" };
    else if (!annual.has_basis_document && !data.review_only) nextStep = { file: "protocol" };
  } else if (!annual?.blocked && !data.review_only) {
    if (allowed.includes("resume")) nextStep = { action: "resume" };
    else if (!data.referral.number || !data.referral.dated ||
      (data.stage === 1 && !data.referral.description?.trim())) nextStep = { referral: true };
    else if (data.consent.decision !== "consent") {
      nextStep = data.files.some((file) => file.kind === "consent")
        ? { action: "consent" } : { file: "consent" };
    } else if (allowed.includes("stage"))
      nextStep = { action: "stage", label: "Зафіксувати етап " + stages[data.stage + 1] };
    else if (allowed.includes("close"))
      nextStep = data.files.some((file) => file.kind === "protocol")
        ? { action: "close" } : { file: "protocol" };
  }
  const docKinds = {
    minutes: ["protocol", "other"],
    repeat_basis: data.review_only ? ["protocol"] : ["protocol", "other"],
    stage: ["referral", "examination", "interview", "protocol", "other"],
    close: ["protocol"],
    consent: ["consent"],
    withdraw: ["consent"],
    refuse: ["consent"],
  };
  const book = safeReturn(journal, "").startsWith("/selection?")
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
    if (origin.startsWith("/respondents/") || (origin.startsWith("/respondents?") &&
      new URLSearchParams(origin.split("?")[1]).get("dossier") === data.respondent_id))
      return "До картки респондента";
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
  const reviewFinished = annual?.phase === "cleared" || annual?.phase === "stopped";
  const reviewWaiting = annual?.phase === "awaiting_basis" && !annual.has_basis_document;
  const canAttachReviewProtocol = reviewWaiting && nextStep?.file === "protocol";
  return (
    <div className="page selection-page selection-detail">
      <GuideSlot goals="review" number={5} record="case" recordId={id}
        enabled={reviewFinished && !mode} priority={25} target="review.back"
        action={`${annual?.phase === "cleared" ? "Підставу зафіксовано." : "Рішення збережено."} Натисніть «${backLabel()}».`} />
      <Link
        data-guide="review.back"
        className="selection-back"
        to={origin || book}
        state={origin ? location.state?.returnState : {
          ...location.state?.journalState,
          selectionReturn: { id, index: location.state?.journalIndex },
        }}
      >
        <Icon name="chevron" size={15} />{" "}
        {backLabel()}
      </Link>
      <Header title={"Справа " + number(data)}>
        <GuideSlot ambient goals="case review" record="case" recordId={id} bindRecord number={3}
          enabled={!mode && (!editable || !nextStep || (guidance?.run?.goal.id === "review" && reviewWaiting && !canAttachReviewProtocol))}
          action={guidance?.run?.goal.id === "review" && reviewWaiting
            ? "Очікуйте підписаний протокол від відповідального психолога. Після його долучення зможете зафіксувати підставу."
            : annual?.phase === "awaiting_decision" && !data.can_review ? "Справа очікує рішення керівника. Поверніться до цієї справи після його рішення."
            : "Звірте поточний етап і повідомлення про доступ у справі."} />
        <GuideTrigger topic={data.review_only ? "selection-review" : "selection"} capabilities={{
          selectionWrite: editable && !data.review_only && !annual?.blocked,
          selectionReviewWrite: editable && data.can_review && allowed.includes("repeat_basis"),
          selectionSend: editable && !data.review_only && Boolean(data.registrars?.length),
        }} />
        <Link
          className="btn ghost case-person-link"
          to={"/respondents/" + data.respondent_id + "?section=certificates"}
          state={caseOrigin}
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
        {data.can_write === false && (
          <p className="feedback info" role="status">Запис справ призупинено</p>
        )}
        {data.archived && <p className="hint">Картка респондента в архіві</p>}
        {annual?.has_current && (
          <div className="feedback info" role="status">
            <strong>{status || "Чинний висновок ППВ"}</strong>
            <p>
              Є чинний висновок ППВ від {fmtDate(annual.latest)}.
              {active && annual.phase === "awaiting_decision" && " Перевірте матеріали справи."}
              {active && annual.phase === "awaiting_basis" && (
                annual.has_basis_document
                  ? " Керівник перевіряє підписаний документ і дату перед фіксацією підстави."
                  : " Відповідальний психолог долучає підписаний протокол, керівник фіксує підставу."
              )}
              {active && annual.phase === "cleared" && (
                data.state === "paused" ? " Для продовження поновіть участь." : " Можна продовжити процедуру."
              )}
            </p>
          </div>
        )}
        {active && data.owner_assigned === false && (
          <p className="hint">
            Перевірте закріплення ППВ. Для зміни відповідального зверніться до керівника центру.
          </p>
        )}
        {data.previous_id && (
          <Link to={"/selection/" + data.previous_id} state={caseOrigin}>
            Попередня справа
          </Link>
        )}
        {editable && !mode && (allowed.length > 0 || nextStep || !data.review_only) && (
          <div className="care-actions">
            <GuideSlot ambient goals={reviewActions.includes(nextStep?.action) || canAttachReviewProtocol ? "case review" : "case"} number={3} record="case" recordId={id} bindRecord
              enabled={!!nextStep} target="case.next"
              action={nextStep?.action === "annual_review" ? "Натисніть «Перевірити попередній висновок», щоб відкрити форму рішення."
                : nextStep?.action === "repeat_basis" ? "Відкрийте «Зафіксувати підставу повтору» і звірте підписаний документ."
                : canAttachReviewProtocol ? "Натисніть «Долучити підписаний протокол», якщо маєте підписаний документ."
                : guidance?.run?.confirmed["case.change"] ? "Запис збережено. Звірте поточний етап у справі."
                : guidance?.run?.confirmed["case.create"] ? "Справу зареєстровано. Звірте етап і за потреби відкрийте наступну дію."
                : "Звірте поточний етап. Скористайтеся виділеною дією для продовження."} />
            {nextStep && (
              <button
                id="case-primary-action"
                data-guide="case.next"
                className="btn primary"
                onClick={() => edit(nextStep.action ? "action" : nextStep.file ? "file" : "referral", {
                  ...nextStep, trigger: "primary-action",
                })}
              >
                {nextStep.label || (nextStep.action
                  ? decisions[nextStep.action]
                  : nextStep.file === "protocol" ? "Долучити підписаний протокол"
                  : nextStep.file === "consent" ? "Долучити підписану згоду" : "Уточнити направлення")}
              </button>
            )}
            {allowed.some((action) => action !== nextStep?.action) && (
              <button id="case-action" className="btn ghost" onClick={() => edit("action")}>
                Внести запис
              </button>
            )}
            {!data.review_only && !nextStep?.referral && (
              <button id="case-referral" className="btn ghost" onClick={() => edit("referral")}>
                Уточнити направлення
              </button>
            )}
          </div>
        )}
      </section>
      {mode && editable && (
        <form
          className="care-card care-stack"
          onSubmit={submit}
          ref={formRef}
          onChange={(e) => {
            if (!e.target.closest(".datefield")) captureDraft(e.currentTarget);
          }}
        >
          <h2 tabIndex={-1} ref={formTitleRef}>
            {
              {
                action: "Запис про процедуру",
                referral: "Реквізити направлення",
                file: "Долучити підписаний документ",
                "signed-certificate": "Передати підписану довідку",
                link: "Долучити матеріал з Oscar",
                move: "Перенести матеріал до іншої справи",
              }[mode]
            }
          </h2>
          {draftMode && !pendingAction && (
            <DraftStatus draft={personalDraft} restore={restoreDraft} />
          )}
          {mode === "referral" && (
            <>
              <p className="hint">Зміна виду діяльності може потребувати нового рішення керівника.</p>
              <ReferralFields data={data.referral} dateProps={{
                value: "dated" in draftFields ? draftFields.dated || "" : data.referral?.dated || "",
                onChange: (dated) => captureDraft(formRef.current, { dated: dated || null }),
              }} />
            </>
          )}
          {mode === "action" && (
            <fieldset className="care-stack case-action-fields" disabled={!!pendingAction}>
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
                      aria-label="Рішення"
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
                <fieldset className="form-choices">
                  <legend>Допуск до етапу II</legend>
                  <label className="check-row">
                    <input type="checkbox" name="documents_checked" required />
                    <span>Комплект документів перевірено</span>
                  </label>
                  <label className="check-row">
                    <input type="checkbox" name="activity_checked" required />
                    <span>Попередній ППВ за видом діяльності перевірено</span>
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
            </fieldset>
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
          {fileMode && (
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
                    {Object.entries(fileKinds)
                      .filter(([value]) => !signedCertificateMode || ["signed_final", "signed_stage"].includes(value))
                      .map(([value, label]) => (
                      <option
                        key={value}
                        value={value}
                        disabled={
                          (isRegisteredForm(value) &&
                            !data.registrars?.length) ||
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
                  {!data.registrars?.length && (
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
                <FilePicker
                  name="scan"
                  aria-label="Скан PDF або JPEG"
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
                {conflict.annual?.version !== annual?.version && "Склад чинних висновків змінився. "}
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
                  if (!conflict.can_write || conflict.archived ||
                      !["open", "paused"].includes(conflict.state) ||
                      (mode !== "action" && conflict.review_only)) edit("");
                }}
              >
                Прийняти актуальну редакцію
              </button>
            </section>
          )}
          <GuideSlot ambient goals="case review" number={4} record="case" recordId={id} priority={25} target={!conflict && !busy ? "case.commit" : undefined}
            action={conflict ? "Запис змінився. Перегляньте повідомлення й завантажте актуальні дані."
              : "Заповніть реквізити обраної дії та натисніть «Зберегти запис»."} />
          {err && <p role="alert">{err}</p>}
          <div className="care-actions">
            <button className="btn primary" data-guide="case.commit" disabled={busy || !!conflict || (mode === "action" && !!act && !allowed.includes(act))}>
              {pendingAction && !busy ? "Повторити збереження" : "Зберегти запис"}
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                flushSync(() => edit(""));
                document.getElementById(formTrigger.current)?.focus();
              }}
            >
              Скасувати
            </button>
          </div>
        </form>
      )}
      <UnsavedNavigationGuard
        when={materialOpen || (dirty && !busy && (mode !== "referral" || !personalDraft.saved))}
      />
      {!mode && err && <p role="alert">{err}</p>}
      {notice && <p role="status" tabIndex={-1} ref={savedMessage}>{notice}</p>}
      <section className="care-card case-inventory">
        <h2 tabIndex={-1} ref={inventoryTitle}>Опис справи</h2>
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
            {x.registered && " · Зареєстровано " + fmtDate(x.registered)}
            {x.awaiting && " · Передано на реєстрацію"}
            {x.origin_unit &&
              " · " +
                [x.origin_unit, x.examined_activity, x.issued_by]
                  .filter(Boolean)
                  .join(" · ")}
          </button>
        ))}
        {data.materials.map((x) => (
          <div key={x.kind + x.id} tabIndex={-1} id={"case-material-" + x.id}>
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
                <button id="case-file" className="btn ghost" onClick={() => edit("file")}>
                  Долучити скан
                </button>
                {openMaterial?.onCreateCaseMaterial && (
                  <button id="case-create-material" className="btn ghost" disabled={data.annual?.blocked}
                    aria-expanded={chooseMaterial} onClick={() => setChooseMaterial(!chooseMaterial)}>
                    Створити матеріал
                  </button>
                )}
                {!!data.registrars?.length && (
                  <button id="case-signed-certificate" className="btn ghost" disabled={data.annual?.blocked}
                    onClick={() => edit("signed-certificate", { file: "signed_final" })}>
                    Передати підписану довідку
                  </button>
                )}
                {data.can_transfer && !!data.materials.length && (
                  <button id="case-move" className="btn ghost" onClick={() => edit("move")}>
                    Перенести матеріал
                  </button>
                )}
                <button
                  className="btn ghost"
                  disabled={data.annual?.blocked}
                  id="case-link"
                  onClick={() => edit("link")}
                >
                  Обрати матеріал з Oscar
                </button>
              </div>
            )}
            {chooseMaterial && editable && !data.annual?.blocked && (
              <fieldset className="care-actions case-material-choice">
                <legend>Матеріал для цієї справи</legend>
                {["interview", "certificate", "protocol"].map((kind, index) => (
                  <button key={kind} className="btn ghost" ref={index === 0 ? materialChoice : null}
                    onClick={() => createMaterial(kind)}>{materials[kind]}</button>
                ))}
              </fieldset>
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
