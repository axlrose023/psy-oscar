import { Drawer } from "@mantine/core";
import { useUiFeatures } from "../lib/ui-features.js";

export default function AdaptiveDrawer({
  title,
  onClose,
  busy = false,
  children,
}) {
  const { features } = useUiFeatures();
  if (!features.components)
    return (
      <>
        <div className="scrim" />
        <aside className="drawer">
          <div className="drawer-head">
            <span className="drawer-title">{title}</span>
            <button
              type="button"
              className="drawer-close"
              disabled={busy}
              aria-label="Закрити"
              onClick={onClose}
            >
              ×
            </button>
          </div>
          {children}
        </aside>
      </>
    );
  return (
    <Drawer
      opened
      onClose={onClose}
      position="right"
      title={title}
      size={540}
      zIndex={500}
      closeOnClickOutside={false}
      closeOnEscape={!busy}
      withCloseButton={!busy}
      closeButtonProps={{ "aria-label": "Закрити" }}
      classNames={{
        content: "oscar-ready-drawer",
        body: "oscar-ready-drawer-body",
        title: "oscar-ready-drawer-title",
      }}
    >
      {children}
    </Drawer>
  );
}
