import { useState } from "react";
import { tasks } from "../api/index.js";
import ConfirmDialog from "./ConfirmDialog.jsx";

export default function TaskRevisionDialog({ taskId, onCancel, onSaved }) {
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!comment.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      onSaved(await tasks.requestRevision(taskId, comment.trim()));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ConfirmDialog
      title="Повернути на доопрацювання"
      confirmText="Повернути"
      disabled={!comment.trim() || saving}
      cancelDisabled={saving}
      onConfirm={submit}
      onCancel={onCancel}
    >
      <label className="field">
        <span id="task-revision-label">Що потрібно виправити</span>
        <textarea
          className="input textarea"
          rows={3}
          autoFocus
          aria-labelledby="task-revision-label"
          value={comment}
          disabled={saving}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </label>
      {error && (
        <p role="alert" className="ef-error">
          {error}
        </p>
      )}
    </ConfirmDialog>
  );
}
