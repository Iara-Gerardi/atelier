'use server'

import type { GetProductsResult, Product } from './product.types'

const PRODUCTS: Product[] = [
  { id: '1', name: 'Wireless Headphones', price: 79.99 },
  { id: '2', name: 'Mechanical Keyboard', price: 129.00 },
  { id: '3', name: 'USB-C Hub', price: 49.95 },
  { id: '4', name: 'Webcam 1080p', price: 89.99 },
  { id: '5', name: 'Monitor Stand', price: 34.50 },
  { id: '6', name: 'Desk Mat XL', price: 24.99 },
  { id: '7', name: 'LED Desk Lamp', price: 44.00 },
  { id: '8', name: 'Cable Organizer', price: 12.99 },
  { id: '9', name: 'Laptop Stand', price: 59.95 },
]

export async function getProducts(): Promise<GetProductsResult> {
  return PRODUCTS
}
