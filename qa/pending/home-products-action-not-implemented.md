---
id: home-products-action-not-implemented
created: 2026-12-01
fixed_in: actions/product.ts
trigger: getProducts server action threw GetProductsError('Not implemented') on HomePage mount
severity: high
status: pending_verification
---

## What broke
Visiting `/` in the Next.js app (`npm run dev`) caused `POST /` to return HTTP 500 with `Error [GetProductsError]: Not implemented` from `actions/product.ts`, leaving `HomePage` in an error state instead of displaying products.

## How to reproduce (before fix)
1. Start the Next.js dev server with `npm run dev`.
2. Open `/` in the browser.
3. Observe: `HomePage` invokes `getProducts()`, the server logs `Error [GetProductsError]: Not implemented`, `POST /` responds with `500`, and the page renders the error alert.

## What the agent should check
- [ ] Loading `/` in `npm run dev` resolves `POST /` with HTTP 200 and renders the paginated product list (6 items on page 1, 3 items on page 2).
- [ ] `actions/product.ts` keeps `'use server'` compliance by only exporting async functions (`getProducts`).
- [ ] Atelier preview frames (`HomePage`, `ExampleProductList`) still intercept `@/actions/product` cleanly for `loading`, `error`, and `success` states.

## Fix summary
Implemented `getProducts()` in `actions/product.ts` to return the catalog's default `Product[]` dataset instead of throwing `GetProductsError('Not implemented')`, while keeping the constant private so the `'use server'` module only exports async functions.
