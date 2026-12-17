import { isCounter, orderPages } from './orderChannels.mjs';
import { supabase } from './supabaseClient';
import { normalizePhone } from './phoneUtils';
import {
  CATALOG_PRODUCTS,
  CATALOG_CATEGORIES,
  normalizeSubcategory,
  isRetiredSubcategory
} from './catalogData';
import { ensureBarcodesForProduct } from './barcode';

export const INITIAL_PRODUCTS = CATALOG_PRODUCTS;
export const CATEGORIES = CATALOG_CATEGORIES;

// Helper para aplanar arrays anidados (si existieran) y quitar duplicados y valores vacios
export function flattenImageUrls(val) {
  if (!val) return [];
  const result = [];
  function rec(item) {
    if (Array.isArray(item)) {
      item.forEach(rec);
    } else if (typeof item === 'string' && item.trim()) {
      result.push(item.trim());
    }
  }
  rec(val);
  return Array.from(new Set(result));
}

// Helper para obtener siempre un array de URLs de imagenes valido para cualquier producto
export function getProductImages(product) {
  if (!product) return ['/logo.png'];
  if (product.image_urls) {
    const valid = flattenImageUrls(product.image_urls).filter(u => u && u !== '/logo.png');
    if (valid.length > 0) return valid;
  }
  if (product.image_url) {
    if (Array.isArray(product.image_url)) {
      const valid = flattenImageUrls(product.image_url).filter(u => u && u !== '/logo.png');
      if (valid.length > 0) return valid;
    } else if (typeof product.image_url === 'string' && product.image_url.trim()) {
      const trimmed = product.image_url.trim();
      if (trimmed !== '/logo.png') return [trimmed];
    }
  }
  return ['/logo.png'];
}

// Deriva la URL de la miniatura liviana a partir de la URL completa de una
// foto, siguiendo la misma convencion de nombre que usa el upload del admin
// (".../archivo.webp" -> ".../archivo-thumb.webp"). Se usa en la grilla de
// productos, donde se ven muchas fotos a la vez y no hace falta bajar la
// imagen completa de 1200x1500. Si la URL no es una foto propia (pegada a
// mano, o /logo.png) devuelve la misma URL sin tocar -- ProductGrid ya tiene
// su propio fallback a la version full si la miniatura no existe todavia
// (fotos subidas antes de este cambio).
export function getThumbUrl(fullUrl) {
  if (!fullUrl || typeof fullUrl !== 'string') return fullUrl;
  if (!fullUrl.includes('/storage/v1/object/public/')) return fullUrl;
  if (!fullUrl.endsWith('.webp')) return fullUrl;
  return fullUrl.replace(/\.webp$/, '-thumb.webp');
}

import { getProductPrice, getProductPriceRange } from './productPricing';
import {
  getSizeDetails,
  getProductColorsForSize,
  getProductStockForSizeColor,
  POPULAR_COLORS
} from './catalogData';
export {
  getProductPrice,
  getProductPriceRange,
  getSizeDetails,
  getProductColorsForSize,
  getProductStockForSizeColor,
  POPULAR_COLORS
};

// In-Memory / LocalStorage State Manager with Supabase Mirror

export const DEFAULT_PROMO_BANNERS = [
  { id: 'promos', title: 'Promociones de la semana', text: 'Precios especiales por tiempo limitado. ¡Aprovechalos!', image_url: '', link: '', active: true },
  { id: 'reventon', title: 'Reventón del sábado', text: 'Todos los sábados, liquidamos prendas a precios increíbles.', image_url: '', link: '', active: true }
];

// Siempre 2 banners con todos los campos, aunque la base traiga datos viejos
// o incompletos.
export function normalizePromoBanners(list) {
  return DEFAULT_PROMO_BANNERS.map((def, i) => {
    const b = (Array.isArray(list) && (list.find((x) => x && x.id === def.id) || list[i])) || {};
    return {
      id: def.id,
      title: String(b.title ?? def.title).slice(0, 80),
      text: String(b.text ?? def.text).slice(0, 240),
      image_url: String(b.image_url ?? '').slice(0, 500),
      link: String(b.link ?? '').slice(0, 300),
      active: b.active !== false
    };
  });
}

export const DEFAULT_CATEGORY_IMAGES = {
  calzado: '/categorias/calzado.webp',
  indumentaria: '/categorias/indumentaria.webp',
  lenceria: '/categorias/lenceria.webp',
  bebes: '/categorias/bebes.webp',
  blanqueria: '/categorias/blanqueria.webp'
};

class DataStore {
  constructor() {
    this.products = [...INITIAL_PRODUCTS].map(p => ({ sales_count: 0, ...p }));
    try {
      this.currentUser = typeof window !== 'undefined' && localStorage.getItem('dulcevalentin_current_user')
        ? JSON.parse(localStorage.getItem('dulcevalentin_current_user'))
        : null;
    } catch {
      this.currentUser = null;
    }
    try {
      this.activeOrder = typeof window !== 'undefined' && localStorage.getItem('dulcevalentin_active_order')
        ? JSON.parse(localStorage.getItem('dulcevalentin_active_order'))
        : null;
    } catch {
      this.activeOrder = null;
    }
    this.clients = [];
    this.orders = [];
    this.raffleTickets = [];
    this.cashMovements = [];
    this.categories = CATALOG_CATEGORIES.filter(c => c.id !== 'all');
    this.transferAlias1 = 'alias.dulcevalentin.completar';
    this.transferAlias2 = 'alias.dulcevalentin.completar';
    this.transferHolder = '[Titular de la cuenta — COMPLETAR]';
    this.transferCuit = '[CUIT — COMPLETAR]';
    this.transferAlias = 'alias.dulcevalentin.completar';

    // Imágenes de las 5 categorías principales del home
    this.categoryImages = { ...DEFAULT_CATEGORY_IMAGES };
    if (typeof window !== 'undefined') {
      try {
        const cachedCatImgs = JSON.parse(localStorage.getItem('dulcevalentin_category_images') || 'null');
        if (cachedCatImgs && typeof cachedCatImgs === 'object') {
          this.categoryImages = { ...this.categoryImages, ...cachedCatImgs };
        }
      } catch (e) {}
    }

    // Los 2 banners del home ("Promociones de la semana" y "Reventón del
    // sábado"), editables desde el panel (pestaña Banners). Se guardan en la
    // fila _config_promo_banners de la tabla categories, como el resto de la
    // configuracion del sitio.
    this.promoBanners = DEFAULT_PROMO_BANNERS.map((b) => ({ ...b }));
    if (typeof window !== 'undefined') {
      try {
        const cachedBanners = JSON.parse(localStorage.getItem('dulcevalentin_promo_banners') || 'null');
        if (Array.isArray(cachedBanners) && cachedBanners.length > 0) this.promoBanners = normalizePromoBanners(cachedBanners);
      } catch (e) {}
    }

    // Sorteo Mayorista: se prende y apaga desde el panel (pestaña Sorteo en
    // Vivo). Apagado = no se muestra nada del sorteo en la tienda y
    // /api/orders no asigna boletos. Fila _config_raffle_enabled.
    this.raffleEnabled = false;
    if (typeof window !== 'undefined') {
      try { this.raffleEnabled = localStorage.getItem('dulcevalentin_raffle_enabled') === 'true'; } catch (e) {}
    }

    // Copia local de los ultimos datos de transferencia conocidos, solo para
    // mostrar algo mientras carga la base. La fuente de verdad es Supabase
    // (filas _config_* de categories): fetchCategoriesFromSupabase la pisa.
    if (typeof window !== 'undefined') {
      try {
        const cached = JSON.parse(localStorage.getItem('dulcevalentin_transfer_details') || 'null');
        if (cached) {
          if (cached.alias1) this.transferAlias1 = cached.alias1;
          if (cached.alias2) this.transferAlias2 = cached.alias2;
          if (cached.holder) this.transferHolder = cached.holder;
          if (cached.cuit) this.transferCuit = cached.cuit;
        }
      } catch (e) {}
    }
    this.listeners = [];
    
    this.loadProductsFromLocalStorage();
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === 'dulcevalentin_products_overrides') {
          this.loadProductsFromLocalStorage();
          this.notify();
        }
      });
    }

    this.initFromSupabase().catch(() => {});
  }

  saveProductsToLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const overrides = {};
      this.products.forEach(p => {
        const cleanUrls = flattenImageUrls(p.image_urls);
        overrides[p.id] = {
          price: p.price,
          wholesale_price: p.wholesale_price,
          stock: p.stock,
          image_url: p.image_url || (cleanUrls[0] || null),
          image_urls: cleanUrls,
          is_offer: p.is_offer,
          is_new: p.is_new,
          is_featured: p.is_featured,
          badge_text: p.badge_text,
          colors: p.colors,
          sizes: p.sizes,
          stock_per_size: p.stock_per_size
        };
      });
      localStorage.setItem('dulcevalentin_products_overrides', JSON.stringify(overrides));
    } catch (e) {
      console.warn('LocalStorage save products warning:', e);
    }
  }

  loadProductsFromLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem('dulcevalentin_products_overrides');
      if (stored) {
        const overrides = JSON.parse(stored);
        if (overrides && typeof overrides === 'object') {
          this.products = this.products.map(p => {
            if (overrides[p.id]) {
              const ov = overrides[p.id];
              const flatUrls = flattenImageUrls(ov.image_urls || p.image_urls);
              return {
                ...p,
                ...ov,
                image_urls: flatUrls,
                image_url: ov.image_url || (flatUrls[0] || null),
                sizes: ov.sizes ?? p.sizes,
                stock_per_size: ov.stock_per_size ?? p.stock_per_size,
                badge_text: ov.badge_text !== undefined ? ov.badge_text : p.badge_text,
                is_new: ov.is_new !== undefined ? ov.is_new : p.is_new,
                is_featured: ov.is_featured !== undefined ? ov.is_featured : p.is_featured
              };
            }
            return p;
          });
        }
      }
    } catch (e) {
      console.warn('LocalStorage load products warning:', e);
    }
  }

  // Inicialización liviana para visitantes y catálogo público: sólo productos y categorías.
  // No descarga pedidos, clientes ni boletos (ahorro masivo de red en móviles y protección de privacidad).
  async initFromSupabase() {
    try {
      await Promise.allSettled([
        this.fetchProductsFromSupabase(),
        this.fetchCategoriesFromSupabase()
      ]);
    } catch (err) {
      console.warn('Supabase init warning:', err);
    }
  }

  // Inicialización exclusiva para el panel de administración autenticado.
  async initAdminFromSupabase() {
    try {
      await Promise.allSettled([
        this.fetchOrdersFromSupabase(),
        this.fetchClientsFromSupabase(),
        this.fetchRaffleTicketsFromSupabase()
      ]);
    } catch (err) {
      console.warn('Supabase admin init warning:', err);
    }
  }

  // Boletos del sorteo (numero + a que pedido/cliente quedaron atados).
  // Se guardan en su propia tabla (no como campo de `orders`) porque asi la
  // base puede exigir con una clave primaria que dos boletos nunca compartan
  // numero — antes esto se generaba con Math.random() en el navegador, sin
  // guardarse en ningun lado y sin ningun control de que no se repitiera.
  async fetchRaffleTicketsFromSupabase() {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.from('raffle_tickets').select('*').order('ticket_number', { ascending: true });
      if (data && !error) {
        this.raffleTickets = data;
        this.notify();
      }
    } catch (err) {
      console.warn('Supabase raffle tickets fetch warning:', err);
    }
  }

  async fetchOrdersFromSupabase() {
    if (!supabase) return;
    try {
      const original = this.orders;
      const {data,error} = await orderPages(supabase.from('orders').select('*').order('created_at',{ascending:false}));
      if (error) throw error;
      // Un cambio en vivo durante la lectura tiene prioridad sobre la copia en curso.
      if (this.orders !== original) return;
      this.orders = data;
      this.notify();
    } catch (err) {
      console.warn('Supabase orders fetch warning:', err);
    }
  }

  // Llamado desde el listener de Supabase Realtime cuando entra un pedido
  // nuevo mientras el panel admin está abierto (dispara la alerta sonora).
  handleRealtimeOrderInsert(row) {
    if (!row || this.orders.some(o => o.id === row.id)) return;
    this.orders = [row, ...this.orders];
    this.notify();
  }

  // Cambios de un pedido hechos desde otro lado (el cliente lo cancela o sube
  // el comprobante desde la web, u otro dispositivo del admin).
  handleRealtimeOrderUpdate(row) {
    if (!row?.id || !this.orders.some(o => o.id === row.id)) return;
    this.orders = this.orders.map(o => (o.id === row.id ? { ...o, ...row } : o));
    this.notify();
  }

  // Stock/precios en vivo: cada venta, cancelacion o edicion de un producto
  // llega por Supabase Realtime (tabla products en la publicacion
  // supabase_realtime, ver migracion 20261011). Antes habia que refrescar
  // para ver el stock real despues de que un cliente cancelaba un pedido.
  subscribeProductsRealtime() {
    if (!supabase) return () => {};
    const channel = supabase
      .channel(`products-realtime-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          const id = payload.old?.id;
          if (!id) return;
          this.products = this.products.filter(p => p.id !== id);
        } else {
          const row = payload.new;
          if (!row?.id) return;
          const normalized = {
            ...row,
            price: Number(row.price),
            wholesale_price: Number(row.wholesale_price),
            stock: Number(row.stock),
            sales_count: row.sales_count ?? 0,
            image_urls: flattenImageUrls(row.image_urls).length > 0
              ? flattenImageUrls(row.image_urls)
              : (row.image_url ? flattenImageUrls(row.image_url) : [])
          };
          const exists = this.products.some(p => p.id === row.id);
          this.products = exists
            ? this.products.map(p => (p.id === row.id ? { ...p, ...normalized } : p))
            : [...this.products, normalized];
        }
        this.saveProductsToLocalStorage();
        this.notify();
      })
      .subscribe();
    return () => supabase.removeChannel(channel);
  }

  // Llamado desde el listener de Supabase Realtime cuando se asigna un
  // boleto nuevo (compra en vivo mientras el admin tiene abierta la pestaña
  // "Sorteo en Vivo" para transmitir por Instagram) — asi el boleto aparece
  // solo, sin que el admin tenga que refrescar en medio de la transmision.
  handleRealtimeTicketInsert(row) {
    if (!row || this.raffleTickets.some(t => t.ticket_number === row.ticket_number)) return;
    this.raffleTickets = [...this.raffleTickets, row];
    this.notify();
  }

  async fetchClientsFromSupabase() {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.from('wholesale_clients').select('*').order('created_at', { ascending: false });
      if (data && !error && data.length > 0) {
        this.clients = data;
        this.notify();
      }
    } catch (err) {
      console.warn('Supabase clients fetch warning:', err);
    }
  }

  // Inserta en Supabase los productos/categorías del catálogo de código que
  // todavía no existan en la base. Usa ignoreDuplicates para que NUNCA
  // pise precios, stock o categorías que ya haya editado el admin.
  async seedMissingCatalogInSupabase() {
    if (!supabase) return;
    try {
      const categoriesToSeed = CATALOG_CATEGORIES.filter(c => c.id !== 'all').map(c => ({
        id: c.id,
        name: c.name,
        subcategories: c.subcategories
      }));

      await supabase.from('categories').upsert(categoriesToSeed, { onConflict: 'id', ignoreDuplicates: true });

      // `code` ya es una columna real en Supabase (antes se excluia a
      // proposito porque no existia); ahora se manda igual que el resto.
      const productsToSeed = CATALOG_PRODUCTS.map(({ sizes, stock_per_size, ...dbFields }) => dbFields);
      await supabase.from('products').upsert(productsToSeed, { onConflict: 'id', ignoreDuplicates: true });
    } catch (err) {
      console.warn('Supabase catalog seed warning:', err);
    }
  }

  // Trae el estado real de productos desde Supabase (precio, stock,
  // ventas, etc.) y lo combina con los campos que solo existen en el
  // código (talles, stock por talle) para no romper el selector de talles.
  async fetchProductsFromSupabase() {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.from('products').select('*');
      if (!data || error) return;

      const dbById = new Map(data.map(p => [p.id, p]));

      // La base de datos de Supabase es la fuente de verdad definitiva.
      // Hasta 29/8 esto todavia tenia un fallback a catalogData.js para
      // sizes/stock_per_size/colors, porque parte del catalogo viejo no
      // tenia esos campos cargados en la base. Ya se completaron los 14
      // productos que faltaban (ver memoria de unificacion de catalogo),
      // asi que ahora se confia directo en lo que trae la base sin excepcion.
      const merged = this.products.map(localP => {
        const dbP = dbById.get(localP.id);
        if (!dbP) return localP;
        return {
          ...localP,
          ...dbP,
          price: Number(dbP.price),
          wholesale_price: Number(dbP.wholesale_price),
          stock: Number(dbP.stock),
          sales_count: dbP.sales_count ?? 0,
          image_urls: flattenImageUrls(dbP.image_urls).length > 0
            ? flattenImageUrls(dbP.image_urls)
            : (dbP.image_url ? flattenImageUrls(dbP.image_url) : (localP.image_url ? flattenImageUrls(localP.image_url) : []))
        };
      });

      const localIds = new Set(this.products.map(p => p.id));
      const extraFromDb = data
        .filter(p => !localIds.has(p.id))
        .map(p => ({ 
          ...p, 
          price: Number(p.price), 
          wholesale_price: Number(p.wholesale_price),
          stock: Number(p.stock),
          sales_count: p.sales_count ?? 0,
          image_urls: flattenImageUrls(p.image_urls).length > 0
            ? flattenImageUrls(p.image_urls)
            : (p.image_url ? flattenImageUrls(p.image_url) : [])
        }));

      this.products = [...merged, ...extraFromDb];
      // Marca que los productos ya vienen de la base (y no del catalogo fijo
      // del codigo): la caja solo guarda su copia offline a partir de aca.
      this.productsSyncedAt = new Date().toISOString();
      this.saveProductsToLocalStorage();
      this.notify();
    } catch (err) {
      console.warn('Supabase products fetch warning:', err);
    }
  }

  async fetchCategoriesFromSupabase() {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.from('categories').select('*');
      if (data && data.length > 0 && !error) {
        const alias1Row = data.find(item => item.id === '_config_alias1') || data.find(item => item.id === '_config_alias');
        const alias2Row = data.find(item => item.id === '_config_alias2');
        const holderRow = data.find(item => item.id === '_config_holder');
        const cuitRow = data.find(item => item.id === '_config_cuit');

        if (alias1Row?.name) this.transferAlias1 = alias1Row.name;
        if (alias2Row?.name) this.transferAlias2 = alias2Row.name;
        if (holderRow?.name) this.transferHolder = holderRow.name;
        if (cuitRow?.name) this.transferCuit = cuitRow.name;

        const catImgKeys = ['calzado', 'indumentaria', 'lenceria', 'bebes', 'blanqueria'];
        catImgKeys.forEach(k => {
          const row = data.find(item => item.id === `_config_cat_img_${k}`);
          if (row?.name) {
            this.categoryImages[k] = row.name;
          }
        });
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('dulcevalentin_category_images', JSON.stringify(this.categoryImages));
          } catch (e) {}
        }

        // Sorteo activo/desactivado
        const raffleRow = data.find(item => item.id === '_config_raffle_enabled');
        this.raffleEnabled = raffleRow?.name === 'true';
        if (typeof window !== 'undefined') {
          try { localStorage.setItem('dulcevalentin_raffle_enabled', String(this.raffleEnabled)); } catch (e) {}
        }

        // Banners del home
        const bannersRow = data.find(item => item.id === '_config_promo_banners');
        if (bannersRow?.name) {
          try {
            const parsed = JSON.parse(bannersRow.name);
            if (Array.isArray(parsed)) {
              this.promoBanners = normalizePromoBanners(parsed);
              if (typeof window !== 'undefined') {
                try { localStorage.setItem('dulcevalentin_promo_banners', JSON.stringify(this.promoBanners)); } catch (e) {}
              }
            }
          } catch (e) {}
        }

        // Leer badges personalizados del hero
        const heroBadgesRow = data.find(item => item.id === '_config_hero_badges');
        if (heroBadgesRow) {
          try {
            const rawMap = heroBadgesRow.name ? JSON.parse(heroBadgesRow.name) : null;
            if (rawMap && typeof rawMap === 'object') {
              this.products = this.products.map(p => {
                if (rawMap[p.id]) {
                  return { ...p, badge_text: rawMap[p.id] };
                }
                return p;
              });
              this.saveProductsToLocalStorage();
            }
          } catch (e) {}
        }

        const normStr = (str) => (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const catMap = new Map();

        data
          .filter(item => !item.id.startsWith('_config_') && item.id !== 'all' && normStr(item.name || item.id) !== 'todos los productos' && normStr(item.name || item.id) !== 'todos')
          .forEach(item => {
            const rawSubcats = Array.isArray(item.subcategories)
              ? item.subcategories
              : (typeof item.subcategories === 'string' ? JSON.parse(item.subcategories) : []);
            const cleanSubcats = rawSubcats.map(s => (s || '').trim()).filter(Boolean);

            const key = normStr(item.name || item.id);
            if (!key) return;

            if (!catMap.has(key)) {
              catMap.set(key, {
                id: item.id,
                name: item.name,
                subcategories: Array.from(new Set(cleanSubcats))
              });
            } else {
              const existing = catMap.get(key);
              const mergedSubcats = Array.from(new Set([
                ...(existing.subcategories || []),
                ...cleanSubcats
              ]));
              catMap.set(key, {
                ...existing,
                name: item.name && item.name.length >= existing.name.length ? item.name : existing.name,
                subcategories: mergedSubcats
              });
            }
          });

        this.categories = Array.from(catMap.values());
        this.notify();
      }
    } catch (err) {
      console.warn('Supabase categories fetch warning:', err);
    }
  }

  // Antes se leia primero el localStorage del navegador y recien despues lo
  // de la base: si el alias se cambiaba desde otro dispositivo, este
  // navegador seguia mostrando (y volvia a guardar) el valor viejo. Ahora
  // manda siempre lo que vino de Supabase.
  getTransferDetails() {
    return {
      alias1: this.transferAlias1 || '',
      alias2: this.transferAlias2 || '',
      holder: this.transferHolder || '',
      cuit: this.transferCuit || ''
    };
  }

  // Devuelve { ok, error } para que el panel avise si no se pudo guardar,
  // en vez de mostrar "guardado" aunque la base lo haya rechazado.
  async setTransferDetails({ alias1, alias2, holder, cuit }) {
    const current = this.getTransferDetails();
    const updated = {
      alias1: alias1 !== undefined ? (alias1 || '').trim().toLowerCase() : current.alias1,
      alias2: alias2 !== undefined ? (alias2 || '').trim().toLowerCase() : current.alias2,
      holder: holder !== undefined ? (holder || '').trim() : current.holder,
      cuit: cuit !== undefined ? (cuit || '').trim() : current.cuit
    };

    this.transferAlias1 = updated.alias1;
    this.transferAlias2 = updated.alias2;
    this.transferHolder = updated.holder;
    this.transferCuit = updated.cuit;

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('dulcevalentin_transfer_details', JSON.stringify(updated));
      } catch (e) {}
    }

    let result = { ok: true, error: null };
    if (supabase) {
      try {
        const { error } = await supabase.from('categories').upsert([
          { id: '_config_alias1', name: updated.alias1, subcategories: [] },
          { id: '_config_alias2', name: updated.alias2, subcategories: [] },
          { id: '_config_holder', name: updated.holder, subcategories: [] },
          { id: '_config_cuit', name: updated.cuit, subcategories: [] }
        ]);
        if (error) result = { ok: false, error };
      } catch (err) {
        result = { ok: false, error: err };
      }
      if (!result.ok) console.warn('Error guardando datos de transferencia:', result.error);
    }

    this.notify();
    return result;
  }

  getTransferAlias() {
    return this.getTransferDetails().alias1;
  }

  setTransferAlias(newAlias) {
    this.setTransferDetails({ alias1: newAlias });
  }

  // Visits Counter (Hoy / Semana / Mes / Total, via tabla page_visits)
  applyVisitStats(data) {
    if (!data || typeof data.total !== 'number') return;
    this.visitStats = { today: data.today || 0, week: data.week || 0, month: data.month || 0 };
    this.visitCount = data.total;
    this.visitsByRegion = Array.isArray(data.byRegion) ? data.byRegion : [];
    if (typeof window !== 'undefined') {
      localStorage.setItem('dulcevalentin_visit_count', data.total.toString());
      localStorage.setItem('dulcevalentin_visit_stats', JSON.stringify(this.visitStats));
      localStorage.setItem('dulcevalentin_visit_by_region', JSON.stringify(this.visitsByRegion));
    }
    this.notify();
  }

  recordVisit() {
    if (typeof window === 'undefined') return;
    try {
      if (!sessionStorage.getItem('dulcevalentin_visit_counted')) {
        sessionStorage.setItem('dulcevalentin_visit_counted', '1');
        fetch('/api/visit', { method: 'POST' })
          .then(res => (res.ok ? res.json() : null))
          .then(data => {
            if (data) this.applyVisitStats(data);
          })
          .catch(() => {});
      } else {
        this.fetchVisitCountFromSupabase();
      }
    } catch (e) {
      console.warn('Visit counter error:', e);
    }
  }

  async fetchVisitCountFromSupabase() {
    if (typeof window === 'undefined') return;
    try {
      const res = await fetch('/api/visit');
      if (res.ok) {
        const data = await res.json();
        if (data) this.applyVisitStats(data);
      }
    } catch (err) {}
  }

  getVisitCount() {
    if (typeof window !== 'undefined' && !this.visitCount) {
      this.visitCount = parseInt(localStorage.getItem('dulcevalentin_visit_count') || '0', 10);
    }
    return this.visitCount || 0;
  }

  getVisitStats() {
    if (typeof window !== 'undefined' && !this.visitStats) {
      try {
        this.visitStats = JSON.parse(localStorage.getItem('dulcevalentin_visit_stats') || 'null');
      } catch (e) {}
    }
    return this.visitStats || { today: 0, week: 0, month: 0 };
  }

  getVisitsByRegion() {
    if (typeof window !== 'undefined' && !this.visitsByRegion) {
      try {
        this.visitsByRegion = JSON.parse(localStorage.getItem('dulcevalentin_visit_by_region') || 'null');
      } catch (e) {}
    }
    return this.visitsByRegion || [];
  }

  getCategories() {
    const normStr = (str) => (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const categoryCounts = {};
    this.products.forEach(p => {
      if (p.category) {
        const key = normStr(p.category);
        categoryCounts[key] = (categoryCounts[key] || 0) + 1;
        categoryCounts[p.category] = (categoryCounts[p.category] || 0) + 1;
      }
    });

    const catMap = new Map();
    this.categories.forEach(c => {
      const key = normStr(c.name || c.id);
      if (!key) return;
      const count = categoryCounts[c.id] || categoryCounts[c.name] || categoryCounts[key] || 0;
      if (!catMap.has(key)) {
        catMap.set(key, {
          ...c,
          count
        });
      } else {
        const existing = catMap.get(key);
        const mergedSubcats = Array.from(new Set([
          ...(existing.subcategories || []),
          ...(c.subcategories || [])
        ]));
        catMap.set(key, {
          ...existing,
          subcategories: mergedSubcats,
          count: (existing.count || 0) + count
        });
      }
    });

    // Ultimo paso: aplicar los renombres y las bajas de subcategorias. Va aca
    // (y no en el fetch) porque este es el unico embudo por el que la UI ve las
    // categorias, vengan del catalogo de codigo o de Supabase — y el merge de
    // Supabase suma subcategorias pero nunca borra, asi que sin esto una
    // subcategoria dada de baja reaparece en cuanto la base la sigue teniendo.
    const cleaned = Array.from(catMap.values())
      .filter((c) => c.id !== 'all' && normStr(c.name || c.id) !== 'todos los productos' && normStr(c.name || c.id) !== 'todos')
      .map((c) => {
        const catName = c.name || c.id;
        const subs = (c.subcategories || [])
          .filter((sub) => !isRetiredSubcategory(catName, sub))
          .map((sub) => normalizeSubcategory(catName, sub));
        return { ...c, subcategories: Array.from(new Set(subs)) };
      });

    return [
      { id: 'all', name: 'Todos los Productos', count: this.products.length },
      ...cleaned
    ];
  }

  addCategory(name, initialSubcategories = []) {
    const cleanName = name.trim();
    if (!cleanName) return;

    const existingIndex = this.categories.findIndex(c => c.id.toLowerCase() === cleanName.toLowerCase() || c.name.toLowerCase() === cleanName.toLowerCase());

    const subcats = Array.isArray(initialSubcategories) 
      ? initialSubcategories.map(s => s.trim()).filter(Boolean)
      : initialSubcategories.split(',').map(s => s.trim()).filter(Boolean);

    let catObj;
    if (existingIndex >= 0) {
      const existing = this.categories[existingIndex];
      const mergedSubcats = Array.from(new Set([...(existing.subcategories || []), ...subcats]));
      catObj = { ...existing, subcategories: mergedSubcats };
      this.categories[existingIndex] = catObj;
    } else {
      catObj = {
        id: cleanName,
        name: cleanName,
        subcategories: Array.from(new Set(subcats))
      };
      this.categories.push(catObj);
    }

    this.notify();

    if (supabase) {
      supabase.from('categories').upsert({
        id: catObj.id,
        name: catObj.name,
        subcategories: catObj.subcategories
      }).then(() => {}).catch(() => {});
    }
  }

  addSubcategory(categoryId, subcategoryName) {
    const subClean = subcategoryName.trim();
    if (!subClean) return;

    const catIndex = this.categories.findIndex(c => c.id === categoryId || c.name === categoryId);
    if (catIndex < 0) return;

    const cat = this.categories[catIndex];
    const subcats = cat.subcategories || [];
    if (!subcats.includes(subClean)) {
      const updatedSubcats = [...subcats, subClean];
      const updatedCat = { ...cat, subcategories: updatedSubcats };
      this.categories[catIndex] = updatedCat;
      this.notify();

      if (supabase) {
        supabase.from('categories').upsert({
          id: updatedCat.id,
          name: updatedCat.name,
          subcategories: updatedCat.subcategories
        }).then(() => {}).catch(() => {});
      }
    }
  }

  deleteSubcategory(categoryId, subcategoryName) {
    const catIndex = this.categories.findIndex(c => c.id === categoryId || c.name === categoryId);
    if (catIndex < 0) return;

    const cat = this.categories[catIndex];
    const updatedSubcats = (cat.subcategories || []).filter(s => s !== subcategoryName);
    const updatedCat = { ...cat, subcategories: updatedSubcats };
    this.categories[catIndex] = updatedCat;
    this.notify();

    if (supabase) {
      supabase.from('categories').upsert({
        id: updatedCat.id,
        name: updatedCat.name,
        subcategories: updatedCat.subcategories
      }).then(() => {}).catch(() => {});
    }
  }

  deleteCategory(categoryId) {
    this.categories = this.categories.filter(c => c.id !== categoryId && c.name !== categoryId);
    this.notify();

    if (supabase) {
      supabase.from('categories').delete().eq('id', categoryId).then(() => {}).catch(() => {});
    }
  }

  subscribe(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  notify() {
    this.listeners.forEach(listener => listener());
  }

  getProducts() {
    return this.products;
  }

  getProductById(id) {
    return this.products.find(p => p.id === id);
  }

  getTopSellingProduct() {
    return [...this.products]
      .filter(p => p.is_active !== false)
      .sort((a, b) => b.sales_count - a.sales_count)[0];
  }

  getOffers() {
    return this.products.filter(p => p.is_offer && p.is_active !== false);
  }

  getFeaturedOffer() {
    return this.products.find(p => p.is_featured && p.is_active !== false) || null;
  }

  // Solo puede haber UNA oferta destacada a la vez (para que no se pierda
  // entre las demas), asi que al marcar una nueva se desmarca la anterior.
  async setFeaturedProduct(id) {
    const previousFeatured = this.products.find(p => p.is_featured && p.id !== id);
    if (previousFeatured) {
      await this.updateProduct(previousFeatured.id, { is_featured: false });
    }
    await this.updateProduct(id, { is_featured: true });
  }

  async unsetFeaturedProduct(id) {
    await this.updateProduct(id, { is_featured: false });
  }

  // Stock & Price Updates
  async updateProduct(id, updates) {
    const existingP = this.products.find(p => p.id === id);
    const updatedP = existingP ? { ...existingP, ...updates } : updates;

    // dbUpdates es SOLO lo que realmente cambia, nunca el producto
    // "fusionado" completo: mandar el objeto entero de vuelta (como se hacia
    // antes) rompe el UPDATE real, porque incluye "search_vector" -- una
    // columna GENERATED ALWAYS de Postgres que no se puede escribir a mano.
    // Supabase devuelve 400 en ese caso. Esto no se habia notado porque esta
    // llamada nunca llegaba a ejecutarse de verdad (ver comentario de mas
    // abajo sobre la service role key rota).
    const dbUpdates = { ...updates };
    delete dbUpdates.code;

    // Sincronizar image_urls y image_url (portada)
    const hasIncomingArray = updates.image_urls !== undefined || Array.isArray(updates.image_url);
    if (hasIncomingArray) {
      const incoming = updates.image_urls !== undefined ? updates.image_urls : updates.image_url;
      const cleanUrls = flattenImageUrls(incoming).filter(u => u && u !== '/logo.png');
      updatedP.image_urls = cleanUrls;
      dbUpdates.image_urls = cleanUrls;
      const cover = cleanUrls[0] || null;
      updatedP.image_url = cover;
      dbUpdates.image_url = cover;
    } else if (updates.image_url !== undefined && typeof updates.image_url === 'string') {
      const single = updates.image_url.trim();
      if (!single || single === '/logo.png') {
        updatedP.image_url = null;
        dbUpdates.image_url = null;
      } else {
        const currentList = Array.isArray(existingP?.image_urls) ? flattenImageUrls(existingP.image_urls) : [];
        const nextList = [single, ...currentList.filter(u => u !== single)];
        updatedP.image_url = single;
        dbUpdates.image_url = single;
        updatedP.image_urls = nextList;
        dbUpdates.image_urls = nextList;
      }
    }

    if (updatedP.price !== undefined) updatedP.price = Number(updatedP.price);
    if (updatedP.wholesale_price !== undefined) updatedP.wholesale_price = Number(updatedP.wholesale_price);
    if (dbUpdates.price !== undefined) dbUpdates.price = Number(dbUpdates.price);
    if (dbUpdates.wholesale_price !== undefined) dbUpdates.wholesale_price = Number(dbUpdates.wholesale_price);

    // Si cambian talles o colores, auto-generar códigos de barra para las nuevas variantes
    if (updates.sizes !== undefined || updates.stock_per_size !== undefined || updates.colors !== undefined || updates.color_stock !== undefined) {
      const fullBarcodes = ensureBarcodesForProduct(updatedP);
      updatedP.barcodes = fullBarcodes;
      dbUpdates.barcodes = fullBarcodes;
    }

    this.products = this.products.map(p => p.id === id ? updatedP : p);
    this.saveProductsToLocalStorage();
    this.notify();

    // Se escribe DIRECTO a Supabase con el cliente autenticado del admin
    // (la tabla "products" tiene politicas RLS que permiten UPDATE a
    // cualquier usuario "authenticated", y el admin ya inicia sesion con
    // Supabase Auth). Antes esto pasaba por /api/admin/products, una ruta
    // de servidor que depende de SUPABASE_SERVICE_ROLE_KEY -- variable que
    // quedo como placeholder sin completar tanto en local como en Vercel,
    // asi que esa ruta siempre devolvia "Invalid API key" y el cambio
    // JAMAS llegaba a la base real: solo quedaba en este estado en memoria
    // + localStorage de ese navegador, dando la falsa impresion de que se
    // habia guardado (hasta que se entraba desde otro dispositivo/navegador
    // y se veia el valor viejo). Afecta a TODO lo que pasa por updateProduct:
    // precios, stock, ofertas/destacados/nuevo, talles y colores, imagenes.
    // Devuelve { ok, error } para que quien llama pueda avisar si la base
    // rechazo el cambio (los llamados viejos lo ignoran y siguen igual).
    let result = { ok: true, error: null };
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('products')
          .update(dbUpdates)
          .eq('id', id)
          .select();

        if (error) {
          console.warn('Supabase updateProduct error:', error);
          result = { ok: false, error };
        } else if (!Array.isArray(data) || data.length === 0) {
          // RLS o sesion vencida: el UPDATE no toco ninguna fila.
          result = { ok: false, error: new Error('No se actualizó ninguna fila (¿sesión vencida?)') };
        } else if (Array.isArray(data) && data.length > 0) {
          const freshFromDb = data[0];
          const normalized = {
            ...freshFromDb,
            price: Number(freshFromDb.price),
            wholesale_price: Number(freshFromDb.wholesale_price),
            stock: Number(freshFromDb.stock)
          };
          this.products = this.products.map(p => p.id === id ? { ...p, ...normalized } : p);
          this.saveProductsToLocalStorage();
          this.notify();
        }
      } catch (err) {
        console.warn('Supabase updateProduct error:', err);
        result = { ok: false, error: err };
      }
    }
    return result;
  }

  updateStock(id, newStock) {
    const parsedStock = Math.max(0, parseInt(newStock, 10) || 0);
    const updates = { stock: parsedStock };
    const product = this.products.find(p => p.id === id);

    // Si el producto tiene un único talle y un único color (ej. SURTIDO / VARIOS),
    // sincronizamos también esa variante para que "Queda" y "Talles y Colores" no queden desfasados.
    if (product) {
      const sizes = Array.isArray(product.sizes) ? product.sizes : [];
      if (sizes.length === 1) {
        const onlySize = sizes[0];
        const rawEntry = product.stock_per_size?.[onlySize];
        const entryColors = (rawEntry && typeof rawEntry === 'object' && Array.isArray(rawEntry.colors) && rawEntry.colors.length > 0)
          ? rawEntry.colors
          : (Array.isArray(product.colors) ? product.colors : []);

        if (entryColors.length <= 1) {
          const onlyColor = entryColors[0];
          const nextEntry = {
            ...(rawEntry && typeof rawEntry === 'object' ? rawEntry : {}),
            stock: parsedStock
          };
          if (onlyColor) {
            nextEntry.colors = [onlyColor];
            nextEntry.color_stock = { [onlyColor]: parsedStock };
          }
          updates.stock_per_size = {
            ...(product.stock_per_size || {}),
            [onlySize]: nextEntry
          };
        }
      } else if (sizes.length === 0 && product.color_stock && typeof product.color_stock === 'object') {
        const colorKeys = Object.keys(product.color_stock);
        if (colorKeys.length === 1) {
          updates.color_stock = { [colorKeys[0]]: parsedStock };
        }
      }
    }

    return this.updateProduct(id, updates);
  }

  // Elimina un producto definitivamente de la base y del estado local
  async deleteProduct(id) {
    if (!id) return { ok: false, error: new Error('ID de producto requerido') };

    this.products = this.products.filter(p => p.id !== id);
    this.saveProductsToLocalStorage();
    this.notify();

    let result = { ok: true, error: null };
    if (supabase) {
      try {
        const { error } = await supabase
          .from('products')
          .delete()
          .eq('id', id);

        if (error) {
          console.warn('Supabase deleteProduct error:', error);
          result = { ok: false, error };
        }
      } catch (err) {
        console.warn('Supabase deleteProduct error:', err);
        result = { ok: false, error: err };
      }
    }
    return result;
  }

  // Actualiza la imagen de una de las 4 categorías principales del home
  async updateCategoryImage(groupId, imageUrl) {
    if (!groupId) return;
    const finalUrl = (imageUrl || '').trim();
    this.categoryImages = {
      ...this.categoryImages,
      [groupId]: finalUrl
    };
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('dulcevalentin_category_images', JSON.stringify(this.categoryImages));
      } catch (e) {}
    }
    this.notify();

    if (supabase) {
      try {
        await supabase.from('categories').upsert({
          id: `_config_cat_img_${groupId}`,
          name: finalUrl,
          subcategories: []
        });
      } catch (err) {
        console.warn('Error guardando imagen de categoría en Supabase:', err);
      }
    }
  }

  getCategoryImage(groupId) {
    return this.categoryImages?.[groupId] || '';
  }

  getCategoryImages() {
    return { ...this.categoryImages };
  }

  isRaffleEnabled() {
    return this.raffleEnabled === true;
  }

  // Prende/apaga el sorteo (solo el admin puede escribir en categories).
  async setRaffleEnabled(enabled) {
    const value = Boolean(enabled);
    const previous = this.raffleEnabled;
    this.raffleEnabled = value;
    this.notify();
    if (!supabase) return { ok: true, error: null };
    const { error } = await supabase.from('categories').upsert({
      id: '_config_raffle_enabled',
      name: String(value),
      subcategories: []
    });
    if (error) {
      this.raffleEnabled = previous;
      this.notify();
      return { ok: false, error };
    }
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('dulcevalentin_raffle_enabled', String(value)); } catch (e) {}
    }
    return { ok: true, error: null };
  }

  getPromoBanners() {
    return this.promoBanners.map((b) => ({ ...b }));
  }

  // Guarda los 2 banners del home (solo el admin: la tabla categories solo
  // acepta escrituras de usuarios autenticados). Devuelve { ok, error }.
  async setPromoBanners(banners) {
    const clean = normalizePromoBanners(banners);
    this.promoBanners = clean;
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('dulcevalentin_promo_banners', JSON.stringify(clean)); } catch (e) {}
    }
    this.notify();
    if (!supabase) return { ok: true, error: null };
    const { error } = await supabase.from('categories').upsert({
      id: '_config_promo_banners',
      name: JSON.stringify(clean),
      subcategories: []
    });
    return { ok: !error, error };
  }

  // Asigna o quita una etiqueta personalizada a un producto (para carrusel de Liquidación / Nuevos Ingresos)
  async setProductHeroBadge(productId, badgeText) {
    const prod = this.products.find(p => p.id === productId);
    if (!prod) return;

    const trimmedBadge = badgeText ? String(badgeText).trim() : '';

    const updates = { badge_text: trimmedBadge || null };
    if (trimmedBadge) {
      if (trimmedBadge.toLowerCase().includes('nuevo')) {
        updates.is_new = true;
      } else {
        updates.is_offer = true;
      }
    }

    this.products = this.products.map(p => p.id === productId ? { ...p, ...updates } : p);
    this.saveProductsToLocalStorage();
    this.notify();

    if (supabase) {
      try {
        // Actualizar flags en la tabla products
        const dbProductUpdates = {};
        if (updates.is_offer !== undefined) dbProductUpdates.is_offer = updates.is_offer;
        if (updates.is_new !== undefined) dbProductUpdates.is_new = updates.is_new;

        if (Object.keys(dbProductUpdates).length > 0) {
          await supabase.from('products').update(dbProductUpdates).eq('id', productId);
        }

        // Guardar el mapa de badges en la fila _config_hero_badges
        const badgesMap = {};
        this.products.forEach(p => {
          if (p.badge_text) badgesMap[p.id] = p.badge_text;
        });

        await supabase.from('categories').upsert({
          id: '_config_hero_badges',
          name: JSON.stringify(badgesMap),
          subcategories: []
        });
      } catch (err) {
        console.warn('Error guardando hero badge en Supabase:', err);
      }
    }
  }

  async removeProductHeroBadge(productId) {
    await this.setProductHeroBadge(productId, null);
  }

  // Usado en el checkout (cliente anonimo). Actualiza el estado local al
  // instante para la UI, y persiste el descuento real en la base via una
  // funcion SQL atomica (evita vender de mas con compras simultaneas y no
  // requiere que el cliente tenga permiso de UPDATE directo sobre products).
  // Devuelve true si se pudo descontar, false si la funcion de la base
  // avisa que ya no habia stock suficiente (dos compras casi simultaneas
  // del ultimo/anteultimo producto) — createOrder usa este resultado para
  // marcar el pedido como "stock_issue" en vez de dejarlo pasar en silencio.
  // size/color (opcionales): si vienen, tambien se descuenta ese talle/color
  // (decrement_variant_stock); sin ellos baja solo el total como antes.
  async decrementStockAfterSale(id, qty, size = null, color = null) {
    if (!qty || qty <= 0) return true;

    const prod = this.products.find(p => p.id === id);
    if (!prod) return false;
    const currentStock = Number(prod.stock) || 0;
    if (currentStock <= 0) return false;

    const newStock = Math.max(0, currentStock - qty);
    this.products = this.products.map(p => {
      if (p.id !== id) return p;
      return {
        ...p,
        stock: newStock,
        sales_count: (p.sales_count || 0) + qty
      };
    });
    this.saveProductsToLocalStorage();
    this.notify();

    if (supabase) {
      try {
        const { data, error } = await supabase.rpc('decrement_variant_stock', { p_product_id: id, p_size: size || null, p_color: color || null, p_qty: qty });
        if (error) {
          console.warn('Stock decrement warning:', error);
          await supabase.from('products').update({ stock: newStock }).eq('id', id);
          return true;
        }
        return data !== false;
      } catch (err) {
        console.warn('Stock decrement warning:', err);
        return true;
      }
    }
    return true;
  }

  // Reversa de decrementStockAfterSale: se llama cuando un pedido se
  // cancela, para devolver el stock que se habia descontado al crearlo
  // (el descuento pasa al crear el pedido, no cuando se aprueba el pago).
  restoreStockAfterCancel(id, qty, size = null, color = null) {
    if (!qty || qty <= 0) return;

    this.products = this.products.map(p => {
      if (p.id !== id) return p;
      return {
        ...p,
        stock: (p.stock || 0) + qty,
        sales_count: Math.max(0, (p.sales_count || 0) - qty)
      };
    });
    this.saveProductsToLocalStorage();
    this.notify();

    if (supabase) {
      supabase.rpc('restore_variant_stock', { p_product_id: id, p_size: size || null, p_color: color || null, p_qty: qty }).then(() => {}).catch(() => {});
    }
  }

  updatePrice(id, newPrice, newWholesalePrice) {
    this.updateProduct(id, { 
      price: parseFloat(newPrice) || 0, 
      wholesale_price: parseFloat(newWholesalePrice) || 0 
    });
  }

  updatePricesByPercentage(productIds, percentage, applyToList = true, applyToWholesale = true) {
    const pct = parseFloat(percentage);
    if (isNaN(pct) || pct === 0) return;

    const targetIds = Array.isArray(productIds) && productIds.length > 0 
      ? new Set(productIds) 
      : null;

    const factor = 1 + (pct / 100);
    const updatedProductsList = [];

    this.products = this.products.map(p => {
      if (targetIds && !targetIds.has(p.id)) return p;

      const newPrice = applyToList ? Math.round(p.price * factor) : p.price;
      const newWholesalePrice = applyToWholesale ? Math.round(p.wholesale_price * factor) : p.wholesale_price;

      const updatedP = { ...p, price: newPrice, wholesale_price: newWholesalePrice };
      updatedProductsList.push({ id: p.id, price: newPrice, wholesale_price: newWholesalePrice });
      return updatedP;
    });

    this.saveProductsToLocalStorage();
    this.notify();

    // Mismo motivo que en updateProduct: se escribe directo con el cliente
    // autenticado en vez de pasar por la ruta de servidor rota (service role
    // key sin completar). Ademas se manda SOLO {id, price, wholesale_price}
    // por producto (nunca la fila completa vieja "p" en memoria): un upsert
    // con la fila entera pisaria "search_vector" (columna GENERATED ALWAYS
    // de Postgres) y Supabase devuelve 400 en cada guardado.
    if (supabase && updatedProductsList.length > 0) {
      Promise.all(
        updatedProductsList.map(({ id, price, wholesale_price }) =>
          supabase.from('products').update({ price, wholesale_price }).eq('id', id)
        )
      ).then((results) => {
        const failed = results.filter((r) => r.error);
        if (failed.length > 0) console.warn('Supabase bulk price update errors:', failed.map((r) => r.error));
      }).catch((err) => console.warn('Supabase bulk price update error:', err));
    }
  }

  // User Authentication
  //
  // El telefono es la identidad de la cuenta (no hay email/usuario), asi
  // que se normaliza ANTES de guardarlo o compararlo (ver phoneUtils.js):
  // no importa si lo tipean con espacios, guiones, +54, 0 o 15 adelante —
  // "0341 15-555-1234" y "+54 9 3415551234" tienen que ser la MISMA cuenta,
  // nunca dos cuentas separadas que se crucen entre si.
  // Club Mayorista: registro sin contraseña (2026-09). La dueña decidió que
  // para un mayorista pedirle que recuerde una clave es más friccion que
  // valor, y el checkout de todas formas siempre pide el teléfono — así que
  // el teléfono ES la cuenta. `password` sigue existiendo como columna
  // NOT NULL en `wholesale_clients` por compatibilidad de esquema, pero acá
  // se guarda un valor de relleno que nunca se usa para validar nada.
  registerUser(userData) {
    const normalizedPhone = normalizePhone(userData.phone) || userData.phone || '';
    const user = {
      name: userData.name,
      dni: userData.dni,
      phone: normalizedPhone,
      locality: userData.locality,
      role: 'client',
      created_at: new Date().toISOString()
    };
    this.currentUser = user;
    if (typeof window !== 'undefined') {
      localStorage.setItem('dulcevalentin_current_user', JSON.stringify(user));
    }

    const existingIdx = this.clients.findIndex(c => normalizePhone(c.phone) === normalizedPhone);
    if (existingIdx >= 0) {
      this.clients[existingIdx] = { ...this.clients[existingIdx], ...user };
    } else {
      this.clients.unshift(user);
    }

    // Se registra via /api/club (ya no hay acceso directo a la base desde el
    // navegador). Si el telefono ya tenia cuenta, el servidor no la pisa.
    if (typeof window !== 'undefined') {
      fetch('/api/club', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', phone: user.phone, name: user.name, dni: user.dni, locality: user.locality })
      }).catch((err) => console.warn('Client register warning:', err));
    }
    this.notify();
    return user;
  }

  // Boletos del sorteo del propio cliente, buscados solo por teléfono (para
  // que los pueda ver el/ella mismo/a desde el banner del Club Mayorista,
  // no solo una vez en la pantalla de confirmación del pedido).
  async fetchMyRaffleTicketCount(phone) {
    const normalizedPhone = normalizePhone(phone) || '';
    if (normalizedPhone.length < 8) return 0;
    try {
      const res = await fetch('/api/club', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'tickets', phone: normalizedPhone })
      });
      const data = await res.json();
      return Number(data.count) || 0;
    } catch (err) {
      console.warn('fetchMyRaffleTicketCount warning:', err);
      return 0;
    }
  }
  // Chequea contra la base si un telefono ya tiene cuenta mayorista (para el
  // paso 1 del modal: "solo con tu WhatsApp"). Devuelve los datos del
  // cliente si existe, o null si es la primera vez que entra con ese numero
  // (en ese caso el modal le pide completar Nombre/DNI/Localidad una vez).
  async findClientByPhone(phone) {
    const normalizedPhone = normalizePhone(phone) || '';
    if (normalizedPhone.length < 8) return null;
    // El servidor solo devuelve nombre y localidad (nunca el DNI); si hace
    // falta para un pedido, /api/orders lo completa con lo guardado.
    const res = await fetch('/api/club', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lookup', phone: normalizedPhone })
    });
    if (!res.ok) throw new Error('lookup failed');
    const data = await res.json();
    return data.client ? { ...data.client, phone: normalizedPhone } : null;
  }
  // Reconoce a un cliente que ya tiene cuenta, solo con el teléfono — ya no
  // se pide/valida contraseña (ver comentario en registerUser). Se llama
  // desde el modal DESPUES de confirmar con findClientByPhone que el
  // teléfono existe, así que acá alcanza con el teléfono.
  // `knownClient`: cuando el modal ya llamó a findClientByPhone y tiene los
  // datos a mano (name/dni/locality), se los pasa acá para no perderlos —
  // this.clients normalmente está vacío para un visitante cualquiera
  // (esa lista solo se llena del lado admin), así que sin este dato
  // caeríamos siempre en el nombre genérico "Cliente Mayorista".
  loginUser(phone, knownClient = null) {
    const normalizedPhone = normalizePhone(phone) || phone;
    const existingClient = knownClient || this.clients.find(c => normalizePhone(c.phone) === normalizedPhone);
    const user = existingClient
      ? { ...existingClient, phone: normalizedPhone, role: existingClient.role || 'client' }
      : {
          name: 'Cliente Mayorista',
          phone: normalizedPhone,
          role: 'client',
          created_at: new Date().toISOString()
        };

    this.currentUser = user;
    if (typeof window !== 'undefined') {
      localStorage.setItem('dulcevalentin_current_user', JSON.stringify(user));
    }
    this.notify();
    return user;
  }

  logout() {
    this.currentUser = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('dulcevalentin_current_user');
    }
    this.notify();
  }

  bulkInsertProducts(productsList) {
    if (!Array.isArray(productsList) || productsList.length === 0) return 0;

    // Codigo correlativo automatico para lo que se importe sin traer uno
    // propio (ej: un CSV sin columna de codigo) — asi ningun producto
    // nuevo queda sin codigo para buscar/imprimir en etiquetas, como pasaba
    // antes de agregar la columna `code` a la base.
    const usedCodes = new Set(
      this.products.map((p) => p.code).filter(Boolean)
    );
    let nextNumericCode = this.products.reduce((max, p) => {
      const n = parseInt(p.code, 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 0) + 1;
    const generateCode = () => {
      let code = String(nextNumericCode).padStart(4, '0');
      while (usedCodes.has(code)) {
        nextNumericCode += 1;
        code = String(nextNumericCode).padStart(4, '0');
      }
      nextNumericCode += 1;
      usedCodes.add(code);
      return code;
    };

    const newFormattedProducts = productsList.map((item, idx) => {
      const wholesale_price = parseFloat(item.wholesale_price || item.precio_mayorista || item.price || item.precio || item.precio_lista) || 0;
      const price = wholesale_price;

      const categoryName = (item.category || item.categoria || 'General').trim();
      const subcategoryName = (item.subcategory || item.subcategoria || '').trim();

      if (categoryName && categoryName !== 'General') {
        this.addCategory(categoryName, subcategoryName ? [subcategoryName] : []);
      }

      const providedCode = (item.code || item.codigo || '').toString().trim();
      const code = providedCode || generateCode();
      if (providedCode) usedCodes.add(providedCode);

      const prod = {
        id: item.id || `p-${Date.now()}-${idx}-${Math.floor(Math.random()*1000)}`,
        code,
        name: (item.name || item.nombre || 'Producto Importado').trim(),
        category: categoryName,
        subcategory: subcategoryName,
        price,
        wholesale_price,
        stock: parseInt(item.stock, 10) || 0,
        sales_count: 0,
        image_url: (item.image_url || item.imagen || item.url_imagen || '/logo.png').trim(),
        image_urls: Array.isArray(item.image_urls) && item.image_urls.length > 0 
          ? item.image_urls.filter(Boolean) 
          : [(item.image_url || item.imagen || item.url_imagen || '/logo.png').trim()],
        description: (item.description || item.descripcion || '').trim(),
        is_offer: Boolean(item.is_offer),
        is_top_seller: false
      };
      prod.barcodes = ensureBarcodesForProduct(prod);
      return prod;
    });

    this.products = [...newFormattedProducts, ...this.products];
    this.notify();

    if (supabase) {
      supabase.from('products').upsert(newFormattedProducts).then(() => {}).catch(() => {});
    }

    return newFormattedProducts.length;
  }

  // Alta de UN solo producto desde el panel (tab "Nuevo Producto"). Mismo
  // generador de codigo correlativo que bulkInsertProducts, para que un
  // producto cargado a mano y uno importado por CSV nunca choquen de codigo
  // (ademas hay un indice unico en la base como ultima red de seguridad).
  async createProduct(data) {
    const usedCodes = new Set(this.products.map((p) => p.code).filter(Boolean));
    const requestedCode = data.code ? String(data.code).trim() : '';
    let code;

    if (requestedCode && !usedCodes.has(requestedCode)) {
      code = requestedCode;
    } else {
      let nextNumericCode = this.products.reduce((max, p) => {
        const n = parseInt(p.code, 10);
        return Number.isFinite(n) && n > max ? n : max;
      }, 0) + 1;
      code = String(nextNumericCode).padStart(4, '0');
      while (usedCodes.has(code)) {
        nextNumericCode += 1;
        code = String(nextNumericCode).padStart(4, '0');
      }
    }

    const categoryName = (data.category || '').trim();
    const subcategoryName = (data.subcategory || '').trim();
    if (categoryName) {
      this.addCategory(categoryName, subcategoryName ? [subcategoryName] : []);
    }

    const wholesale_price = Number(data.wholesale_price) || 0;
    // Precio minorista (por menor en el local). Si no viene, igual al mayorista
    // como siempre. Antes se pisaba siempre con el mayorista.
    const retail_price = Number(data.price) > 0 ? Number(data.price) : wholesale_price;
    const sizes = Array.isArray(data.sizes) ? data.sizes.map((s) => s.trim()).filter(Boolean) : [];
    const colors = Array.isArray(data.colors) ? data.colors.map((c) => c.trim()).filter(Boolean) : [];
    const stock = parseInt(data.stock, 10) || 0;

    let stock_per_size = {};
    if (data.stock_per_size && typeof data.stock_per_size === 'object' && Object.keys(data.stock_per_size).length > 0) {
      stock_per_size = data.stock_per_size;
    } else {
      const stockPerColor = Math.max(1, colors.length > 0 ? Math.floor(stock / colors.length) : stock);
      sizes.forEach((s) => {
        stock_per_size[s] = {
          stock: stockPerColor,
          colors: colors.length > 0 ? [...colors] : ['Surtido']
        };
      });
    }

    // Multiples imagenes: toma image_urls si viene un array, y si solo viene image_url arma el array
    const rawUrls = Array.isArray(data.image_urls) ? data.image_urls.filter(Boolean) : [];
    if (rawUrls.length === 0 && data.image_url) {
      rawUrls.push(data.image_url.trim());
    }
    const coverImage = rawUrls[0] || (data.image_url || '').trim() || '/logo.png';
    const finalImageUrls = rawUrls.length > 0 ? rawUrls : [coverImage];

    const isPromo = data.exempt_from_min3 !== undefined
      ? Boolean(data.exempt_from_min3)
      : ((categoryName || '').toUpperCase().includes('PROMO') ||
         /\b2X|\b3X|PROMO|COMBO|PACK/i.test(data.name || ''));

    const newProduct = {
      id: `p-${code}`,
      code,
      name: (data.name || '').trim() || 'Producto sin nombre',
      category: categoryName || 'General',
      subcategory: subcategoryName,
      description: (data.description || '').trim(),
      price: retail_price,
      wholesale_price,
      stock,
      stock_per_size,
      sizes,
      colors,
      image_url: coverImage,
      image_urls: finalImageUrls,
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : true,
      is_new: data.is_new !== undefined ? Boolean(data.is_new) : true,
      is_offer: false,
      is_featured: false,
      is_top_seller: false,
      exempt_from_min3: isPromo,
      sales_count: 0,
      barcodes: data.barcodes && typeof data.barcodes === 'object' ? data.barcodes : null
    };

    if (!newProduct.barcodes || Object.keys(newProduct.barcodes).length === 0) {
      newProduct.barcodes = ensureBarcodesForProduct(newProduct);
    }

    this.products = [newProduct, ...this.products];
    this.saveProductsToLocalStorage();
    this.notify();

    if (supabase) {
      const { error } = await supabase.from('products').insert(newProduct);
      if (error) throw error;
    }

    return newProduct;
  }

  // Create Order & Generate Raffle Tickets for REGISTERED purchases >= $50.000
  // setActiveOrder=false para pedidos armados por el admin (no es la sesion
  // del cliente, no tiene que pisarle el "pedido activo" del carrito propio).
  //
  // Es async: antes los boletos se armaban con Math.random() en el
  // navegador sin guardarse en ningun lado (la base ni siquiera tenia
  // columna para eso), asi que se perdian al recargar y nada impedia que
  // dos boletos distintos terminaran con el mismo numero. Ahora el pedido
  // se guarda primero en Supabase y despues se le piden los boletos a una
  // funcion de la base (assign_raffle_tickets) que los reserva de una tabla
  // con clave primaria 1-10000: fisicamente no puede repetirse un numero.
  async createOrder(cartItems, clientDetails, { setActiveOrder = true } = {}) {
    const cartTotal = cartItems.reduce((sum, item) => {
      // Se usa el precio "congelado" al momento de agregar al carrito
      // (item.product.unit_price) en vez de releer el precio vigente del
      // producto: si el precio ya varia por talle (price_per_size) esto es
      // obligatorio para cobrar el que corresponde a CADA talle elegido, y
      // de paso evita que el total cambie solo si el admin edita un precio
      // mientras el cliente ya tiene el carrito armado.
      const itemPrice = item.product.unit_price != null
        ? item.product.unit_price
        : getProductPrice(item.product, item.product.selectedSize);
      return sum + (itemPrice * item.quantity);
    }, 0);
    // Baucher/credito otorgado por el admin (ej: producto faltante en un
    // pedido anterior), atado al telefono del cliente. Se descuenta del
    // total sin bajar de $0.
    const discountApplied = Math.min(cartTotal, Math.max(0, clientDetails.voucherAmount || 0));
    const total = cartTotal - discountApplied;

    // Telefono SIEMPRE normalizado (solo digitos, ultimos 10) antes de
    // guardarlo o usarlo para identificar al cliente: "011 15-5512-3456",
    // "+54 9 1155123456" y "1155123456" tienen que ser la MISMA cuenta.
    const normalizedPhone = normalizePhone(clientDetails.phone) || clientDetails.phone || '';

    // Raffle Tickets are strictly assigned ONLY to REGISTERED users
    const isRegisteredUser = Boolean(clientDetails.isRegistered || this.currentUser);
    const raffleTicketsCount = (isRegisteredUser && total >= 50000)
      ? Math.floor(total / 50000)
      : 0;

    // Descuenta stock de forma atomica ANTES de guardar el pedido (no
    // despues, como era antes): asi si no alcanza porque dos compras
    // casi simultaneas se pisaron en el ultimo/anteultimo producto, el
    // pedido ya nace marcado con stock_issue y aparece resaltado en
    // Pedidos del admin, en vez de que el admin se entere solo si mira el
    // stock del producto por separado. Los items "fuera de catalogo"
    // Validación estricta previa: si cualquier producto no tiene stock disponible, abortar inmediatamente
    for (const item of cartItems) {
      const prod = this.products.find(p => p.id === item.product?.id);
      if (prod) {
        const available = item.product?.selectedSize
          ? getProductStockForSizeColor(prod, item.product.selectedSize, item.product.selectedColor)
          : Number(prod.stock) || 0;
        if (available <= 0 || item.quantity > available) {
          throw new Error(`El producto "${prod.name}" ${item.product?.selectedSize ? `(Talle ${item.product.selectedSize})` : ''} no cuenta con stock suficiente disponible (disponibles: ${Math.max(0, available)}, solicitados: ${item.quantity}).`);
        }
      }
    }

    const deductedStock = {};
    const stockIssues = [];
    for (const item of cartItems) {
      if (this.products.some(p => p.id === item.product.id)) {
        const ok = await this.decrementStockAfterSale(item.product.id, item.quantity, item.product.selectedSize, item.product.selectedColor);
        if (ok) {
          deductedStock[item.product.id] = (deductedStock[item.product.id] || 0) + item.quantity;
        } else {
          stockIssues.push({
            id: item.product.id,
            name: item.product.name,
            requested: item.quantity
          });
        }
      }
    }
    const hasStockIssue = stockIssues.length > 0;

    const order = {
      id: 'ORD-' + Math.floor(100000 + Math.random() * 900000),
      client_name: clientDetails.name,
      client_phone: normalizedPhone,
      client_dni: clientDetails.dni,
      client_locality: clientDetails.locality,
      client_address: clientDetails.address || '',
      client_postal_code: clientDetails.postalCode || '',
      client_floor_apt: clientDetails.floorApt || '',
      delivery_method: clientDetails.deliveryMethod,
      receipt_url: clientDetails.receiptUrl || null,
      items: cartItems,
      total_amount: total,
      is_wholesale: true,
      discount_applied: discountApplied,
      voucher_id: clientDetails.voucherId || null,
      raffle_tickets: [],
      is_registered: isRegisteredUser,
      created_at: new Date().toISOString(),
      status: 'pendiente',
      stock_issue: hasStockIssue,
      stock_issue_detail: hasStockIssue ? stockIssues : null,
      deducted_stock: deductedStock
    };

    // El pedido se guarda en Supabase ANTES de pedir los boletos: el
    // sorteo los ata a un order_id real (clave foranea a `orders`), asi
    // nunca puede quedar un boleto asignado a un pedido que en los hechos
    // no se llego a guardar.
    if (supabase) {
      const { error: orderErr } = await supabase.from('orders').insert({
        id: order.id,
        client_name: order.client_name,
        client_phone: order.client_phone,
        client_dni: order.client_dni,
        client_locality: order.client_locality,
        client_address: order.client_address,
        client_postal_code: order.client_postal_code,
        client_floor_apt: order.client_floor_apt,
        delivery_method: order.delivery_method,
        receipt_url: order.receipt_url,
        total_amount: order.total_amount,
        items: order.items,
        status: order.status,
        created_at: order.created_at,
        is_wholesale: order.is_wholesale,
        discount_applied: order.discount_applied,
        voucher_id: order.voucher_id,
        stock_issue: order.stock_issue,
        stock_issue_detail: order.stock_issue_detail
      });

      if (orderErr) {
        console.warn('Order insert warning:', orderErr);
      } else {
        // Aviso por Telegram (lo manda el servidor, que vuelve a leer el
        // pedido de la base). Si falla no frena la compra del cliente.
        try {
          fetch('/api/notify-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: order.id }),
            keepalive: true
          }).catch(() => {});
        } catch (e) {}
      }

      if (!orderErr && raffleTicketsCount > 0) {
        try {
          const { data: ticketNums, error: ticketErr } = await supabase.rpc('assign_raffle_tickets', {
            p_order_id: order.id,
            p_count: raffleTicketsCount,
            p_client_name: order.client_name,
            p_client_phone: order.client_phone,
            p_client_dni: order.client_dni,
            p_client_locality: order.client_locality,
            p_order_amount: order.total_amount
          });
          if (!ticketErr && Array.isArray(ticketNums)) {
            order.raffle_tickets = ticketNums.map((n) => String(n));
            this.raffleTickets = [
              ...this.raffleTickets,
              ...ticketNums.map((n) => ({
                ticket_number: n,
                order_id: order.id,
                client_name: order.client_name,
                client_phone: order.client_phone,
                client_dni: order.client_dni,
                client_locality: order.client_locality,
                order_amount: order.total_amount
              }))
            ];
          } else if (ticketErr) {
            console.warn('Raffle ticket assignment warning:', ticketErr);
          }
        } catch (err) {
          console.warn('Raffle ticket assignment warning:', err);
        }
      }
    }

    // Store active order in memory and localStorage so it never disappears
    if (setActiveOrder) {
      this.activeOrder = order;
      if (typeof window !== 'undefined') {
        localStorage.setItem('dulcevalentin_active_order', JSON.stringify(order));
      }
    }

    // Save client info to wholesale_clients
    if (normalizedPhone && clientDetails.name) {
      const clientRecord = {
        name: clientDetails.name,
        dni: clientDetails.dni || '',
        phone: normalizedPhone,
        locality: clientDetails.locality || '',
        password: 'cliente' + (normalizedPhone.slice(-4) || '123')
      };

      const existingIdx = this.clients.findIndex(c => normalizePhone(c.phone) === normalizedPhone);
      if (existingIdx >= 0) {
        this.clients[existingIdx] = { ...this.clients[existingIdx], ...clientRecord };
      } else {
        this.clients.unshift(clientRecord);
      }

      if (supabase) {
        supabase.rpc('upsert_wholesale_client', {
          p_name: clientRecord.name,
          p_dni: clientRecord.dni,
          p_phone: clientRecord.phone,
          p_locality: clientRecord.locality,
          p_password: clientRecord.password
        }).then(() => {}).catch((err) => console.warn('Client upsert warning:', err));
      }
    }

    // Add cash movement
    this.cashMovements.unshift({
      id: 'cm-' + Date.now(),
      type: 'income',
      amount: total,
      concept: `Venta Mayorista ${order.id} (${clientDetails.name})`,
      date: new Date().toISOString()
    });

    this.orders.unshift(order);
    this.notify();

    return order;
  }

  // Checkout de la tienda: el pedido lo arma y valida /api/orders en el
  // servidor (precios, stock, regla x3, baucher y boletos). createOrder()
  // queda solo para los pedidos que carga el admin a mano desde OrdersTab.
  // Si el precio de algo cambio desde que se agrego al carrito, el error
  // trae `code: 'PRICE_CHANGED'` y `prices` para actualizar el carrito.
  async submitOrder(cartItems, clientDetails) {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: cartItems.map((item) => ({
          id: item.product.id,
          quantity: item.quantity,
          selectedSize: item.product.selectedSize || null,
          selectedColor: item.product.selectedColor || null,
          unit_price: item.product.unit_price != null ? item.product.unit_price : null
        })),
        client: {
          name: clientDetails.name,
          phone: clientDetails.phone,
          dni: clientDetails.dni,
          locality: clientDetails.locality,
          address: clientDetails.address,
          postalCode: clientDetails.postalCode,
          floorApt: clientDetails.floorApt
        },
        deliveryMethod: clientDetails.deliveryMethod,
        useVoucher: Boolean(clientDetails.useVoucher),
        customerNotes: clientDetails.customerNotes || ''
      })
    });

    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok || !data.order) {
      const err = new Error(data.error || 'Ocurrió un error al generar el pedido. Probá de nuevo o escribinos por WhatsApp.');
      err.code = data.code;
      err.prices = data.prices;
      throw err;
    }

    const order = data.order;
    this.activeOrder = order;
    if (typeof window !== 'undefined') {
      localStorage.setItem('dulcevalentin_active_order', JSON.stringify(order));
    }

    // Stock local al dia sin esperar a recargar el catalogo.
    const qtyByProduct = {};
    order.items.forEach((it) => {
      qtyByProduct[it.product.id] = (qtyByProduct[it.product.id] || 0) + it.quantity;
    });
    this.products = this.products.map((p) => qtyByProduct[p.id]
      ? { ...p, stock: Math.max(0, (Number(p.stock) || 0) - qtyByProduct[p.id]), sales_count: (p.sales_count || 0) + qtyByProduct[p.id] }
      : p);
    this.saveProductsToLocalStorage();
    this.notify();

    // Aviso por Telegram (el servidor vuelve a leer el pedido de la base).
    fetch('/api/notify-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.id }),
      keepalive: true
    }).catch(() => {});

    return order;
  }

  // Comprobante subido por el cliente desde el checkout. Devuelve true si
  // quedo guardado en el pedido (y el pedido pasa a "comprobante_subido").
  async submitOrderReceipt(orderId, phone, receiptUrl) {
    const res = await fetch('/api/orders/receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, phone, receiptUrl })
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));

    if (this.activeOrder && this.activeOrder.id === orderId) {
      this.activeOrder = { ...this.activeOrder, receipt_url: receiptUrl, status: data.status || this.activeOrder.status };
      if (typeof window !== 'undefined') {
        localStorage.setItem('dulcevalentin_active_order', JSON.stringify(this.activeOrder));
      }
    }
    this.notify();
    return true;
  }

  // "Modificar o cancelar" desde el checkout: cancela el pedido en la base
  // (devuelve stock/baucher/boletos). Tira error con el mensaje para el
  // cliente si ya no se puede (ej. ya mando comprobante).
  async cancelMyOrder(orderId, phone) {
    const res = await fetch('/api/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, phone })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No pudimos cancelar el pedido. Escribinos por WhatsApp.');

    const order = this.getActiveOrder();
    if (order?.id === orderId && !data.alreadyCancelled) {
      const qtyByProduct = {};
      (order.items || []).forEach((it) => {
        if (it.product?.id) qtyByProduct[it.product.id] = (qtyByProduct[it.product.id] || 0) + it.quantity;
      });
      this.products = this.products.map((p) => qtyByProduct[p.id]
        ? { ...p, stock: (Number(p.stock) || 0) + qtyByProduct[p.id], sales_count: Math.max(0, (p.sales_count || 0) - qtyByProduct[p.id]) }
        : p);
      this.saveProductsToLocalStorage();
    }
    this.clearActiveOrder();
  }

  // Anotador interno del admin en un pedido. Devuelve { ok, error }.
  async updateOrderAdminNotes(orderId, notes) {
    const clean = String(notes || '').trim().slice(0, 1000) || null;
    const updatedAt = new Date().toISOString();
    if (supabase) {
      const { data, error } = await supabase
        .from('orders')
        .update({ admin_notes: clean, admin_notes_updated_at: updatedAt })
        .eq('id', orderId)
        .select('id');
      if (error || !Array.isArray(data) || data.length === 0) {
        return { ok: false, error: error || new Error('No se actualizó ninguna fila') };
      }
    }
    this.orders = this.orders.map((o) => (o.id === orderId ? { ...o, admin_notes: clean, admin_notes_updated_at: updatedAt } : o));
    this.notify();
    return { ok: true, error: null };
  }

  updateOrderReceipt(orderId, receiptUrl) {
    this.orders = this.orders.map(o => o.id === orderId ? { ...o, receipt_url: receiptUrl } : o);

    if (this.activeOrder && this.activeOrder.id === orderId) {
      this.activeOrder = { ...this.activeOrder, receipt_url: receiptUrl };
      if (typeof window !== 'undefined') {
        localStorage.setItem('dulcevalentin_active_order', JSON.stringify(this.activeOrder));
      }
    }

    this.notify();

    // Se sube desde el checkout sin sesion de admin: la tabla orders bloquea
    // el UPDATE directo para usuarios anonimos por RLS, asi que se persiste
    // via una funcion SQL con permiso especial (mismo patron que el stock).
    if (supabase) {
      supabase.rpc('update_order_receipt', { p_order_id: orderId, p_receipt_url: receiptUrl })
        .then(({ error }) => { if (error) console.warn('Error guardando comprobante:', error); })
        .catch((err) => console.warn('Error guardando comprobante:', err));
    }
  }

  updateOrderStatus(orderId, newStatus) {
    const existingOrder = this.orders.find(o => o.id === orderId);
    const wasAlreadyCancelled = existingOrder?.status === 'cancelado';

    this.orders = this.orders.map(o => o.id === orderId ? { ...o, status: newStatus } : o);
    this.notify();

    if (supabase) {
      supabase.from('orders').update({ status: newStatus }).eq('id', orderId).then(() => {}).catch(() => {});
    }

    // El stock se descuenta al CREAR el pedido, no al aprobar el pago, asi
    // que si se cancela hay que devolverlo solo si fue efectivamente descontado.
    if (newStatus === 'cancelado' && !wasAlreadyCancelled) {
      if (existingOrder?.deducted_stock) {
        Object.entries(existingOrder.deducted_stock).forEach(([prodId, qty]) => {
          if (qty > 0 && this.products.some((p) => p.id === prodId)) {
            this.restoreStockAfterCancel(prodId, qty);
          }
        });
      } else if (existingOrder?.items && !existingOrder?.stock_issue) {
        existingOrder.items.forEach((item) => {
          if (item.product?.id && this.products.some((p) => p.id === item.product.id)) {
            this.restoreStockAfterCancel(item.product.id, item.quantity, item.product.selectedSize, item.product.selectedColor);
          }
        });
      }
    }
  }

  // Borra un pedido definitivamente (ej. pedidos de prueba). Si el pedido
  // no estaba ya cancelado, devuelve el stock primero solo si fue descontado.
  async deleteOrder(orderId) {
    const existingOrder = this.orders.find((o) => o.id === orderId);
    if (!existingOrder) return;

    if (existingOrder.status !== 'cancelado') {
      if (existingOrder?.deducted_stock) {
        Object.entries(existingOrder.deducted_stock).forEach(([prodId, qty]) => {
          if (qty > 0 && this.products.some((p) => p.id === prodId)) {
            this.restoreStockAfterCancel(prodId, qty);
          }
        });
      } else if (existingOrder?.items && !existingOrder?.stock_issue) {
        existingOrder.items.forEach((item) => {
          if (item.product?.id && this.products.some((p) => p.id === item.product.id)) {
            this.restoreStockAfterCancel(item.product.id, item.quantity, item.product.selectedSize, item.product.selectedColor);
          }
        });
      }
    }

    this.orders = this.orders.filter((o) => o.id !== orderId);
    this.notify();

    if (supabase) {
      await supabase.from('orders').delete().eq('id', orderId);
    }
  }

  // Modificar los productos/cantidades de un pedido ya creado (sacar,
  // agregar o cambiar cantidades) y recalcular el total al mismo precio
  // mayorista con el que se cobra en el carrito. Devuelve el nuevo total.
  updateOrderItems(orderId, newItems) {
    const existingOrder = this.orders.find(o => o.id === orderId);

    // Ajustar el stock segun la diferencia de cantidades por producto (si el
    // pedido esta cancelado el stock ya fue devuelto al cancelar, asi que no
    // se vuelve a tocar aca).
    if (existingOrder && existingOrder.status !== 'cancelado') {
      const qtyByProduct = (items) => (items || []).reduce((acc, it) => {
        const id = it.product?.id;
        if (id) acc[id] = (acc[id] || 0) + (it.quantity || 0);
        return acc;
      }, {});
      const oldQty = qtyByProduct(existingOrder.items);
      const newQty = qtyByProduct(newItems);
      const productIds = new Set([...Object.keys(oldQty), ...Object.keys(newQty)]);
      productIds.forEach((id) => {
        if (!this.products.some((p) => p.id === id)) return; // producto fuera de catalogo, sin stock que ajustar
        const delta = (newQty[id] || 0) - (oldQty[id] || 0);
        if (delta > 0) this.decrementStockAfterSale(id, delta);
        else if (delta < 0) this.restoreStockAfterCancel(id, -delta);
      });
    }

    const total = newItems.reduce((sum, item) => {
      const itemPrice = item.product.unit_price != null
        ? item.product.unit_price
        : getProductPrice(item.product, item.product.selectedSize);
      return sum + (itemPrice * item.quantity);
    }, 0);

    this.orders = this.orders.map(o => o.id === orderId ? { ...o, items: newItems, total_amount: total } : o);

    if (this.activeOrder && this.activeOrder.id === orderId) {
      this.activeOrder = { ...this.activeOrder, items: newItems, total_amount: total };
      if (typeof window !== 'undefined') {
        localStorage.setItem('dulcevalentin_active_order', JSON.stringify(this.activeOrder));
      }
    }

    this.notify();

    if (supabase) {
      supabase.from('orders').update({ items: newItems, total_amount: total }).eq('id', orderId).then(() => {}).catch(() => {});
    }

    return total;
  }

  getActiveOrder() {
    if (this.activeOrder) return this.activeOrder;
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('dulcevalentin_active_order');
      if (stored) {
        try { return JSON.parse(stored); } catch (e) {}
      }
    }
    return null;
  }

  clearActiveOrder() {
    this.activeOrder = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('dulcevalentin_active_order');
    }
    this.notify();
  }

  async cleanOldReceipts(daysThreshold = 60) {
    const cutoffTime = Date.now() - (daysThreshold * 86400000);
    let cleanedCount = 0;

    for (const order of this.orders) {
      if (!isCounter(order) && order.receipt_url && new Date(order.created_at).getTime() < cutoffTime) {
        if (supabase && order.receipt_url.includes('supabase.co')) {
          try {
            // Comprobantes nuevos viven en el bucket "comprobantes"; se deja
            // el fallback a "Productos" por si queda algun comprobante viejo
            // subido antes de este cambio.
            const bucket = order.receipt_url.includes('/comprobantes/') ? 'comprobantes' : 'Productos';
            const parts = order.receipt_url.split(`/${bucket}/`);
            if (parts[1]) {
              await supabase.storage.from(bucket).remove([decodeURIComponent(parts[1])]);
            }
          } catch (e) {
            console.warn('Error deleting storage receipt:', e);
          }
        }

        order.receipt_url = null;
        cleanedCount++;
      }
    }

    if (cleanedCount > 0) {
      this.notify();
      if (supabase) {
        for (const order of this.orders) {
          if (!order.receipt_url) {
            await supabase.from('orders').update({ receipt_url: null }).eq('id', order.id);
          }
        }
      }
    }

    return cleanedCount;
  }

  // Para el aviso del panel: cuantos comprobantes ya superaron el umbral y
  // se pueden liberar, sin borrar nada todavia (eso lo dispara el admin a
  // mano con el boton "Limpiar Fotos").
  getOldReceiptsCount(daysThreshold = 60) {
    const cutoffTime = Date.now() - (daysThreshold * 86400000);
    return this.orders.filter(o => !isCounter(o) && o.receipt_url && new Date(o.created_at).getTime() < cutoffTime).length;
  }

  // Aggregated VIP Client Stats & Ranking (combines registered clients and orders)
  //
  // Se agrupa por telefono NORMALIZADO (no como esta escrito en cada fila):
  // asi un mismo cliente que en un pedido puso "3415551234" y en otro
  // "+54 9 341 555 1234" cae en la MISMA fila del ranking en vez de
  // aparecer como dos clientes distintos con menos compras cada uno.
  getClientsWithStats() {
    const clientMap = {};

    // 1. Add all registered clients from wholesale_clients
    (this.clients || []).forEach(c => {
      const key = normalizePhone(c.phone) || c.name;
      if (!key) return;
      clientMap[key] = {
        name: c.name || 'Cliente Registrado',
        dni: c.dni || 'Sin especificar',
        phone: c.phone || 'Sin especificar',
        locality: c.locality || 'Sin especificar',
        total_spent: 0,
        orders_count: 0,
        tickets_count: 0,
        is_registered: true
      };
    });

    // 2. Aggregate metrics from all orders
    this.orders.forEach(order => {
      // Ventas del local sin cliente identificado no son un cliente del ranking.
      if (order.channel === 'local' && !order.client_phone) return;
      const key = normalizePhone(order.client_phone) || order.client_name;
      if (!key) return;
      if (!clientMap[key]) {
        clientMap[key] = {
          name: order.client_name,
          dni: order.client_dni,
          phone: order.client_phone,
          locality: order.client_locality,
          total_spent: 0,
          orders_count: 0,
          tickets_count: 0,
          is_registered: Boolean(order.is_registered)
        };
      }

      // Los cancelados no cuentan como compra (ni para el ranking ni para
      // saber hace cuanto que no compra).
      if (order.status === 'cancelado') return;
      clientMap[key].total_spent += Number(order.total_amount) || 0;
      clientMap[key].orders_count += 1;
      if (order.created_at && (!clientMap[key].last_order_at || order.created_at > clientMap[key].last_order_at)) {
        clientMap[key].last_order_at = order.created_at;
      }
    });

    // 3. Los boletos se cuentan aparte, de la tabla real de boletos (ya no
    // del pedido en memoria, que no los trae al recargar), agrupados por el
    // mismo telefono normalizado.
    (this.raffleTickets || []).forEach(t => {
      const key = normalizePhone(t.client_phone) || t.client_name;
      if (!key || !clientMap[key]) return;
      clientMap[key].tickets_count += 1;
    });

    // Convert map to array and sort by total_spent descending
    return Object.values(clientMap).sort((a, b) => b.total_spent - a.total_spent);
  }

  // All Active Raffle Tickets in Play — vienen de la tabla `raffle_tickets`
  // (persistidos y con numero unico garantizado por la base), no de
  // recorrer `orders` como antes.
  getAllRaffleTickets() {
    return (this.raffleTickets || []).map(t => ({
      ticket_id: String(t.ticket_number),
      order_id: t.order_id,
      order_amount: Number(t.order_amount) || 0,
      client_name: t.client_name,
      client_phone: t.client_phone,
      client_dni: t.client_dni,
      client_locality: t.client_locality
    }));
  }

  // Admin Metrics Calculations — el arqueo se calcula a partir de las
  // ordenes reales persistidas en Supabase (solo pagos ya aprobados),
  // no de un registro de caja en memoria que se perdia al refrescar.
  getMetrics() {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfWeek = new Date(now.getTime() - (7 * 24 * 60 * 60 * 1000)).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    // 'cobrado' = venta del local cobrada en la caja.
    const paidOrders = this.orders.filter(o => o.status === 'aprobado' || o.status === 'enviado' || o.status === 'cobrado');

    const ordersSince = (sinceTs) => paidOrders.filter(o => new Date(o.created_at).getTime() >= sinceTs);
    const sumOrdersSince = (sinceTs) => ordersSince(sinceTs).reduce((sum, o) => sum + (o.total_amount || 0), 0);

    const dailyCash = sumOrdersSince(startOfDay);
    const weeklyCash = sumOrdersSince(startOfWeek);
    const monthlyCash = sumOrdersSince(startOfMonth);

    const ordersCountToday = ordersSince(startOfDay).length;
    const ordersCountWeek = ordersSince(startOfWeek).length;
    const ordersCountMonth = ordersSince(startOfMonth).length;

    const visitStats = this.getVisitStats();
    const conversionRate = (ordersCount, visits) => (visits > 0 ? (ordersCount / visits) * 100 : 0);

    const ordersByStatus = this.orders.reduce((acc, o) => {
      const status = o.status || 'pendiente';
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});

    const topRotationProducts = [...this.products]
      .sort((a, b) => b.sales_count - a.sales_count)
      .slice(0, 5);

    const totalStockCount = this.products.reduce((sum, p) => sum + p.stock, 0);

    return {
      dailyCash,
      weeklyCash,
      monthlyCash,
      topRotationProducts,
      totalStockCount,
      visitCount: this.getVisitCount(),
      visitsByRegion: this.getVisitsByRegion(),
      visitToday: visitStats.today,
      visitWeek: visitStats.week,
      visitMonth: visitStats.month,
      conversionToday: conversionRate(ordersCountToday, visitStats.today),
      conversionWeek: conversionRate(ordersCountWeek, visitStats.week),
      conversionMonth: conversionRate(ordersCountMonth, visitStats.month),
      avgOrderValue: ordersCountMonth > 0 ? monthlyCash / ordersCountMonth : 0,
      ordersByStatus,
      totalOrders: this.orders.length
    };
  }
}

export const dataStore = new DataStore();
