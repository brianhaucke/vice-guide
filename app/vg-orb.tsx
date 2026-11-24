import { useId, type CSSProperties } from "react";

const CENTER = 100;
const RADIUS = 64;
// Latitude angles in degrees; each draws as a flattened ellipse.
const LATITUDES = [-60, -30, 0, 30, 60];
// Six great circles cover a full turn (each repeats every 180°).
const MERIDIANS = [0, 30, 60, 90, 120, 150];
// One full rotation of the globe, in seconds. Kept in sync with globals.css.
const SPIN_SECONDS = 14;

function rad(degrees: number) {
  return (degrees * Math.PI) / 180;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

// The animated "VG" loading orb: a wireframe globe that slowly turns behind the
// Vice Guide monogram. Purely decorative; pair it with a status message for
// screen readers. Movement lives in globals.css and stops under reduced motion.
export default function VgOrb({ className = "" }: { className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ref = (name: string) => `vg-orb-${id}-${name}`;
  const url = (name: string) => `url(#${ref(name)})`;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 200 200"
      className={`vg-orb overflow-visible ${className}`}
    >
      <defs>
        <radialGradient id={ref("glow")}>
          <stop offset="45%" stopColor="var(--cyan)" stopOpacity="0.32" />
          <stop offset="70%" stopColor="var(--pink)" stopOpacity="0.14" />
          <stop offset="100%" stopColor="var(--pink)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={ref("body")} cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#262b3d" stopOpacity="0.95" />
          <stop offset="65%" stopColor="var(--background)" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#0b0c12" stopOpacity="0.96" />
        </radialGradient>
        <linearGradient id={ref("rim")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--cyan)" />
          <stop offset="100%" stopColor="var(--pink)" />
        </linearGradient>
        <linearGradient id={ref("mono")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#ffd9e6" />
        </linearGradient>
        <clipPath id={ref("front")} clipPathUnits="userSpaceOnUse">
          <rect x="0" y={CENTER} width="200" height="100" />
        </clipPath>
        <filter id={ref("neon")} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="-1.2" dy="0" stdDeviation="2.4" floodColor="#ff5d8f" floodOpacity="0.9" />
          <feDropShadow dx="1.2" dy="0" stdDeviation="2.4" floodColor="#43d9e8" floodOpacity="0.75" />
        </filter>
      </defs>

      {/* Soft halo that breathes. */}
      <circle className="vg-orb-glow" cx={CENTER} cy={CENTER} r={RADIUS + 34} fill={url("glow")} />

      {/* Orbit ring, back half: drawn first so the globe body dims it. */}
      <g transform={`rotate(-12 ${CENTER} ${CENTER})`}>
        <ellipse
          cx={CENTER}
          cy={CENTER}
          rx={RADIUS + 22}
          ry={20}
          fill="none"
          stroke="var(--pink)"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        <ellipse
          className="vg-orb-comet"
          cx={CENTER}
          cy={CENTER}
          rx={RADIUS + 22}
          ry={20}
          fill="none"
          stroke="var(--pink)"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="12 88"
        />
      </g>

      {/* Globe body and rim. */}
      <circle cx={CENTER} cy={CENTER} r={RADIUS} fill={url("body")} />

      {/* Wireframe, tilted on its axis. */}
      <g
        transform={`rotate(-16 ${CENTER} ${CENTER})`}
        fill="none"
        stroke="var(--cyan)"
        strokeWidth="0.9"
      >
        {LATITUDES.map((lat) => {
          const rx = RADIUS * Math.cos(rad(lat));
          return (
            <ellipse
              key={lat}
              cx={CENTER}
              cy={round(CENTER - RADIUS * Math.sin(rad(lat)))}
              rx={round(rx)}
              ry={round(rx * 0.28)}
              strokeOpacity={lat === 0 ? 0.75 : 0.4}
            />
          );
        })}
        {MERIDIANS.map((angle) => (
          <ellipse
            key={angle}
            className="vg-orb-meridian"
            cx={CENTER}
            cy={CENTER}
            rx={RADIUS}
            ry={RADIUS}
            strokeOpacity="0.55"
            // Keeps lines a constant weight as they turn edge-on.
            vectorEffect="non-scaling-stroke"
            style={
              {
                "--vg-orb-scale": round(Math.cos(rad(angle))),
                // Negative delays start each line partway through its turn.
                animationDelay: `${round((-angle / 360) * SPIN_SECONDS)}s`,
              } as CSSProperties
            }
          />
        ))}
      </g>

      <circle
        cx={CENTER}
        cy={CENTER}
        r={RADIUS}
        fill="none"
        stroke={url("rim")}
        strokeWidth="1.6"
        strokeOpacity="0.9"
      />
      {/* A highlight that flares along the rim now and then. */}
      <path
        className="vg-orb-flare"
        d={`M ${CENTER - RADIUS * 0.82} ${CENTER - RADIUS * 0.57} A ${RADIUS} ${RADIUS} 0 0 1 ${CENTER + RADIUS * 0.1} ${CENTER - RADIUS * 0.99}`}
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Orbit ring, front half: passes in front of the globe. */}
      <g transform={`rotate(-12 ${CENTER} ${CENTER})`} clipPath={url("front")}>
        <ellipse
          cx={CENTER}
          cy={CENTER}
          rx={RADIUS + 22}
          ry={20}
          fill="none"
          stroke="var(--pink)"
          strokeOpacity="0.6"
          strokeWidth="1.1"
        />
        <ellipse
          className="vg-orb-comet"
          cx={CENTER}
          cy={CENTER}
          rx={RADIUS + 22}
          ry={20}
          fill="none"
          stroke="var(--sunset)"
          strokeWidth="2.2"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="12 88"
        />
      </g>

      {/* Monogram. */}
      <text
        className="vg-orb-mono"
        x={CENTER}
        y={CENTER}
        textAnchor="middle"
        dominantBaseline="central"
        fill={url("mono")}
        filter={url("neon")}
        fontFamily="var(--font-anton), Impact, sans-serif"
        fontSize="58"
        letterSpacing="2"
      >
        VG
      </text>
    </svg>
  );
}
