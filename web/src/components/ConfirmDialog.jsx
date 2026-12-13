import { createPortal } from "react-dom";
import { useId } from "react";
export default function ConfirmDialog({
  title,
  className = "",
  message,
  confirmText = "Підтвердити",
  cancelText = "Скасувати",
  danger = false,
  disabled = false,
  cancelDisabled = disabled,
  children,
  onCancel,
  onConfirm,
}) {
  const titleId = useId();
  return createPortal(
    <div
      className="confirm-layer"
      role="presentation"
      onClick={cancelDisabled ? undefined : onCancel}
    >
      <div
        className={`confirm-dialog ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="confirm-head">
          <h2 id={titleId}>{title}</h2>
          <button
            className="drawer-close"
            type="button"
            disabled={cancelDisabled}
            aria-label="Закрити"
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        {message && <p className="confirm-message">{message}</p>}
        {children && <div className="confirm-content">{children}</div>}
        <div className="confirm-actions">
          {cancelText !== null && (
            <button
              className="btn ghost"
              type="button"
              disabled={cancelDisabled}
              data-dialog-cancel
              onClick={onCancel}
            >
              {cancelText}
            </button>
          )}
          <button
            className={`btn ${danger ? "danger" : "primary"}`}
            type="button"
            disabled={disabled}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
