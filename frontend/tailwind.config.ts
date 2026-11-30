/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: '#12284C',
          light: '#1B3B6F',
          dark: '#0A172C',
          deep: '#050D19',
        },
        teal: {
          DEFAULT: '#00A3AD',
          light: '#00C4D0',
          dark: '#007A82',
        },
      },
      fontFamily: {
        sans: [
          'InterVariable',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
        mono: [
          'InterVariable',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'monospace',
        ],
      },
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.25rem' }], // 13px
        sm: ['0.9375rem', { lineHeight: '1.375rem' }], // 15px
        base: ['1.0625rem', { lineHeight: '1.55rem' }], // 17px
        lg: ['1.25rem', { lineHeight: '1.75rem' }], // 20px
        xl: ['1.4375rem', { lineHeight: '2rem' }], // 23px
        '2xl': ['1.75rem', { lineHeight: '2.25rem' }], // 28px
        '3xl': ['2.125rem', { lineHeight: '2.5rem' }], // 34px
        'page-title': ['1.75rem', { lineHeight: '2.25rem', fontWeight: '700' }], // 28px
        'section-title': ['1.15rem', { lineHeight: '1.65rem', fontWeight: '700' }], // ~18.4px
        'card-label': ['0.8125rem', { lineHeight: '1.15rem', fontWeight: '600' }], // 13px
        'big-number': ['1.75rem', { lineHeight: '2.2rem', fontWeight: '800' }], // 28px
        body: ['0.9375rem', { lineHeight: '1.4rem', fontWeight: '400' }], // 15px
        caption: ['0.8125rem', { lineHeight: '1.15rem', fontWeight: '500' }], // 13px
      },
      spacing: {
        1: '4px',
        2: '8px',
        3: '12px',
        4: '16px',
        6: '24px',
        8: '32px',
      },
      borderRadius: {
        xs: '4px',
        sm: '6px',   // badges and delta chips (6px)
        DEFAULT: '8px',
        md: '8px',   // buttons, inputs, selects (8px)
        lg: '12px',  // cards, tables, panels (rounded-xl / 12px)
        xl: '12px',  // rounded-xl (12px)
        '2xl': '16px', // modals and drawers (16px)
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,0.05), 0 1px 3px rgba(16,24,40,0.08)',
        elevation: '0 4px 16px rgba(16,24,40,0.12)',
      },
      transitionDuration: {
        fast: '140ms',
      },
    },
  },
  plugins: [],
}
