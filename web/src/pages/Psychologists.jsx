import { accessUnchanged, readErrorMessage } from "../lib/request-errors.js";
import FilterLoading from "../components/FilterLoading.jsx";
import StableResults from "../components/StableResults.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import { passwordHint, validNewPassword } from "../lib/passwords.js";
import useListView, { useDebouncedSearch, useLastAvailablePage, useReadKey } from "../hooks/useListView.js";
import { useState, useEffect, useRef } from "react";
import { useRetryFocus } from "../lib/focus.js";
import { users } from "../api/index.js";
import { MILITARY_RANKS, ACTIVITY_TYPES } from "../data.js";
import { Link, useLocation } from "react-router-dom";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";
import WorkloadView from "../components/WorkloadView.jsx";
import DateField from "../components/DateField.jsx";
import Icon from "../components/Icon.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import ArchiveDialog from "../components/ArchiveDialog.jsx";
import StaffAccessDrawer from "../components/StaffAccessDrawer.jsx";
import AdaptiveDrawer from "../components/AdaptiveDrawer.jsx";
import CreateAccount from "../components/CreateAccount.jsx";
import useOpenWork from "../lib/use-open-work.js";
import { fmtKyivDateTime } from "../lib/people.js";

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

function PsychologistForm({ user, onClose, onSaved }) {
  const isNew = !user;
  const [form, setForm] = useState({
    username: user?.username || "",
    password: "",
    last_name: user?.last_name || "",
    first_name: user?.first_name || "",
    patronymic: user?.patronymic || "",
    birth_date: user?.birth_date || "",
    military_rank: user?.military_rank || "",
    position: user?.position || "",
    phone: user?.phone || "",
    email: user?.email || "",
    tax_number: user?.tax_number || "",
    pz_direction: user?.pz_direction || "",
  });
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState(null);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(isNew);
  const [profileRetry, setProfileRetry] = useState(0);

  useEffect(() => {
    if (isNew) return;
    let active = true;
    users
      .get(user.id)
      .then((profile) => {
        if (!active) return;
        setForm((current) =>
          Object.fromEntries(
            Object.keys(current).map((key) => [
              key,
              key === "password" ? "" : (profile[key] ?? ""),
            ]),
          ),
        );
        setReady(true);
      })
      .catch((e) => {
        if (active)
          setError(`Не вдалося завантажити повний профіль. ${e.message}`);
      });
    return () => {
      active = false;
    };
  }, [isNew, user?.id, profileRetry]);

  function set(k, v) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit(e) {
    e.preventDefault();
    if (saving || !ready) return;
    if (!form.username.trim()) {
      setError("Логін обов'язковий");
      return;
    }
    if (isNew && !createdId && !validNewPassword(form.password)) {
      setError(passwordHint);
      e.currentTarget.elements.namedItem("new_password")?.focus();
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
          role: "psychologist",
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
        "military_rank",
        "position",
        "phone",
        "email",
        "tax_number",
        "pz_direction",
      ];
      const body = {};
      profileFields.forEach((k) => {
        body[k] = form[k] || null;
      });
      await users.update(saved.id || user.id, body);
      onSaved(isNew ? form.username : null);
      onClose();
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
            {isNew ? "Новий психолог" : `Редагування · ${shortName(user)}`}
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
          {error && error !== passwordHint && (
            <div
              role="alert"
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

          {!ready && !error && (
            <p role="status">Завантаження повного профілю…</p>
          )}
          {!ready && error && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setError(null);
                setProfileRetry((n) => n + 1);
              }}
            >
              Повторити завантаження
            </button>
          )}
          <fieldset className="form-fields-reset" disabled={!ready || saving}>
            <div className="form-section">
              <div className="form-section-head">
                <span className="form-section-num">01</span>
                <span className="form-section-title">Обліковий запис</span>
              </div>
              <label className="field">
                <span className="field-label">
                  Логін<span className="req">*</span>
                </span>
                <input
                  className="input"
                  required
                  value={form.username}
                  onChange={(e) => set("username", e.target.value)}
                  disabled={!isNew || !!createdId || saving}
                  autoComplete="off"
                  autoFocus={isNew}
                />
              </label>
              {isNew && (
                <label className="field">
                  <span className="field-label">
                    Пароль<span className="req">*</span>
                  </span>
                  <input
                    className="input"
                    type="password"
                    required
                    disabled={!!createdId || saving}
                    autoComplete="new-password"
                    name="new_password"
                    aria-invalid={error === passwordHint || undefined}
                    value={form.password}
                    onChange={(e) => {
                      set("password", e.target.value);
                      if (error === passwordHint) setError(null);
                    }}
                    aria-describedby="new-staff-password-hint"
                  />
                  <small id="new-staff-password-hint" className="hint" role={error === passwordHint ? "alert" : undefined}>{passwordHint}</small>
                </label>
              )}
              <label className="field">
                <span className="field-label">ІПН (код)</span>
                <input
                  className="input"
                  value={form.tax_number}
                  onChange={(e) => set("tax_number", e.target.value)}
                  maxLength={10}
                  style={{ maxWidth: 160 }}
                />
              </label>
            </div>

            <div className="form-section">
              <div className="form-section-head">
                <span className="form-section-num">02</span>
                <span className="form-section-title">Персональні дані</span>
              </div>
              <label className="field">
                <span className="field-label">Прізвище</span>
                <input
                  className="input"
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
            </div>

            <div className="form-section">
              <div className="form-section-head">
                <span className="form-section-num">03</span>
                <span className="form-section-title">Службові дані</span>
              </div>
              <label className="field">
                <span className="field-label">Військове звання</span>
                <input
                  className="input"
                  list="military-ranks"
                  maxLength={50}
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
                <span className="field-label">Посада</span>
                <input
                  className="input"
                  maxLength={200}
                  value={form.position}
                  onChange={(e) => set("position", e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Напрям ПЗ</span>
                <select
                  className="select"
                  value={form.pz_direction}
                  onChange={(e) => set("pz_direction", e.target.value)}
                >
                  <option value="">— Не закріплено —</option>
                  {ACTIVITY_TYPES.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label} — {a.full}
                    </option>
                  ))}
                </select>
                <div className="hint">
                  Напрям психологічного забезпечення, за яким закріплено
                  психолога.
                </div>
              </label>
            </div>

            <div className="form-section">
              <div className="form-section-head">
                <span className="form-section-num">04</span>
                <span className="form-section-title">Контакти</span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 12,
                }}
              >
                <label className="field">
                  <span className="field-label">Телефон</span>
                  <input
                    className="input"
                    maxLength={30}
                    value={form.phone}
                    onChange={(e) => set("phone", e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Email</span>
                  <input
                    className="input"
                    type="email"
                    maxLength={50}
                    value={form.email}
                    onChange={(e) => set("email", e.target.value)}
                  />
                </label>
              </div>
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
                  {saving ? "Збереження…" : isNew ? "Створити" : "Зберегти"}
                </button>
              </div>
            </div>
          </fieldset>
        </form>
      </aside>
    </>
  );
}

export default function PsychologistsPage({ accountAdmin = true }) {
  const { enabled: reportsEnabled } = useClinicalWorkflow();
  const location = useLocation();
  const [showCreate, setShowCreate] = useState(false);
  const [created, setCreated] = useState(null);
  const [ratingFor, setRatingFor] = useState(null);
  const [rating, setRating] = useState("");
  const [ratingError, setRatingError] = useState("");
  const [view, setView] = useListView("", { q: "", inactive: false, page: 1 });
  const { q: search, inactive: showInactive, page } = view;
  const query = useDebouncedSearch(search);
  const [response, setResponse] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [accessUser, setAccessUser] = useState(null),
    [accessById, setAccessById] = useState({}),
    [accessError, setAccessError] = useState(""),
    [editUser, setEditUser] = useState(undefined),
    [workloadUser, setWorkloadUser] = useState(null),
    [transferUser, setTransferUser] = useState(null),
    [archiveTarget, setArchiveTarget] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const { work: transferWork, error: transferError } = useOpenWork(transferUser?.id);
  const transferPlans = transferWork?.items.filter((item) =>
    item.href.startsWith("/responsibility/plans/") || item.href.startsWith("/care/plans/"));
  const queryKey = useReadKey(JSON.stringify([page, query, showInactive, refresh, accountAdmin]));
  const loading = search !== query || response?.key !== queryKey;
  const data = loading ? null : response.data;
  const editTrigger = useRef(null);
  const restoreAfterSave = useRetryFocus(!loading, () => editTrigger.current);
  function edit(user, trigger) {
    editTrigger.current = trigger;
    setEditUser(user);
  }
  useLastAvailablePage(page, data?.total, 20, setView);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      users
        .list({
          role: "psychologist",
          managed_staff: accountAdmin ? undefined : true,
          page,
          page_size: 20,
          search: query || undefined,
          is_active: showInactive ? undefined : true,
          is_archived: showInactive ? undefined : false,
        })
        .then(async (r) => {
          // The access decides which actions a row has, so the rows wait for it.
          let access = [], failure = "";
          if (active && r.items.length) {
            try {
              access = await users.staffAccess(r.items.map((user) => user.id));
            } catch (e) {
              if (!accessUnchanged(e)) throw e;
              failure = readErrorMessage(e);
            }
          }
          if (!active) return;
          setResponse({ key: queryKey, data: r, accountAdmin });
          setError("");
          setAccessById(Object.fromEntries(access.map((entry) => [entry.id, entry])));
          setAccessError(failure);
        })
        .catch((e) => {
          if (active) {
            setResponse({ key: queryKey, data: null });
            setAccessById({});
            setAccessError("");
            setError(readErrorMessage(e));
          }
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [page, query, showInactive, refresh, accountAdmin, queryKey]);
  async function archive() {
    setBusy(true);
    try {
      await users.archive(archiveTarget.id);
      setArchiveTarget(null);
      setRefresh((n) => n + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const emptyNotice = (
    <div className="qt-empty">
      <h2>Психологів не знайдено</h2>
      <p>Змініть пошук або додайте нового спеціаліста.</p>
    </div>
  );
  return (
    <div className="list-page">
      <div className="list-toolbar">
        <GuideSlot ambient goals="staff" action="Знайдіть працівника й відкрийте «Доступ» у його рядку. Якщо працівника не видно, ввімкніть «Показати архівних та неактивних»." />
        <div className="list-title-row">
          <h1 className="list-h1">Психологи</h1>
          <span className="list-counter" aria-busy={loading} aria-hidden={loading || undefined}>
            Психологів: {response?.accountAdmin === accountAdmin ? response.data?.total ?? "—" : "—"}
          </span>
        </div>
        {accountAdmin && (
          <button className="btn primary" onClick={() => {
            setCreated(null);
            setShowCreate(true);
          }}>
            <Icon name="plus" />
            Додати користувача
          </button>
        )}
      </div>
      {created && (
        <p className="create-account-notice" role="status"><Icon name="check" size={18} />
          <span>{created.admin ? "Адміністратора" : "Психолога"} створено. Логін <strong>{created.username}</strong></span>
        </p>
      )}
      <div className="filterbar">
        <label className="field grow">
          <span className="field-label">Пошук</span>
          <input
            className="input"
            placeholder="ПІБ, логін або ІПН"
            maxLength={200}
            value={search}
            onChange={(e) => setView({ q: e.target.value, page: 1 })}
          />
        </label>
        <label className="respondent-archive-filter">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => {
              setView({ inactive: e.target.checked, page: 1 });
            }}
          />
          Показати архівних та неактивних
        </label>
      </div>
      <StableResults label="Список психологів" holdScroll className="page-body" pending={loading}
        scope={accountAdmin} typing={search !== query} keepRows={response?.data?.items.length && !error && !accessError}>
        {!loading && accessError && (
          <p className="ef-error" role="alert">
            Дані про доступ недоступні. {accessError}{" "}
            <button
              data-results-nav className="text-btn"
              onClick={() => setRefresh((n) => n + 1)}
            >
              Повторити
            </button>
          </p>
        )}
        {!loading && error && (
          <p className="ef-error" role="alert">
            {error}{" "}
            <button
              data-results-nav className="text-btn"
              onClick={() => setRefresh((n) => n + 1)}
            >
              Повторити
            </button>
          </p>
        )}
        {loading ? (
          <FilterLoading typing={search !== query} empty={response?.data?.total === 0 && emptyNotice}>
            Завантаження психологів…
          </FilterLoading>
        ) : !error && !data?.items.length && emptyNotice}
        {!!data?.items.length && (
          <div className="qt-table-wrap psychologist-directory">
            <table className="tbl psychologist-table">
              <thead>
                <tr>
                  <th>Психолог</th>
                  <th>Звання</th>
                  <th>Посада</th>
                  <th>Контакти</th>
                  <th>Статус</th>
                  <th>Дії</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id}>
                    <td data-label="Психолог">
                      <button
                        className="table-link"
                        onClick={(event) => edit(u, event.currentTarget)}
                      >
                        {fullName(u) || u.username}
                      </button>
                      <small className="sub">{u.username}</small>
                    </td>
                    <td data-label="Звання">{u.military_rank || "—"}</td>
                    <td data-label="Посада">{u.position || "—"}</td>
                    <td data-label="Контакти">
                      {u.phone || "—"}
                      {u.email && <small className="sub">{u.email}</small>}
                    </td>
                    <td data-label="Статус">
                      <span
                        className={`qt-status ${u.is_active && !u.is_archived ? "qt-status-scored" : ""}`}
                      >
                        {u.is_archived
                          ? "Архів"
                          : u.is_active
                            ? "Активний"
                            : accessById[u.id]?.suspended_at
                              ? "Призупинено"
                              : "Неактивний"}
                      </span>
                      {accessById[u.id]?.warning && (
                        <small className="sub staff-access-warning">
                          Можлива деактивація з{" "}
                          {fmtKyivDateTime(accessById[u.id].deadline)}
                        </small>
                      )}
                    </td>
                    <td data-label="Дії">
                      <div className="respondent-row-actions">
                        {accessById[u.id]?.can_view_workload &&
                          (reportsEnabled ? (
                            <Link
                              className="btn ghost small"
                              to={"/reports?scope=psychologist&staff=" + u.id}
                            >
                              Звіт психолога
                            </Link>
                          ) : (
                            <button
                              className="btn ghost small"
                              onClick={() => setWorkloadUser(u)}
                            >
                              Навантаження
                            </button>
                          ))}
                        {accessById[u.id]?.can_view_workload && (
                          <button className="btn ghost small" onClick={() => setTransferUser(u)}>
                            Передача планів
                          </button>
                        )}
                        {accessById[u.id]?.can_view_workload && (
                          <button
                            className="btn ghost small"
                            onClick={async () => {
                              setRatingError("");
                              try {
                                const profile = await users.get(u.id);
                                setRating(profile.rating || "");
                                setRatingFor(u);
                              } catch (e) {
                                setError(e.message);
                              }
                            }}
                          >
                            Рейтинг
                          </button>
                        )}
                        {accountAdmin && (
                          <>
                            <button
                              className="btn ghost small"
                              disabled={!accessById[u.id]}
                              onClick={() => setAccessUser(u)}
                            >
                              Доступ
                            </button>
                            <button
                              className="row-icon-button"
                              aria-label={`Редагувати: ${fullName(u) || u.username}`}
                              title="Редагувати"
                              onClick={(event) => edit(u, event.currentTarget)}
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
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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
                onClick={() => setView({ page: page - 1 })}
              >
                ← Попередня
              </button>
              <button
                data-results-nav className="btn ghost small"
                disabled={page * 20 >= data.total || loading}
                onClick={() => setView({ page: page + 1 })}
              >
                Наступна →
              </button>
            </div>
          </div>
        )}
      </StableResults>
      {accountAdmin && showCreate && (
        <CreateAccount onClose={() => setShowCreate(false)} onPsychologist={() => {
          setShowCreate(false);
          setEditUser(null);
        }} onCreated={(username) => {
          setCreated({ admin: true, username });
          setShowCreate(false);
        }} />
      )}
      {editUser !== undefined && (
        <PsychologistForm
          key={editUser?.id || "new"}
          user={editUser}
          onClose={() => setEditUser(undefined)}
          onSaved={(username) => {
            if (username) setCreated({ admin: false, username });
            if (editUser) restoreAfterSave();
            setEditUser(undefined);
            setRefresh((n) => n + 1);
          }}
        />
      )}
      {workloadUser && (
        <WorkloadView
          psychologist={workloadUser}
          onClose={() => setWorkloadUser(null)}
        />
      )}
      {accessUser && (
        <StaffAccessDrawer
          user={accessUser}
          access={accessById[accessUser.id]}
          onClose={() => setAccessUser(null)}
          onRestored={() => {
            setAccessUser(null);
            setRefresh((n) => n + 1);
          }}
        />
      )}
      {transferUser && (
        <AdaptiveDrawer title="Передача планів" onClose={() => setTransferUser(null)}>
          <div className="drawer-body care-stack">
            <h3>{fullName(transferUser) || transferUser.username}</h3>
            {transferError ? <p role="alert">{transferError}</p>
              : !transferPlans ? <p role="status">Завантаження…</p>
              : transferPlans.length ? (
                <ul>{transferPlans.map((item) => (
                  <li key={item.id}>
                    <Link
                      to={item.href}
                      state={{
                        returnTo: location.pathname + location.search,
                        returnState: location.state,
                      }}
                    >
                      {item.person || item.title}
                    </Link>
                  </li>
                ))}</ul>
              ) : <p>Активних планів допомоги немає.</p>}
          </div>
        </AdaptiveDrawer>
      )}
      {ratingFor && (
        <ConfirmDialog
          title="Рейтинг психолога"
          message={fullName(ratingFor) || ratingFor.username}
          disabled={busy}
          onCancel={() => setRatingFor(null)}
          confirmText="Зберегти"
          onConfirm={async () => {
            setBusy(true);
            try {
              await users.update(ratingFor.id, {
                rating: rating.trim() || null,
              });
              setRatingFor(null);
            } catch (e) {
              setRatingError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            <span className="field-label">Рейтинг</span>
            <input
              className="input"
              value={rating}
              maxLength={5}
              onChange={(e) => setRating(e.target.value)}
            />
          </label>
          {ratingError && <p role="alert">{ratingError}</p>}
        </ConfirmDialog>
      )}
      {archiveTarget && (
        <ArchiveDialog
          user={archiveTarget}
          title="Архівувати психолога?"
          message={`${fullName(archiveTarget) || archiveTarget.username}. Доступ буде заблоковано, історія роботи збережеться.`}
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
