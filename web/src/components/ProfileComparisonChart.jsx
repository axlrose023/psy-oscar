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
export default function ProfileComparisonChart({
  rows,
  firstLabel,
  secondLabel,
}) {
  return (
    <div
      className="comparison-chart"
      role="img"
      aria-label="Порівняння двох профілів. Точні значення наведено в таблиці нижче."
    >
      <ResponsiveContainer width="100%" height={300}>
        <LineChart
          data={rows}
          margin={{ top: 16, right: 24, bottom: 4, left: 0 }}
        >
          <CartesianGrid stroke="#e7e8de" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 12 }} domain={["auto", "auto"]} />
          <Tooltip formatter={(value) => value ?? "Недоступний"} />
          <Legend />
          <Line
            name={firstLabel}
            type="linear"
            dataKey="before"
            stroke="#727956"
            strokeWidth={2}
            connectNulls={false}
            dot={{ r: 4 }}
            isAnimationActive={false}
          />
          <Line
            name={secondLabel}
            type="linear"
            dataKey="after"
            stroke="#df9129"
            strokeWidth={2}
            connectNulls={false}
            strokeDasharray="5 3"
            dot={{ r: 4 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
