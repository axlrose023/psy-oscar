import { useId, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { users } from "../api/index.js";
import { passwordHint, validNewPassword } from "../lib/passwords.js";
import AdaptiveDrawer from "./AdaptiveDrawer.jsx";
import Icon from "./Icon.jsx";
import { GuideSlot } from "../help/Guidance.jsx";
import "./create-account.css";

const roles = [
  { id: "psychologist", title: "Психолог", icon: "people",
    detail: "Веде КПС, прийоми й тестування в межах своїх повноважень." },
  { id: "respondent", title: "Респондент", icon: "survey",
    detail: "Отримує власну КПС. Очне тестування відкриває психолог." },
  { id: "admin", title: "Адміністратор", icon: "lock",
    detail: "Створює облікові записи й має розширений доступ до службових даних." },
];

export default function CreateAccount({ onClose, onPsychologist, onCreated }) {
  const navigate = useNavigate();
  const [role, setRole] = useState("psychologist");
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  const formRef = useRef(null);

  useLayoutEffect(() => {
    formRef.current?.querySelector(confirmAdmin ? 'input[name="username"]' : 'input:checked')
      ?.focus({ preventScroll: true });
  }, [confirmAdmin]);

  function choose(event) {
    event.preventDefault();
    if (role === "admin") setConfirmAdmin(true);
    if (role === "psychologist") onPsychologist();
    if (role === "respondent") {
      onClose();
      navigate("/respondents", { state: { registerRespondent: true } });
    }
  }

  async function createAdmin(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const username = values.get("username").trim();
    const password = values.get("password");
    if (!username) {
      setError("Введіть логін.");
      form.elements.username.focus();
      return;
    }
    if (!validNewPassword(password)) {
      setError(passwordHint);
      form.elements.password.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await users.create({ username, password, role: "admin" });
      onCreated(username);
    } catch (failure) {
      setError(failure.message || "Не вдалося створити адміністратора.");
      setSaving(false);
    }
  }

  return (
    <AdaptiveDrawer title={confirmAdmin ? "Новий адміністратор" : "Новий користувач"}
      busy={saving} onClose={onClose} guideTopic="staff">
      {confirmAdmin ? (
        <form ref={formRef} className="drawer-body create-account-form" onSubmit={createAdmin}>
          <GuideSlot ambient goals="staff" action="Задайте новому адміністратору службовий логін і пароль." />
          <p className="create-account-notice"><Icon name="lock" size={18} />
            Цей користувач отримає роль адміністратора й зможе створювати інші облікові записи.
          </p>
          {error && <p className="ef-error" role="alert">{error}</p>}
          <fieldset className="form-fields-reset" disabled={saving}>
            <label className="field">
              <span className="field-label">Логін</span>
              <input className="input" type="text" name="username" required autoComplete="off" data-autofocus />
            </label>
            <div className="field">
              <label className="field-label" htmlFor={id + "-password"}>Пароль</label>
              <input className="input" id={id + "-password"} type="password" name="password" required autoComplete="new-password"
                aria-describedby={id} />
              <small id={id} className="hint">{passwordHint}</small>
            </div>
          </fieldset>
          <div className="drawer-footer create-account-footer">
            <button type="button" className="btn ghost" disabled={saving} onClick={() => {
              setError("");
              setConfirmAdmin(false);
            }}>До вибору ролі</button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? "Створюємо…" : "Створити адміністратора"}
            </button>
          </div>
        </form>
      ) : (
        <form ref={formRef} className="drawer-body create-account-form" onSubmit={choose}>
          <GuideSlot ambient goals="staff" action="Для нової КПС виберіть «Респондент». Для входу в службовий кабінет виберіть роль працівника." />
          <fieldset className="create-account-roles">
            <legend>Оберіть роль</legend>
            {roles.map(({ id, title, icon, detail }) => (
              <label key={id} className="create-account-role">
                <input type="radio" name="account-role" value={id} checked={role === id}
                  aria-label={title} aria-describedby={`account-role-${id}`} onChange={() => setRole(id)} />
                <span className="create-account-icon"><Icon name={icon} size={19} /></span>
                <span><strong>{title}</strong><small id={`account-role-${id}`}>{detail}</small></span>
              </label>
            ))}
          </fieldset>
          <div className="drawer-footer create-account-footer">
            <button type="button" className="btn ghost" onClick={onClose}>Скасувати</button>
            <button type="submit" className="btn primary">Продовжити</button>
          </div>
        </form>
      )}
    </AdaptiveDrawer>
  );
}
