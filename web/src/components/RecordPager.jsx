export default function RecordPager({ records, label }) {
  const { page, size, total, error, loading, setPage, retry } = records;
  if (error)
    return (
      <div role="alert" className="hint">
        {error}{" "}
        <button type="button" className="text-btn" onClick={retry}>
          Повторити
        </button>
      </div>
    );
  if (total == null || total <= size) {
    return loading ? (
      <small className="hint" role="status">
        Завантаження…
      </small>
    ) : null;
  }
  const pages = Math.ceil(total / size);
  return (
    <nav className="record-pager" aria-label={label}>
      <button
        type="button"
        className="btn ghost small"
        disabled={loading || page <= 1}
        onClick={() => setPage(page - 1)}
      >
        Назад
      </button>
      <span className="hint" aria-live="polite">
        {loading ? "Завантаження…" : `${page} із ${pages}`}
      </span>
      <button
        type="button"
        className="btn ghost small"
        disabled={loading || page >= pages}
        onClick={() => setPage(page + 1)}
      >
        Далі
      </button>
    </nav>
  );
}
