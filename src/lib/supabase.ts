import { createClient } from '@supabase/supabase-js'

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row
  Insert: Insert
  Update: Update
  Relationships: []
}

type ProductRow = {
  id: string
  store_id: string
  sku: string
  barcode: string | null
  name: string
  category: string
  detail: string
  price_usd: number
  cost_usd: number
  stock: number
  min_stock: number
  icon: string
  color: string
  active: boolean
  created_at: string
  updated_at: string
}

type Database = {
  public: {
    Tables: {
      stores: Table<
        { id: string; name: string; slug: string; created_at: string },
        { id?: string; name: string; slug: string; created_at?: string }
      >
      store_memberships: Table<
        { store_id: string; user_id: string; role: string; created_at: string },
        { store_id: string; user_id: string; role: string; created_at?: string }
      >
      products: Table<
        ProductRow,
        Omit<ProductRow, 'id' | 'created_at' | 'updated_at' | 'barcode' | 'active'> & {
          id?: string
          barcode?: string | null
          active?: boolean
          created_at?: string
          updated_at?: string
        }
      >
      sales: Table<
        {
          id: string
          sale_number: number
          store_id: string
          created_by: string
          idempotency_key: string
          exchange_rate: number
          total_usd: number
          total_bs: number
          change_usd: number
          customer_phone: string | null
          created_at: string
        },
        never
      >
      sale_items: Table<Record<string, Json>, never>
      sale_payments: Table<Record<string, Json>, never>
      inventory_movements: Table<Record<string, Json>, never>
    }
    Views: Record<string, never>
    Functions: {
      create_store: { Args: { p_name: string }; Returns: string }
      process_sale: {
        Args: {
          p_store_id: string
          p_idempotency_key: string
          p_exchange_rate: number
          p_items: Json
          p_payments: Json
          p_customer_phone?: string | null
        }
        Returns: Json
      }
      adjust_inventory: {
        Args: {
          p_store_id: string
          p_product_id: string
          p_quantity_delta: number
          p_reason: string
          p_movement_type?: string
        }
        Returns: number
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigurationError = Boolean(supabaseUrl) !== Boolean(supabaseAnonKey)
  ? 'Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY juntos. No se iniciará en modo demostración.'
  : ''

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null

export type StoreSummary = { id: string; name: string; role: 'owner' | 'manager' | 'cashier' }
export type ProductCategory = 'Tornillería' | 'Pinturas' | 'Herramientas' | 'Electricidad' | 'Plomería'
export type CatalogProduct = {
  id: string
  sku: string
  barcode?: string | null
  name: string
  category: ProductCategory
  detail: string
  price: number
  cost: number
  stock: number
  minStock: number
  icon: string
  color: string
}
export type NewProduct = Omit<CatalogProduct, 'id'>
export type PaymentInput = { method: 'cash' | 'mobile_transfer' | 'card'; currency: 'USD' | 'BS'; amount: number }
export type SaleInput = { product_id: string; quantity: number }
export type RegisteredSale = {
  id: string
  saleNumber: number
  totalUsd: number
  totalBs: number
  changeUsd: number
  exchangeRate: number
  payments: { usd: number; cashBs: number; mobile: number; card: number }
  items: { name: string; quantity: number; price: number }[]
}

function isProductCategory(value: string): value is ProductCategory {
  return ['Tornillería', 'Pinturas', 'Herramientas', 'Electricidad', 'Plomería'].includes(value)
}

export async function listStores(userId: string): Promise<StoreSummary[]> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data: memberships, error: membershipsError } = await supabase
    .from('store_memberships')
    .select('store_id, role')
    .eq('user_id', userId)
  if (membershipsError) throw membershipsError
  if (!memberships.length) return []

  const { data: stores, error: storesError } = await supabase
    .from('stores')
    .select('id, name')
    .in('id', memberships.map((membership) => membership.store_id))
  if (storesError) throw storesError

  return stores.map((store) => {
    const membership = memberships.find((item) => item.store_id === store.id)
    const role = membership?.role
    if (role !== 'owner' && role !== 'manager' && role !== 'cashier') {
      throw new Error('La cuenta tiene un rol no reconocido en una de sus ferreterías.')
    }
    return { id: store.id, name: store.name, role }
  })
}

export async function createStore(name: string): Promise<string> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase.rpc('create_store', { p_name: name })
  if (error) throw error
  return data
}

export async function listProducts(storeId: string): Promise<CatalogProduct[]> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase
    .from('products')
    .select('id, store_id, sku, barcode, name, category, detail, price_usd, cost_usd, stock, min_stock, icon, color, active, created_at, updated_at')
    .eq('store_id', storeId)
    .eq('active', true)
    .order('name')
  if (error) throw error
  return data.map(({ id, sku, barcode, name, category, detail, price_usd, cost_usd, stock, min_stock, icon, color }) => {
    if (!isProductCategory(category)) throw new Error(`El producto ${sku} tiene una categoría no reconocida.`)
    return {
      id,
      sku,
      barcode,
      name,
      category,
      detail,
      price: price_usd,
      cost: cost_usd,
      stock,
      minStock: min_stock,
      icon,
      color,
    }
  })
}

export async function createProduct(storeId: string, product: NewProduct): Promise<CatalogProduct> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase
    .from('products')
    .insert({
      store_id: storeId,
      sku: product.sku,
      barcode: product.barcode ?? null,
      name: product.name,
      category: product.category,
      detail: product.detail,
      price_usd: product.price,
      cost_usd: product.cost,
      stock: product.stock,
      min_stock: product.minStock,
      icon: product.icon,
      color: product.color,
      active: true,
    })
    .select('id, store_id, sku, barcode, name, category, detail, price_usd, cost_usd, stock, min_stock, icon, color, active, created_at, updated_at')
    .single()
  if (error) throw error
  if (!isProductCategory(data.category)) throw new Error(`El producto ${data.sku} tiene una categoría no reconocida.`)
  return {
    id: data.id,
    sku: data.sku,
    barcode: data.barcode,
    name: data.name,
    category: data.category,
    detail: data.detail,
    price: data.price_usd,
    cost: data.cost_usd,
    stock: data.stock,
    minStock: data.min_stock,
    icon: data.icon,
    color: data.color,
  }
}

export async function getTodaySales(storeId: string, startOfDay: string): Promise<{ count: number; total: number }> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase
    .from('sales')
    .select('total_usd')
    .eq('store_id', storeId)
    .gte('created_at', startOfDay)
  if (error) throw error
  return {
    count: data.length,
    total: data.reduce((sum, sale) => sum + sale.total_usd, 0),
  }
}

export async function processSale(input: {
  storeId: string
  idempotencyKey: string
  exchangeRate: number
  items: SaleInput[]
  payments: PaymentInput[]
  customerPhone: string
}): Promise<RegisteredSale> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase.rpc('process_sale', {
    p_store_id: input.storeId,
    p_idempotency_key: input.idempotencyKey,
    p_exchange_rate: input.exchangeRate,
    p_items: input.items,
    p_payments: input.payments,
    p_customer_phone: input.customerPhone || null,
  })
  if (error) throw error
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('El servidor devolvió una respuesta de venta no válida.')
  }
  const sale = data as Record<string, Json | undefined>
  if (
    typeof sale.id !== 'string' ||
    typeof sale.sale_number !== 'number' ||
    typeof sale.total_usd !== 'number' ||
    typeof sale.total_bs !== 'number' ||
    typeof sale.change_usd !== 'number' ||
    typeof sale.exchange_rate !== 'number' ||
    !sale.payments ||
    typeof sale.payments !== 'object' ||
    Array.isArray(sale.payments) ||
    !Array.isArray(sale.items)
  ) {
    throw new Error('El servidor devolvió datos incompletos para la venta.')
  }
  const paymentData = sale.payments as Record<string, Json | undefined>
  if (
    typeof paymentData.usd !== 'number' ||
    typeof paymentData.cashBs !== 'number' ||
    typeof paymentData.mobile !== 'number' ||
    typeof paymentData.card !== 'number'
  ) {
    throw new Error('El servidor devolvió datos incompletos de pago.')
  }
  const items = sale.items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('El servidor devolvió un artículo de venta no válido.')
    }
    const line = item as Record<string, Json | undefined>
    if (
      typeof line.name !== 'string' ||
      typeof line.quantity !== 'number' ||
      typeof line.price !== 'number'
    ) {
      throw new Error('El servidor devolvió datos incompletos de un artículo vendido.')
    }
    return { name: line.name, quantity: line.quantity, price: line.price }
  })
  return {
    id: sale.id,
    saleNumber: sale.sale_number,
    totalUsd: sale.total_usd,
    totalBs: sale.total_bs,
    changeUsd: sale.change_usd,
    exchangeRate: sale.exchange_rate,
    payments: {
      usd: paymentData.usd,
      cashBs: paymentData.cashBs,
      mobile: paymentData.mobile,
      card: paymentData.card,
    },
    items,
  }
}

export async function adjustInventory(input: {
  storeId: string
  productId: string
  quantityDelta: number
  reason: string
  movementType?: 'adjustment' | 'waste'
}): Promise<number> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase.rpc('adjust_inventory', {
    p_store_id: input.storeId,
    p_product_id: input.productId,
    p_quantity_delta: input.quantityDelta,
    p_reason: input.reason,
    p_movement_type: input.movementType ?? 'adjustment',
  })
  if (error) throw error
  return data
}
