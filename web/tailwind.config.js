/** @type {import("tailwindcss").Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        rail: {
          50: "#f0f9f6",
          100: "#d9f0e7",
          500: "#0d7a5f",
          600: "#0a6350",
          700: "#084c3f",
        },
      },
    },
  },
  plugins: [],
};
