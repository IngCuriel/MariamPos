import React, { useState, useMemo, useEffect } from 'react';
import Header from '../components/Header';
import Card from '../components/Card';
import POSConfigModal from '../components/POSConfigModal';
import OnlineStoreModal from '../components/OnlineStoreModal';
import RechargesModal from '../components/RechargesModal';
import WalletsModal from '../components/WalletsModal';
import AccountsReceivableModal from '../components/AccountsReceivableModal';
import RecoverContainersModal from '../components/RecoverContainersModal';
import SalesByClientModal from '../components/SalesByClientModal';
import SalesByProductModal from '../components/SalesByProductModal';
import OnlineStoreConfigModal from './sales/OnlineStoreConfigModal';
import type { POSPageConfig, POSModuleConfig } from '../types/posConfig';
import { loadPOSConfig, savePOSConfig } from '../utils/posConfig';
import { useOnlineStoreConfig } from '../hooks/useOnlineStoreConfig';
import '../styles/pages/pos/posPage.css';

interface POSPageProps {
  onBack: () => void;
  onProductsClick: () => void;
  onSalesClick: () => void;
  onClientClick:() => void;
  onReportClick:() => void;
  onInventoryClick:() => void;
  onUsersClick?:() => void;
  onShiftHistoryClick?:() => void;
  onCashMovementsHistoryClick?:() => void;
  onCopiesClick?:() => void;
  onContainersClick?:() => void;
  onHelpClick?:() => void;
  onSuppliersClick?:() => void;
  onPurchasesClick?:() => void;
  onAccountPayablesClick?:() => void;
  onStaleProductsClick?:() => void;
}

const POSPage: React.FC<POSPageProps> = ({ 
  onBack, 
  onProductsClick, 
  onSalesClick, 
  onClientClick, 
  onReportClick, 
  onInventoryClick, 
  onUsersClick, 
  onShiftHistoryClick, 
  onCashMovementsHistoryClick,
  onCopiesClick,
  onContainersClick,
  onHelpClick,
  onSuppliersClick,
  onPurchasesClick,
  onAccountPayablesClick,
  onStaleProductsClick
}) => {
  const [config, setConfig] = useState<POSPageConfig>(loadPOSConfig());
  const [branchLabel, setBranchLabel] = useState<string>('');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const { isOnlineStoreVisible } = useOnlineStoreConfig();

  // Sucursal/caja para mostrarlas en la barra superior del menú.
  useEffect(() => {
    const sucursal = localStorage.getItem('sucursal');
    const caja = localStorage.getItem('caja');
    if (sucursal) {
      setBranchLabel(caja ? `${sucursal} · ${caja}` : sucursal);
    }
  }, []);
  const [showOnlineStoreModal, setShowOnlineStoreModal] = useState(false);
  const [showRechargesModal, setShowRechargesModal] = useState(false);
  const [showWalletsModal, setShowWalletsModal] = useState(false);
  const [showReceivablesModal, setShowReceivablesModal] = useState(false);
  const [showRecoverContainersModal, setShowRecoverContainersModal] = useState(false);
  const [showSalesByClientModal, setShowSalesByClientModal] = useState(false);
  const [showSalesByProductModal, setShowSalesByProductModal] = useState(false);
  const [showOnlineStoreConfig, setShowOnlineStoreConfig] = useState(false);

  // Mapeo de funciones onClick
  const onClickHandlers = useMemo(() => ({
    onSalesClick,
    onProductsClick,
    onContainersClick,
    onClientClick,
    onInventoryClick,
    onUsersClick,
    onSuppliersClick,
    onPurchasesClick,
    onAccountPayablesClick,
    onStaleProductsClick,
    onCopiesClick,
    onHelpClick,
    onReportClick,
    onShiftHistoryClick,
    onCashMovementsHistoryClick,
    // El acceso al módulo de tienda online (OnlineStoreModal) solo está
    // disponible cuando la tienda está configurada y habilitada. Si no lo
    // está, el handler queda undefined e isModuleAvailable oculta el módulo.
    // (El acceso a la CONFIGURACIÓN de tienda online es independiente y
    // siempre está disponible desde el menú de administración.)
    onOnlineStoreClick: isOnlineStoreVisible
      ? () => setShowOnlineStoreModal(true)
      : undefined,
    onRechargesClick: () => setShowRechargesModal(true),
    // El monedero vive en la tienda online: solo se ofrece si la tienda está habilitada.
    onWalletsClick: isOnlineStoreVisible ? () => setShowWalletsModal(true) : undefined,
    onReceivablesClick: () => setShowReceivablesModal(true),
    onRecoverContainersClick: () => setShowRecoverContainersModal(true),
    onSalesByClientClick: () => setShowSalesByClientModal(true),
    onSalesByProductClick: () => setShowSalesByProductModal(true),
  }), [
    onSalesClick,
    onProductsClick,
    onContainersClick,
    onClientClick,
    onInventoryClick,
    onUsersClick,
    onSuppliersClick,
    onPurchasesClick,
    onAccountPayablesClick,
    onStaleProductsClick,
    onCopiesClick,
    onHelpClick,
    onReportClick,
    onShiftHistoryClick,
    onCashMovementsHistoryClick,
    isOnlineStoreVisible,
  ]);

  const handleConfigSave = (newConfig: POSPageConfig) => {
    savePOSConfig(newConfig);
    setConfig(newConfig);
  };

  const handleModuleClick = (module: POSModuleConfig) => {
    if (module.onClick && onClickHandlers[module.onClick as keyof typeof onClickHandlers]) {
      const handler = onClickHandlers[module.onClick as keyof typeof onClickHandlers];
      if (handler && typeof handler === 'function') {
        handler();
      }
    }
  };

  // Verificar si un módulo debe mostrarse (tiene onClick disponible)
  const isModuleAvailable = (module: POSModuleConfig): boolean => {
    if (!module.onClick) return false;
    const handler = onClickHandlers[module.onClick as keyof typeof onClickHandlers];
    return handler !== undefined && handler !== null;
  };

  // Renderizar secciones y módulos según la configuración
  const renderSections = () => {
    const visibleSections = config.sections
      .filter(s => s.visible)
      .sort((a, b) => a.order - b.order);

    return visibleSections.map((section) => {
      const sectionModules = config.modules
        .filter(m => m.section === section.id && m.visible && isModuleAvailable(m))
        .sort((a, b) => a.order - b.order);

      if (sectionModules.length === 0) return null;

      // La primera sección visible se destaca (cards más grandes).
      const isPrimary = section.id === 'operations';

      return (
        <div key={section.id} className={`pos-section ${isPrimary ? 'pos-section--primary' : ''}`}>
          <div className="pos-section-header">
            <h2 className="pos-section-title">
              <span className="section-icon">{section.icon}</span>
              {section.title}
            </h2>
          </div>
          <div className="pos-modules-grid">
            {sectionModules.map((module) => (
              <Card
                key={module.id}
                variant="feature"
                className={`pos-module-card ${module.id}`}
                onClick={() => handleModuleClick(module)}
                hoverable
              >
                <div className="pos-module-icon">{module.icon}</div>
                <div className="pos-module-text">
                  <h3 className="pos-module-title">{module.title}</h3>
                  <p className="pos-module-description">{module.description}</p>
                </div>
              </Card>
            ))}
          </div>
        </div>
      );
    });
  };

  return (
    <div className="pos-page">
      <div className="pos-page-container">
        <Header
          title="🏪 Menú Principal"
          onBack={onBack}
          backText="← Volver al Inicio"
          className="pos-page-header"
          actions={
            <>
              {branchLabel && (
                <span className="pos-branch-chip" title="Sucursal · Caja">
                  📍 {branchLabel}
                </span>
              )}
              {onUsersClick && (
                <button
                  className="pos-config-button"
                  onClick={onUsersClick}
                  title="Cajeros"
                >
                  👤
                </button>
              )}
              <button
                className="pos-config-button"
                onClick={() => setShowConfigModal(true)}
                title="Configurar módulos"
              >
                ⚙️
              </button>
              <button
                className="pos-config-button"
                onClick={() => setShowOnlineStoreConfig(true)}
                title="Configuración de tienda online"
              >
                🛒
              </button>
            </>
          }
        />
        
        <div className="pos-page-content">
          {renderSections()}
        </div>
      </div>

      <POSConfigModal
        isOpen={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        onSave={handleConfigSave}
        currentConfig={config}
      />

      <OnlineStoreModal
        isOpen={showOnlineStoreModal}
        onClose={() => setShowOnlineStoreModal(false)}
      />

      <RechargesModal
        isOpen={showRechargesModal}
        onClose={() => setShowRechargesModal(false)}
      />

      <WalletsModal
        isOpen={showWalletsModal}
        onClose={() => setShowWalletsModal(false)}
      />

      <AccountsReceivableModal
        isOpen={showReceivablesModal}
        onClose={() => setShowReceivablesModal(false)}
      />

      <RecoverContainersModal
        isOpen={showRecoverContainersModal}
        onClose={() => setShowRecoverContainersModal(false)}
      />

      <SalesByClientModal
        isOpen={showSalesByClientModal}
        onClose={() => setShowSalesByClientModal(false)}
      />

      <SalesByProductModal
        isOpen={showSalesByProductModal}
        onClose={() => setShowSalesByProductModal(false)}
      />

      <OnlineStoreConfigModal
        isOpen={showOnlineStoreConfig}
        onClose={() => setShowOnlineStoreConfig(false)}
      />
    </div>
  );
};

export default POSPage;
