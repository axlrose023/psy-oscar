import ConfirmDialog from "./ConfirmDialog.jsx";
import OpenWork from "./OpenWork.jsx";
import useOpenWork from "../lib/use-open-work.js";

export default function ArchiveDialog({ user, disabled, onCancel, ...props }) {
  const { work, error } = useOpenWork(user.id);
  return <ConfirmDialog {...props} disabled={disabled || !work?.can_archive} cancelDisabled={disabled} onCancel={onCancel}>
    <OpenWork work={work} error={error} onNavigate={onCancel} />
    {work && !work.can_archive && <p>Перед архівуванням КПС завершіть або передайте відкриту роботу.</p>}
  </ConfirmDialog>;
}
