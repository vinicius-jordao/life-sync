import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";
import defaultTheme from "tailwindcss/defaultTheme";

export default {
  darkMode: ["class"],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        display: [...defaultTheme.fontFamily.sans],
        body: [...defaultTheme.fontFamily.sans],
      },
      colors: {
        border: "var(--dark-15)",
        input: "var(--dark-20)",
        ring: "var(--primary-35)",
        background: "var(--white-100)",
        foreground: "var(--dark-95)",
        primary: {
          DEFAULT: "var(--primary-100)",
          foreground: "var(--white-100)",
          glow: "var(--purple-80)",
        },
        secondary: {
          DEFAULT: "var(--blue-10)",
          foreground: "var(--dark-90)",
        },
        destructive: {
          DEFAULT: "var(--red-100)",
          foreground: "var(--white-100)",
        },
        muted: {
          DEFAULT: "var(--dark-10)",
          foreground: "var(--dark-60)",
        },
        accent: {
          DEFAULT: "var(--purple-15)",
          foreground: "var(--dark-95)",
        },
        popover: {
          DEFAULT: "var(--white-100)",
          foreground: "var(--dark-95)",
        },
        card: {
          DEFAULT: "var(--white-100)",
          foreground: "var(--dark-95)",
        },
        sidebar: {
          DEFAULT: "var(--white-100)",
          foreground: "var(--dark-80)",
          primary: "var(--primary-100)",
          "primary-foreground": "var(--white-100)",
          accent: "var(--blue-15)",
          "accent-foreground": "var(--dark-90)",
          border: "var(--dark-20)",
          ring: "var(--primary-40)",
        },
        success: {
          DEFAULT: "var(--green-100)",
          foreground: "var(--white-100)",
        },
        warning: {
          DEFAULT: "var(--orange-100)",
          foreground: "var(--dark-95)",
        },
        info: {
          DEFAULT: "var(--blue-100)",
          foreground: "var(--white-100)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          from: { opacity: "0", transform: "scale(0.95)" },
          to: { opacity: "1", transform: "scale(1)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.3s ease-out",
        "scale-in": "scale-in 0.2s ease-out",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
