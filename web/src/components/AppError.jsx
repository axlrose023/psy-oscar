export default function AppError() {
  return (
    <main className="app-error">
      <h1>Не вдалося відкрити сторінку</h1>
      <p>
        Спробуйте оновити сторінку. Збережені на сервері відповіді залишаться
        доступними.
      </p>
      <button className="btn primary" onClick={() => window.location.reload()}>
        Оновити сторінку
      </button>
      <a href="/">На робочий стіл</a>
    </main>
  );
}
