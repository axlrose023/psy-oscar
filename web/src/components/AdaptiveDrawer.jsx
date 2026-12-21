import { useId } from "react";
import { Drawer } from "@mantine/core";
import { useUiFeatures } from "../lib/ui-features.js";
import { GuidePanel, GuideTrigger } from "../help/Guide.jsx";
import { GuidanceDrawer } from "../help/guidance-context.js";
import { useGuide } from "../help/guide-context.js";

export default function AdaptiveDrawer({
  title,
  onClose,
  busy = false,
  guideTopic,
  guideCapabilities,
  children,
}) {
  const { features } = useUiFeatures();
  const guide = useGuide();
  const guideId = useId();
  const showingGuide = guide?.request?.inline === guideId;
  if (!features.components)
    return (
      <>
        <div className="scrim" />
        <aside className="drawer">
          <div className="drawer-head">
            <span className="drawer-title">{title}</span>
            {guideTopic && <GuideTrigger topic={guideTopic} capabilities={guideCapabilities} />}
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
      title={guide && guideTopic ? (
        <span className="guide-drawer-title">
          {title}
          <span hidden={showingGuide}>
            <GuideTrigger topic={guideTopic} capabilities={guideCapabilities} inline={guideId} />
          </span>
        </span>
      ) : title}
      size={540}
      zIndex={500}
      closeOnClickOutside={false}
      closeOnEscape={!busy && !showingGuide}
      withCloseButton={!busy && !showingGuide}
      closeButtonProps={{ "aria-label": "Закрити" }}
      classNames={{
        content: "oscar-ready-drawer",
        body: "oscar-ready-drawer-body",
        title: "oscar-ready-drawer-title",
      }}
    >
      {guide && guideTopic ? (
        <>
          <div className="guide-drawer-form" hidden={showingGuide}><GuidanceDrawer.Provider value={{ id: guideId, hidden: showingGuide }}>{children}</GuidanceDrawer.Provider></div>
          {showingGuide && <GuidePanel inline />}
        </>
      ) : children}
    </Drawer>
  );
}
