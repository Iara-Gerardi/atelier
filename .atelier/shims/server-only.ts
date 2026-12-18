/**
 * Atelier shim for the `server-only` package: importing a server-only module
 * from a frame throws a typed error (classified as `server-only`) instead of
 * the package's generic build error.
 */
import { AtelierServerOnlyError } from '../runtime/errors'

throw new AtelierServerOnlyError('A module that imports "server-only"', 'Mock it under atelier/mocks/ at the same path as the real import.')
