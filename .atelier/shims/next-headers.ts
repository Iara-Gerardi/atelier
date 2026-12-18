/**
 * Atelier shim for `next/headers`. These APIs only exist on the server; they
 * throw a typed error the frame runtime classifies as `server-only`. Mock the
 * server action or data source the component depends on, or frame a client
 * child that receives the resolved value as props.
 */
import { AtelierServerOnlyError } from '../runtime/errors'

const GUIDANCE = 'Mock the data source this component depends on, or frame a client child that receives the value as props.'

export function cookies(): never {
  throw new AtelierServerOnlyError('next/headers cookies()', GUIDANCE)
}

export function headers(): never {
  throw new AtelierServerOnlyError('next/headers headers()', GUIDANCE)
}

export function draftMode(): never {
  throw new AtelierServerOnlyError('next/headers draftMode()', GUIDANCE)
}
