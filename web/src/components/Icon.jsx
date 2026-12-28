const paths = {
  print: "M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6zM17 12h1",
  file: "M14 2H4v20h16V8l-6-6Zm0 0v6h6M8 13h8M8 17h6",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z",
  edit: "m4 20 4-1L20 7l-3-3L5 16l-1 4Zm10-13 3 3",
  archive: "M3 3h18v5H3zM5 8v13h14V8M9 12h6",
  home: "M3 10 12 3l9 7M5 9v12h5v-7h4v7h5V9",
  people:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87",
  survey:
    "M9 5h10a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2h1M9 3h6v4H9zM7 12h10M7 16h7",
  chart: "M3 3v18h18M7 16v-5M12 16V7M17 16v-8",
  book: "M12 5c-3-2-7-2-10-1v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1Zm0 0v15",
  calendar:
    "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2M7 14h2M12 14h2M7 18h2",
  task: "m3 6 2 2 4-4M12 6h9M3 13l2 2 4-4M12 13h9M3 20l2 2 4-4M12 20h9",
  user: "M20 21v-2a7 7 0 0 0-14 0v2",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2",
  menu: "M3 6h18M3 12h18M3 18h18",
  chevron: "m9 5 7 7-7 7",
  arrow: "M19 12H5m6-6-6 6 6 6",
  plus: "M12 5v14M5 12h14",
  close: "m6 6 12 12M6 18 18 6",
  search: "M21 21l-5-5",
  logout: "M9 3H4v18h5M10 12h12m-5-5 5 5-5 5",
  eye: "M2 12c4-9 16-9 20 0-4 9-16 9-20 0Z",
  "eye-off": "M2 12c4-9 16-9 20 0-4 9-16 9-20 0Z",
  lock: "M6 10h12v11H6zM8 10V7a4 4 0 0 1 8 0v3",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  upload: "M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5",
  play: "m8 4 13 8-13 8V4Z",
  help: "M9 8a3 3 0 1 1 5 2c-1 1-2 1-2 4M12 18v.01",
  check: "m5 12 4 4L19 6",
  message: "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5h10m-10 4h6",
  cloud:
    "M7 18H6a4 4 0 0 1-.6-8A7 7 0 0 1 19 8a5 5 0 0 1 0 10h-2m-8-4 3-3 3 3m-3-3v10",
};
export default function Icon({ name, size = 20, ...props }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {["people", "user"].includes(name) && (
        <circle cx={name === "people" ? 9 : 13} cy="7" r="4" />
      )}
      {["eye", "eye-off"].includes(name) && <circle cx="12" cy="12" r="3" />}
      {name === "eye-off" && <path d="M3 3 21 21" />}
      {name === "search" && <circle cx="10.5" cy="10.5" r="7.5" />}
      {name === "help" && <circle cx="12" cy="12" r="10" />}
      <path d={paths[name] || paths.survey} />
    </svg>
  );
}
export function OscarLogo({ large = false }) {
  return (
    <span className={`oscar-logo ${large ? "oscar-logo-large" : ""}`}>
      <svg viewBox="0 0 40 48" aria-hidden="true">
        <path
          d="M20 2 36 10v12c0 11-7 18-16 23C11 40 4 33 4 22V10L20 2Z"
          fill="currentColor"
        />
        <circle
          cx="20"
          cy="22"
          r="8"
          fill="none"
          stroke="var(--logo-cutout, #fff)"
          strokeWidth="5"
        />
      </svg>
      <span>
        oscar<small>робоче місце психолога</small>
      </span>
    </span>
  );
}
