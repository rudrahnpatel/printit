const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
    content: [
        "./index.html",
        "./*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            // Fixed colours are the objects on the bench. The rest are set in
            // index.css and change with the mat colour (green or black) and
            // with the surface they sit on (.on-steel, .on-paper).
            colors: {
                handle: '#FF7A1A',
                ink: '#10201C',
                chalk: '#E4F2EB',
                mat: token('mat'),
                panel: token('panel'),
                steel: token('steel'),
                fg: token('fg'),
                mute: token('mute'),
                line: token('line'),
                accent: token('accent'),
                danger: token('danger'),
            },
            fontFamily: {
                sans: ['Barlow', 'system-ui', 'sans-serif'],
                display: ['"Barlow Condensed"', '"Arial Narrow"', 'sans-serif'],
            },
            borderRadius: { cut: '3px' },
            screens: {
                // Sidebar layout: needs height as well as width, so a phone
                // held sideways is not mistaken for a desktop.
                desk: { raw: '(min-width: 768px) and (min-height: 500px)' },
                'max-desk': { raw: '(max-width: 767.98px), (max-height: 499.98px)' },
                // Phone held sideways.
                land: { raw: '(orientation: landscape) and (max-height: 499.98px)' },
                // Smallest phones still in use.
                tiny: { raw: '(max-width: 359.98px)' },
                // Finger-first devices get bigger targets.
                touch: { raw: '(pointer: coarse)' },
            },
        },
    },
    plugins: [],
}
