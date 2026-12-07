import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  adjustInventory,
  createProduct as createRemoteProduct,
  createStore as createRemoteStore,
  getTodaySales,
  listProducts,
  listStores,
  processSale as processRemoteSale,
  supabase,
  supabaseConfigurationError,
} from './lib/supabase'
import type { CatalogProduct, NewProduct, RegisteredSale, StoreSummary } from './lib/supabase'
import './App.css'

type Category = 'Tornillería' | 'Pinturas' | 'Herramientas' | 'Electricidad' | 'Plomería'
type StoredCategory = Category | 'Ferretería' | 'Ropa' | 'Calzado'

type Product = {
  id: string
  sku: string
  barcode?: string | null
  name: string
  category: StoredCategory
  detail: string
  price: number
  cost: number
  stock: number
  minStock: number
  icon: string
  color: string
}

type Cart = Record<string, number>

type SaleItem = {
  name: string
  quantity: number
  price: number
}

type Sale = {
  id: string
  at: string
  total: number
  rate: number
  payments: {
    usd: number
    cashBs: number
    mobile: number
    card: number
  }
  items: SaleItem[]
}

type StoredState = {
  products: Product[]
  sales: Sale[]
}

const initialProducts: Product[] = [
  { id: 'p1', sku: 'TOR-001', name: 'Tornillo drywall', category: 'Tornillería', detail: '1 pulg. · Caja x100', price: 4.5, cost: 2.1, stock: 32, minStock: 8, icon: '🔩', color: 'sand' },
  { id: 'p2', sku: 'PIN-014', name: 'Pintura mate', category: 'Pinturas', detail: 'Blanco · Galón', price: 18, cost: 12, stock: 9, minStock: 5, icon: '🪣', color: 'blue' },
  { id: 'p3', sku: 'TAL-020', name: 'Taladro percutor', category: 'Herramientas', detail: '650W · 110V', price: 52, cost: 37, stock: 4, minStock: 5, icon: '🛠️', color: 'orange' },
  { id: 'p4', sku: 'CIN-008', name: 'Cinta métrica', category: 'Herramientas', detail: '5 metros · Reforzada', price: 6.75, cost: 3.2, stock: 21, minStock: 6, icon: '📏', color: 'yellow' },
  { id: 'p5', sku: 'CLV-003', name: 'Clavo de acero', category: 'Tornillería', detail: '2 pulg. · Caja x50', price: 3.25, cost: 1.4, stock: 18, minStock: 6, icon: '📌', color: 'lavender' },
  { id: 'p6', sku: 'CAB-012', name: 'Cable THHN', category: 'Electricidad', detail: 'Calibre 12 · Rollo 10 m', price: 8.5, cost: 5.2, stock: 14, minStock: 5, icon: '🔌', color: 'sky' },
  { id: 'p7', sku: 'TFL-001', name: 'Cinta de teflón', category: 'Plomería', detail: '12 mm · Rollo', price: 1.75, cost: 0.6, stock: 3, minStock: 5, icon: '🧰', color: 'rose' },
  { id: 'p8', sku: 'BRO-004', name: 'Brocha profesional', category: 'Pinturas', detail: '4 pulg. · Cerda mixta', price: 5.5, cost: 2.8, stock: 15, minStock: 5, icon: '🖌️', color: 'mint' },
]

const categories: Category[] = ['Tornillería', 'Pinturas', 'Herramientas', 'Electricidad', 'Plomería']
const categoryStyles: Record<Category, { icon: string; color: string }> = {
  Tornillería: { icon: '🔩', color: 'sand' },
  Pinturas: { icon: '🪣', color: 'blue' },
  Herramientas: { icon: '🛠️', color: 'orange' },
  Electricidad: { icon: '🔌', color: 'sky' },
  Plomería: { icon: '🧰', color: 'mint' },
}

function createUuid() {
  if (typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID()

  const bytes = window.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const formatUsd = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)

const formatBs = (amount: number) =>
  `Bs. ${new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`

const formatQuantity = (amount: number) =>
  new Intl.NumberFormat('es-VE', { maximumFractionDigits: 3 }).format(amount)

const toNonNegativeNumber = (value: string) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

function isProduct(value: unknown): value is Product {
  if (!value || typeof value !== 'object') return false
  const product = value as Record<string, unknown>
  return (
    typeof product.id === 'string' &&
    typeof product.sku === 'string' &&
    typeof product.name === 'string' &&
    [
      'Tornillería',
      'Pinturas',
      'Herramientas',
      'Electricidad',
      'Plomería',
      'Ferretería',
      'Ropa',
      'Calzado',
    ].includes(String(product.category)) &&
    typeof product.detail === 'string' &&
    typeof product.icon === 'string' &&
    typeof product.color === 'string' &&
    [product.price, product.cost, product.stock, product.minStock].every(
      (field) => typeof field === 'number' && Number.isFinite(field),
    )
  )
}

function isSale(value: unknown): value is Sale {
  if (!value || typeof value !== 'object') return false
  const sale = value as Record<string, unknown>
  if (
    typeof sale.id !== 'string' ||
    typeof sale.at !== 'string' ||
    typeof sale.total !== 'number' ||
    typeof sale.rate !== 'number' ||
    !sale.payments ||
    typeof sale.payments !== 'object' ||
    !Array.isArray(sale.items)
  ) return false
  const payments = sale.payments as Record<string, unknown>
  return (
    sale.rate > 0 &&
    [sale.total, payments.usd, payments.cashBs, payments.mobile, payments.card].every(
      (field) => typeof field === 'number' && Number.isFinite(field),
    ) &&
    sale.items.every((item) => {
      if (!item || typeof item !== 'object') return false
      const saleItem = item as Record<string, unknown>
      return (
        typeof saleItem.name === 'string' &&
        typeof saleItem.quantity === 'number' &&
        typeof saleItem.price === 'number'
      )
    })
  )
}

function isStoredState(value: unknown): value is StoredState {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    Array.isArray(candidate.products) &&
    candidate.products.every(isProduct) &&
    Array.isArray(candidate.sales) &&
    candidate.sales.every(isSale)
  )
}

function normalizeStoredProduct(product: Product): Product | null {
  if (product.category === 'Ropa' || product.category === 'Calzado') return null
  if (product.category !== 'Ferretería') return product

  const category: Category = product.sku.startsWith('TOR-') || product.sku.startsWith('CLV-')
    ? 'Tornillería'
    : product.sku.startsWith('PIN-') || product.sku.startsWith('BRO-')
      ? 'Pinturas'
      : product.sku.startsWith('CAB-') || product.sku.startsWith('INT-')
        ? 'Electricidad'
        : product.sku.startsWith('TFL-') || product.sku.startsWith('VAL-')
          ? 'Plomería'
          : 'Herramientas'
  return { ...product, category }
}

function readStoredState(): { state: StoredState; warning: string } {
  try {
    const saved = window.localStorage.getItem('cdmc-pos-state')
    if (!saved) return { state: { products: initialProducts, sales: [] }, warning: '' }
    const parsed: unknown = JSON.parse(saved)
    if (isStoredState(parsed)) {
      const migratedProducts = parsed.products
        .map(normalizeStoredProduct)
        .filter((product) => product !== null)
      const products = [
        ...migratedProducts,
        ...initialProducts.filter((product) => !migratedProducts.some((existing) => existing.id === product.id)),
      ]
      return {
        state: { ...parsed, products },
        warning: '',
      }
    }
    return {
      state: { products: initialProducts, sales: [] },
      warning: 'Los datos guardados no tienen un formato válido. Se inició una caja de demostración.',
    }
  } catch {
    return {
      state: { products: initialProducts, sales: [] },
      warning: 'No se pudieron leer los datos guardados. Se inició una caja de demostración.',
    }
  }
}

function App() {
  const saved = useMemo(() => readStoredState(), [])
  const [products, setProducts] = useState(saved.state.products)
  const [sales, setSales] = useState(saved.state.sales)
  const [storageWarning, setStorageWarning] = useState(saved.warning)
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(Boolean(supabase))
  const [workspaceLoading, setWorkspaceLoading] = useState(false)
  const [workspaceError, setWorkspaceError] = useState('')
  const [realtimeConnected, setRealtimeConnected] = useState(false)
  const [stores, setStores] = useState<StoreSummary[]>([])
  const [activeStoreId, setActiveStoreId] = useState('')
  const [memberRole, setMemberRole] = useState<StoreSummary['role'] | null>(null)
  const [todaySummary, setTodaySummary] = useState<{ count: number; total: number } | null>(null)
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [authError, setAuthError] = useState('')
  const [storeName, setStoreName] = useState('')
  const [productDialogOpen, setProductDialogOpen] = useState(false)
  const [stockDialogOpen, setStockDialogOpen] = useState(false)
  const [productSaving, setProductSaving] = useState(false)
  const [productError, setProductError] = useState('')
  const [productForm, setProductForm] = useState({
    sku: '',
    barcode: '',
    name: '',
    category: 'Tornillería' as Category,
    detail: '',
    price: '',
    cost: '',
    stock: '',
    minStock: '',
  })
  const [stockForm, setStockForm] = useState({
    productId: '',
    delta: '',
    reason: '',
    movementType: 'adjustment' as 'adjustment' | 'waste',
  })
  const [stockSaving, setStockSaving] = useState(false)
  const [category, setCategory] = useState<'Todos' | Category>('Todos')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<Cart>({})
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({})
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [successSale, setSuccessSale] = useState<Sale | null>(null)
  const [exchangeRate, setExchangeRate] = useState('275')
  const [usdReceived, setUsdReceived] = useState('')
  const [bsCashReceived, setBsCashReceived] = useState('')
  const [mobileReceived, setMobileReceived] = useState('')
  const [cardReceived, setCardReceived] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [checkoutSaving, setCheckoutSaving] = useState(false)
  const [checkoutRetryLocked, setCheckoutRetryLocked] = useState(false)
  const [notice, setNotice] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const checkoutRequestId = useRef('')
  const checkoutFingerprint = useRef('')

  function flashNotice(message: string) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 2400)
  }

  function focusSearch() {
    searchRef.current?.focus()
    searchRef.current?.select()
  }

  useEffect(() => {
    if (!supabase) return
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setAuthLoading(false)
      setWorkspaceError('')
      setStores([])
      setActiveStoreId('')
      setMemberRole(null)
      setTodaySummary(null)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!supabase || !session) {
      setStores([])
      setActiveStoreId('')
      setMemberRole(null)
      return
    }
    let cancelled = false
    setWorkspaceLoading(true)
    setWorkspaceError('')
    listStores(session.user.id)
      .then((availableStores) => {
        if (cancelled) return
        setStores(availableStores)
        const selected = availableStores.find((store) => store.id === activeStoreId) ?? availableStores[0]
        setActiveStoreId(selected?.id ?? '')
        setMemberRole(selected?.role ?? null)
      })
      .catch((error: unknown) => {
        if (!cancelled) setWorkspaceError(error instanceof Error ? error.message : 'No se pudieron cargar tus ferreterías.')
      })
      .finally(() => {
        if (!cancelled) setWorkspaceLoading(false)
      })
    return () => { cancelled = true }
  }, [session, activeStoreId])

  useEffect(() => {
    if (!supabase || !session || !activeStoreId) return
    let cancelled = false
    setWorkspaceLoading(true)
    setWorkspaceError('')
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    Promise.all([listProducts(activeStoreId), getTodaySales(activeStoreId, today.toISOString())])
      .then(([catalog, summary]) => {
        if (cancelled) return
        setProducts(catalog)
        setTodaySummary(summary)
      })
      .catch((error: unknown) => {
        if (!cancelled) setWorkspaceError(error instanceof Error ? error.message : 'No se pudo cargar el catálogo de la ferretería.')
      })
      .finally(() => {
        if (!cancelled) setWorkspaceLoading(false)
      })
    return () => { cancelled = true }
  }, [session, activeStoreId])

  useEffect(() => {
    if (!supabase || !session || !activeStoreId) return
    const client = supabase
    let cancelled = false
    const channel = client
      .channel(`pos-${activeStoreId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'products',
        filter: `store_id=eq.${activeStoreId}`,
      }, () => {
        void listProducts(activeStoreId)
          .then((catalog) => { if (!cancelled) setProducts(catalog) })
          .catch((error: unknown) => {
            if (!cancelled) flashNotice(error instanceof Error ? error.message : 'No se pudo sincronizar el inventario.')
          })
      })
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'sales',
        filter: `store_id=eq.${activeStoreId}`,
      }, () => {
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        void getTodaySales(activeStoreId, today.toISOString())
          .then((summary) => { if (!cancelled) setTodaySummary(summary) })
          .catch((error: unknown) => {
            if (!cancelled) flashNotice(error instanceof Error ? error.message : 'No se pudieron sincronizar las ventas del día.')
          })
      })
      .subscribe((status) => {
        if (!cancelled) setRealtimeConnected(status === 'SUBSCRIBED')
      })
    return () => {
      cancelled = true
      void client.removeChannel(channel)
    }
  }, [session, activeStoreId])

  useEffect(() => {
    if (supabase) return
    try {
      window.localStorage.setItem('cdmc-pos-state', JSON.stringify({ products, sales }))
    } catch {
      setStorageWarning('No se pudieron guardar los cambios en este navegador.')
    }
  }, [products, sales])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const isF2 = event.key === 'F2' || event.code === 'F2'
      const isF12 = event.key === 'F12' || event.code === 'F12'
      const modalOpen = checkoutOpen || productDialogOpen || stockDialogOpen || successSale !== null

      if (isF2) {
        event.preventDefault()
        event.stopPropagation()
        if (!modalOpen) focusSearch()
        return
      }

      if (isF12) {
        event.preventDefault()
        event.stopPropagation()
        const hasCartItems = Object.values(cart).some((quantity) => quantity > 0)
        if (!event.repeat && !modalOpen && !checkoutRetryLocked && hasCartItems) {
          setUsdReceived('')
          setBsCashReceived('')
          setMobileReceived('')
          setCardReceived('')
          setCustomerPhone('')
          setCheckoutOpen(true)
        } else if (!modalOpen && !hasCartItems) {
          flashNotice('Agrega un producto al carrito antes de cobrar.')
        }
        return
      }

      if (event.key === 'Escape') {
        if (!checkoutRetryLocked) setCheckoutOpen(false)
        setSuccessSale(null)
      }
    }
    document.addEventListener('keydown', handleShortcut, true)
    return () => document.removeEventListener('keydown', handleShortcut, true)
  }, [cart, checkoutOpen, checkoutRetryLocked, productDialogOpen, stockDialogOpen, successSale])

  const filteredProducts = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase()
    return products.filter((product) => {
      const matchesCategory = category === 'Todos' || product.category === category
      const matchesSearch =
        !normalizedSearch ||
        `${product.name} ${product.sku} ${product.barcode ?? ''} ${product.detail}`.toLocaleLowerCase().includes(normalizedSearch)
      return matchesCategory && matchesSearch
    })
  }, [category, products, search])

  const cartItems = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, quantity]) => {
          const product = products.find((item) => item.id === id)
          return product ? { product, quantity } : null
        })
        .filter((item): item is { product: Product; quantity: number } => item !== null),
    [cart, products],
  )

  const itemCount = cartItems.reduce((sum, item) => sum + item.quantity, 0)
  const total = cartItems.reduce((sum, item) => sum + Math.round(item.product.price * item.quantity * 100) / 100, 0)
  const todaySales = sales.filter((sale) => new Date(sale.at).toDateString() === new Date().toDateString())
  const todayTotal = todaySales.reduce((sum, sale) => sum + sale.total, 0)
  const lowStockCount = products.filter((product) => product.stock <= product.minStock).length
  const rate = Math.round(toNonNegativeNumber(exchangeRate) * 10000) / 10000
  const payments = {
    usd: Math.round(toNonNegativeNumber(usdReceived) * 100) / 100,
    cashBs: Math.round(toNonNegativeNumber(bsCashReceived) * 100) / 100,
    mobile: Math.round(toNonNegativeNumber(mobileReceived) * 100) / 100,
    card: Math.round(toNonNegativeNumber(cardReceived) * 100) / 100,
  }
  const toUsdCents = (amount: number) => Math.round((amount / (rate || 1)) * 100) / 100
  const paidUsd =
    payments.usd + (rate > 0 ? toUsdCents(payments.cashBs) + toUsdCents(payments.mobile) + toUsdCents(payments.card) : 0)
  const changeUsd = Math.max(0, paidUsd - total)
  const isPaymentComplete = rate > 0 && paidUsd + 0.000001 >= total

  const authenticate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase) return
    setAuthError('')
    setAuthMessage('')
    setAuthLoading(true)
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: authEmail.trim(), password: authPassword })
        if (error) throw error
        if (!data.session) {
          setAuthMessage('Revisa tu correo y confirma la cuenta para poder iniciar sesión.')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        })
        if (error) throw error
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'No se pudo completar el acceso.')
    } finally {
      setAuthLoading(false)
    }
  }

  const createStore = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase || !session) return
    setWorkspaceError('')
    setWorkspaceLoading(true)
    try {
      const newStoreId = await createRemoteStore(storeName.trim())
      const availableStores = await listStores(session.user.id)
      setStores(availableStores)
      const newStore = availableStores.find((store) => store.id === newStoreId)
      if (!newStore) throw new Error('La ferretería fue creada, pero no se pudo cargar en tu cuenta. Recarga para volver a intentar.')
      setActiveStoreId(newStore.id)
      setMemberRole(newStore.role)
      setStoreName('')
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'No se pudo crear la ferretería.')
    } finally {
      setWorkspaceLoading(false)
    }
  }

  const signOut = async () => {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) flashNotice(`No se pudo cerrar sesión: ${error.message}`)
  }

  const selectStore = (storeId: string) => {
    const selected = stores.find((store) => store.id === storeId)
    if (!selected) return
    setActiveStoreId(selected.id)
    setMemberRole(selected.role)
    setCart({})
    setTodaySummary(null)
  }

  const submitProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setProductError('')
    const price = toNonNegativeNumber(productForm.price)
    const cost = toNonNegativeNumber(productForm.cost)
    const stock = toNonNegativeNumber(productForm.stock)
    const minStock = toNonNegativeNumber(productForm.minStock)
    const sku = productForm.sku.trim().toUpperCase()
    const name = productForm.name.trim()
    if (!sku || !name || !Number.isFinite(price) || !Number.isFinite(cost)) {
      setProductError('Completa el código, nombre y precios del producto.')
      return
    }
    if (products.some((product) => product.sku.toLocaleLowerCase() === sku.toLocaleLowerCase())) {
      setProductError('Ya existe un producto con ese código/SKU.')
      return
    }
    const barcode = productForm.barcode.trim()
    if (barcode && products.some((product) => product.barcode?.toLocaleLowerCase() === barcode.toLocaleLowerCase())) {
      setProductError('Ese código de barras ya pertenece a otro artículo.')
      return
    }

    const style = categoryStyles[productForm.category]
    const newProduct: NewProduct = {
      sku,
      barcode: barcode || null,
      name,
      category: productForm.category,
      detail: productForm.detail.trim(),
      price,
      cost,
      stock,
      minStock,
      icon: style.icon,
      color: style.color,
    }
    setProductSaving(true)
    try {
      const created = supabase
        ? await createRemoteProduct(activeStoreId, newProduct)
        : { ...newProduct, id: `local-${createUuid()}` }
      setProducts((current) => [...current, created])
      setProductForm({
        sku: '',
        barcode: '',
        name: '',
        category: 'Tornillería',
        detail: '',
        price: '',
        cost: '',
        stock: '',
        minStock: '',
      })
      setProductDialogOpen(false)
      flashNotice('Producto agregado al catálogo.')
    } catch (error) {
      setProductError(error instanceof Error ? error.message : 'No se pudo guardar el producto.')
    } finally {
      setProductSaving(false)
    }
  }

  const submitStockAdjustment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const quantityDelta = Number(stockForm.delta)
    const product = products.find((item) => item.id === stockForm.productId)
    if (
      !product ||
      !Number.isFinite(quantityDelta) ||
      quantityDelta === 0 ||
      !stockForm.reason.trim() ||
      (stockForm.movementType === 'waste' && quantityDelta > 0)
    ) {
      setProductError('Selecciona un producto e indica una cantidad y un motivo.')
      return
    }
    if (product.stock + quantityDelta < 0) {
      setProductError('El ajuste no puede dejar existencias negativas.')
      return
    }
    setProductError('')
    setStockSaving(true)
    try {
      const newStock = supabase
        ? await adjustInventory({
            storeId: activeStoreId,
            productId: product.id,
            quantityDelta,
            reason: stockForm.reason.trim(),
            movementType: stockForm.movementType,
          })
        : product.stock + quantityDelta
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, stock: newStock } : item))
      setStockForm({ productId: '', delta: '', reason: '', movementType: 'adjustment' })
      setStockDialogOpen(false)
      flashNotice('Inventario ajustado y movimiento registrado.')
    } catch (error) {
      setProductError(error instanceof Error ? error.message : 'No se pudo ajustar el inventario.')
    } finally {
      setStockSaving(false)
    }
  }

  const addProduct = (product: Product) => {
    const quantityInCart = cart[product.id] ?? 0
    if (quantityInCart >= product.stock) {
      flashNotice('No hay más unidades disponibles de este artículo.')
      return
    }
    setCart((current) => ({ ...current, [product.id]: (current[product.id] ?? 0) + 1 }))
  }

  const changeQuantity = (productId: string, delta: number) => {
    const nextQuantity = (cart[productId] ?? 0) + delta
    const product = products.find((item) => item.id === productId)
    if (product && nextQuantity > product.stock) {
      flashNotice('La cantidad supera las existencias disponibles.')
      return
    }
    setCart((current) => {
      if (nextQuantity <= 0) {
        const next = { ...current }
        delete next[productId]
        return next
      }
      return { ...current, [productId]: nextQuantity }
    })
  }

  const commitQuantity = (productId: string) => {
    const rawQuantity = quantityDrafts[productId]
    if (rawQuantity === undefined) return
    const quantity = Number(rawQuantity.replace(',', '.'))
    const product = products.find((item) => item.id === productId)
    if (!product || !Number.isFinite(quantity) || quantity <= 0 || quantity > product.stock) {
      flashNotice('Ingresa una cantidad válida dentro de las existencias.')
      setQuantityDrafts((current) => ({ ...current, [productId]: String(cart[productId] ?? 1) }))
      return
    }
    setCart((current) => ({ ...current, [productId]: Math.round(quantity * 1000) / 1000 }))
    setQuantityDrafts((current) => {
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  const addSearchResult = () => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) {
      flashNotice('Escribe un nombre, SKU o escanea un código antes de agregar.')
      return
    }
    const exactMatch = products.find((product) =>
      product.sku.toLocaleLowerCase() === query || product.barcode?.toLocaleLowerCase() === query,
    )
    const product = exactMatch ?? filteredProducts[0]
    if (!product) {
      flashNotice('No encontramos ese producto en el catálogo.')
      return
    }
    addProduct(product)
    setSearch('')
    searchRef.current?.focus()
  }

  const resetPayment = () => {
    setUsdReceived('')
    setBsCashReceived('')
    setMobileReceived('')
    setCardReceived('')
    setCustomerPhone('')
  }

  const openCheckout = () => {
    if (!itemCount) return
    resetPayment()
    setCheckoutOpen(true)
  }

  const completeSale = async () => {
    if (!isPaymentComplete) return
    const outOfStock = cartItems.some(({ product, quantity }) => product.stock < quantity)
    if (outOfStock) {
      flashNotice('El inventario cambió. Revisa las cantidades antes de cobrar.')
      return
    }
    if (supabase && !activeStoreId) {
      flashNotice('Selecciona una ferretería antes de cobrar.')
      return
    }

    setCheckoutSaving(true)
    try {
      let saleDetails: RegisteredSale | null = null
      const checkoutPhone = customerPhone.replace(/\D/g, '')
      const requestItems = cartItems
        .map(({ product, quantity }) => ({ product_id: product.id, quantity }))
        .sort((left, right) => left.product_id.localeCompare(right.product_id))
      const salePayments = [
        ...(payments.usd > 0 ? [{ method: 'cash' as const, currency: 'USD' as const, amount: payments.usd }] : []),
        ...(payments.cashBs > 0 ? [{ method: 'cash' as const, currency: 'BS' as const, amount: payments.cashBs }] : []),
        ...(payments.mobile > 0 ? [{ method: 'mobile_transfer' as const, currency: 'BS' as const, amount: payments.mobile }] : []),
        ...(payments.card > 0 ? [{ method: 'card' as const, currency: 'BS' as const, amount: payments.card }] : []),
      ]
      if (supabase) {
        const fingerprint = JSON.stringify({ activeStoreId, rate, requestItems, salePayments, checkoutPhone })
        if (!checkoutRequestId.current || checkoutFingerprint.current !== fingerprint) {
          checkoutRequestId.current = createUuid()
          checkoutFingerprint.current = fingerprint
        }
        saleDetails = await processRemoteSale({
          storeId: activeStoreId,
          idempotencyKey: checkoutRequestId.current,
          exchangeRate: rate,
          items: requestItems,
          payments: salePayments,
          customerPhone: checkoutPhone,
        })
      }

      const finalPayments = saleDetails?.payments ?? payments
      const sale: Sale = {
        id: saleDetails ? `V-${saleDetails.saleNumber}` : `V-${createUuid().slice(-6)}`,
        at: new Date().toISOString(),
        total: saleDetails?.totalUsd ?? total,
        rate: saleDetails?.exchangeRate ?? rate,
        payments: finalPayments,
        items: saleDetails?.items ?? cartItems.map(({ product, quantity }) => ({
          name: product.name,
          quantity,
          price: product.price,
        })),
      }
      let refreshedProducts: CatalogProduct[] | null = null
      if (supabase) {
        try {
          refreshedProducts = await listProducts(activeStoreId)
        } catch {
          flashNotice('Venta registrada. No se pudo actualizar el catálogo; recarga la caja.')
        }
        try {
          const today = new Date()
          today.setHours(0, 0, 0, 0)
          setTodaySummary(await getTodaySales(activeStoreId, today.toISOString()))
        } catch {
          flashNotice('Venta registrada. No se pudo actualizar el resumen del día.')
        }
      }
      setProducts((current) => refreshedProducts ?? current.map((product) =>
        cart[product.id] ? { ...product, stock: product.stock - cart[product.id] } : product,
      ))
      setSales((current) => [sale, ...current])
      if (!supabase) {
        setTodaySummary((current) => current ? { count: current.count + 1, total: current.total + sale.total } : current)
      }
      setCart({})
      setCheckoutOpen(false)
      setSuccessSale(sale)
      setCheckoutRetryLocked(false)
      checkoutRequestId.current = ''
      checkoutFingerprint.current = ''
    } catch (error) {
      const errorCode = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : ''
      const transactionDefinitelyRejected = errorCode !== '' && !errorCode.startsWith('PGRST') && !errorCode.startsWith('08')
      if (supabase && !transactionDefinitelyRejected) setCheckoutRetryLocked(true)
      flashNotice(error instanceof Error ? error.message : 'No se pudo registrar la venta. Intenta de nuevo.')
    } finally {
      setCheckoutSaving(false)
    }
  }

  const sendReceipt = () => {
    const phone = customerPhone.replace(/\D/g, '')
    if (!phone) {
      flashNotice('Ingresa el teléfono con código de país para abrir WhatsApp.')
      return
    }
    if (!successSale) return
    const receipt = [
      '*CDMC · Comprobante de compra*',
      `Venta: ${successSale.id}`,
      ...successSale.items.map((item) => `${item.quantity} × ${item.name} — ${formatUsd(item.price * item.quantity)}`),
      `Total: ${formatUsd(successSale.total)}`,
      `Pago: ${formatUsd(successSale.payments.usd)} en efectivo USD`,
      `Efectivo Bs.: ${formatBs(successSale.payments.cashBs)}`,
      `Pago móvil / transferencia: ${formatBs(successSale.payments.mobile)}`,
      `Punto de venta: ${formatBs(successSale.payments.card)}`,
      `Tasa: Bs. ${successSale.rate.toFixed(2)}/USD`,
      `Total en bolívares: ${formatBs(successSale.total * successSale.rate)}`,
      '¡Gracias por tu compra!',
    ].join('\n')
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(receipt)}`, '_blank', 'noopener,noreferrer')
  }

  const activeStore = stores.find((store) => store.id === activeStoreId)
  const canManage = !supabase || memberRole === 'owner' || memberRole === 'manager'
  const displayedSalesCount = supabase ? todaySummary?.count ?? 0 : todaySales.length
  const displayedSalesTotal = supabase ? todaySummary?.total ?? 0 : todayTotal

  if (supabaseConfigurationError) {
    return <main className="account-page"><section className="account-card"><div className="account-brand"><div className="brand-mark">C</div><span>CDMC <small>FERRETERÍA</small></span></div><p className="eyebrow">CONFIGURACIÓN</p><h1>Faltan datos de conexión</h1><p className="form-error" role="alert">{supabaseConfigurationError}</p><p className="account-copy">Completa las dos variables en `.env.local` y reinicia el servidor. No se cargarán datos de demostración mientras la configuración esté incompleta.</p></section></main>
  }

  if (supabase && (authLoading || (session && workspaceLoading))) {
    return <div className="full-page-message"><div className="brand-mark">C</div><strong>Conectando CDMC Ferretería</strong><span>Verificando tu cuenta e inventario...</span></div>
  }

  if (supabase && !session) {
    return (
      <main className="account-page">
        <form className="account-card" onSubmit={authenticate}>
          <div className="account-brand"><div className="brand-mark">C</div><span>CDMC <small>FERRETERÍA</small></span></div>
          <p className="eyebrow">PUNTO DE VENTA EN LA NUBE</p>
          <h1>{authMode === 'login' ? 'Inicia sesión' : 'Crea tu cuenta'}</h1>
          <p className="account-copy">{authMode === 'login' ? 'Accede al inventario y caja de tu ferretería.' : 'Registra tu cuenta para configurar tu ferretería.'}</p>
          <label className="field-label">Correo electrónico
            <input className="plain-input" type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} />
          </label>
          <label className="field-label">Contraseña
            <input className="plain-input" type="password" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} minLength={8} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} />
          </label>
          {authError && <p className="form-error" role="alert">{authError}</p>}
          {authMessage && <p className="form-success" role="status">{authMessage}</p>}
          <button className="confirm-button account-submit" type="submit" disabled={authLoading}>{authMode === 'login' ? 'Entrar a mi caja' : 'Crear cuenta'}</button>
          <button className="account-switch" type="button" onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setAuthError(''); setAuthMessage('') }}>
            {authMode === 'login' ? '¿Primera vez? Crear una cuenta' : 'Ya tengo cuenta · Iniciar sesión'}
          </button>
        </form>
        <p className="account-footnote">Tus ventas y existencias se guardan en la base de datos de tu negocio.</p>
      </main>
    )
  }

  if (supabase && session && workspaceError) {
    return (
      <main className="account-page">
        <section className="account-card">
          <div className="account-brand"><div className="brand-mark">C</div><span>CDMC <small>FERRETERÍA</small></span></div>
          <p className="eyebrow">NO SE PUDO CARGAR</p>
          <h1>Problema de conexión</h1>
          <p className="form-error" role="alert">{workspaceError}</p>
          <button className="confirm-button account-submit" type="button" onClick={() => window.location.reload()}>Volver a intentar</button>
          <button className="account-switch" type="button" onClick={() => void signOut()}>Cerrar sesión</button>
        </section>
      </main>
    )
  }

  if (supabase && session && !activeStoreId) {
    return (
      <main className="account-page">
        <form className="account-card" onSubmit={createStore}>
          <div className="account-brand"><div className="brand-mark">C</div><span>CDMC <small>FERRETERÍA</small></span></div>
          <p className="eyebrow">CONFIGURACIÓN INICIAL</p>
          <h1>Registra tu ferretería</h1>
          <p className="account-copy">Cada ferretería tiene su propio catálogo, ventas y equipo de trabajo.</p>
          <label className="field-label">Nombre del negocio
            <input className="plain-input" minLength={2} maxLength={100} required value={storeName} onChange={(event) => setStoreName(event.target.value)} placeholder="Ej. Ferretería Central" />
          </label>
          {workspaceError && <p className="form-error" role="alert">{workspaceError}</p>}
          <button className="confirm-button account-submit" type="submit" disabled={workspaceLoading}>Crear mi ferretería</button>
          <button className="account-switch" type="button" onClick={() => void signOut()}>Cerrar sesión · {session.user.email}</button>
        </form>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <strong>CDMC</strong>
            <span>FERRETERÍA</span>
          </div>
        </div>
        <div className="topbar-context">
          <span className="eyebrow">FERRETERÍA · PUNTO DE VENTA</span>
          <h1>{activeStore?.name ?? 'Caja principal'}</h1>
        </div>
        <div className="topbar-right">
          {supabase && stores.length > 1 && (
            <select className="store-switcher" aria-label="Cambiar ferretería" value={activeStoreId} onChange={(event) => selectStore(event.target.value)}>
              {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </select>
          )}
          <div className="connection"><span className={supabase && !realtimeConnected ? 'reconnecting' : ''} /> {supabase ? realtimeConnected ? 'Caja sincronizada' : 'Conectando...' : 'Demo local'}</div>
          {!supabase && <div className="staff-avatar">AM</div>}
          {supabase && <div className="staff-avatar">{session?.user.email?.slice(0, 2).toUpperCase() ?? 'CD'}</div>}
          <div className="staff-info">
            <strong>{supabase ? session?.user.email : 'Andrea M.'}</strong>
            <span>{supabase ? memberRole : 'Cajera de demostración'}</span>
          </div>
          {canManage && (
            <>
              <button type="button" className="header-action secondary" onClick={() => { setProductError(''); setStockDialogOpen(true) }}>Ajustar stock</button>
              <button type="button" className="header-action primary" onClick={() => { setProductError(''); setProductDialogOpen(true) }}>+ Producto</button>
            </>
          )}
          {supabase && <button type="button" className="signout-button" onClick={() => void signOut()}>Salir</button>}
        </div>
      </header>

      <main className="workspace">
        <section className="catalog-panel">
          <div className="welcome-row">
            <div>
              <p className="eyebrow">VENTA RÁPIDA</p>
              <h2>¿Qué vamos a vender?</h2>
              <p className="muted">Busca un producto o escanea su código de barras.</p>
            </div>
            <div className="today-pill"><span>Hoy</span><strong>{displayedSalesCount} ventas</strong><i />{formatUsd(displayedSalesTotal)}</div>
          </div>

          <div className="search-wrap">
            <span className="search-icon" aria-hidden="true">⌕</span>
            <input
              ref={searchRef}
              aria-label="Buscar producto o escanear código"
              placeholder="Buscar por nombre, SKU o escanear código..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addSearchResult()
                }
              }}
            />
            <button type="button" className="shortcut-key" onClick={focusSearch}>F2</button>
          </div>

          <div className="catalog-toolbar">
            <div className="category-tabs" aria-label="Categorías">
              {(['Todos', ...categories] as const).map((item) => (
                <button
                  type="button"
                  key={item}
                  className={category === item ? 'category-tab active' : 'category-tab'}
                  onClick={() => setCategory(item)}
                >
                  {item}
                  {item === 'Todos' && <span>{products.length}</span>}
                </button>
              ))}
            </div>
            <div className="stock-status">
              <span className={lowStockCount ? 'status-dot warning' : 'status-dot'} />
              {lowStockCount ? `${lowStockCount} productos con stock bajo` : 'Inventario al día'}
            </div>
          </div>

          {storageWarning && <div className="storage-warning" role="status">{storageWarning}</div>}

          <div className="product-grid">
            {filteredProducts.map((product) => {
              const outOfStock = product.stock === 0
              const lowStock = product.stock <= product.minStock
              return (
                <button
                  type="button"
                  className={`product-card ${outOfStock ? 'out-of-stock' : ''}`}
                  key={product.id}
                  onClick={() => addProduct(product)}
                  disabled={outOfStock}
                  aria-label={`Agregar ${product.name}, ${formatUsd(product.price)}`}
                >
                  <div className={`product-art ${product.color}`}>
                    <span>{product.icon}</span>
                    <span className="add-indicator">+</span>
                  </div>
                  <div className="product-info">
                    <div className="product-title-row"><strong>{product.name}</strong><span className="product-price">{formatUsd(product.price)}</span></div>
                    <span className="product-detail">{product.detail}</span>
                    <div className="product-meta"><span>{product.sku}</span><span className={lowStock ? 'stock-count low' : 'stock-count'}>{product.stock} disp.</span></div>
                  </div>
                </button>
              )
            })}
            {!filteredProducts.length && (
              <div className="empty-search">
                <span>{products.length ? '⌕' : '🔧'}</span>
                <strong>{products.length ? 'No encontramos productos' : 'Aún no tienes productos'}</strong>
                <p>{products.length ? 'Prueba con otro nombre o código.' : 'Agrega el inventario de tu ferretería para empezar a vender.'}</p>
                {!products.length && canManage && <button type="button" className="empty-add-button" onClick={() => setProductDialogOpen(true)}>Agregar primer producto</button>}
              </div>
            )}
          </div>

          <div className="catalog-footer">
            <span>Mostrando {filteredProducts.length} de {products.length} productos</span>
            <span className="keyboard-hint"><kbd>Enter</kbd> agregar resultado <kbd>F12</kbd> cobrar</span>
          </div>
        </section>

        <aside className="cart-panel">
          <div className="cart-heading">
            <div><p className="eyebrow">VENTA ACTUAL</p><h2>Carrito <span>{itemCount}</span></h2></div>
            {itemCount > 0 && <button className="text-button" type="button" onClick={() => setCart({})}>Vaciar</button>}
          </div>

          <div className="cart-content">
            {!cartItems.length ? (
              <div className="cart-empty">
                <div className="empty-bag">＋</div>
                <strong>Tu carrito está vacío</strong>
                <p>Agrega productos desde el catálogo o escanea un código.</p>
                <span>Atajo: <kbd>F2</kbd> para buscar</span>
              </div>
            ) : (
              <div className="cart-items">
                {cartItems.map(({ product, quantity }) => (
                  <div className="cart-item" key={product.id}>
                    <div className={`cart-item-icon ${product.color}`}>{product.icon}</div>
                    <div className="cart-item-main">
                      <strong>{product.name}</strong>
                      <span>{formatUsd(product.price)} c/u</span>
                      <div className="quantity-control">
                        <button type="button" aria-label={`Quitar una unidad de ${product.name}`} onClick={() => changeQuantity(product.id, -1)}>−</button>
                        <input
                          aria-label={`Cantidad de ${product.name}`}
                          type="text"
                          inputMode="decimal"
                          value={quantityDrafts[product.id] ?? formatQuantity(quantity)}
                          onFocus={() => setQuantityDrafts((current) => ({ ...current, [product.id]: String(quantity) }))}
                          onChange={(event) => setQuantityDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                          onBlur={() => commitQuantity(product.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur()
                          }}
                        />
                        <button type="button" aria-label={`Agregar una unidad de ${product.name}`} onClick={() => changeQuantity(product.id, 1)}>+</button>
                      </div>
                    </div>
                    <strong className="line-total">{formatUsd(Math.round(product.price * quantity * 100) / 100)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="cart-summary">
            <div className="summary-line"><span>Subtotal</span><strong>{formatUsd(total)}</strong></div>
            <div className="summary-line"><span>Descuento</span><strong className="discount-value">—</strong></div>
            <div className="summary-total"><span>Total a pagar</span><strong>{formatUsd(total)}</strong></div>
            <div className="summary-bs">{formatBs(total * rate)} <span>tasa {Number(rate).toFixed(2)}</span></div>
            <button type="button" className="checkout-button" disabled={!itemCount} onClick={openCheckout}>
              Cobrar <span>F12</span><b>→</b>
            </button>
            <div className="secure-note"><span>◈</span> El inventario se actualiza al confirmar la venta</div>
          </div>
        </aside>
      </main>

      <footer className="app-footer">
        <span>CDMC Ferretería <i /> {supabase ? 'Inventario centralizado y auditado' : 'Modo demostración'}</span>
        <span>{supabase ? activeStore?.name : 'Los cambios se guardan en este navegador'}</span>
      </footer>

      {notice && <div className="toast" role="status">{notice}</div>}

      {productDialogOpen && canManage && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !productSaving) setProductDialogOpen(false)
        }}>
          <form className="checkout-modal inventory-modal" role="dialog" aria-modal="true" aria-labelledby="product-dialog-title" onSubmit={submitProduct}>
            <div className="modal-heading">
              <div><p className="eyebrow">CATÁLOGO DE FERRETERÍA</p><h2 id="product-dialog-title">Nuevo producto</h2></div>
              <button type="button" className="close-button" aria-label="Cerrar" disabled={productSaving} onClick={() => setProductDialogOpen(false)}>×</button>
            </div>
            <div className="inventory-form-grid">
              <label className="field-label">Código / SKU<input className="plain-input" required maxLength={80} value={productForm.sku} onChange={(event) => setProductForm((current) => ({ ...current, sku: event.target.value }))} placeholder="Ej. TOR-002" /></label>
              <label className="field-label">Código de barras <span>opcional</span><input className="plain-input" maxLength={80} value={productForm.barcode} onChange={(event) => setProductForm((current) => ({ ...current, barcode: event.target.value }))} placeholder="Escanéalo o escríbelo" /></label>
              <label className="field-label">Nombre<input className="plain-input" required maxLength={160} value={productForm.name} onChange={(event) => setProductForm((current) => ({ ...current, name: event.target.value }))} placeholder="Nombre del artículo" /></label>
              <label className="field-label">Categoría<select className="plain-input" value={productForm.category} onChange={(event) => setProductForm((current) => ({ ...current, category: event.target.value as Category }))}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
              <label className="field-label">Presentación / medida<input className="plain-input" maxLength={240} value={productForm.detail} onChange={(event) => setProductForm((current) => ({ ...current, detail: event.target.value }))} placeholder="Ej. 1 pulg. · Caja x100" /></label>
              <label className="field-label">Precio USD<input className="plain-input" type="number" min="0" step="0.01" required value={productForm.price} onChange={(event) => setProductForm((current) => ({ ...current, price: event.target.value }))} /></label>
              <label className="field-label">Costo USD<input className="plain-input" type="number" min="0" step="0.01" required value={productForm.cost} onChange={(event) => setProductForm((current) => ({ ...current, cost: event.target.value }))} /></label>
              <label className="field-label">Existencia inicial<input className="plain-input" type="number" min="0" step="0.001" required value={productForm.stock} onChange={(event) => setProductForm((current) => ({ ...current, stock: event.target.value }))} /></label>
              <label className="field-label">Alerta de stock mínimo<input className="plain-input" type="number" min="0" step="0.001" required value={productForm.minStock} onChange={(event) => setProductForm((current) => ({ ...current, minStock: event.target.value }))} /></label>
            </div>
            {productError && <p className="form-error" role="alert">{productError}</p>}
            <div className="modal-actions">
              <button type="button" className="cancel-button" disabled={productSaving} onClick={() => setProductDialogOpen(false)}>Cancelar</button>
              <button type="submit" className="confirm-button" disabled={productSaving}>{productSaving ? 'Guardando...' : 'Guardar producto'} <span>→</span></button>
            </div>
          </form>
        </div>
      )}

      {stockDialogOpen && canManage && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !stockSaving) setStockDialogOpen(false)
        }}>
          <form className="checkout-modal stock-modal" role="dialog" aria-modal="true" aria-labelledby="stock-dialog-title" onSubmit={submitStockAdjustment}>
            <div className="modal-heading">
              <div><p className="eyebrow">AUDITORÍA DE INVENTARIO</p><h2 id="stock-dialog-title">Ajustar existencias</h2></div>
              <button type="button" className="close-button" aria-label="Cerrar" disabled={stockSaving} onClick={() => setStockDialogOpen(false)}>×</button>
            </div>
            <p className="account-copy">Cada ajuste queda asociado a tu usuario, hora y motivo.</p>
            <label className="field-label">Producto
              <select className="plain-input" required value={stockForm.productId} onChange={(event) => setStockForm((current) => ({ ...current, productId: event.target.value }))}>
                <option value="">Selecciona un artículo</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name} ({product.stock} disp.)</option>)}
              </select>
            </label>
            <label className="field-label">Tipo de movimiento
              <select className="plain-input" value={stockForm.movementType} onChange={(event) => setStockForm((current) => ({ ...current, movementType: event.target.value as 'adjustment' | 'waste' }))}>
                <option value="adjustment">Ajuste / entrada de mercancía</option>
                <option value="waste">Merma / salida</option>
              </select>
            </label>
            <label className="field-label">Cambio de cantidad <span>Usa negativo para disminuir stock</span>
              <input className="plain-input" type="number" step="0.001" required value={stockForm.delta} onChange={(event) => setStockForm((current) => ({ ...current, delta: event.target.value }))} placeholder="Ej. 12 o -2" />
            </label>
            <label className="field-label">Motivo del movimiento
              <input className="plain-input" required minLength={2} maxLength={240} value={stockForm.reason} onChange={(event) => setStockForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Ej. Compra factura 0042, conteo físico..." />
            </label>
            {productError && <p className="form-error" role="alert">{productError}</p>}
            <div className="modal-actions">
              <button type="button" className="cancel-button" disabled={stockSaving} onClick={() => setStockDialogOpen(false)}>Cancelar</button>
              <button type="submit" className="confirm-button" disabled={stockSaving}>{stockSaving ? 'Guardando...' : 'Registrar movimiento'} <span>→</span></button>
            </div>
          </form>
        </div>
      )}

      {checkoutOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setCheckoutOpen(false)
        }}>
          <section className="checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
            <div className="modal-heading">
              <div><p className="eyebrow">CIERRE DE VENTA</p><h2 id="checkout-title">Recibir pago</h2></div>
              <button type="button" className="close-button" aria-label="Cerrar" disabled={checkoutSaving || checkoutRetryLocked} onClick={() => setCheckoutOpen(false)}>×</button>
            </div>
            <div className="checkout-total">
              <span>Total de la compra <small>{itemCount} artículos</small></span>
              <strong>{formatUsd(total)}</strong>
              <span className="checkout-total-bs">{formatBs(total * rate)}</span>
            </div>
            <label className="field-label rate-field">
              Tasa del día <span>Bs. por USD</span>
              <div className="input-with-prefix"><span>Bs.</span><input type="number" min="0.01" step="0.01" disabled={checkoutRetryLocked} value={exchangeRate} onChange={(event) => setExchangeRate(event.target.value)} /></div>
            </label>
            <div className="payment-section-title"><strong>Desglose del pago</strong><span>Combina los métodos que necesites</span></div>
            <div className="payment-fields">
              <label className="field-label">Efectivo USD<div className="input-with-prefix"><span>$</span><input type="number" min="0" step="0.01" placeholder="0.00" disabled={checkoutRetryLocked} value={usdReceived} onChange={(event) => setUsdReceived(event.target.value)} /></div></label>
              <label className="field-label">Efectivo Bs<div className="input-with-prefix"><span>Bs.</span><input type="number" min="0" step="0.01" placeholder="0,00" disabled={checkoutRetryLocked} value={bsCashReceived} onChange={(event) => setBsCashReceived(event.target.value)} /></div></label>
              <label className="field-label">Pago móvil / transferencia<div className="input-with-prefix"><span>Bs.</span><input type="number" min="0" step="0.01" placeholder="0,00" disabled={checkoutRetryLocked} value={mobileReceived} onChange={(event) => setMobileReceived(event.target.value)} /></div></label>
              <label className="field-label">Punto de venta<div className="input-with-prefix"><span>Bs.</span><input type="number" min="0" step="0.01" placeholder="0,00" disabled={checkoutRetryLocked} value={cardReceived} onChange={(event) => setCardReceived(event.target.value)} /></div></label>
            </div>
            <div className={`change-box ${isPaymentComplete ? 'complete' : ''}`}>
              <div><span>{isPaymentComplete ? 'Vuelto' : 'Falta por pagar'}</span><strong>{formatUsd(isPaymentComplete ? changeUsd : total - paidUsd)}</strong></div>
              <strong className="change-bs">{formatBs((isPaymentComplete ? changeUsd : total - paidUsd) * rate)}</strong>
            </div>
            {checkoutRetryLocked && <p className="form-error" role="alert">No se confirmó la respuesta del servidor. Reintenta con estos mismos datos; no cambies el pago para evitar registrar una venta duplicada.</p>}
            <label className="field-label phone-field">Teléfono del cliente <span>opcional · con código de país</span>
              <input className="plain-input" type="tel" placeholder="Ej. 584121234567" disabled={checkoutRetryLocked} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
            </label>
            <div className="modal-actions">
              <button type="button" className="cancel-button" disabled={checkoutSaving || checkoutRetryLocked} onClick={() => setCheckoutOpen(false)}>Volver</button>
              <button type="button" className="confirm-button" disabled={!isPaymentComplete || !rate || checkoutSaving} onClick={() => void completeSale()}>{checkoutSaving ? 'Registrando...' : checkoutRetryLocked ? 'Reintentar venta' : 'Confirmar venta'} <span>→</span></button>
            </div>
          </section>
        </div>
      )}

      {successSale && (
        <div className="modal-backdrop">
          <section className="success-modal" role="dialog" aria-modal="true" aria-labelledby="success-title">
            <div className="success-check">✓</div>
            <p className="eyebrow">VENTA REGISTRADA · {successSale.id}</p>
            <h2 id="success-title">¡Cobro exitoso!</h2>
            <p className="success-copy">El inventario se actualizó correctamente.</p>
            <div className="success-total"><span>Total cobrado</span><strong>{formatUsd(successSale.total)}</strong></div>
            <label className="field-label phone-field">Enviar comprobante por WhatsApp
              <input className="plain-input" type="tel" placeholder="Teléfono con código de país" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
            </label>
            <button type="button" className="whatsapp-button" onClick={sendReceipt}><span>↗</span> Enviar comprobante</button>
            <button type="button" className="new-sale-button" onClick={() => { setSuccessSale(null); setCustomerPhone('') }}>Iniciar nueva venta</button>
          </section>
        </div>
      )}
    </div>
  )
}

export default App
