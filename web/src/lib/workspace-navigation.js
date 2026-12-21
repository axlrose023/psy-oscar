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

export function workspaceNavigation({ processes, workspace, staff }) {
  return (processes ? processLinks : links)
    .filter((item) => !item.adminOnly || staff)
    .map((item) => ({
      ...item,
      children: item.children?.filter((child) => !child.workspaceOnly || workspace),
    }));
}
