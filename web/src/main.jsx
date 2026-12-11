import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import App from "./App.jsx";
import GroupWellbeing from "./pages/GroupWellbeing.jsx";
import "./styles.css";
import "./theme-pryzma.css";
import "@mantine/core/styles.layer.css";
import "@mantine/dates/styles.layer.css";
import "./ready-ui.css";
import UiImprovementsProvider from "./components/UiImprovementsProvider.jsx";

import AppError from "./components/AppError.jsx";
import { ClinicalWorkflowProvider } from "./components/ClinicalWorkflowProvider.jsx";
import "./clinical-workflow.css";
import "./ui-refinements.css";
import "./psychologist-workspace.css";
import "./planning-fields.css";

document.body.setAttribute("data-theme", "pryzma");

const router = createBrowserRouter([
  {
    path: "/group-wellbeing",
    element: <GroupWellbeing />,
    errorElement: <AppError />,
  },
  { path: "*", element: <App />, errorElement: <AppError /> },
]);
ReactDOM.createRoot(document.getElementById("root")).render(
  <UiImprovementsProvider>
    <ClinicalWorkflowProvider>
      <RouterProvider router={router} />
    </ClinicalWorkflowProvider>
  </UiImprovementsProvider>,
);
