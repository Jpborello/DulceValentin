'use client';

import {expansionEnabled} from '@/lib/expansion.mjs';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Lock, ShieldCheck, ArrowLeft, KeyRound, Loader2, CreditCard } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { dataStore } from '@/lib/dataStore';
import { adminFetch } from '@/lib/adminFetch';
import AdminHeader from '@/components/admin/AdminHeader';
import AdminTabsNav from '@/components/admin/AdminTabsNav';
import MetricsTab from '@/components/admin/MetricsTab';
import BranchTransfers from '@/components/BranchTransfers';
import BranchInventory from '@/components/admin/BranchInventory';
import StockTab from '@/components/admin/StockTab';
import PricesTab from '@/components/admin/PricesTab';
import CategoriesTab from '@/components/admin/CategoriesTab';
import BulkImportTab from '@/components/admin/BulkImportTab';
import AddProductTab from '@/components/admin/AddProductTab';
import ImagesTab from '@/components/admin/ImagesTab';
import OrdersTab from '@/components/admin/OrdersTab';
import ClientsTab from '@/components/admin/ClientsTab';
import RaffleTab from '@/components/admin/RaffleTab';
import WhatsAppTab from '@/components/admin/WhatsAppTab';
import BannersTab from '@/components/admin/BannersTab';
import SuppliersTab from '@/components/admin/SuppliersTab';
import StaffTab from '@/components/admin/StaffTab';
import SellersTab from '@/components/admin/SellersTab';
import PayrollTab from '@/components/admin/PayrollTab';
import PosTab from '@/components/admin/PosTab';
import BackupsTab from '@/components/admin/BackupsTab';
import { FEATURES } from '@/lib/features';

// Pestana "WhatsApp CRM & IA" (bandeja del chat web + bot). Necesita
// SUPABASE_SERVICE_ROLE_KEY cargada en el servidor (.env.local y Vercel):
// sin ella /api/admin/whatsapp responde 503 y la pestana queda vacia.
const WHATSAPP_ENABLED = true;

export default function AdminPage() {
  // Admin Authentication State with Supabase Auth
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [adminUser, setAdminUser] = useState(null);
  // Rol del usuario logueado (tabla staff): solo "admin" usa el panel; las
  // vendedoras y la caja trabajan en /caja. 'unknown' = todavia cargando.
  const [staffRole, setStaffRole] = useState('unknown');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  const [activeTab, setActiveTab] = useState('metrics');
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [orders, setOrders] = useState([]);
  const [clients, setClients] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [metrics, setMetrics] = useState({});
  const [searchFilter, setSearchFilter] = useState('');
  const [editSuccessMsg, setEditSuccessMsg] = useState('');
  const [alias1Input, setAlias1Input] = useState('');
  const [alias2Input, setAlias2Input] = useState('');
  const [holderInput, setHolderInput] = useState('');
  const [cuitInput, setCuitInput] = useState('');
  // true mientras el admin esta editando los datos de transferencia y todavia
  // no guardo. Sin esto, cada refresco de fondo del panel (el polling de
  // pedidos cada 15 s, el realtime, etc.) volvia a cargar los valores de la
  // base en los campos y borraba lo que se estaba escribiendo.
  const transferDirtyRef = useRef(false);
  const [isSavingTransfer, setIsSavingTransfer] = useState(false);
  
  // Mercado Pago Transfers State
  const [mpTransfers, setMpTransfers] = useState([]);
  const [mpConfigured, setMpConfigured] = useState(false);
  const [mpLoading, setMpLoading] = useState(false);
  const [categoryImages, setCategoryImages] = useState(() => dataStore.getCategoryImages());

  // Notificaciones del navegador para mensajes nuevos de clientes (WhatsApp/chat
  // web), sin importar en que pestana del admin este parado. La pestana de
  // WhatsApp ya tiene su propio sonido mientras esta abierta; esto la
  // complementa avisando incluso estando en Pedidos, Stock, etc.
  const [notifPermission, setNotifPermission] = useState(undefined);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    }
  }, []);

  // Si el panel abre sin internet, va directo a Respaldo & Modo Local: es lo
  // unico que funciona sin conexion (consulta la copia guardada en IndexedDB).
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) setActiveTab('backups');
  }, []);

  const handleRequestNotif = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const result = await Notification.requestPermission();
    setNotifPermission(result);
  };

  // Referencia a la pestana activa para leerla dentro del listener de
  // realtime sin tener que re-suscribirse cada vez que cambia.
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  // Aviso via notificacion del navegador cuando entra un mensaje nuevo de un
  // cliente (WhatsApp o chat web), sin importar en que pestana del admin este
  // parado. Si ya esta mirando la pestana de WhatsApp con la ventana
  // enfocada, el sonido propio de esa pestana ya avisa, asi que no duplica.
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!WHATSAPP_ENABLED) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;

    const notifyNewMessage = (chatPhone, content) => {
      if (Notification.permission !== 'granted') return;
      if (activeTabRef.current === 'whatsapp' && !document.hidden) return;
      try {
        const n = new Notification('Nuevo mensaje de cliente — Dulce Valentín', {
          body: `${chatPhone || 'Cliente'}: ${(content || '').slice(0, 150)}`,
          icon: '/logo.png',
          tag: 'dulcevalentin-nuevo-mensaje'
        });
        n.onclick = () => {
          window.focus();
          setActiveTab('whatsapp');
          n.close();
        };
      } catch (e) {}
    };

    let messagesChannel = null;
    if (supabase) {
      messagesChannel = supabase
        .channel('admin-msgs-' + Math.random().toString(36).slice(2))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_messages', filter: 'sender=eq.client' }, (payload) => {
          notifyNewMessage(payload.new.chat_phone, payload.new.content);
        })
        .subscribe();
    }

    // Red de seguridad: polling cada 15s para detectar mensajes sin leer en whatsapp_chats
    let prevUnreadTotal = null;
    const unreadPollInterval = setInterval(async () => {
      try {
        const { data: chats } = await supabase.from('whatsapp_chats').select('unread_count, client_name, phone, last_message');
        if (!chats || !Array.isArray(chats)) return;
        const total = chats.reduce((sum, c) => sum + (c.unread_count || 0), 0);
        if (prevUnreadTotal !== null && total > prevUnreadTotal) {
          const chatWithNew = chats.find((c) => (c.unread_count || 0) > 0);
          notifyNewMessage(chatWithNew?.client_name || chatWithNew?.phone, chatWithNew?.last_message);
        }
        prevUnreadTotal = total;
      } catch (e) {}
    }, 15000);

    return () => {
      if (messagesChannel) supabase.removeChannel(messagesChannel);
      clearInterval(unreadPollInterval);
    };
  }, [isAuthenticated]);

  // Check active Supabase Auth session on mount
  useEffect(() => {
    let isMounted = true;

    async function checkAuthSession() {
      if (!supabase) {
        if (isMounted) setCheckingSession(false);
        return;
      }
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (isMounted) {
          if (session?.user) {
            setIsAuthenticated(true);
            setAdminUser(session.user);
          }
          setCheckingSession(false);
        }
      } catch (e) {
        if (isMounted) setCheckingSession(false);
      }
    }

    checkAuthSession();

    if (supabase) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        if (!isMounted) return;
        if (session?.user) {
          setIsAuthenticated(true);
          setAdminUser(session.user);
        } else {
          setIsAuthenticated(false);
          setAdminUser(null);
        }
      });

      return () => {
        isMounted = false;
        subscription?.unsubscribe();
      };
    }
  }, []);

  useEffect(() => {
    if (!adminUser?.id || !supabase) {
      setStaffRole('unknown');
      return;
    }
    let cancelled = false;
    // Sin internet no se puede consultar el rol: se usa el ultimo verificado
    // en este navegador para este mismo usuario, asi el panel abre en modo
    // contingencia (respaldo local) cuando se corta la conexion.
    const roleCacheKey = `dv_staff_role_${adminUser.id}`;
    const readCachedRole = () => {
      try { return localStorage.getItem(roleCacheKey); } catch { return null; }
    };
    supabase
      .from('staff')
      .select('role, active')
      .eq('auth_user_id', adminUser.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error('Error verificando rol de staff:', error);
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          const isNetworkError = offline || /fetch|network/i.test(String(error.message || ''));
          setStaffRole(isNetworkError && readCachedRole() === 'admin' ? 'admin' : 'other');
        } else {
          const role = data?.role === 'admin' && data.active ? 'admin' : 'other';
          try { localStorage.setItem(roleCacheKey, role); } catch {}
          setStaffRole(role);
        }
      });
    return () => { cancelled = true; };
  }, [adminUser?.id]);

  const handleAdminLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setIsLoggingIn(true);

    const email = loginEmail.trim().toLowerCase();
    const password = loginPassword;

    try {
      if (!supabase) {
        setLoginError('Supabase no está configurado. Contactá al desarrollador.');
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({ email, password });

      if (!error && data?.session) {
        setIsAuthenticated(true);
        setAdminUser(data.user);
      } else {
        setLoginError('Credenciales incorrectas.');
      }
    } catch (err) {
      setLoginError('Error de autenticación: ' + err.message);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleAdminLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setIsAuthenticated(false);
    setAdminUser(null);
  };

  const fetchMpTransfers = async () => {
    setMpLoading(true);
    try {
      const res = await adminFetch('/api/mercadopago/transfers');
      const data = await res.json();
      if (data.success) {
        setMpTransfers(data.transfers || []);
        setMpConfigured(data.configured || false);
      }
    } catch (e) {
      // warn y no error: si se corta la conexion (ej. se reinicia el server
      // local) no tiene sentido que Next tape el panel con su overlay rojo.
      console.warn('Error fetching MP transfers:', e);
    } finally {
      setMpLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;

    const updateState = () => {
      setProducts(dataStore.getProducts());
      setCategories(dataStore.getCategories());
      setOrders(dataStore.orders);
      setClients(dataStore.getClientsWithStats());
      setTickets(dataStore.getAllRaffleTickets());
      setMetrics(dataStore.getMetrics());
      setCategoryImages(dataStore.getCategoryImages());

      if (!transferDirtyRef.current) {
        const details = dataStore.getTransferDetails();
        setAlias1Input(details.alias1);
        setAlias2Input(details.alias2);
        setHolderInput(details.holder);
        setCuitInput(details.cuit);
      }
    };

    updateState();
    dataStore.initAdminFromSupabase();
    fetchMpTransfers();

    const unsubscribe = dataStore.subscribe(updateState);

    // Escucha en tiempo real los pedidos nuevos que entran desde cualquier
    // dispositivo/cliente, para que la alerta sonora del panel realmente suene.
    let ordersChannel = null;
    if (supabase) {
      ordersChannel = supabase
        .channel('admin-orders-realtime')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (payload) => {
          dataStore.handleRealtimeOrderInsert(payload.new);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, (payload) => {
          dataStore.handleRealtimeOrderUpdate(payload.new);
        })
        .subscribe();
    }

    // Stock en vivo (ventas, cancelaciones y ediciones desde otro dispositivo).
    const unsubscribeProducts = dataStore.subscribeProductsRealtime();

    // Mismo mecanismo para los boletos del sorteo: la pestaña "Sorteo en
    // Vivo" se usa para transmitir por Instagram, asi que un boleto nuevo
    // tiene que aparecer solo mientras se esta al aire, sin refrescar.
    let raffleTicketsChannel = null;
    if (supabase) {
      raffleTicketsChannel = supabase
        .channel('admin-raffle-tickets-realtime')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'raffle_tickets' }, (payload) => {
          dataStore.handleRealtimeTicketInsert(payload.new);
        })
        .subscribe();
    }

    // Red de seguridad: si el realtime no llega a disparar (sesion vieja,
    // reconexion del socket, etc.), este polling se asegura de que los
    // pedidos y boletos nuevos aparezcan solos sin depender de un refresh manual.
    const ordersPollInterval = setInterval(() => {
      dataStore.fetchOrdersFromSupabase();
      dataStore.fetchRaffleTicketsFromSupabase();
    }, 15000);

    return () => {
      unsubscribe();
      unsubscribeProducts();
      if (ordersChannel) supabase.removeChannel(ordersChannel);
      if (raffleTicketsChannel) supabase.removeChannel(raffleTicketsChannel);
      clearInterval(ordersPollInterval);
    };
  }, [isAuthenticated]);

  const showSuccessNotice = (msg) => {
    setEditSuccessMsg(msg);
    setTimeout(() => setEditSuccessMsg(''), 4000);
  };

  const handleSaveAlias = async (e) => {
    e.preventDefault();
    if (isSavingTransfer) return;
    setIsSavingTransfer(true);
    const { ok } = await dataStore.setTransferDetails({
      alias1: alias1Input,
      alias2: alias2Input,
      holder: holderInput,
      cuit: cuitInput
    });
    setIsSavingTransfer(false);
    if (ok) {
      transferDirtyRef.current = false;
      showSuccessNotice('¡Datos de transferencia bancaria actualizados exitosamente!');
    } else {
      showSuccessNotice('⚠️ No se pudieron guardar los datos de transferencia. Revisá la conexión e intentá de nuevo.');
    }
  };

  const handleStockUpdate = (id, newStock) => {
    dataStore.updateStock(id, newStock);
    showSuccessNotice('Stock actualizado correctamente.');
  };

  // Editar nombre, descripcion y excepcion del minimo x3 desde Control de Stock.
  const handleUpdateDetails = async (id, { name, description, exempt_from_min3 }) => {
    const payload = { name, description };
    if (exempt_from_min3 !== undefined) payload.exempt_from_min3 = exempt_from_min3;
    const result = await dataStore.updateProduct(id, payload);
    if (result?.ok) showSuccessNotice('Detalles del producto actualizados.');
    return result;
  };

  const handleUpdateSizesColors = async (id, { sizes, stock_per_size, colors, color_stock, stock }) => {
    const updates = { sizes, stock_per_size, colors };
    // Stock por color de los productos de talle unico (null = sin detalle).
    if (color_stock !== undefined) updates.color_stock = color_stock;
    if (stock !== undefined && stock !== null) updates.stock = Number(stock);
    const result = await dataStore.updateProduct(id, updates);
    if (result?.ok === false) {
      showSuccessNotice('⚠️ No se pudo guardar en la base. Revisá la conexión o volvé a iniciar sesión.');
      return;
    }
    showSuccessNotice('Talles, colores y stock actualizados correctamente.');
  };

  const handleToggleActive = async (id, currentIsActive) => {
    await dataStore.updateProduct(id, { is_active: !currentIsActive });
    showSuccessNotice(!currentIsActive ? 'Producto activado: ya se muestra en la web.' : 'Producto desactivado: ya no se muestra en la web.');
  };

  const handlePriceUpdate = (id, newPrice, newWholesalePrice) => {
    dataStore.updatePrice(id, newPrice, newWholesalePrice);
    showSuccessNotice('Precio actualizado correctamente.');
  };

  const handlePricePercentageUpdate = (productIds, percentage, applyToList, applyToWholesale) => {
    dataStore.updatePricesByPercentage(productIds, percentage, applyToList, applyToWholesale);
    showSuccessNotice(`Precios incrementados un ${percentage}% correctamente.`);
  };

  // Precio distinto segun el talle (ej: un talle especial que sale mas caro).
  // Pasar null borra price_per_size y el producto vuelve a cobrar el precio
  // mayorista unico de siempre.
  const handleUpdatePricePerSize = async (id, pricePerSize) => {
    await dataStore.updateProduct(id, { price_per_size: pricePerSize });
    showSuccessNotice(pricePerSize ? 'Precio por talle guardado correctamente.' : 'Precio por talle quitado: vuelve a cobrar el precio mayorista único.');
  };

  const handleToggleOffer = (id, isOffer) => {
    dataStore.updateProduct(id, { is_offer: isOffer });
    showSuccessNotice(isOffer ? 'Producto marcado en oferta.' : 'Producto sacado de oferta.');
  };

  const handleToggleNew = (id, isNew) => {
    dataStore.updateProduct(id, { is_new: isNew });
    showSuccessNotice(isNew ? 'Producto marcado como Nuevo Ingreso: aparece primero en su categoría.' : 'Producto sacado de Nuevo Ingreso.');
  };

  const handleSetFeatured = (id) => {
    dataStore.setFeaturedProduct(id);
    showSuccessNotice('✓ Oferta Destacada actualizada. Ya se ve en el banner principal de la web.');
  };

  const handleUnsetFeatured = (id) => {
    dataStore.unsetFeaturedProduct(id);
    showSuccessNotice('Oferta Destacada quitada.');
  };

  // Regla de la dueña: para acceder al precio mayorista, el pedido tiene que
  // llevar al menos 3 unidades de un mismo articulo (despues, el resto puede
  // ser por unidad). Los productos vendidos en pack (medias, "3 x $") quedan
  // afuera de esa cuenta — ver CartDrawer.jsx.
  const handleToggleExemptMin3 = (id, exempt) => {
    dataStore.updateProduct(id, { exempt_from_min3: exempt });
    showSuccessNotice(exempt ? 'Producto exceptuado del mínimo de 3 unidades.' : 'Producto vuelve a exigir el mínimo de 3 unidades.');
  };

  const handleSetHeroBadge = async (id, badgeText) => {
    await dataStore.setProductHeroBadge(id, badgeText);
    showSuccessNotice(`✓ Etiqueta "${badgeText}" aplicada al producto.`);
  };

  const handleRemoveHeroBadge = async (id) => {
    await dataStore.removeProductHeroBadge(id);
    showSuccessNotice('Producto quitado de las promociones del carrusel.');
  };

  const handleAddCategory = (name, subcategories) => {
    dataStore.addCategory(name, subcategories);
    showSuccessNotice(`Categoría "${name}" agregada con éxito.`);
  };

  const handleAddSubcategory = (categoryId, subcategoryName) => {
    dataStore.addSubcategory(categoryId, subcategoryName);
    showSuccessNotice(`Subcategoría "${subcategoryName}" agregada.`);
  };

  const handleDeleteCategory = (categoryId) => {
    dataStore.deleteCategory(categoryId);
    showSuccessNotice('Categoría eliminada.');
  };

  const handleDeleteSubcategory = (categoryId, subcategoryName) => {
    dataStore.deleteSubcategory(categoryId, subcategoryName);
    showSuccessNotice('Subcategoría eliminada.');
  };

  const handleCreateProduct = async (data) => {
    const created = await dataStore.createProduct(data);
    showSuccessNotice(`Producto creado con código ${created.code}.`);
    return created;
  };

  const handleDeleteProduct = async (id, productName) => {
    const res = await dataStore.deleteProduct(id);
    if (res && res.ok === false) {
      alert('Error al eliminar producto: ' + (res.error?.message || 'Error desconocido'));
      return false;
    }
    showSuccessNotice(`Producto "${productName || id}" eliminado correctamente.`);
    return true;
  };

  const handleBulkImport = (newProducts) => {
    // dataStore.bulkInsertProducts es el que arma el codigo unico automatico
    // (correlativo, 0001, 0002...) para cada producto que no traiga uno
    // propio. Antes esto llamaba a un metodo "addBulkProducts" que no existe
    // en dataStore, asi que la carga masiva quedaba rota en silencio.
    dataStore.bulkInsertProducts(newProducts);
    showSuccessNotice(`${newProducts.length} productos importados masivamente, cada uno con su código único.`);
  };

  const handleImageUpdate = (id, newImages) => {
    if (Array.isArray(newImages)) {
      dataStore.updateProduct(id, {
        image_urls: newImages,
        image_url: newImages[0] || null
      });
    } else {
      dataStore.updateProduct(id, { image_url: newImages });
    }
    showSuccessNotice('Imágenes del producto actualizadas.');
  };

  const handleUpdateCategoryImage = async (groupId, imageUrl) => {
    await dataStore.updateCategoryImage(groupId, imageUrl);
    showSuccessNotice(`Imagen de portada para ${groupId} actualizada.`);
  };

  const normalizeSearch = (str) =>
    (str || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  // Prioridad de cada match: coincidencia exacta de codigo primero, despues
  // que el codigo empiece con lo buscado, despues cualquier otro match
  // (nombre/categoria/codigo en cualquier posicion). Sin esto, cuando hay
  // varios productos que matchean, el que el admin realmente busca por
  // codigo puede terminar mezclado en cualquier posicion de la lista.
  const searchRank = (p, needle) => {
    const code = p.code ? normalizeSearch(p.code) : '';
    if (code === needle) return 0;
    if (code && code.startsWith(needle)) return 1;
    if (code && code.includes(needle)) return 2;
    return 3;
  };

  const filteredProducts = products
    .filter(p => {
      if (searchFilter === '') return true;
      const needle = normalizeSearch(searchFilter);
      return (
        normalizeSearch(p.name).includes(needle) ||
        normalizeSearch(p.category).includes(needle) ||
        normalizeSearch(p.subcategory).includes(needle) ||
        (p.code && normalizeSearch(p.code).includes(needle))
      );
    })
    .sort((a, b) => {
      if (searchFilter === '') return 0;
      const needle = normalizeSearch(searchFilter);
      return searchRank(a, needle) - searchRank(b, needle);
    });

  if (checkingSession) {
    return (
      <div style={{ minHeight: '70vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 size={32} className="animate-spin" style={{ color: 'var(--accent-gold)' }} />
      </div>
    );
  }

  // RENDER ADMIN LOGIN FORM WITH SUPABASE AUTH IF NOT AUTHENTICATED
  if (!isAuthenticated) {
    return (
      <div style={{ 
        minHeight: '85vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        padding: '40px 20px',
        backgroundColor: 'var(--bg-page)'
      }}>
        <div style={{
          width: '100%',
          maxWidth: '440px',
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '36px 30px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1)',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <div style={{ 
              width: '56px', 
              height: '56px', 
              borderRadius: '50%', 
              backgroundColor: '#EFF6FF', 
              color: '#1D4ED8', 
              display: 'inline-flex', 
              alignItems: 'center', 
              justifyContent: 'center',
              marginBottom: '12px'
            }}>
              <Lock size={28} />
            </div>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-main)' }}>Panel de Administración</h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: '4px' }}>
              Autenticación oficial con Supabase Auth
            </p>
          </div>

          {loginError && (
            <div style={{ 
              backgroundColor: '#FEF2F2', 
              color: '#991B1B', 
              padding: '10px 14px', 
              borderRadius: '6px', 
              fontSize: '0.82rem', 
              marginBottom: '16px',
              border: '1px solid #FCA5A5',
              fontWeight: 600
            }}>
              {loginError}
            </div>
          )}

          <form onSubmit={handleAdminLogin}>
            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '6px' }}>
                Correo Electrónico de Administrador
              </label>
              <input 
                type="email" 
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                required
                className="form-input"
                style={{ width: '100%', padding: '10px 12px' }}
              />
            </div>

            <div style={{ marginBottom: '24px' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '6px' }}>
                Contraseña de Administrador
              </label>
              <input 
                type="password" 
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
                className="form-input"
                style={{ width: '100%', padding: '10px 12px' }}
              />
            </div>

            <button 
              type="submit" 
              className="btn-primary" 
              disabled={isLoggingIn}
              style={{ width: '100%', padding: '12px', justifyContent: 'center', fontSize: '0.92rem', fontWeight: 700 }}
            >
              {isLoggingIn ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <Loader2 size={18} className="animate-spin" /> Conectando con Supabase Auth...
                </span>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <KeyRound size={18} /> Iniciar Sesión en Administración
                </span>
              )}
            </button>
          </form>

          <div style={{ marginTop: '20px', textAlign: 'center', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
            <Link href="/" style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ArrowLeft size={14} /> Volver a la Tienda Principal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // RENDER FULL ADMIN DASHBOARD IF AUTHENTICATED WITH SUPABASE AUTH
  if (staffRole === 'other') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
        <div style={{ maxWidth: '420px', textAlign: 'center', backgroundColor: 'var(--bg-card)', borderRadius: '16px', padding: '28px', boxShadow: 'var(--shadow-sm)' }}>
          <h2 style={{ fontSize: '1.2rem', fontWeight: 800, marginBottom: '8px' }}>Este panel es solo para administración</h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginBottom: '18px' }}>Tu usuario es de ventas o caja: trabajá desde la Caja.</p>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
            <a href="/caja" className="btn-primary" style={{ textDecoration: 'none' }}>Ir a la Caja</a>
            <button type="button" onClick={handleAdminLogout} className="btn-secondary">Salir</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ paddingBottom: '60px' }}>
      <AdminHeader
        onLogout={handleAdminLogout}
        visitCount={metrics.visitCount}
        notifPermission={notifPermission}
        onRequestNotif={handleRequestNotif}
        onOpenBackups={() => setActiveTab('backups')}
        isBackupsActive={activeTab === 'backups'}
      />

      {editSuccessMsg && (
        <div style={{ 
          backgroundColor: '#ECFDF5', 
          color: '#047857', 
          padding: '12px 18px', 
          borderRadius: 'var(--radius-sm)', 
          fontWeight: 700, 
          marginBottom: '20px',
          border: '1px solid #A7F3D0' 
        }}>
          ✓ {editSuccessMsg}
        </div>
      )}

      <AdminTabsNav activeTab={activeTab} onTabChange={setActiveTab} />

      {activeTab === 'pos' && (
        <PosTab
          products={products}
          orders={orders}
          onRefresh={() => dataStore.initAdminFromSupabase()}
        />
      )}

      {activeTab === 'backups' && (
        <BackupsTab
          products={products}
          orders={orders}
          clients={clients}
        />
      )}

      {activeTab === 'metrics' && (
        <MetricsTab 
          metrics={metrics}
          products={products}
          orders={orders}
        />
      )}

      {WHATSAPP_ENABLED && activeTab === 'whatsapp' && (
        <WhatsAppTab />
      )}

      {activeTab === 'settings' && (
        <div style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
          borderRadius: '16px',
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.04)',
          maxWidth: '720px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '20px' }}>
            <div style={{
              backgroundColor: '#EFF6FF',
              color: '#2563EB',
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid #BFDBFE'
            }}>
              <CreditCard size={26} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.3rem', fontWeight: 800, margin: 0, color: 'var(--text-main)' }}>
                Datos de Transferencia (Mercado Pago / Banco)
              </h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                Configurá los 2 Alias, Titular y CUIT/CUIL que verán tus clientes al momento de pagar en el carrito.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveAlias} style={{ marginTop: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '6px', color: 'var(--text-main)' }}>
                  Mercado Pago - Alias 1:
                </label>
                <input 
                  type="text" 
                  value={alias1Input} 
                  onChange={(e) => { transferDirtyRef.current = true; setAlias1Input(e.target.value.toLowerCase()); }}
                  placeholder="alias.dulcevalentin.completar" 
                  className="form-input"
                  style={{
                    fontSize: '1rem',
                    fontWeight: 800,
                    padding: '10px 14px',
                    fontFamily: 'monospace',
                    borderRadius: '8px',
                    border: '2px solid #BFDBFE',
                    backgroundColor: 'var(--bg-surface-elevated)'
                  }}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '6px', color: 'var(--text-main)' }}>
                  Mercado Pago - Alias 2:
                </label>
                <input 
                  type="text" 
                  value={alias2Input} 
                  onChange={(e) => { transferDirtyRef.current = true; setAlias2Input(e.target.value.toLowerCase()); }}
                  placeholder="alias.dulcevalentin.completar" 
                  className="form-input"
                  style={{
                    fontSize: '1rem',
                    fontWeight: 800,
                    padding: '10px 14px',
                    fontFamily: 'monospace',
                    borderRadius: '8px',
                    border: '2px solid #BFDBFE',
                    backgroundColor: 'var(--bg-surface-elevated)'
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '6px', color: 'var(--text-main)' }}>
                  Nombre del Titular de la Cuenta:
                </label>
                <input 
                  type="text" 
                  value={holderInput} 
                  onChange={(e) => { transferDirtyRef.current = true; setHolderInput(e.target.value); }}
                  placeholder="Nombre y apellido del titular" 
                  className="form-input"
                  style={{
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)'
                  }}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '6px', color: 'var(--text-main)' }}>
                  CUIT / CUIL del Titular:
                </label>
                <input 
                  type="text" 
                  value={cuitInput} 
                  onChange={(e) => { transferDirtyRef.current = true; setCuitInput(e.target.value); }}
                  placeholder="XX-XXXXXXXX-X" 
                  className="form-input"
                  style={{
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)'
                  }}
                  required
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="submit" disabled={isSavingTransfer} className="btn-hero-primary" style={{ padding: '12px 24px', borderRadius: '10px', fontWeight: 800, opacity: isSavingTransfer ? 0.7 : 1 }}>
                {isSavingTransfer ? 'Guardando...' : '✓ Guardar y Publicar Datos de Transferencia'}
              </button>

              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                Se actualizarán automáticamente en la pantalla de pago de todos los clientes.
              </span>
            </div>
          </form>

          {/* Customer Preview Card */}
          <div style={{
            marginTop: '28px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '10px' }}>
              👁️ Vista previa de cómo lo verán tus clientes en el carrito:
            </div>
            <div style={{
              backgroundColor: '#EFF6FF',
              border: '2px dashed #3B82F6',
              borderRadius: '10px',
              padding: '14px',
              textAlign: 'center'
            }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1E40AF', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                💳 Datos para Transferencia (Mercado Pago)
              </div>
              <div style={{ fontSize: '0.8rem', color: '#1E3A8A', margin: '6px 0 10px 0', fontWeight: 600 }}>
                <strong>Titular:</strong> {holderInput || '[completar]'} | <strong>CUIT:</strong> {cuitInput || '[completar]'}
              </div>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '12px',
                backgroundColor: '#FFFFFF',
                border: '1px solid #BFDBFE',
                padding: '6px 14px',
                borderRadius: '8px',
                margin: '4px 0'
              }}>
                <span style={{ fontSize: '1rem', fontWeight: 900, color: '#1D4ED8', fontFamily: 'monospace' }}>
                  Alias 1: {alias1Input || 'alias.dulcevalentin.completar'}
                </span>
              </div>
              {alias2Input && (
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '12px',
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #BFDBFE',
                  padding: '6px 14px',
                  borderRadius: '8px',
                  margin: '4px 0 10px 8px'
                }}>
                  <span style={{ fontSize: '1rem', fontWeight: 900, color: '#1D4ED8', fontFamily: 'monospace' }}>
                    Alias 2: {alias2Input}
                  </span>
                </div>
              )}
              <p style={{ fontSize: '0.75rem', color: '#1E40AF', margin: 0, fontWeight: 600 }}>
                Podés adjuntar tu comprobante de pago subiendo la foto desde esta pantalla o enviárnoslo por WhatsApp junto con tu pedido.
              </p>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'whatsapp' && (
        <WhatsAppTab />
      )}

      {expansionEnabled && activeTab === 'transfers' && <BranchTransfers products={products} />}

      {expansionEnabled && activeTab === 'stock' && (
        <>
          <BranchInventory products={products} />
          <button type="button" className="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setActiveTab('transfers')}>
            Pedidos y envíos de mercadería entre locales
          </button>
        </>
      )}
      {activeTab === 'stock' && (
        <StockTab
          products={filteredProducts}
          categories={categories}
          searchFilter={searchFilter}
          setSearchFilter={setSearchFilter}
          onUpdateStock={handleStockUpdate}
          onUpdateSizesColors={handleUpdateSizesColors}
          onToggleActive={handleToggleActive}
          onUpdateDetails={handleUpdateDetails}
          onCreateProduct={handleCreateProduct}
          onDeleteProduct={handleDeleteProduct}
        />
      )}

      {activeTab === 'prices' && (
        <PricesTab 
          products={filteredProducts}
          allProductsCount={products.length}
          allProducts={products}
          searchFilter={searchFilter}
          setSearchFilter={setSearchFilter}
          onUpdatePrice={handlePriceUpdate}
          onUpdatePricePercentage={handlePricePercentageUpdate}
          onToggleOffer={handleToggleOffer}
          onToggleNew={handleToggleNew}
          onSetFeatured={handleSetFeatured}
          onUnsetFeatured={handleUnsetFeatured}
          onUpdatePricePerSize={handleUpdatePricePerSize}
          onToggleExemptMin3={handleToggleExemptMin3}
          onSetHeroBadge={handleSetHeroBadge}
          onRemoveHeroBadge={handleRemoveHeroBadge}
        />
      )}

      {activeTab === 'newProduct' && (
        <AddProductTab
          categories={categories}
          onCreateProduct={handleCreateProduct}
        />
      )}

      {activeTab === 'bulk' && (
        <BulkImportTab
          onBulkImport={handleBulkImport}
        />
      )}

      {activeTab === 'categories' && (
        <CategoriesTab
          categories={categories}
          products={products}
          onAddCategory={handleAddCategory}
          onAddSubcategory={handleAddSubcategory}
          onDeleteCategory={handleDeleteCategory}
          onDeleteSubcategory={handleDeleteSubcategory}
        />
      )}

      {activeTab === 'images' && (
        <ImagesTab 
          products={filteredProducts}
          onUpdateImage={handleImageUpdate}
          categoryImages={categoryImages}
          onUpdateCategoryImage={handleUpdateCategoryImage}
        />
      )}

      {activeTab === 'orders' && (
        <OrdersTab 
          orders={orders}
          mpTransfers={mpTransfers}
          mpConfigured={mpConfigured}
          mpLoading={mpLoading}
          onFetchMpTransfers={fetchMpTransfers}
        />
      )}

      {FEATURES.POS && activeTab === 'staff' && (
        <StaffTab />
      )}

      {activeTab === 'sellers' && (
        <SellersTab />
      )}

      {activeTab === 'payroll' && (
        <PayrollTab />
      )}

      {activeTab === 'banners' && (
        <BannersTab />
      )}

      {activeTab === 'suppliers' && (
        <SuppliersTab products={products} />
      )}

      {activeTab === 'clients' && (
        <ClientsTab clients={clients} />
      )}

      {activeTab === 'raffle' && (
        <RaffleTab tickets={tickets} />
      )}
    </div>
  );
}
