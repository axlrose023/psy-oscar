// A failed read with its retry. Inside StableResults the retry leads to the loaded records.
export default function LoadError({ message, onRetry }) {
  return (
    <div className="care-actions">
      <p role="alert">{message}</p>
      <button data-results-nav type="button" className="btn ghost small" onClick={onRetry}>Повторити</button>
    </div>
  );
}
