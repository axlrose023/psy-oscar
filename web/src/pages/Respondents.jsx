import { useUiFeatures } from "../lib/ui-features.js";
import useListView, { useDebouncedSearch } from "../hooks/useListView.js";
import DirectoryDataTable from "../components/DirectoryDataTable.jsx";
import { recordActivation } from "../lib/record-activation.js";
import { useState, useCallback, useEffect, useId, useRef } from "react";
import FilterMultiSelect from "../components/FilterMultiSelect.jsx";
import { users } from "../api/index.js";
import { PERSONNEL_CATEGORIES, MILITARY_RANKS } from "../data.js";
import { todayLocal } from "../lib/people.js";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";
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
  inputField: "directory-filter-search",
  pillsList: "directory-filter-pills",
};

export function RespondentForm({
  user,
  currentUser,
  departments = [],
  onClose,
  onSaved,
}) {
  const isNew = !user;
  const unitsId = useId();
  const [form, setForm] = useState({
    username:
      user?.username || `respondent_${crypto.randomUUID().replaceAll("-", "")}`,
    password: crypto.randomUUID() + crypto.randomUUID(),
    last_name: user?.last_name || "",
    first_name: user?.first_name || "",
    patronymic: user?.patronymic || "",
    birth_date: user?.birth_date || "",
    tax_number: user?.tax_number || "",
    phone: user?.phone || "",
    military_rank: user?.military_rank || "",
    personnel_category: user?.personnel_category || "",
    department: user?.department || "",
    family_relation: user?.family_relation || "",
    first_contract: false,
    effective: todayLocal(),
    basis: "",
  });
  const [requestId] = useState(() => crypto.randomUUID());
  const categoryChanged =
    form.personnel_category !== (user?.personnel_category || "") ||
    (form.personnel_category === "family" &&
      form.family_relation !== (user?.family_relation || "")) ||
    (form.personnel_category === "contract" && form.first_contract);
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState(null);
  const [error, setError] = useState(null);
  const errorRef = useRef(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  function set(k, v) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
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
      let saved;
      if (isNew && !createdId) {
        saved = await users.create({
          username: form.username,
          password: form.password,
          role: "respondent",
        });
        setCreatedId(saved.id);
      } else {
        saved = { id: createdId || user.id };
      }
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
      await users.update(saved.id || user.id, body);
      onSaved(saved.id || user.id);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={saving ? undefined : onClose} />
      <aside className="drawer" style={{ maxWidth: 520 }}>
        <div className="drawer-head">
          <span className="drawer-title">
            {isNew ? "Новий респондент" : `Редагування · ${shortName(user)}`}
          </span>
          <button
            className="drawer-close"
            disabled={saving}
            aria-label="Закрити"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <form className="drawer-body" onSubmit={submit}>
          {error && (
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
                maxLength={10}
                onChange={(e) => set("tax_number", e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Прізвище</span>
              <input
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
                <input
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
                <DateField
                  value={form.birth_date || ""}
                  onChange={(v) => set("birth_date", v || null)}
                />
              </div>
            </label>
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
                <input
                  className="input"
                  value={form.family_relation}
                  required={categoryChanged}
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
                  <input
                    className="input"
                    type="date"
                    required
                    value={form.effective}
                    max={todayLocal()}
                    onChange={(e) => set("effective", e.target.value)}
                  />
                </label>
                <label>
                  Підстава зміни
                  <input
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
              <button type="submit" className="btn primary" disabled={saving}>
                {saving
                  ? "Збереження…"
                  : isNew
                    ? "Створити й відкрити досьє"
                    : "Зберегти"}
              </button>
            </div>
          </div>
        </form>
      </aside>
    </>
  );
}

export default function RespondentsPage({ currentUser, onOpenDossier }) {
  const { features } = useUiFeatures();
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
  const filterCount = departments.length + psychologists.length;
  const mine =
    psychologists.length === 1 && psychologists[0] === currentUser?.id;
  const filtersId = useId();
  const [openFilters, setOpenFilters] = useState(null);
  const filtersVisible = openFilters ?? filterCount > 0;
  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState("");
  const [optionsRetry, setOptionsRetry] = useState(0);
  const query = useDebouncedSearch(search);
  const setSearch = (q) => setView({ q, page: 1 });
  const setPage = (next) =>
    setView({ page: typeof next === "function" ? next(page) : next });
  const [data, setData] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [editUser, setEditUser] = useState(undefined),
    [archiveTarget, setArchiveTarget] = useState(null),
    [actionErr, setActionErr] = useState(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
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
        if (active) setOptionsError(error.message);
      });
    return () => {
      active = false;
    };
  }, [showInactive, refresh, optionsRetry]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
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
            setData(r);
            setActionErr(null);
          }
        })
        .catch((e) => {
          if (active) setActionErr(e.message);
        })
        .finally(() => {
          if (active) setLoading(false);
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
  return (
    <div className="list-page">
      <div className="list-toolbar">
        <div className="list-title-row">
          <h1 className="list-h1">Особовий склад</h1>
          <span className="list-counter">
            {data ? `Респондентів: ${data.total}` : "Завантаження…"}
          </span>
        </div>
        <div className="toolbar-actions">
          <button className="btn primary" onClick={() => setEditUser(null)}>
            <Icon name="plus" />
            Додати респондента
          </button>
        </div>
      </div>
      <div
        className={features.tables ? "filterbar ready-filterbar" : "filterbar"}
      >
        <label className="field grow">
          <span className="field-label">Пошук</span>
          <input
            className="input"
            placeholder="ПІБ, логін або ІПН"
            value={search}
            maxLength={200}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">Категорія</span>
          <select
            className="select"
            value={category}
            onChange={(e) => {
              setView({ category: e.target.value, page: 1 });
            }}
          >
            <option value="">Усі категорії</option>
            {PERSONNEL_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="respondent-archive-filter">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => {
              setView({ inactive: e.target.checked, page: 1 });
            }}
          />
          Показати архівні та неактивні
        </label>
        <button
          type="button"
          className={`btn ghost directory-filter-trigger ${filtersVisible ? "directory-filter-open" : ""}`}
          aria-expanded={filtersVisible}
          aria-controls={filtersId}
          onClick={() => setOpenFilters(!filtersVisible)}
        >
          Фільтр{filterCount ? ` (${filterCount})` : ""}
          <Icon name="chevron" size={14} />
        </button>
        {(search || category || showInactive || filterCount > 0) && (
          <button
            className="btn ghost"
            onClick={() => {
              setView({
                q: "",
                category: "",
                inactive: false,
                departments: "",
                psychologists: "",
                page: 1,
              });
            }}
          >
            Скинути
          </button>
        )}
        <div
          id={filtersId}
          className="directory-extra-filters"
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
          {currentUser?.id && (
            <button
              type="button"
              className="btn ghost"
              aria-pressed={mine}
              onClick={() =>
                setView({
                  psychologists: mine ? "" : JSON.stringify([currentUser.id]),
                  page: 1,
                })
              }
            >
              Мої респонденти
            </button>
          )}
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
      </div>
      <div className="page-body">
        {actionErr && (
          <p className="ef-error" role="alert">
            {actionErr}{" "}
            <button className="text-btn" onClick={reload}>
              Повторити
            </button>
          </p>
        )}
        {loading && (
          <p className="hint" role="status">
            Завантаження респондентів…
          </p>
        )}
        {!loading && !actionErr && !data?.items.length && (
          <div className="qt-empty">
            <Icon name="people" size={32} />
            <h2>Респондентів не знайдено</h2>
            <p>Змініть пошук або додайте нову людину.</p>
          </div>
        )}
        {!!data?.items.length &&
          (features.tables ? (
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
                          <button
                            className="row-icon-button"
                            aria-label={`Редагувати: ${fullName(u) || u.username}`}
                            title="Редагувати"
                            onClick={() => setEditUser(u)}
                          >
                            <Icon name="edit" size={17} />
                          </button>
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
          ))}
        {data && data.total > 0 && (
          <div className="qt-pagination">
            <span>
              {(page - 1) * 20 + 1}–{Math.min(page * 20, data.total)} із{" "}
              {data.total}
            </span>
            <div>
              <button
                className="btn ghost small"
                disabled={page === 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                ← Попередня
              </button>
              <button
                className="btn ghost small"
                disabled={page * 20 >= data.total || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Наступна →
              </button>
            </div>
          </div>
        )}
      </div>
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
