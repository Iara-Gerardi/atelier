export const variantAxes = {
  locale: {
    label: 'Locale',
    description: 'Interface language.',
    values: [
      { value: 'en', label: 'English', description: 'English' },
      { value: 'es', label: 'Español', description: 'Spanish' },
    ],
    default: 'en',
  },
  theme: {
    label: 'Theme',
    description: 'Color scheme.',
    values: [
      { value: 'light', label: 'Light', description: 'Light' },
      { value: 'dark', label: 'Dark', description: 'Dark' },
    ],
    default: 'light',
  },
} as const
