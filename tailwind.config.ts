import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "rgb(var(--color-ink) / <alpha-value>)",
        paper: "rgb(var(--color-paper) / <alpha-value>)",
        line: "rgb(var(--color-line) / <alpha-value>)",
        mall: "rgb(var(--color-mall) / <alpha-value>)",
        brand: "rgb(var(--color-brand) / <alpha-value>)",
        surface: "rgb(var(--surface-strong) / <alpha-value>)",
        "approve-fill": "rgb(var(--color-approve-fill) / <alpha-value>)",
        "warn-fill": "rgb(var(--color-warn-fill) / <alpha-value>)",
        danger: "rgb(var(--color-danger) / <alpha-value>)",
        shift: "rgb(var(--color-shift) / <alpha-value>)",
        approve: "rgb(var(--color-approve) / <alpha-value>)",
        warn: "rgb(var(--color-warn) / <alpha-value>)"
      },
      boxShadow: {
        panel: "var(--shadow-panel)"
      }
    }
  },
  plugins: []
};

export default config;
