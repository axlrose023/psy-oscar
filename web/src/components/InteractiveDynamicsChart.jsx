import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
const date = (value) =>
  new Date(value).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" });
function ValuesTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="ready-chart-tooltip">
      <strong>{date(label)}</strong>
      {payload.map((item) => (
        <p key={item.dataKey}>
          <span style={{ color: item.color }}>●</span> {item.name}:{" "}
          <b>{item.value ?? "Недоступний"}</b>
        </p>
      ))}
    </div>
  );
}
export default function InteractiveDynamicsChart({
  points,
  scaleLabel,
  comparisonLabel,
  unit,
}) {
  const data = points.map((p) => ({
    date: p.attempt.submitted_at,
    value: p.value,
    comparison: p.comparisonValue ?? null,
  }));
  return (
    <div
      className="ready-dynamics-chart"
      role="group"
      aria-label={`Динаміка: ${scaleLabel}${comparisonLabel ? ` і ${comparisonLabel}` : ""}. Пропуски не з’єднано. Точні значення наведено в таблиці.`}
    >
      <ResponsiveContainer
        width="100%"
        height={320}
        minWidth={0}
        initialDimension={{ width: 640, height: 320 }}
      >
        <LineChart
          data={data}
          margin={{ top: 12, right: 24, bottom: 12, left: 0 }}
          accessibilityLayer
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="#e3e4db"
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tickFormatter={(v) =>
              new Date(v).toLocaleDateString("uk-UA", {
                timeZone: "Europe/Kyiv",
              })
            }
            minTickGap={40}
            tick={{ fill: "#656b55", fontSize: 11 }}
          />
          <YAxis
            domain={
              unit === "t"
                ? [0, (maximum) => Math.max(120, maximum)]
                : [
                    (minimum) => Math.min(0, minimum),
                    (maximum) => Math.max(1, maximum),
                  ]
            }
            allowDecimals
            tick={{ fill: "#656b55", fontSize: 11 }}
            width={50}
          />
          <Tooltip content={<ValuesTooltip />} filterNull={false} />
          <Legend />
          <Line
            type="linear"
            dataKey="value"
            name={`${scaleLabel} · ${unit === "t" ? "T-бал" : "сирий бал"}`}
            stroke="#70794e"
            strokeWidth={2}
            dot={{ r: 4, fill: "#70794e" }}
            activeDot={{ r: 6 }}
            connectNulls={false}
            isAnimationActive={false}
          />
          {comparisonLabel && (
            <Line
              type="linear"
              dataKey="comparison"
              name={`${comparisonLabel} · ${unit === "t" ? "T-бал" : "сирий бал"}`}
              stroke="#bb7318"
              strokeWidth={2}
              dot={{ r: 4, fill: "#bb7318" }}
              connectNulls={false}
              isAnimationActive={false}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
