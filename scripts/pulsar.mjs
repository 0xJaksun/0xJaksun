// Draws a year of commits as a pulsar plot: one line per week, oldest at the
// back, each line showing that week hour by hour (Sydney time).
//
// Reads commit timestamps (unix seconds, one per line) on stdin.
//
//   node scripts/pulsar.mjs < commits.txt                 writes pulsar-dark.svg and pulsar-light.svg
//   OUT=name EFFECTS=depth,pulse node scripts/pulsar.mjs   writes name-dark.svg and name-light.svg
//
// Effects: depth (perspective), pulse (a signal runs down the lines),
// glow (soft halo), now (newest week in green), still (no draw-in animation).

import { readFileSync, writeFileSync } from "node:fs";

const effects = new Set((process.env.EFFECTS ?? "").split(",").filter(Boolean));
const out = process.env.OUT ?? "pulsar";

const themes = {
  dark: { background: "#0d1117", line: "#f0f6fc", now: "#3fb950" },
  light: { background: "#ffffff", line: "#1f2328", now: "#1a7f37" },
};

const WEEKS = 53;
const HOUR = 3600;
const SYDNEY = 11 * HOUR; // close enough across daylight saving for a picture

const stamps = readFileSync(0, "utf8").split("\n").filter(Boolean).map(Number);
const end = Math.max(...stamps);
const start = end - WEEKS * 7 * 24 * HOUR;

// weeks[w][h] = commits in hour h (0..167) of week w.
const weeks = Array.from({ length: WEEKS }, () => new Array(168).fill(0));

for (const stamp of stamps) {
  if (stamp <= start) continue;
  const week = Math.min(WEEKS - 1, Math.floor((stamp - start) / (7 * 24 * HOUR)));
  const local = new Date((stamp + SYDNEY) * 1000);
  const hour = ((local.getUTCDay() + 6) % 7) * 24 + local.getUTCHours(); // Monday first
  weeks[week][hour] += 1;
}

/** Spreads each step into its neighbours, so single commits become small pulses. */
function smooth(values) {
  const kernel = [0.06, 0.24, 0.4, 0.24, 0.06];
  return values.map((_value, index) =>
    kernel.reduce((sum, weight, offset) => sum + weight * (values[index + offset - 2] ?? 0), 0)
  );
}

/** Fades the first and last hours of a week, so a late Sunday commit doesn't end in a cliff. */
function taper(values) {
  const edge = 5;
  return values.map((value, index) => {
    const distance = Math.min(index, values.length - 1 - index);
    return distance >= edge ? value : value * (0.5 - 0.5 * Math.cos((Math.PI * distance) / edge));
  });
}

/** Halves the resolution: two-hour steps are plenty at this size. */
function pairs(values) {
  return Array.from({ length: values.length / 2 }, (_unused, index) => values[index * 2] + values[index * 2 + 1]);
}

// The picture starts at the first week with any commits in it.
const firstBusy = weeks.findIndex((week) => week.some((count) => count > 0));
const lines = weeks.slice(Math.max(firstBusy - 1, 0)).map((week) => taper(smooth(pairs(week))));
const peak = Math.max(...lines.flat(), 1);
const count = lines.length;

const width = 1200;
const centre = width / 2;

/**
 * Where a line sits. Flat: evenly spaced rows of one size. With depth: rows
 * are projected onto a ground plane, so old weeks are small and near the
 * horizon and the newest week is wide and close.
 */
function place(index) {
  if (!effects.has("depth")) {
    return { baseline: 170 + index * 11, half: 260, tallest: 96, tail: 40, weight: 1.35 };
  }

  const near = index / (count - 1);
  const scale = 1 / (2.7 - 1.7 * near ** 0.82);

  return { baseline: 470 * scale - 10, half: 430 * scale, tallest: 150 * scale, tail: 70 * scale, weight: Math.max(0.55, 1.7 * scale) };
}

const height = Math.round(place(count - 1).baseline + (effects.has("depth") ? 70 : 90));

function curve(points, floor) {
  let path = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;

  for (let i = 0; i < points.length - 1; i++) {
    const before = points[i - 1] ?? points[i];
    const from = points[i];
    const to = points[i + 1];
    const after = points[i + 2] ?? to;
    const tension = 0.16;

    const c1 = [from[0] + (to[0] - before[0]) * tension, Math.min(from[1] + (to[1] - before[1]) * tension, floor)];
    const c2 = [to[0] - (after[0] - from[0]) * tension, Math.min(to[1] - (after[1] - from[1]) * tension, floor)];

    path += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${to[0].toFixed(1)} ${to[1].toFixed(1)}`;
  }

  return path;
}

function render(theme) {
  const slot = 0.32; // seconds between one line's pulse and the next
  const run = 2.2; // seconds a pulse takes to cross a line
  const loop = count * slot + run + 1.5;

  const paths = lines.map((values, index) => {
    const { baseline, half, tallest, tail, weight } = place(index);
    const step = (half * 2) / (values.length - 1);

    const points = [
      [centre - half - tail, baseline],
      ...values.map((value, hour) => [centre - half + hour * step, baseline - (value / peak) ** 0.62 * tallest]),
      [centre + half + tail, baseline],
    ];

    const d = curve(points, baseline);
    const newest = effects.has("now") && index === count - 1;
    const stroke = newest ? `;stroke:${theme.now};stroke-opacity:1` : "";

    // The fill hides the lines behind this one. Filling an open path closes it
    // along the baseline, which is exactly the area that needs hiding.
    const line = `  <path class="line" style="--i:${index}${stroke}" stroke-width="${(newest ? weight * 1.4 : weight).toFixed(2)}" d="${d}" pathLength="1" />`;

    if (!effects.has("pulse")) return line;

    return `${line}\n  <path class="pulse" style="--i:${index}" stroke-width="${(weight * 1.9).toFixed(2)}" d="${d}" pathLength="1" />`;
  });

  const dim = effects.has("pulse") ? 0.5 : 1;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="A year of commits drawn as stacked lines, one per week, in the style of a pulsar plot.">
  <style>
    .line {
      fill: ${theme.background};
      stroke: ${theme.line};
      stroke-opacity: ${dim};
      stroke-linejoin: round;
      stroke-linecap: round;
${effects.has("still") ? "" : `      stroke-dasharray: 1;
      stroke-dashoffset: 1;
      animation: draw 1.8s cubic-bezier(0.22, 1, 0.36, 1) calc(var(--i) * 45ms) forwards;
`}    }
    .pulse {
      fill: none;
      stroke: ${theme.line};
      stroke-linecap: round;
      stroke-dasharray: 0.07 0.93;
      stroke-dashoffset: 0.07;
      opacity: 0;
      animation: pulse ${loop.toFixed(2)}s linear calc(3.4s + var(--i) * ${slot}s) infinite;
    }
    @keyframes draw { to { stroke-dashoffset: 0; } }
    @keyframes pulse {
      0% { stroke-dashoffset: 0.07; opacity: 0; }
      1% { opacity: 1; }
      ${((run / loop) * 100 - 1).toFixed(2)}% { opacity: 1; }
      ${((run / loop) * 100).toFixed(2)}% { stroke-dashoffset: -0.93; opacity: 0; }
      100% { stroke-dashoffset: -0.93; opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .line { animation: none; stroke-dashoffset: 0; stroke-opacity: 1; }
      .pulse { display: none; }
    }
  </style>
${effects.has("glow") ? `  <defs>
    <filter id="glow" x="-10%" y="-20%" width="120%" height="140%">
      <feGaussianBlur stdDeviation="3.2" result="soft" />
      <feColorMatrix in="soft" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.55 0" result="halo" />
      <feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
  </defs>
` : ""}  <rect width="${width}" height="${height}" fill="${theme.background}" />
  <g${effects.has("glow") ? ' filter="url(#glow)"' : ""}>
${paths.join("\n")}
  </g>
</svg>
`;
}

for (const [name, theme] of Object.entries(themes)) {
  writeFileSync(`${out}-${name}.svg`, render(theme));
}

console.log(`${out}: ${count} lines, effects: ${[...effects].join(", ") || "none"}`);
