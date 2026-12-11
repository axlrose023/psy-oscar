import { useState } from "react";
import ConfirmDialog from "./ConfirmDialog.jsx";

export default function RespondentDocumentDraft({ form: Form, ...props }) {
  const [revision, setRevision] = useState(0);
  const [confirmChange, setConfirmChange] = useState(false);

  function restart() {
    setConfirmChange(false);
    setRevision(value => value + 1);
  }

  return (
    <>
      <Form
        {...props}
        key={revision}
        initialRespondentId={revision ? undefined : props.initialRespondentId}
        initialEventId={revision ? undefined : props.initialEventId}
        focusRespondent={revision > 0}
        changeRespondent={hasInput => hasInput ? setConfirmChange(true) : restart()}
      />
      {confirmChange && (
        <ConfirmDialog
          title="Змінити респондента?"
          message="Для іншої людини відкриється порожня форма. Введені дані цього запису буде втрачено."
          confirmText="Змінити респондента"
          onCancel={() => setConfirmChange(false)}
          onConfirm={restart}
        />
      )}
    </>
  );
}
