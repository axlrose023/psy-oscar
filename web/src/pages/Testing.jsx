import { useGuidance } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { countedNoun, scaleResultLabel } from "../lib/test-labels.js";
import { useState, useEffect, useCallback, useRef } from "react";
import useListView from "../hooks/useListView.js";
import { useLocation, useNavigate } from "react-router-dom";
import { testing as testingApi } from "../api/index.js";
import { METHODIC_CATEGORIES, ACTIVITY_TYPES, PPV_VERDICTS } from "../data.js";
import { personLabel, shortName, fmtDate } from "../lib/people.js";
import RespondentPicker from "../components/RespondentPicker.jsx";
import MethodicForm from "../components/MethodicForm.jsx";
import Icon from "../components/Icon.jsx";

const PAGE_SIZE = 15;

/** Шкали в таблиці: показуємо 3 перші + «ще N», інакше 16 факторів злипаються в кашу. */
function ScaleCell({ scaleResults, automatic }) {
  const entries = Object.entries(scaleResults || {});
  if (entries.length === 0) return <>—</>;
  const head = entries.slice(0, 3);
  const rest = entries.length - head.length;
  return (
    <>
      {head.map(([k, v]) => <span className="result-scale-line" key={k}>{automatic ? scaleResultLabel(k) : k}: <b>{v}</b></span>)}
      {rest > 0 && <span className="sub">ще {rest}</span>}
    </>
  );
}

function truncate(text, max) {
  if (!text) return "—";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function activityLabel(value) {
  return ACTIVITY_TYPES.find((a) => a.value === value)?.label || value || "—";
}

/** «1 шкала», «2 шкали», «16 шкал» — українська множина. */
function scalesLabel(n) {
  if (!n) return "одношкальна";
  const mod10 = n % 10,
    mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} шкала`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
    return `${n} шкали`;
  return `${n} шкал`;
}

function verdictInfo(value) {
  return (
    PPV_VERDICTS.find((v) => v.value === value) || {
      label: value,
      color: "var(--text-faint)",
    }
  );
}

const TABS = [
  "results",
  "interviews",
  "certificates",
  "protocols",
  "methodics",
];

export default function TestingPage({
  initialTab,
  autoNew,
  onOpenResult,
  onNewResult,
  onOpenInterview,
  onNewInterview,
  onOpenCertificate,
  onNewCertificate,
  onOpenProtocol,
  onNewProtocol,
  onOpenDossier,
}) {
  // вкладку можна відкрити прямим посиланням: /testing?tab=protocols
  const [view, setView] = useListView("", {
    tab: "results", respondent: "", methodic: "", mine: false, page: 1,
  });
  const { respondent: respondentFilter, methodic: methodicFilter, mine: onlyMine, page } = view;
  const navigate = useNavigate();
  const location = useLocation();
  const [savedRecord, setSavedRecord] = useState(null);
  const guidance = useGuidance();
  const listRequest = useRef(0);
  const [loadError, setLoadError] = useState("");
  const requestedTab = initialTab || view.tab;
  const tab = TABS.includes(requestedTab) ? requestedTab : "results";

  const [resultList, setResultList] = useState(null);
  const [interviewList, setInterviewList] = useState(null);
  const [certificateList, setCertificateList] = useState(null);
  const [protocolList, setProtocolList] = useState(null);
  const [total, setTotal] = useState(0);
  const setTab = (next) => setView({ tab: next, page: 1 });
  const setRespondentFilter = (id) => setView({ respondent: id, page: 1 });
  const setMethodicFilter = (id) => setView({ methodic: id, page: 1 });
  const setOnlyMine = (mine) => setView({ mine, page: 1 });
  const [methodics, setMethodics] = useState([]);
  const [editMethodic, setEditMethodic] = useState(undefined);

  const loadResults = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const res = await testingApi.listResults({
        page,
        page_size: PAGE_SIZE,
        respondent_id: respondentFilter || undefined,
        methodic_id: methodicFilter || undefined,
        mine: onlyMine || undefined,
      });
      if (request !== listRequest.current) return;
      setLoadError("");
      setResultList(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
    } catch (err) {
      if (request !== listRequest.current) return;
      setLoadError(err.message);
      setResultList([]);
      setTotal(0);
    }
  }, [page, respondentFilter, methodicFilter, onlyMine]);

  const loadInterviews = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const res = await testingApi.listInterviews({
        page,
        page_size: PAGE_SIZE,
        respondent_id: respondentFilter || undefined,
        mine: onlyMine || undefined,
      });
      if (request !== listRequest.current) return;
      setLoadError("");
      setInterviewList(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
    } catch (err) {
      if (request !== listRequest.current) return;
      setLoadError(err.message);
      setInterviewList([]);
      setTotal(0);
    }
  }, [page, respondentFilter, onlyMine]);

  const loadCertificates = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const res = await testingApi.listCertificates({
        page,
        page_size: PAGE_SIZE,
        respondent_id: respondentFilter || undefined,
        mine: onlyMine || undefined,
      });
      if (request !== listRequest.current) return;
      setLoadError("");
      setCertificateList(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
    } catch (err) {
      if (request !== listRequest.current) return;
      setLoadError(err.message);
      setCertificateList([]);
      setTotal(0);
    }
  }, [page, respondentFilter, onlyMine]);

  const loadProtocols = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const res = await testingApi.listProtocols({
        page,
        page_size: PAGE_SIZE,
        respondent_id: respondentFilter || undefined,
        mine: onlyMine || undefined,
      });
      if (request !== listRequest.current) return;
      setLoadError("");
      setProtocolList(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
    } catch (err) {
      if (request !== listRequest.current) return;
      setLoadError(err.message);
      setProtocolList([]);
      setTotal(0);
    }
  }, [page, respondentFilter, onlyMine]);

  const loadMethodics = useCallback(() => {
    testingApi
      .listMethodics({ active_only: false })
      .then((res) => setMethodics(res || []))
      .catch(() => setMethodics([]));
  }, []);

  const loadCurrent = useCallback(() => {
    if (tab === "results") return loadResults();
    if (tab === "interviews") return loadInterviews();
    if (tab === "certificates") return loadCertificates();
    if (tab === "protocols") return loadProtocols();
    return loadMethodics();
  }, [
    tab,
    loadResults,
    loadInterviews,
    loadCertificates,
    loadProtocols,
    loadMethodics,
  ]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadCurrent();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadCurrent]);

  useEffect(() => {
    window.__testingReload = (record) => {
      setSavedRecord(record?.id && record.tab === tab ? { ...record, search: location.search } : null);
      loadCurrent();
    };
    return () => {
      window.__testingReload = null;
    };
  }, [loadCurrent, tab, location.search]);

  useEffect(() => {
    loadMethodics();
  }, [loadMethodics]);

  // ?new=1 — одразу відкрити форму створення на цій вкладці
  useEffect(() => {
    if (!autoNew) return;
    const open = {
      results: onNewResult,
      interviews: onNewInterview,
      certificates: onNewCertificate,
      protocols: onNewProtocol,
    }[tab];
    const timer = window.setTimeout(() => {
      if (open)
        open(
          respondentFilter || undefined,
          methodicFilter || undefined,
        );
      else if (tab === "methodics") setEditMethodic(null);
      // прибираємо параметр, щоб форма не відкривалась повторно
      setView({ new: null });
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNew]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const groupedMethodics = METHODIC_CATEGORIES.map((cat) => ({
    ...cat,
    items: methodics.filter((m) => m.category === cat.value && m.is_active),
  })).filter((g) => g.items.length > 0);

  const list =
    tab === "results"
      ? resultList
      : tab === "interviews"
        ? interviewList
        : tab === "protocols"
          ? protocolList
          : certificateList;
  const totalLabel =
    tab === "results"
      ? countedNoun(total, "результат", "результати", "результатів")
      : tab === "interviews"
        ? countedNoun(total, "бесіда", "бесіди", "бесід")
        : tab === "protocols"
          ? countedNoun(total, "протокол", "протоколи", "протоколів")
          : countedNoun(total, "довідка", "довідки", "довідок");

  return (
    <div className="page testing-journal">
      <div className="page-head">
        <div className="page-title-row">
          <h1 className="page-title">
            {
              {
                results: "Результати тестування",
                interviews: "Психодіагностичні бесіди",
                certificates: "Довідки ППВ",
                protocols: "Протоколи ППВ",
                methodics: "Налаштування методик",
              }[tab]
            }
          </h1>
          {tab !== "methodics" && (
            <div className="page-counter">
              <b>{total}</b> {totalLabel}
            </div>
          )}
          {tab === "methodics" && (
            <div className="page-counter">
              <b>{methodics.length}</b> {countedNoun(methodics.length, "методика", "методики", "методик")}
            </div>
          )}
        </div>
        <div className="page-actions">
          <GuideSlot ambient goals="paper" enabled={tab === "results"} target="paper.new"
            action="Натисніть «Внести результат вручну» або відкрийте наявний результат у списку." />
          {tab === "results" && (
            <button
              className="btn primary"
              onClick={() => navigate("/questionnaires?new=1" + (respondentFilter ? `&respondent=${respondentFilter}` : ""), {state: {returnTo: location.pathname + location.search}})}
            >
              Призначити тестування
            </button>
          )}
          {tab === "methodics" && (
            <button
              className="btn ghost"
              onClick={() => navigate("/questionnaires?tab=catalog")}
            >
              До каталогу методик
            </button>
          )}
          {tab === "results" && (
            <button
              className="btn ghost"
              data-guide="paper.new" onClick={() => onNewResult(respondentFilter || undefined)}
            >
              Внести результат вручну
            </button>
          )}
          {tab === "interviews" && (
            <button
              className="btn primary"
              onClick={() => onNewInterview(respondentFilter || undefined)}
            >
              ＋ Нова бесіда
            </button>
          )}
          {tab === "certificates" && (
            <button
              className="btn primary"
              onClick={() => onNewCertificate(respondentFilter || undefined)}
            >
              ＋ Нова довідка
            </button>
          )}
          {tab === "protocols" && (
            <button
              className="btn primary"
              onClick={() => onNewProtocol(respondentFilter || undefined)}
            >
              ＋ Новий протокол
            </button>
          )}
          {tab === "methodics" && (
            <button
              className="btn primary"
              onClick={() => setEditMethodic(null)}
            >
              ＋ Власна методика
            </button>
          )}
        </div>
      </div>

      {tab !== "results" && tab !== "methodics" && (
        <div className="tabbar journal-tabs" role="group" aria-label="Журнали документів">
          <button
            className={`tab ${tab === "interviews" ? "active" : ""}`}
            aria-pressed={tab === "interviews"}
            onClick={() => setTab("interviews")}
          >
            Психодіагностичні бесіди
          </button>
          <button
            className={`tab ${tab === "certificates" ? "active" : ""}`}
            aria-pressed={tab === "certificates"}
            onClick={() => setTab("certificates")}
          >
            Довідки ППВ
          </button>
          <button
            className={`tab ${tab === "protocols" ? "active" : ""}`}
            aria-pressed={tab === "protocols"}
            onClick={() => setTab("protocols")}
          >
            Протоколи ППВ
          </button>
        </div>
      )}
      {tab === "methodics" && (
        <p className="journal-description">
          Назви, категорії та шкали для ручного внесення. Електронне проходження
          й редакції — у каталозі методик.
        </p>
      )}

      {tab !== "methodics" && (
        <div className="filterbar journal-filters">
          <div className="journal-person-filter">
            <RespondentPicker
              value={respondentFilter}
              onChange={setRespondentFilter}
              required={false}
              label="Фільтр за респондентом"
              hint=""
            />
          </div>
          {tab === "results" && (
            <label className="field">
              <span className="field-label">Методика</span>
              <select
                className="select"
                value={methodicFilter}
                onChange={(e) => setMethodicFilter(e.target.value)}
              >
                <option value="">Усі</option>
                {groupedMethodics.map((g) => (
                  <optgroup key={g.value} label={g.label}>
                    {g.items.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.short_name ? `${m.short_name} — ${m.name}` : m.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          <label
            className="journal-mine-filter"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              alignSelf: "flex-end",
            }}
          >
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(e) => setOnlyMine(e.target.checked)}
            />
            <span className="field-label" style={{ margin: 0 }}>
              Лише мої записи
            </span>
          </label>
          {respondentFilter && (
            <button
              className="btn ghost small"
              style={{ alignSelf: "flex-end" }}
              onClick={() => onOpenDossier(respondentFilter)}
            >
              Досьє ППВ
            </button>
          )}
        </div>
      )}

      {tab === "results" && savedRecord?.id === guidance?.run?.records.result && !!savedRecord &&
        savedRecord.search === location.search && guidance?.run?.confirmed["paper.save"] && (
          <GuideSlot ambient goals="paper" number={3} priority={25} record="result" recordId={savedRecord.id}
            target="paper.open" action="Результат збережено. Натисніть «Відкрити запис», щоб його перевірити." />
      )}
      {savedRecord && savedRecord.search === location.search && (
        <div className="planning-notice" role="status">
          Запис збережено.
          <button data-guide="paper.open" type="button" className="text-btn" onClick={() => {
            if (savedRecord.attempt) {
              navigate("/questionnaires/" + savedRecord.id, { state: { returnTo: location.pathname + location.search } });
            } else {
              const open = { results: onOpenResult, interviews: onOpenInterview, certificates: onOpenCertificate, protocols: onOpenProtocol };
              open[tab](savedRecord.id);
            }
          }}>Відкрити запис</button>
        </div>
      )}
      <div className="page-body">
        {loadError && (
          <p className="ef-error" role="alert">
            Не вдалося завантажити дані: {loadError}{" "}
            <button className="text-btn" onClick={loadCurrent}>
              Повторити
            </button>
          </p>
        )}
        {tab !== "methodics" && list === null && (
          <div
            style={{
              padding: 48,
              textAlign: "center",
              fontFamily: "var(--mono)",
              fontSize: 11,
              color: "var(--text-faint)",
            }}
          >
            Завантаження…
          </div>
        )}
        {tab !== "methodics" &&
          !loadError &&
          list !== null &&
          list.length === 0 && (
            <div className="qt-empty" role="status">
              <Icon name={tab === "results" ? "survey" : "file"} size={30} />
              <h2>{tab === "results" && "Результатів тестування немає"}
                {tab === "interviews" && "Психодіагностичних бесід немає"}
                {tab === "certificates" && "Довідок про результати ППВ немає"}
                {tab === "protocols" && "Протоколів ППВ немає"}</h2>
              {(respondentFilter || (tab === "results" && methodicFilter) || onlyMine) &&
                <p>Змініть фільтри, щоб перевірити інші записи.</p>}
            </div>
          )}

        {tab === "results" && resultList !== null && resultList.length > 0 && (
          <table className="tbl journal-results-table">
            <thead>
              <tr>
                <th>Дата тестування</th>
                <th>Респондент</th>
                <th>Назва методики</th>
                <th>Шкали / результати</th>
                <th>Напрям</th>
                <th>Психолог</th>
              </tr>
            </thead>
            <tbody>
              {resultList.map((r) => (
                <tr
                  key={r.id}
                  {...recordActivation(
                    r,
                    (item) => onOpenResult(item.id),
                    "Відкрити результат",
                  )}
                >
                  <td>{fmtDate(r.test_date)}</td>
                  <td>{personLabel(r.respondent)}</td>
                  <td>
                    {r.methodic?.short_name || r.methodic?.name}
                    {r.methodic?.short_name && (
                      <span className="sub">{r.methodic.name}</span>
                    )}
                  </td>
                  <td>
                    <ScaleCell scaleResults={r.scale_results} automatic={!!r.attempt_id} />
                    {r.attempt_id && (
                      <span className="sub">Автоматичний розрахунок</span>
                    )}
                    {!r.attempt_id && r.is_valid === false && (
                      <span className="sub" style={{ color: "#C0392B" }}>
                        недостовірно
                      </span>
                    )}
                  </td>
                  <td>{activityLabel(r.activity_type)}</td>
                  <td>{shortName(r.psychologist)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === "interviews" &&
          interviewList !== null &&
          interviewList.length > 0 && (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Дата бесіди</th>
                  <th>Респондент</th>
                  <th>Психолог</th>
                  <th>Напрям</th>
                  <th>Висновок</th>
                </tr>
              </thead>
              <tbody>
                {interviewList.map((iv) => (
                  <tr
                    key={iv.id}
                    {...recordActivation(
                      iv,
                      (item) => onOpenInterview(item.id),
                      "Відкрити бесіду",
                    )}
                  >
                    <td>{fmtDate(iv.interview_date)}</td>
                    <td>{personLabel(iv.respondent)}</td>
                    <td>{shortName(iv.psychologist)}</td>
                    <td>{activityLabel(iv.activity_type)}</td>
                    <td>{truncate(iv.conclusion, 60)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

        {tab === "certificates" &&
          certificateList !== null &&
          certificateList.length > 0 && (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Дата довідки</th>
                  <th>Респондент</th>
                  <th>Психолог</th>
                  <th>Висновок</th>
                  <th>Вид діяльності</th>
                </tr>
              </thead>
              <tbody>
                {certificateList.map((c) => (
                  <tr
                    key={c.id}
                    {...recordActivation(
                      c,
                      (item) => onOpenCertificate(item.id),
                      "Відкрити довідку",
                    )}
                  >
                    <td>{fmtDate(c.certificate_date)}</td>
                    <td>{personLabel(c.respondent)}</td>
                    <td>{shortName(c.psychologist)}</td>
                    <td>
                      <span
                        style={{
                          color: verdictInfo(c.verdict).color,
                          fontWeight: 600,
                        }}
                      >
                        {verdictInfo(c.verdict).label}
                      </span>
                      {c.is_repeat && <span className="sub">повторне ППВ</span>}
                    </td>
                    <td>{c.recommended_activity || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

        {tab === "protocols" &&
          protocolList !== null &&
          protocolList.length > 0 && (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Дата протоколу</th>
                  <th>Респондент</th>
                  <th>Зібрано матеріалів</th>
                  <th>Аудіо/відео</th>
                  <th>Психолог</th>
                </tr>
              </thead>
              <tbody>
                {protocolList.map((pr) => (
                  <tr
                    key={pr.id}
                    {...recordActivation(
                      pr,
                      (item) => onOpenProtocol(item.id),
                      "Відкрити протокол",
                    )}
                  >
                    <td>{fmtDate(pr.protocol_date)}</td>
                    <td>{personLabel(pr.respondent)}</td>
                    <td>
                      {
                        Object.values(pr.items || {}).filter((i) => i.present)
                          .length
                      }{" "}
                      з 9
                    </td>
                    <td>{pr.media_file_name || "—"}</td>
                    <td>{shortName(pr.psychologist)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

        {tab === "methodics" && (
          <table className="tbl">
            <thead>
              <tr>
                <th>Скорочення</th>
                <th>Назва методики</th>
                <th>Категорія</th>
                <th>Шкали</th>
                <th>Стан</th>
              </tr>
            </thead>
            <tbody>
              {methodics.map((m) => (
                <tr
                  key={m.id}
                  {...recordActivation(
                    m,
                    setEditMethodic,
                    `Відкрити методику: ${m.name}`,
                  )}
                >
                  <td>{m.short_name || "—"}</td>
                  <td>{m.name}</td>
                  <td>
                    {METHODIC_CATEGORIES.find((c) => c.value === m.category)
                      ?.label || m.category}
                  </td>
                  <td>{scalesLabel(m.scales?.length)}</td>
                  <td>{m.is_active ? "активна" : "вимкнена"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab !== "methodics" && list !== null && totalPages > 1 && (
          <div className="tbl-pagination">
            <button
              className="pg-btn"
              disabled={page === 1}
              onClick={() => setView({ page: page - 1 })}
            >
              ← Назад
            </button>
            <span className="pg-info">
              {page} / {totalPages} · {total} {totalLabel}
            </span>
            <button
              className="pg-btn"
              disabled={page === totalPages}
              onClick={() => setView({ page: page + 1 })}
            >
              Далі →
            </button>
          </div>
        )}
      </div>

      {editMethodic !== undefined && (
        <MethodicForm
          methodic={editMethodic}
          onClose={() => setEditMethodic(undefined)}
          onSaved={() => {
            setEditMethodic(undefined);
            loadMethodics();
          }}
        />
      )}
    </div>
  );
}
