import type { VariantAxis } from '../.atelier/registry/types'

/**
 * Global axes of the example app. Anything that's really "this page is in
 * state X" belongs on a frame's `states`, not here (see docs/conventions.md).
 */
export const variantAxes = {
  auth: {
    label: 'Auth',
    description:
      'User role and authentication status. Gates which routes render and which UI actions appear.',
    values: [
      {
        value: 'guest',
        label: 'Guest',
        description:
          'Not signed in. Most authenticated routes 404 or redirect to login.',
      },
      {
        value: 'student',
        label: 'Student',
        description:
          'Signed-in student. Cannot access teacher/admin tools — those routes 404.',
      },
      {
        value: 'professor',
        label: 'Professor',
        description:
          'Signed-in professor. Can manage student records and view class data.',
      },
      {
        value: 'admin',
        label: 'Admin',
        description: 'Full access to every route and action.',
      },
    ],
    default: 'guest',
  },
} as const satisfies Record<string, VariantAxis>
