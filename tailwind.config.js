/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
    content: [
        "./index.html",
        "./*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            screens: {
                // Sidebar layout: needs height as well as width, so a phone
                // held sideways is not mistaken for a desktop.
                desk: { raw: '(min-width: 768px) and (min-height: 500px)' },
                'max-desk': { raw: '(max-width: 767.98px), (max-height: 499.98px)' },
                // Phone held sideways.
                land: { raw: '(orientation: landscape) and (max-height: 499.98px)' },
                // Finger-first devices get bigger targets.
                touch: { raw: '(pointer: coarse)' },
            },
        },
    },
    plugins: [],
}
