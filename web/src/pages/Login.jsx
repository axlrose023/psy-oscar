import { useRef, useState } from "react";
import { login } from "../api/index.js";
import Icon, { OscarLogo } from "../components/Icon.jsx";

export default function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const passwordRef = useRef(null);
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await login(username.trim(), password);
      await onLogin();
    } catch (err) {
      setError(err.message || "Не вдалося увійти. Перевірте логін і пароль.");
      setBusy(false);
      passwordRef.current?.focus();
    }
  }
  return (
    <main className="auth-screen">
      <section className="auth-content">
        <div className="auth-inner">
          <OscarLogo large />
          <p className="auth-intro">
            Автоматизація процесів психологічного супроводу в УДО України
          </p>
          <h1>Вхід у систему</h1>
          <form onSubmit={submit} aria-busy={busy}>
            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            <label className="field">
              <span className="field-label">Логін</span>
              <input
                className="input"
                autoFocus
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={busy}
              />
            </label>
            <label className="field">
              <span className="field-label">Пароль</span>
              <span className="auth-password">
                <input
                  ref={passwordRef}
                  className="input"
                  type={visible ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
                <button
                  type="button"
                  aria-label={visible ? "Приховати пароль" : "Показати пароль"}
                  aria-pressed={visible}
                  onClick={() => setVisible(!visible)}
                >
                  <Icon name={visible ? "eye" : "eye-off"} />
                </button>
              </span>
            </label>
            <button className="btn primary auth-submit" disabled={busy}>
              {busy ? "Входимо…" : "Увійти"}
            </button>
          </form>
          <p className="auth-help">
            Доступ надає адміністратор вашого підрозділу.
          </p>
        </div>
      </section>
      <aside className="auth-art" aria-hidden="true">
        <svg viewBox="0 0 400 480">
          <path d="M200 20 360 100v120c0 110-70 180-160 230C110 400 40 330 40 220V100L200 20Z" />
          <circle cx="200" cy="220" r="80" />
        </svg>
      </aside>
    </main>
  );
}
