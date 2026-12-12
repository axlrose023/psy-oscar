import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import RespondentDossier from "../components/RespondentDossier.jsx";
import { safeReturn } from "../lib/clinical-workflow.jsx";

export default function RespondentWorkspace({ currentUser, actions }) {
  const { id } = useParams(),
    navigate = useNavigate(),
    location = useLocation(),
    [params, setParams] = useSearchParams();
  return (
    <RespondentDossier
      key={id}
      respondentId={id}
      currentUser={currentUser}
      presentation="page"
      activeTab={params.get("section") || "overview"}
      onTabChange={(section) => {
        const next = new URLSearchParams(params);
        if (section === "overview") next.delete("section");
        else next.set("section", section);
        setParams(next, { replace: true, state: location.state });
      }}
      onClose={() => navigate(safeReturn(location.state?.returnTo), { state: location.state?.returnState })}
      {...actions}
    />
  );
}
