import { useEffect } from "react";
import { useBlocker } from "react-router-dom";
import ConfirmDialog from "./ConfirmDialog.jsx";

export default function UnsavedNavigationGuard({ when }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (!when) return;
    const prevent = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [when]);
  if (blocker.state !== "blocked") return null;
  return (
    <ConfirmDialog
      title="Є незбережені зміни"
      message="Збережіть зміни, щоб повернутися до них пізніше. Якщо залишити сторінку зараз, незбережений текст буде втрачено."
      confirmText="Залишити без збереження"
      cancelText="Продовжити редагування"
      danger
      onCancel={() => blocker.reset()}
      onConfirm={() => blocker.proceed()}
    />
  );
}
