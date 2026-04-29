import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "media",
  theme: {
    extend: {
      colors: {
        trash: {
          DEFAULT: "#ef4444",
          bg: "#fee2e2",
          dark: "#7f1d1d",
        },
        recyclable: {
          DEFAULT: "#3b82f6",
          bg: "#dbeafe",
          dark: "#1e3a8a",
        },
        compost: {
          DEFAULT: "#22c55e",
          bg: "#dcfce7",
          dark: "#14532d",
        },
      },
    },
  },
  plugins: [],
};

export default config;
