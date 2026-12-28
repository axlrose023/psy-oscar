import { accessUnchanged, readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { useGuidance, useGuidanceAction } from "../help/guidance-context.js";
import { GuideSlot } from "../help/Guidance.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { respondentPassword } from "../lib/passwords.js";
import { useUiFeatures } from "../lib/ui-features.js";
import { focusElsewhere, useOpenedRow } from "../lib/focus.js";
import useListView, { useDebouncedSearch, useLastAvailablePage, useReadKey } from "../hooks/useListView.js";
import DirectoryDataTable from "../components/DirectoryDataTable.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { useState, useCallback, useEffect, useId, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import FilterMultiSelect from "../components/FilterMultiSelect.jsx";
import { users } from "../api/index.js";
import { PERSONNEL_CATEGORIES, MILITARY_RANKS } from "../data.js";
import { todayLocal } from "../lib/people.js";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";
import { readPortrait } from "../lib/portrait.js";
import PersonPortrait from "../components/PersonPortrait.jsx";
import FilePicker from "../components/FilePicker.jsx";
import ArchiveDialog from "../components/ArchiveDialog.jsx";

function fullName(u) {
  return [u.last_name, u.first_name, u.patronymic].filter(Boolean).join(" ");
}
function shortName(u) {
  return (
    [
      u.last_name,
      u.first_name ? u.first_name[0] + "." : null,
      u.patronymic ? u.patronymic[0] + "." : null,
    ]
      .filter(Boolean)
      .join(" ") || u.username
  );
}
function categoryLabel(value) {
  return PERSONNEL_CATEGORIES.find((c) => c.value === value)?.label || "";
}

function selectedValues(raw) {
  try {
    const values = JSON.parse(raw);
    return Array.isArray(values)
      ? [
          ...new Set(
            values.filter((value) => typeof value === "string" && value),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}

function filterOptions(options, selected) {
  const known = new Set(options.map((option) => option.value));
  return [
    ...options,
    ...selected
      .filter((value) => !known.has(value))
      .map((value) => ({
        value,
        label: "Більше немає у списку",
      })),
  ];
}

const filterSelectClasses = {
  label: "directory-filter-label",
  input: "directory-filter-control",
  inputField: "directory-filter-search",
  pillsList: "directory-filter-pills",
};

export function RespondentForm(props) {
  return <RespondentFormDrawer key={props.user?.id || "new"} {...props} />;
}

function RespondentFormDrawer({ user, onClose, ...props }) {
  const needsDetail = !!user && !Object.hasOwn(user, "photo");
  const userId = user?.id;
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!needsDetail) return;
    let active = true;
    users.get(userId).then((record) => {
      if (active) setDetail(record);
    }).catch((err) => {
      if (active) setError(err.message || "Не вдалося завантажити картку.");
    });
    return () => { active = false; };
  }, [userId, needsDetail, retry]);

  const waiting = needsDetail && !detail;
  const loadedUser = detail || user;
  return (
    <>
      <div className="scrim" onClick={saving ? undefined : onClose} />
      <aside className="drawer" style={{ maxWidth: 520 }}>
        <div className="drawer-head">
          <GuideTrigger topic="people" capabilities={{ createPerson: !user }} />
          <span className="drawer-title">
            {user ? `Редагування · ${shortName(loadedUser)}` : "Новий респондент"}
          </span>
          <button type="button" className="drawer-close" disabled={saving} aria-label="Закрити" onClick={onClose}>×</button>
        </div>
        {waiting ? (
          <div className="drawer-body" aria-busy={!error}>
            {error ? (
              <div className="care-stack">
                <p className="ef-error" role="alert">{error}</p>
                <button type="button" className="btn ghost care-inline-action" onClick={() => { setError(""); setRetry((n) => n + 1); }}>Повторити</button>
              </div>
            ) : <p role="status">Завантаження даних респондента…</p>}
          </div>
        ) : <RespondentFormFields {...props} user={loadedUser} onClose={onClose} saving={saving} setSaving={setSaving} />}
      </aside>
    </>
  );
}

function RespondentFormFields({
  user,
  currentUser,
  departments = [],
  onClose,
  onSaved,
  saving,
  setSaving,
}) {
  const isNew = !user;
  const guidanceAction = useGuidanceAction();
  const unitsId = useId();
  const [form, setForm] = useState(() => ({
    username:
      user?.username || `respondent_${crypto.randomUUID().replaceAll("-", "")}`,
    password: isNew ? respondentPassword() : "",
    last_name: user?.last_name || "",
    first_name: user?.first_name || "",
    patronymic: user?.patronymic || "",
    birth_date: user?.birth_date || "",
    tax_number: user?.tax_number || "",
    photo: user?.photo || "",
    phone: user?.phone || "",
    military_rank: user?.military_rank || "",
    personnel_category: user?.personnel_category || "",
    department: user?.department || "",
    family_relation: user?.family_relation || "",
    first_contract: false,
    effective: todayLocal(),
    basis: "",
  }));
  const [requestId] = useState(() => crypto.randomUUID());
  const categoryChanged =
    form.personnel_category !== (user?.personnel_category || "") ||
    (form.personnel_category === "family" &&
      form.family_relation !== (user?.family_relation || "")) ||
    (form.personnel_category === "contract" && form.first_contract);
  const needsRelation = categoryChanged && form.personnel_category === "family";
  const missingField = !form.last_name.trim() ? ["person.last-name", "Прізвище"]
    : !form.first_name.trim() ? ["person.first-name", "Ім’я"]
    : needsRelation && !form.family_relation.trim() ? ["person.relation", "Родинний зв’язок"]
    : categoryChanged && !form.effective ? ["person.effective", "Дата кадрового факту"]
    : categoryChanged && !form.basis.trim() ? ["person.basis", "Підстава зміни"] : null;
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [error, setError] = useState(null);
  const [savedRespondent, setSavedRespondent] = useState(null);
  const taxConflict = error?.includes("ІПН уже існує");
  const errorRef = useRef(null);
  const taxRef = useRef(null);
  const taxErrorId = useId();
  useEffect(() => {
    if (taxConflict) taxRef.current?.focus();
    else if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error, taxConflict]);

  function set(k, v) {
    setForm((f) => ({ ...f, [k]: v }));
    if (k === "tax_number" && taxConflict) setError(null);
  }

  async function submit(e) {
    e.preventDefault();
    if (saving || readingPhoto) return;
    if (!form.username.trim()) {
      setError("Логін обов'язковий");
      return;
    }
    if (isNew && !form.password) {
      setError("Пароль обов'язковий");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const profileFields = [
        "last_name",
        "first_name",
        "patronymic",
        "birth_date",
        "tax_number",
        "phone",
        "military_rank",
        "personnel_category",
        "department",
      ];
      const body = {};
      profileFields.forEach((k) => {
        body[k] = form[k] || null;
      });
      if (form.photo !== (user?.photo || "")) body.photo = form.photo || null;
      if (categoryChanged) {
        body.family_relation =
          form.personnel_category === "family"
            ? form.family_relation.trim()
            : null;
        body.category_fact = {
          request_id: requestId,
          revision: user?.category_revision || 0,
          effective: form.effective,
          basis: form.basis.trim(),
          first_contract:
            form.personnel_category === "contract" && form.first_contract,
        };
      }
      if (isNew) {
        const confirm = guidanceAction("person.create");
        const saved = await users.create({
          username: form.username,
          password: form.password,
          role: "respondent",
          registration: { request_id: requestId, profile: body },
        });
        if (saved.id) confirm({ person: saved.id });
        onSaved(saved.id);
      } else {
        await users.update(user.id, body);
        onSaved(user.id);
      }
    } catch (err) {
      setError(err.message);
      if (err.savedRespondentId) setSavedRespondent(err.savedRespondentId);
      setSaving(false);
    }
  }

  return (
        <form className="drawer-body" onSubmit={submit}>
          <GuideSlot ambient goals="person-new" enabled={isNew && (!!missingField || !!error || !!savedRespondent)} number={3}
            target={!error && !savedRespondent ? missingField?.[0] : undefined}
            action={savedRespondent ? "Скористайтеся посиланням на збережену картку."
              : error ? "Перевірте повідомлення біля форми. Виправте лише помилкові поля."
              : `Заповніть поле «${missingField?.[1]}».`} />
          {error && !taxConflict && (
            <div
              role="alert"
              ref={errorRef}
              style={{
                marginBottom: 12,
                padding: "8px 14px",
                background: "#FDECEA",
                color: "#C0392B",
                borderRadius: 6,
                fontSize: 13,
              }}
            >
              {error}
            </div>
          )}

          {savedRespondent && (
            <Link
              className="btn secondary small"
              to={`/respondents/${savedRespondent}`}
              target="_blank"
              rel="noopener"
            >
              Переглянути збережену КПС (нова вкладка)
            </Link>
          )}
          <p className="hint">
            Психолог запускає тестування з досьє. Респонденту не потрібно
            входити у власний кабінет.
          </p>
          <div className="form-section">
            <div className="form-section-head">
              <span className="form-section-num">01</span>
              <span className="form-section-title">Персональні дані</span>
            </div>
            <label className="field">
              <span className="field-label">ІПН (за наявності)</span>
              <input
                className="input"
                value={form.tax_number}
                ref={taxRef}
                aria-invalid={taxConflict || undefined}
                aria-describedby={taxConflict ? taxErrorId : undefined}
                maxLength={10}
                inputMode="numeric"
                onChange={(e) => set("tax_number", e.target.value)}
              />
              {taxConflict && <span id={taxErrorId} className="ef-error" role="alert">{error}</span>}
            </label>
            <label className="field">
              <span className="field-label">Прізвище</span>
              <input data-guide="person.last-name"
                className="input"
                required
                maxLength={30}
                value={form.last_name}
                onChange={(e) => set("last_name", e.target.value)}
              />
            </label>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 12,
              }}
            >
              <label className="field">
                <span className="field-label">Ім'я</span>
                <input data-guide="person.first-name"
                  className="input"
                  required
                  maxLength={20}
                  value={form.first_name}
                  onChange={(e) => set("first_name", e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">По батькові</span>
                <input
                  className="input"
                  maxLength={20}
                  value={form.patronymic}
                  onChange={(e) => set("patronymic", e.target.value)}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Дата народження</span>
              <div style={{ maxWidth: 180 }}>
                <DateField aria-label="Дата народження"
                  value={form.birth_date || ""}
                  onChange={(v) => set("birth_date", v || null)}
                />
              </div>
            </label>
            <div className="person-photo-field">
              {form.photo || form.last_name || form.first_name
                ? <PersonPortrait person={form} />
                : <span className="person-portrait" aria-hidden="true"><Icon name="user" size={27} /></span>}
              <div className="person-photo-controls">
                <span className="field-label">Фото респондента</span>
                <div className="person-photo-actions">
                  <FilePicker compact action={readingPhoto ? "Завантаження…" : form.photo ? "Змінити фото" : "Додати фото"}
                    aria-label={form.photo ? "Змінити фото респондента" : "Додати фото респондента"}
                    accept="image/jpeg,image/png,image/webp" disabled={saving || readingPhoto} onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setReadingPhoto(true);
                    setPhotoError("");
                    try { set("photo", await readPortrait(file)); }
                    catch (err) { setPhotoError(err.message || "Не вдалося прочитати фото."); }
                    finally { setReadingPhoto(false); }
                  }} />
                  {form.photo && <button className="btn ghost" type="button" disabled={saving || readingPhoto} onClick={() => { set("photo", ""); setPhotoError(""); }}>Прибрати фото</button>}
                </div>
                <span className="hint">JPEG, PNG або WebP, до 8 МБ</span>
                {photoError && <p role="alert" className="ef-error">{photoError}</p>}
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-head">
              <span className="form-section-num">02</span>
              <span className="form-section-title">Службові дані</span>
            </div>
            <label className="field">
              <span className="field-label">Категорія особового складу</span>
              <select
                className="select"
                value={form.personnel_category}
                onChange={(e) => set("personnel_category", e.target.value)}
                style={{ maxWidth: 240 }}
              >
                <option value="">— Не вказано —</option>
                {PERSONNEL_CATEGORIES.filter(
                  (c) =>
                    !c.extended ||
                    currentUser?.extended_categories_enabled ||
                    form.personnel_category === c.value,
                ).map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {form.personnel_category === "family" && (
              <label className="field">
                Родинний зв’язок
                <input data-guide="person.relation"
                  className="input"
                  value={form.family_relation}
                  required={needsRelation}
                  maxLength={200}
                  onChange={(e) => set("family_relation", e.target.value)}
                />
              </label>
            )}
            {form.personnel_category === "contract" && (
              <label className="care-check">
                <input
                  type="checkbox"
                  checked={form.first_contract}
                  onChange={(e) => set("first_contract", e.target.checked)}
                />
                Зареєструвати перший контракт
              </label>
            )}
            {categoryChanged && (
              <div className="care-fields">
                <label>
                  Дата кадрового факту
                  <DateField data-guide="person.effective" aria-label="Дата кадрового факту"
                    required
                    value={form.effective}
                    max={todayLocal()}
                    onChange={(iso) => set("effective", iso)}
                  />
                </label>
                <label>
                  Підстава зміни
                  <input data-guide="person.basis"
                    className="input"
                    required
                    maxLength={300}
                    value={form.basis}
                    onChange={(e) => set("basis", e.target.value)}
                  />
                </label>
              </div>
            )}
            <label className="field">
              <span className="field-label">Військове звання</span>
              <input
                className="input"
                list="military-ranks"
                autoComplete="off"
                value={form.military_rank}
                onChange={(e) => set("military_rank", e.target.value)}
              />
              <datalist id="military-ranks">
                {MILITARY_RANKS.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span className="field-label">Підрозділ</span>
              <input
                className="input"
                list={unitsId}
                value={form.department}
                maxLength={160}
                onChange={(e) => set("department", e.target.value)}
              />
              <datalist id={unitsId}>
                {departments.map(({ value, label }) => (
                  <option key={value} value={label} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="form-section">
            <div className="form-section-head">
              <span className="form-section-num">03</span>
              <span className="form-section-title">Контакти</span>
            </div>
            <label className="field">
              <span className="field-label">Телефон</span>
              <input
                className="input"
                maxLength={30}
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                style={{ maxWidth: 240 }}
              />
            </label>
          </div>

          <GuideSlot ambient goals="person-new" enabled={isNew && !missingField && !savedRespondent && !error && !saving && !readingPhoto} number={4}
            target="person.create" action="Звірте введені дані. Натисніть «Створити й відкрити досьє»." />
          <div className="drawer-footer">
            <div />
            <div className="actions">
              <button
                type="button"
                className="btn ghost"
                onClick={onClose}
                disabled={saving}
              >
                Скасувати
              </button>
              <button data-guide="person.create" type="submit" className="btn primary" disabled={saving || readingPhoto}>
                {saving
                  ? "Збереження…"
                  : isNew
                    ? "Створити й відкрити досьє"
                    : "Зберегти"}
              </button>
            </div>
          </div>
        </form>
  );
}

export default function RespondentsPage({ currentUser, onOpenDossier: openDossier }) {
  const guidance = useGuidance();
  const [openedRespondent, rememberOpened] = useOpenedRow();
  function onOpenDossier(id) {
    if (["people", "visit", "plan", "adapt"].includes(guidance?.run?.goal.id)) guidance.bind("person", id);
    rememberOpened(id);
    openDossier(id);
  }
  const { features } = useUiFeatures();
  const location = useLocation();
  const navigate = useNavigate();
  const registerFromStaff = currentUser?.role === "admin" && location.state?.registerRespondent === true;
  useEffect(() => {
    if (!registerFromStaff) return;
    const state = { ...location.state };
    delete state.registerRespondent;
    navigate(location.pathname + location.search + location.hash, { replace: true, state });
  }, [registerFromStaff, location, navigate]);
  const [view, setView] = useListView("", {
    q: "",
    category: "",
    inactive: false,
    departments: "",
    psychologists: "",
    page: 1,
  });
  const { q: search, category, inactive: showInactive, page } = view;
  const departments = selectedValues(view.departments);
  const psychologists = selectedValues(view.psychologists);
  const filterCount =
    departments.length + psychologists.length + Number(showInactive);
  const hasFilters = !!(search || category || filterCount);
  const mine =
    psychologists.length === 1 && psychologists[0] === currentUser?.id;
  const filtersId = useId();
  const searchId = useId();
  const categoryId = useId();
  const searchField = useRef(null);
  const [filtersVisible, setOpenFilters] = useState(filterCount > 0);
  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState("");
  const [optionsRetry, setOptionsRetry] = useState(0);
  const query = useDebouncedSearch(search);
  const setSearch = (q) => setView({ q, page: 1 });
  const setPage = (next) =>
    setView({ page: typeof next === "function" ? next(page) : next });
  const [response, setResponse] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [editUser, setEditUser] = useState(registerFromStaff ? null : undefined),
    [archiveTarget, setArchiveTarget] = useState(null),
    [actionErr, setActionErr] = useState(null),
    [busy, setBusy] = useState(false);
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  const queryKey = useReadKey(JSON.stringify([page, query, category, showInactive, view.departments, view.psychologists, refresh]));
  const loading = search !== query || response?.key !== queryKey;
  const data = loading ? null : response.data;
  useLastAvailablePage(page, data?.total, 20, setView);
  const focusedReturn = useRef(null);
  useEffect(() => {
    const id = openedRespondent || location.state?.focusRespondent;
    if (!id || new URLSearchParams(location.search).has("dossier")) {
      focusedReturn.current = null;
      return;
    }
    if (!data || focusedReturn.current) return;
    focusedReturn.current = id;
    if (focusElsewhere(searchField.current)) return;
    const buttons = document.querySelectorAll("[data-respondent-dossier]");
    const target = Array.from(buttons).find((button) =>
      button.dataset.respondentDossier === id && button.getClientRects().length
    );
    (target || searchField.current)?.focus();
  }, [data, location.search, location.state, openedRespondent]);
  useEffect(() => {
    let active = true;
    users
      .respondentFilters(showInactive)
      .then((result) => {
        if (!active) return;
        setOptions(result);
        setOptionsError("");
      })
      .catch((error) => {
        if (!active) return;
        if (!accessUnchanged(error)) setOptions(null);
        setOptionsError(readErrorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [showInactive, refresh, optionsRetry]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      const psychologistIds = selectedValues(view.psychologists);
      users
        .list({
          role: "respondent",
          page,
          page_size: 20,
          search: query || undefined,
          personnel_category: category || undefined,
          is_active: showInactive ? undefined : true,
          is_archived: showInactive ? undefined : false,
          departments: selectedValues(view.departments),
          psychologist_ids: psychologistIds.filter((id) => id !== "none"),
          without_psychologist: psychologistIds.includes("none") || undefined,
        })
        .then((r) => {
          if (active) {
            setResponse({ key: queryKey, data: r });
            setActionErr(null);
          }
        })
        .catch((e) => {
          if (active) {
            setResponse({ key: queryKey, data: null });
            setActionErr(readErrorMessage(e));
          }
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    page,
    query,
    category,
    showInactive,
    refresh,
    view.departments,
    view.psychologists,
    queryKey,
  ]);
  async function archive() {
    setBusy(true);
    try {
      await users.archive(archiveTarget.id);
      setArchiveTarget(null);
      reload();
    } catch (e) {
      setActionErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  const emptyNotice = (
    <div className="qt-empty">
      <Icon name="people" size={32} />
      <h2>Респондентів не знайдено</h2>
      <p>Змініть пошук або додайте нову людину.</p>
    </div>
  );
  return (
    <div className="list-page">
      <div className="list-toolbar">
        <div className="list-title-row">
          <h1 className="list-h1">Особовий склад</h1>
          <span className="list-counter" aria-busy={loading} aria-hidden={loading || undefined}>
            Респондентів: {response?.data?.total ?? "—"}
          </span>
        </div>
        <div className="toolbar-actions">
          <GuideSlot ambient goals="person-new people" enabled={!!search && !loading && !!data && !data.items.length && !actionErr}
            priority={15} number={2} target="person.new"
            action="Звірте фільтри й архів. Якщо потрібного запису немає, натисніть «Додати респондента»." />
          <button data-guide="person.new" className="btn primary" onClick={() => setEditUser(null)}>
            <Icon name="plus" />
            Додати респондента
          </button>
        </div>
      </div>
      <section className="directory-filters" aria-label="Фільтри особового складу">
        <div className="directory-filter-row">
          <div className="directory-search">
            <GuideSlot ambient goals="people person-new visit plan adapt person-report" step="people.search" target="people.search" number={2}
              enabled={!search || loading || !!actionErr || !data?.items.length}
              action={actionErr ? "Список не завантажився. Натисніть «Повторити» або змініть пошук."
                : !loading && search && !data?.items.length ? "Звірте прізвище, категорію та інші фільтри." : undefined} />
            <label htmlFor={searchId} className="directory-filter-label">
              Пошук
            </label>
            <div className="directory-search-input">
              <Icon name="search" size={16} className="directory-search-icon" />
              <input
                id={searchId}
                data-guide="people.search"
                ref={searchField}
                type="search"
                className="input"
                placeholder="ПІБ, логін або ІПН"
                value={search}
                maxLength={200}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="directory-search-clear"
                  aria-label="Очистити пошук"
                  onClick={() => {
                    setSearch("");
                    searchField.current?.focus();
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
          </div>
          <div>
            <label htmlFor={categoryId} className="directory-filter-label">
              Категорія
            </label>
            <select
              id={categoryId}
              className="select"
              value={category}
              onChange={(e) => setView({ category: e.target.value, page: 1 })}
            >
              <option value="">Усі категорії</option>
              {PERSONNEL_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="directory-filter-actions">
            <button
              type="button"
              className="btn ghost directory-filter-trigger"
              aria-label={filterCount ? `Фільтри, вибрано ${filterCount}` : "Фільтри"}
              aria-expanded={filtersVisible}
              aria-controls={filtersId}
              onClick={() => setOpenFilters(!filtersVisible)}
            >
              Фільтри
              <span className="directory-filter-count" data-empty={!filterCount || undefined} aria-hidden="true">
                {filterCount || ""}
              </span>
              <Icon name="chevron" size={14} />
            </button>
            {currentUser?.id && (
              <button
                type="button"
                className="btn ghost directory-mine"
                aria-pressed={mine}
                onClick={() => {
                  setView({
                    psychologists: mine ? "" : JSON.stringify([currentUser.id]),
                    page: 1,
                  });
                }}
              >
                Мої респонденти
              </button>
            )}
            <button
              type="button"
              className="btn directory-filter-reset"
              disabled={!hasFilters}
              onClick={() => {
                setView({
                  q: "",
                  category: "",
                  inactive: false,
                  departments: "",
                  psychologists: "",
                  page: 1,
                });
                searchField.current?.focus();
              }}
            >
              Скинути
            </button>
          </div>
        </div>
        <div
          id={filtersId}
          className="directory-filter-row directory-extra-filters"
          hidden={!filtersVisible}
        >
          <FilterMultiSelect
            label="Підрозділ"
            placeholder={departments.length ? "" : "Усі підрозділи"}
            searchable
            clearLabel="Очистити підрозділи"
            classNames={filterSelectClasses}
            maxValues={30}
            nothingFoundMessage="Підрозділів не знайдено"
            data={filterOptions(options?.departments || [], departments)}
            value={departments}
            onChange={(values) =>
              setView({
                departments: values.length ? JSON.stringify(values) : "",
                page: 1,
              })
            }
          />
          <FilterMultiSelect
            label="Закріплений психолог"
            placeholder={psychologists.length ? "" : "Усі психологи"}
            searchable
            clearLabel="Очистити психологів"
            classNames={filterSelectClasses}
            maxValues={30}
            nothingFoundMessage="Психологів не знайдено"
            data={filterOptions(
              [
                { value: "none", label: "Без закріпленого психолога" },
                ...(options?.psychologists || []),
              ],
              psychologists,
            )}
            value={psychologists}
            onChange={(values) =>
              setView({
                psychologists: values.length ? JSON.stringify(values) : "",
                page: 1,
              })
            }
          />
          <label className="directory-visibility">
            <span className="directory-filter-label" aria-hidden="true">
              Статус
            </span>
            <span className="directory-visibility-option">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setView({ inactive: e.target.checked, page: 1 })}
              />
              Показати архівні та неактивні
            </span>
          </label>
          {optionsError && (
            <p className="ef-error" role="alert">
              {optionsError}{" "}
              <button
                className="text-btn"
                onClick={() => setOptionsRetry((n) => n + 1)}
              >
                Оновити варіанти
              </button>
            </p>
          )}
        </div>
      </section>
      <StableResults label="Список респондентів" holdScroll className="page-body" pending={loading}
        scope={currentUser?.id} typing={search !== query} keepRows={response?.data?.items.length && !actionErr}>
        {!loading && actionErr && (
          <p className="ef-error" role="alert">
            {actionErr}{" "}
            <button data-results-nav className="text-btn" onClick={reload}>
              Повторити
            </button>
          </p>
        )}
        {loading ? (
          <FilterLoading typing={search !== query} empty={response?.data?.total === 0 && emptyNotice}>
            Завантаження респондентів…
          </FilterLoading>
        ) : !actionErr && !data?.items.length && emptyNotice}
        {!!search && !!data?.items.length && !loading && <>
          <GuideSlot ambient goals="people person-new visit plan adapt person-report" number={3} target="people.list"
            action={location.state?.focusRespondent && guidance?.run?.records.person === location.state.focusRespondent
              ? "Ви повернулися до списку. Перевірте попередній відбір і завершіть настанову."
              : guidance?.run?.goal.id === "person-new" ? "Звірте імена в результатах. Якщо картка вже є, відкрийте її зі списку."
              : "Звірте ім’я та підрозділ. Натисніть прізвище або «Досьє»."} />
        </>}
        {!!data?.items.length && <div data-guide="people.list" tabIndex={-1}>
          {features.tables ? (
            <DirectoryDataTable
              data={data.items}
              loading={loading}
              onOpen={onOpenDossier}
              onEdit={setEditUser}
              onArchive={setArchiveTarget}
            />
          ) : (
            <div className="qt-table-wrap" aria-busy={loading}>
              <table className="tbl respondent-table">
                <thead>
                  <tr>
                    <th>Звання</th>
                    <th>Респондент</th>
                    <th>Дата народження</th>
                    <th>Категорія</th>
                    <th>Підрозділ</th>
                    <th>Статус</th>
                    <th>Дії</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((u) => (
                    <tr
                      key={u.id}
                      {...recordActivation(
                        u,
                        (person) => onOpenDossier(person.id),
                        `Відкрити досьє: ${fullName(u) || u.username}`,
                      )}
                    >
                      <td>{u.military_rank || "—"}</td>
                      <td>
                        <button
                          className="table-link"
                          data-respondent-dossier={u.id}
                          onClick={() => onOpenDossier(u.id)}
                        >
                          {fullName(u) || u.username}
                        </button>
                      </td>
                      <td>
                        {u.birth_date
                          ? u.birth_date.split("-").reverse().join(".")
                          : "—"}
                      </td>
                      <td>{categoryLabel(u.personnel_category) || "—"}</td>
                      <td>{u.department || "—"}</td>
                      <td>
                        <span
                          className={`qt-status ${u.is_active && !u.is_archived ? "qt-status-scored" : ""}`}
                        >
                          {u.is_archived
                            ? "Архів"
                            : u.is_active
                              ? "Активний"
                              : "Неактивний"}
                        </span>
                      </td>
                      <td>
                        <div className="respondent-row-actions">
                          <button
                            className="btn ghost small"
                            onClick={() => onOpenDossier(u.id)}
                          >
                            Досьє
                          </button>
                          {u.can_edit_respondent && (
                            <button
                              className="row-icon-button"
                              aria-label={`Редагувати: ${fullName(u) || u.username}`}
                              title="Редагувати"
                              onClick={() => setEditUser(u)}
                            >
                              <Icon name="edit" size={17} />
                            </button>
                          )}
                          {!u.is_archived && (
                            <button
                              className="row-icon-button"
                              aria-label={`Архівувати: ${fullName(u) || u.username}`}
                              title="Архівувати"
                              onClick={() => setArchiveTarget(u)}
                            >
                              <Icon name="archive" size={17} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>}
        {data && data.total > 0 && (
          <div className="qt-pagination">
            <span>
              {(page - 1) * 20 + 1}–{Math.min(page * 20, data.total)} із{" "}
              {data.total}
            </span>
            <div>
              <button
                data-results-nav className="btn ghost small"
                disabled={page === 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                ← Попередня
              </button>
              <button
                data-results-nav className="btn ghost small"
                disabled={page * 20 >= data.total || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Наступна →
              </button>
            </div>
          </div>
        )}
      </StableResults>
      {editUser !== undefined && (
        <RespondentForm
          user={editUser}
          currentUser={currentUser}
          departments={options?.departments || []}
          onClose={() => setEditUser(undefined)}
          onSaved={(id) => {
            const isNew = editUser === null;
            setEditUser(undefined);
            reload();
            if (isNew) onOpenDossier(id);
          }}
        />
      )}
      {archiveTarget && (
        <ArchiveDialog
          user={archiveTarget}
          title="Архівувати респондента?"
          message={`${fullName(archiveTarget) || archiveTarget.username}. Доступ буде заблоковано, історія обстежень збережеться.`}
          confirmText="Архівувати"
          danger
          disabled={busy}
          onConfirm={archive}
          onCancel={() => setArchiveTarget(null)}
        />
      )}
    </div>
  );
}
