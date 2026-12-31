'use client';

import {expansionEnabled} from '@/lib/expansion.mjs';
import { FEATURES } from '@/lib/features';
import {
  Barcode,
  BarChart3,
  Package,
  Truck,
  DollarSign,
  Image as ImageIcon,
  Layers,
  Users,
  Sparkles,
  FolderPlus,
  FileSpreadsheet,
  CreditCard,
  MessageSquare,
  PlusCircle,
  Megaphone,
  NotebookPen,
  UserCog,
  UserPlus,
  ShieldCheck,
  Wallet
} from 'lucide-react';

export default function AdminTabsNav({ activeTab, onTabChange }) {
  const tabs = [
    { id: 'pos', label: '🛒 Punto de Venta (Caja)', icon: Barcode },
    { id: 'metrics', label: 'Métricas & Arqueo de Caja', icon: BarChart3 },
    { id: 'whatsapp', label: '💬 WhatsApp CRM & IA', icon: MessageSquare },
    { id: 'settings', label: '💳 Alias de Transferencia', icon: CreditCard },
    { id: 'newProduct', label: '➕ Nuevo Producto', icon: PlusCircle },
    { id: 'stock', label: 'Control de Stock', icon: Package },
    ...(expansionEnabled ? [{ id: 'transfers', label: 'Pedidos y envíos de mercadería', icon: Truck }] : []),
    { id: 'suppliers', label: 'Anotador de Proveedores', icon: NotebookPen },
    { id: 'prices', label: 'Cambio de Precios', icon: DollarSign },
    { id: 'bulk', label: 'Carga Masiva (CSV)', icon: FileSpreadsheet },
    { id: 'categories', label: 'Categorías & Subcategorías', icon: FolderPlus },
    { id: 'images', label: 'Gestión de Imágenes', icon: ImageIcon },
    { id: 'banners', label: 'Banners del Inicio', icon: Megaphone },
    { id: 'orders', label: 'Órdenes & Comprobantes', icon: Layers },
    { id: 'clients', label: 'Ranking de Clientes', icon: Users },
    { id: 'sellers', label: 'Vendedoras', icon: UserPlus },
    { id: 'payroll', label: '💸 Liquidación de Vendedoras', icon: Wallet },
    ...(FEATURES.POS ? [{ id: 'staff', label: 'Personal y Comisiones', icon: UserCog }] : []),
    { id: 'raffle', label: '🎰 Sorteo en Vivo', icon: Sparkles }
  ];

  return (
    <div className="admin-tabs">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`admin-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
          >
            <Icon size={16} style={{ display: 'inline', marginRight: '6px' }} />
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
