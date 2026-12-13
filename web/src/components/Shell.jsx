import {useProcessWorkspace} from "../lib/use-process-workspace.js";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import Icon, { OscarLogo } from "./Icon.jsx";
import { FeedbackButton } from "./ProductFeedback.jsx";
import UiPreferencesDialog from "./UiPreferencesDialog.jsx";
import { accountKey, useClinicalWorkflow } from "../lib/clinical-workflow.jsx";

const links = [
  { to: "/", label: "Робочий стіл", icon: "home" },
  { to: "/respondents", label: "Особовий склад", icon: "people" },
  {
    label: "Тестування",
    icon: "survey",
    children: [
      { to: "/questionnaires", label: "Призначені тестування" },
      { to: "/testing?tab=results", label: "Результати тестування" },
      { to: "/questionnaires?tab=catalog", label: "Каталог методик" },
    ],
  },
  {
    label: "Документи",
    icon: "chart",
    children: [
      { to: "/reports", label: "Звіти", workspaceOnly: true },
      { to: "/selection", label: "Справи ППВ" },
      { to: "/testing?tab=interviews", label: "Психодіагностичні бесіди" },
      { to: "/testing?tab=certificates", label: "Довідки ППВ" },
      { to: "/testing?tab=protocols", label: "Протоколи ППВ" },
    ],
  },
  {
    label: "Планування",
    icon: "calendar",
    children: [
      { to: "/planning", label: "Календар заходів" },
      { to: "/planning/ppsp", label: "Облік ППсП", workspaceOnly: true },
    ],
  },
  { to: "/tasks", label: "Задачі", icon: "task" },
  { to: "/psychologists", label: "Психологи", icon: "people", adminOnly: true },
];

const directionLinks = [
  { to: "/selection", label: "Справи ППВ" },
  { to: "/planning/ppsp", label: "Облік ППсП", workspaceOnly: true },
  { to: "/adaptation", label: "Адаптація" },
];

const processLinks = links.flatMap((item) => {
  if (item.label === "Особовий склад")
    return [item, { label: "Напрями роботи", icon: "book", children: directionLinks }];
  if (item.label === "Документи")
    return [{ ...item, label: "Документи й звіти", children: item.children.filter((c) => c.to !== "/selection") }];
  if (item.label === "Планування")
    return [{ to: "/planning", label: item.label, icon: item.icon }];
  return [item];
});

function useNavigationDisclosure({ remember = false, dismissOutside = true } = {}) {
  const [open, setOpenState] = useState(() => {
    if (!remember) return null;
    try { return sessionStorage.getItem(accountKey("navigation-section")); }
    catch { return null; }
  });
  const setOpen = useCallback((value) => {
    setOpenState((current) => {
      const next = typeof value === "function" ? value(current) : value;
      if (remember) {
        try {
          if (next) sessionStorage.setItem(accountKey("navigation-section"), next);
          else sessionStorage.removeItem(accountKey("navigation-section"));
        } catch { /* Navigation remains usable without storage. */ }
      }
      return next;
    });
  }, [remember]);
  const ref = useRef(null);
  const id = useId();

  useEffect(() => {
    if (!open || !dismissOutside) return;
    const closeOutside = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open, dismissOutside, setOpen]);

  const dismissal = {
    onBlur(event) {
      if (dismissOutside && !event.currentTarget.contains(event.relatedTarget)) setOpen(null);
    },
    onKeyDown(event) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const trigger = event.currentTarget.querySelector(
        'button[aria-expanded="true"]',
      );
      if (!trigger) return;
      event.preventDefault();
      trigger.focus();
      setOpen(null);
    },
  };
  return { open, setOpen, ref, id, dismissal };
}

export function TopBar({
  currentUser,
  onLogout,
  onToggleNavigation,
  expanded,
  navigationTrigger,
}) {
  const [preferences, setPreferences] = useState(false);
  const {
    open: menu,
    setOpen: setMenu,
    ref: menuRef,
    id: menuId,
    dismissal,
  } = useNavigationDisclosure();
  const accountTrigger = useRef(null);
  const navigate = useNavigate();
  const name =
    [currentUser?.last_name, currentUser?.first_name]
      .filter(Boolean)
      .join(" ") || currentUser?.username;
  return (
    <header className="topbar">
      <button
        className="shell-icon-button"
        ref={navigationTrigger}
        onClick={onToggleNavigation}
        aria-expanded={expanded}
        aria-controls="main-navigation"
        aria-label={expanded ? "Згорнути навігацію" : "Розгорнути навігацію"}
      >
        <Icon name="menu" />
      </button>
      <NavLink
        className="topbar-brand"
        to="/"
        aria-label="Oscar — робочий стіл"
      >
        <OscarLogo />
      </NavLink>
      <FeedbackButton />
      <div className="topbar-account" ref={menuRef} {...dismissal}>
        <button
          className="topbar-user"
          ref={accountTrigger}
          aria-expanded={Boolean(menu)}
          aria-controls={menu ? menuId : undefined}
          onClick={() => setMenu((current) => (current ? null : "account"))}
        >
          <span className="shell-avatar">
            {(name || "О")
              .split(" ")
              .map((x) => x[0])
              .slice(0, 2)
              .join("")}
          </span>
          <span>
            {name}
            <small>
              {currentUser?.role === "admin" ? "Адміністратор" : "Психолог"}
            </small>
          </span>
          <Icon name="chevron" size={16} className="topbar-user-chevron" />
        </button>
        {menu && (
          <div className="account-popover" id={menuId}>
            <button
              onClick={() => {
                setMenu(null);
                navigate("/profile");
              }}
            >
              <Icon name="user" />
              Мій профіль
            </button>
            {currentUser?.product_feedback?.can_read && (
              <button
                onClick={() => {
                  setMenu(null);
                  navigate("/product-feedback/inbox");
                }}
              >
                Вхідні Oscar
              </button>
            )}
            <button onClick={onLogout}>
              <Icon name="logout" />
              Вийти з кабінету
            </button>
            <button
              onClick={() => {
                accountTrigger.current?.focus({ preventScroll: true });
                setMenu(null);
                setPreferences(true);
              }}
            >
              <Icon name="settings" />
              Вигляд і компоненти
            </button>
          </div>
        )}
      </div>
      {preferences && (
        <UiPreferencesDialog currentUser={currentUser} onClose={() => setPreferences(false)} />
      )}
    </header>
  );
}
function matches(to, location) {
  const [path, query] = to.split("?");
  if (
    to === "/questionnaires?tab=catalog" &&
    location.pathname === "/testing" &&
    new URLSearchParams(location.search).get("tab") === "methodics"
  )
    return true;
  if (path === "/respondents" && location.pathname.startsWith("/respondents/"))
    return true;
  if ((path === "/adaptation" || path === "/selection") && location.pathname.startsWith(path + "/")) return true;
  if (
    path === "/questionnaires" &&
    !query &&
    location.pathname.startsWith("/assessments/")
  )
    return true;
  if (
    location.pathname !== path &&
    !(path === "/questionnaires" && location.pathname.startsWith(path + "/"))
  )
    return false;
  const tab =
    new URLSearchParams(location.search).get("tab") ||
    (path === "/testing" ? "results" : null);
  return query
    ? tab === new URLSearchParams(query).get("tab")
    : path !== "/questionnaires" || tab !== "catalog";
}
export function Sidebar({ role, expanded, mobile = false, onNavigate, onDismiss, canManageStaff,currentUser }) {
  const { enabled } = useClinicalWorkflow();
  const pilot = useProcessWorkspace(currentUser, { retainNavigation: true });
  const location = useLocation();
  const { open, setOpen, ref, id, dismissal } = useNavigationDisclosure({
    remember: true,
    dismissOutside: !expanded && !mobile,
  });
  useEffect(() => {
    if (!onDismiss) return;
    const escape = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) onDismiss();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onDismiss]);
  return (
    <aside className={`sidebar ${expanded ? "is-expanded" : ""}`} ref={ref}>
      <nav id="main-navigation" aria-label="Основна навігація">
        {(pilot ? processLinks : links)
          .filter((x) => !x.adminOnly || role === "admin" || (x.to === "/psychologists" && canManageStaff))
          .map((x) => ({
            ...x,
            children: x.children?.filter(
              (child) => !child.workspaceOnly || enabled,
            ),
          }))
          .map((item) => {
            const active = item.children
              ? item.children.some((x) => matches(x.to, location))
              : matches(item.to, location);
            const isOpen = open === item.label;
            const flyoutId = `${id}-${item.icon}`;
            return (
              <div
                className={`nav-group ${active ? "is-active" : ""}`}
                key={item.label}
                {...(isOpen ? dismissal : {})}
              >
                {item.children ? (
                  <>
                    <button
                      className={`nav-item ${active ? "active" : ""}`}
                      aria-label={item.label}
                      title={item.label}
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? flyoutId : undefined}
                      onClick={() =>
                        setOpen((current) =>
                          current === item.label ? null : item.label,
                        )
                      }
                    >
                      <Icon name={item.icon} />
                      <span className="nav-label">{item.label}</span>
                      <Icon className="nav-chevron" name="chevron" size={15} />
                    </button>
                    {isOpen && (
                      <div className="nav-flyout" id={flyoutId}>
                        <strong>{item.label}</strong>
                        {item.children.map((child) => (
                          <Link
                            key={child.to}
                            to={child.to}
                            className={
                              matches(child.to, location) ? "active" : ""
                            }
                            aria-current={
                              matches(child.to, location) ? "page" : undefined
                            }
                            onClick={() => {
                              if (!expanded) setOpen(null);
                              onNavigate?.();
                            }}
                          >
                            {child.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <NavLink
                    to={item.to}
                    end
                    className={`nav-item ${active ? "active" : ""}`}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    title={item.label}
                    onClick={() => {
                      if (!expanded) setOpen(null);
                      onNavigate?.();
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="nav-label">{item.label}</span>
                  </NavLink>
                )}
              </div>
            );
          })}
      </nav>
      <div className="sidebar-bottom">
        <span className="sidebar-signature">Oscar</span>
      </div>
    </aside>
  );
}
export function StatusBar() {
  return null;
}
