import { useState } from "react";
import {
  preferProcessWorkspace,
  useProcessCapability,
} from "../lib/use-process-workspace.js";
import { accountKey } from "../lib/clinical-workflow.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { UI_FEATURES, useUiFeatures } from "../lib/ui-features.js";
import { useClinicalWorkflow } from "../lib/clinical-workflow.jsx";

export default function UiPreferencesDialog({ onClose, currentUser }) {
  const [pilot, setPilot] = useState(
    () => localStorage.getItem(accountKey("processes")) !== "off",
  );
  const eligible = useProcessCapability(currentUser, "preferences", { ignorePreference: true });
  const workspace = useClinicalWorkflow();
  const { features, availability, setFeature, setAll, storageError } =
    useUiFeatures();
  return (
    <ConfirmDialog
      title="Вигляд і компоненти"
      message="Кожен пункт можна відкотити окремо. Зміни діють у цьому браузері та не змінюють дані, методики чи результати."
      cancelText="Закрити"
      confirmText="Увімкнути всі доступні"
      onCancel={onClose}
      onConfirm={() => {
        setAll(true);
        workspace.setEnabled(true);
        if (eligible) {
          preferProcessWorkspace(true);
          setPilot(true);
        }
      }}
    >
      <div className="ui-preferences">
        <label className="ui-feature-option workspace-preference">
          <input
            type="checkbox"
            checked={workspace.enabled}
            disabled={!workspace.available}
            onChange={(e) => workspace.setEnabled(e.target.checked)}
          />
          <span>
            <strong>Робочий простір психолога</strong>
            <small>
              Повне досьє, каталог, черга, набори та порівняння. Вимкнення
              повертає вигляд до цього оновлення. Дані зберігаються.
            </small>
          </span>
        </label>
        {eligible && workspace.enabled && (
          <label className="ui-feature-option">
            <input
              type="checkbox"
              checked={pilot}
              onChange={(e) => {
                preferProcessWorkspace(e.target.checked);
                setPilot(e.target.checked);
              }}
            />
            <span>
              <strong>Робочий день і процеси КПС</strong>
              <small>
                Календар дня, черги роботи й історія людини. Вимкніть для
                попереднього вигляду.
              </small>
            </span>
          </label>
        )}
        {workspace.error && (
          <p className="ef-error" role="alert">
            {workspace.error}
          </p>
        )}
        {UI_FEATURES.map(({ id, title, detail }) => (
          <label key={id} className="ui-feature-option">
            <input
              type="checkbox"
              checked={features[id]}
              disabled={!availability[id]}
              onChange={(event) => setFeature(id, event.target.checked)}
            />
            <span>
              <strong>{title}</strong>
              <small>{detail}</small>
              {!availability[id] && (
                <small>Вимкнено в конфігурації проєкту.</small>
              )}
            </span>
          </label>
        ))}
        <button
          type="button"
          className="btn ghost"
          onClick={() => setAll(false)}
        >
          Повернути попередній вигляд усіх 4 пунктів
        </button>
        {storageError && (
          <p role="alert" className="ef-error">
            {storageError}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
