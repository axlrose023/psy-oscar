import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AdaptationSection } from "../components/Adaptation.jsx";
import { safeReturn } from "../lib/clinical-workflow.jsx";

export default function AdaptationPeriodPage({ onOpenEvent }) {
  const { id } = useParams(),
    location = useLocation(),
    navigate = useNavigate();
  const origin = safeReturn(location.state?.returnTo, "/");
  const eventId = location.state?.eventId;
  const card = origin.startsWith("/respondents/");
  const label = location.state?.fromReport ? "До звіту"
    : eventId ? "До заходу"
    : card ? "До картки"
    : origin.split("?")[0] === "/adaptation" ? "До адаптації"
    : "До робочого столу";
  return (
    <section className="page care-page care-stack">
      <button
        className="btn ghost small care-back"
        onClick={() => {
          navigate(origin, {
            state: eventId
              ? { ...location.state?.returnState, reopenEvent: eventId }
              : location.state?.returnState,
          });
        }}
      >
        {label}
      </button>
      <AdaptationSection key={id} periodId={id} onOpenEvent={onOpenEvent} />
    </section>
  );
}
