import { GuidanceFallback } from "../help/Guidance.jsx";
import {useProcessWorkspace} from "../lib/use-process-workspace.js";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import Icon, { OscarLogo } from "./Icon.jsx";
import { GuideTrigger } from "../help/Guide.jsx";
import { useGuide } from "../help/guide-context.js";
import { FeedbackButton } from "./ProductFeedback.jsx";
import UiPreferencesDialog from "./UiPreferencesDialog.jsx";
import { workspaceNavigation } from "../lib/workspace-navigation.js";
import { accountKey, useClinicalWorkflow } from "../lib/clinical-workflow.jsx";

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
    <header id="oscar-topbar" className="topbar">
      <button
        className="shell-icon-button"
        data-guide="navigation.toggle"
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
      <GuideTrigger topbar />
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
export function Sidebar(props) {
  const guide = useGuide();
  return guide ? <SidebarNavigation {...props} pilot={guide.processes} /> : <StandaloneSidebar {...props} />;
}

function StandaloneSidebar(props) {
  const pilot = useProcessWorkspace(props.currentUser, { retainNavigation: true });
  return <SidebarNavigation {...props} pilot={pilot} />;
}

function SidebarNavigation({ pilot, role, expanded, mobile = false, onNavigate, onDismiss, canManageStaff }) {
  const { enabled } = useClinicalWorkflow();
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
        {mobile && expanded && <GuidanceFallback inMenu openGroup={open} navigationOpen
          mode={pilot ? "processes" : enabled ? "workspace" : "basic"} />}
        {workspaceNavigation({
          processes: pilot, workspace: enabled, staff: role === "admin" || canManageStaff,
        }).map((item) => {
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
                      data-guide={item.label}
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
                            data-guide={child.to}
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
                    data-guide={item.to}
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
    </aside>
  );
}
export function StatusBar() {
  return null;
}
