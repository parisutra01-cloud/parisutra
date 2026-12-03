import { useState, useEffect, useRef } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import BrandLogo from '../BrandLogo.jsx';
import { AdminIcon } from './AdminIcons.jsx';

const PRODUCTS_SUBLINKS = [
  { to: '/admin/products', label: 'All Products', end: true },
  { to: '/admin/products/new', label: 'Add New Product' },
  { to: '/admin/products/categories', label: 'Categories' },
  { to: '/admin/products/variations', label: 'Manage Variations' },
  { to: '/admin/products/bulk-upload', label: 'Bulk Upload (Excel)' },
  { to: '/admin/products/inventory', label: 'Inventory / Stock' },
  { to: '/admin/products/reviews', label: 'Product Reviews' },
];

const ORDERS_SUBLINKS = [
  { to: '/admin/orders', label: 'All Orders', end: true },
  { to: '/admin/orders/pending', label: 'Pending Orders' },
  { to: '/admin/orders/processing', label: 'Processing Orders' },
  { to: '/admin/orders/shipped', label: 'Shipped Orders' },
  { to: '/admin/orders/delivered', label: 'Delivered Orders' },
  { to: '/admin/orders/cancelled', label: 'Cancelled Orders' },
  { to: '/admin/orders/returns', label: 'Return & Refunds' },
  { to: '/admin/payments/reconciliation', label: 'Payment Reconciliation' },
];

const CUSTOMERS_SUBLINKS = [
  { to: '/admin/customers', label: 'All Customers', end: true },
  { to: '/admin/customers/groups', label: 'Customer Groups' },
  { to: '/admin/customers/reviews', label: 'Customer Reviews' },
  { to: '/admin/customers/email-marketing', label: 'Email Marketing' },
  { to: '/admin/customers/loyalty', label: 'Loyalty & Rewards' },
];

const WHOLESALE_SUBLINKS = [
  { to: '/admin/wholesale', label: 'Overview', end: true },
  { to: '/admin/wholesale/enquiries', label: 'Enquiries' },
  { to: '/admin/wholesale/customers', label: 'Wholesale Customers' },
  { to: '/admin/wholesale/bulk-orders', label: 'Bulk Orders' },
  { to: '/admin/wholesale/price-lists', label: 'Price Lists' },
  { to: '/admin/wholesale/product-catalog', label: 'Product Catalog' },
  { to: '/admin/wholesale/quotations', label: 'Quotations' },
  { to: '/admin/wholesale/applications', label: 'Applications' },
  { to: '/admin/wholesale/credit', label: 'Credit & Payments' },
  { to: '/admin/wholesale/reports', label: 'Reports' },
];

const CONTENT_SUBLINKS = [
  { to: '/admin/content/banners', label: 'Banners' },
  { to: '/admin/content/design-images', label: 'Design Images' },
  { to: '/admin/content/homepage', label: 'Collection Pages' },
  { to: '/admin/content/blogs', label: 'Blogs & Articles' },
  { to: '/admin/content/announcements', label: 'Top banner' },
  { to: '/admin/content/faqs', label: 'FAQs' },
  { to: '/admin/content/messages', label: 'Contact Messages' },
  { to: '/admin/media', label: 'Media Library' },
];

const REPORTS_SUBLINKS = [
  { to: '/admin/reports/sales', label: 'Sales Reports' },
  { to: '/admin/reports/products', label: 'Product Reports' },
  { to: '/admin/reports/customers', label: 'Customer Reports' },
  { to: '/admin/reports/marketing', label: 'Marketing Reports' },
  { to: '/admin/reports/inventory', label: 'Inventory Reports' },
  { to: '/admin/reports/export', label: 'Export Reports' },
];


function AdminCollapsiblePanel({ open, children, className = '' }) {
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      }`}
      aria-hidden={!open}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          className={`ml-5 mt-1 space-y-0.5 border-l border-[#E6CFD3] pl-3 transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${
            open ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0'
          } ${className}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Route guard for /admin/*. It only decides what to render; all layout state lives in AdminShell,
 * so the shell's hooks run in the same order on every render (React Rules of Hooks). Previously the
 * auth early-returns sat before the layout's useState/useEffect calls, so the render after the session
 * check finished called more hooks than the first one and React unmounted the app (blank page on
 * refresh / direct link).
 */
export default function AdminLayout() {
  const { user, loading, sessionError, retrySession } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div role="status" aria-live="polite" className="flex min-h-screen items-center justify-center bg-[#FDF8F6] text-sm text-[#6E565C]">
        Checking access…
      </div>
    );
  }
  if (!user && sessionError) {
    // QA-12: the session couldn't be verified for a temporary reason. Keep the admin signed in (the token
    // is kept) and offer a retry, instead of sending them to the login page.
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FDF8F6] p-4">
        <div role="alert" data-testid="session-unavailable" className="max-w-md rounded-2xl border border-amber-300 bg-white p-6 text-sm text-[#4A3439] shadow-sm">
          <h1 className="text-base font-semibold text-[#8E1428]">Couldn&apos;t confirm your access</h1>
          <p className="mt-2">{sessionError}</p>
          <p className="mt-1 text-[#6E565C]">You are still signed in. Try again in a moment.</p>
          <button type="button" data-testid="session-retry" onClick={retrySession} className="btn-primary mt-4 text-xs">
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!user) {
    // Remember the requested admin page so the login page can return to it.
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  if (user.role !== 'admin') return <Navigate to="/" replace />;

  return <AdminShell user={user} />;
}

function AdminShell({ user }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const isProductsSection = pathname.startsWith('/admin/products');
  const isOrdersSection = pathname.startsWith('/admin/orders');
  const isCustomersSection = pathname.startsWith('/admin/customers');
  const isContentSection = pathname.startsWith('/admin/content') || pathname.startsWith('/admin/media');
  const isWholesaleSection = pathname.startsWith('/admin/wholesale');
  const isReportsSection = pathname.startsWith('/admin/reports');
  const isSettingsSection = pathname.startsWith('/admin/settings');

  const [productsOpen, setProductsOpen] = useState(isProductsSection);
  const [ordersOpen, setOrdersOpen] = useState(isOrdersSection);
  const [customersOpen, setCustomersOpen] = useState(isCustomersSection);
  const [wholesaleOpen, setWholesaleOpen] = useState(isWholesaleSection);
  const [contentOpen, setContentOpen] = useState(isContentSection);
  const [reportsOpen, setReportsOpen] = useState(isReportsSection);
  const [globalSearch, setGlobalSearch] = useState('');

  useEffect(() => {
    setGlobalSearch('');
    if (pathname.startsWith('/admin/products')) {
      setProductsOpen(true);
      setOrdersOpen(false);
      setCustomersOpen(false);
      setWholesaleOpen(false);
      setContentOpen(false);
      setReportsOpen(false);
    } else if (pathname.startsWith('/admin/orders')) {
      setOrdersOpen(true);
      setProductsOpen(false);
      setCustomersOpen(false);
      setWholesaleOpen(false);
      setContentOpen(false);
      setReportsOpen(false);
    } else if (pathname.startsWith('/admin/customers')) {
      setCustomersOpen(true);
      setProductsOpen(false);
      setOrdersOpen(false);
      setWholesaleOpen(false);
      setContentOpen(false);
      setReportsOpen(false);
    } else if (pathname.startsWith('/admin/reports')) {
      setReportsOpen(true);
      setProductsOpen(false);
      setOrdersOpen(false);
      setCustomersOpen(false);
      setWholesaleOpen(false);
      setContentOpen(false);
    } else if (pathname.startsWith('/admin/content') || pathname.startsWith('/admin/media')) {
      setContentOpen(true);
      setWholesaleOpen(false);
      setProductsOpen(false);
      setOrdersOpen(false);
      setCustomersOpen(false);
      setReportsOpen(false);
    } else if (pathname.startsWith('/admin/wholesale')) {
      setWholesaleOpen(true);
      setContentOpen(false);
      setProductsOpen(false);
      setOrdersOpen(false);
      setCustomersOpen(false);
      setReportsOpen(false);
    }
  }, [pathname]);

  const searchPlaceholder = pathname.includes('/wholesale/applications')
    ? 'Search wholesale applications by name, company, email, GST, or phone...'
    : pathname.includes('/wholesale/bulk-orders')
      ? 'Search bulk orders by order ID, customer name, company, or product...'
      : pathname.includes('/wholesale/credit')
        ? 'Search customers, invoices, payments, order ID, or reference number...'
        : pathname.includes('/wholesale/price-lists')
          ? 'Search price lists by name, customer group, product, or SKU...'
          : pathname.includes('/wholesale/product-catalog')
            ? 'Search wholesale products by name, SKU, category, or price...'
            : pathname.includes('/wholesale/quotations')
              ? 'Search quotations by quote ID, customer name, company, or status...'
              : pathname.includes('/wholesale/reports')
                ? 'Search reports, customers, orders, products, or date range...'
                : pathname.includes('/wholesale/customers')
                  ? 'Search wholesale customers by name, company, GST, email...'
                  : pathname.startsWith('/admin/wholesale')
                    ? 'Search wholesale customers, orders, products, or applications...'
          : pathname.includes('/reports/marketing')
            ? 'Search campaigns, ads, channels, or keywords...'
    : pathname.includes('/reports/products')
      ? 'Search products, SKU, category, or brand...'
      : pathname.includes('/reports/customers')
        ? 'Search customers by name, email, phone, or location...'
        : pathname.includes('/reports/export')
          ? 'Search reports, products, orders, customers...'
          : pathname.includes('/reports/inventory')
            ? 'Search products, SKU, categories, or inventory...'
            : pathname.startsWith('/admin/reports')
              ? 'Search reports, sales, orders, products, or customers...'
          : pathname.includes('/products/categories')
    ? 'Search categories by name...'
    : pathname.includes('/products/inventory')
      ? 'Search products, SKUs, orders, customers...'
      : pathname.includes('/products/variations')
        ? 'Search products, orders, customers...'
        : pathname.includes('/products/reviews')
          ? 'Search products, orders, customers, reviews...'
          : pathname.startsWith('/admin/products')
            ? 'Search products, SKU, categories...'
      : pathname.includes('/orders/delivered')
        ? 'Search orders, customer name, order ID, product, tracking ID...'
    : pathname.includes('/orders/processing')
      ? 'Search orders, customer name, order ID, product, SKU...'
      : pathname.includes('/orders/shipped')
        ? 'Search orders, customer name, order ID, tracking ID...'
        : pathname.includes('/orders/returns')
          ? 'Search orders, customer name, order ID, product, return reason...'
          : pathname.startsWith('/admin/orders')
            ? 'Search orders, customers, products, order ID...'
      : pathname.includes('/customers/groups')
        ? 'Search customers, groups, email, or group ID...'
        : pathname.includes('/customers/reviews')
          ? 'Search reviews, customer name, product name, or order ID...'
          : pathname.includes('/customers/email-marketing')
            ? 'Search campaigns, emails, subscribers, or templates...'
            : pathname.includes('/customers/loyalty')
              ? 'Search loyalty groups, customers, points, rewards...'
              : pathname.startsWith('/admin/customers')
                ? 'Search customers by name, email, phone number, or order ID...'
                : pathname.includes('/announcements')
                  ? 'Search announcements by title, content, type, or status...'
                  : pathname.includes('/blogs')
                    ? 'Search blogs, articles, tags, or keywords...'
                    : pathname.includes('/faqs')
                      ? 'Search FAQs by question, keyword, category, or status...'
                      : pathname.includes('/homepage')
                        ? 'Search collections by name, handle, products, or status...'
                        : pathname.includes('/media')
                          ? 'Search images, videos, documents by name, tags, or type...'
                          : 'Search content by title, type, product, category, or status...';

  // Mobile/tablet navigation drawer (below the lg breakpoint the sidebar is off-canvas).
  const [navOpen, setNavOpen] = useState(false);
  const closeNavButton = useRef(null);

  // Close the drawer after navigating.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // While open: Escape closes it, the page behind does not scroll, and focus moves into the drawer.
  useEffect(() => {
    if (!navOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setNavOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    closeNavButton.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [navOpen]);

  // If the window grows to desktop width while the drawer is open, release the scroll lock.
  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 1024px)');
    if (!desktop) return undefined;
    const onChange = (e) => { if (e.matches) setNavOpen(false); };
    desktop.addEventListener?.('change', onChange);
    return () => desktop.removeEventListener?.('change', onChange);
  }, []);

  const handleProductsHeaderClick = () => {
    if (!isProductsSection) {
      setProductsOpen(true);
      navigate('/admin/products');
    } else {
      setProductsOpen((v) => !v);
    }
  };

  const handleOrdersHeaderClick = () => {
    if (!isOrdersSection) {
      setOrdersOpen(true);
      navigate('/admin/orders');
    } else {
      setOrdersOpen((v) => !v);
    }
  };

  const handleCustomersHeaderClick = () => {
    if (!isCustomersSection) {
      setCustomersOpen(true);
      navigate('/admin/customers');
    } else {
      setCustomersOpen((v) => !v);
    }
  };

  const handleWholesaleHeaderClick = () => {
    if (!isWholesaleSection) {
      setWholesaleOpen(true);
      navigate('/admin/wholesale');
    } else {
      setWholesaleOpen((v) => !v);
    }
  };

  const handleContentHeaderClick = () => {
    if (!isContentSection) {
      setContentOpen(true);
      navigate('/admin/content');
    } else {
      setContentOpen((v) => !v);
    }
  };

  const handleReportsHeaderClick = () => {
    if (!isReportsSection) {
      setReportsOpen(true);
      navigate('/admin/reports');
    } else {
      setReportsOpen((v) => !v);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#FDF8F6] text-[#1E3A5F]">
      {/* Backdrop behind the mobile/tablet drawer; tapping it closes the menu. */}
      {navOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#1E3A5F]/40 lg:hidden"
          onClick={() => setNavOpen(false)}
          aria-hidden="true"
          data-testid="admin-nav-backdrop"
        />
      )}

      {/* Left Admin Sidebar: static column on desktop (lg+), off-canvas drawer below lg. */}
      <aside
        id="admin-sidebar"
        aria-label="Admin navigation"
        data-testid="admin-sidebar"
        data-open={navOpen ? 'true' : 'false'}
        className={`fixed inset-y-0 left-0 z-50 flex w-[248px] shrink-0 flex-col justify-between overflow-y-auto border-r border-[#F0DFE2] bg-[#FAF0EE] px-3.5 py-5 shadow-xl transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 lg:overflow-visible lg:shadow-none lg:transition-none ${
          // Closed drawer: off-screen and invisible (not focusable); always visible from lg up.
          navOpen ? 'translate-x-0' : '-translate-x-full invisible lg:visible'
        }`}
      >
        <div>
          {/* Close button (drawer only) */}
          <div className="mb-2 flex justify-end lg:hidden">
            <button
              ref={closeNavButton}
              type="button"
              onClick={() => setNavOpen(false)}
              aria-label="Close menu"
              data-testid="admin-nav-close"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#1E3A5F] hover:bg-[#F5E4E6] cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          {/* Brand Logo */}
          <div className="mb-5 flex justify-center">
            <BrandLogo to="/admin" size="admin" />
          </div>

          {/* Navigation Menu */}
          <nav className="space-y-1 text-xs">
            <NavLink
              to="/admin"
              end
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 font-medium transition ${
                  isActive
                    ? 'bg-[#F5DCE0] font-semibold text-[#B01634]'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`
              }
            >
              <span className="text-[#B01634]">
                <AdminIcon name="dashboard" className="h-4 w-4" />
              </span>
              <span>Dashboard</span>
            </NavLink>

            {/* Collapsible Products Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleProductsHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isProductsSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={isProductsSection ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="products" className="h-4 w-4" />
                  </span>
                  <span>Products</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${productsOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={productsOpen}>
                  {PRODUCTS_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to + sub.label}
                      to={sub.to}
                      end={sub.end}
                      tabIndex={productsOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            {/* Collapsible Orders Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleOrdersHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isOrdersSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={isOrdersSection ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="orders" className="h-4 w-4" />
                  </span>
                  <span>Orders</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${ordersOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={ordersOpen}>
                  {ORDERS_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to}
                      to={sub.to}
                      end={sub.end}
                      tabIndex={ordersOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            {/* Collapsible Customers Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleCustomersHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isCustomersSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={isCustomersSection ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="customers" className="h-4 w-4" />
                  </span>
                  <span>Customers</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${customersOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={customersOpen}>
                  {CUSTOMERS_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to}
                      to={sub.to}
                      end={sub.end}
                      tabIndex={customersOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            {/* Collapsible Wholesale Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleWholesaleHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isWholesaleSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span
                    className={
                      isWholesaleSection
                        ? 'text-white'
                        : 'text-[#B01634]'
                    }
                  >
                    <AdminIcon name="wholesale" className="h-4 w-4" />
                  </span>
                  <span>Wholesale</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${wholesaleOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={wholesaleOpen}>
                  {WHOLESALE_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to + sub.label}
                      to={sub.to}
                      end={sub.end}
                      tabIndex={wholesaleOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            <NavLink
              to="/admin/coupons"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 font-medium transition ${
                  isActive
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={isActive ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="coupons" className="h-4 w-4" />
                  </span>
                  <span>Coupons & Offers</span>
                </>
              )}
            </NavLink>

            {/* Collapsible Content Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleContentHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isContentSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={isContentSection ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="content" className="h-4 w-4" />
                  </span>
                  <span>Content</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${contentOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={contentOpen}>
                  {CONTENT_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to}
                      to={sub.to}
                      tabIndex={contentOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            {/* Collapsible Reports Section */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={handleReportsHeaderClick}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold transition-[background,color,box-shadow] duration-200 ease-out cursor-pointer ${
                  isReportsSection
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={isReportsSection ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="reports" className="h-4 w-4" />
                  </span>
                  <span>Reports</span>
                </span>
                <AdminIcon
                  name="chevron-down"
                  className={`h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none ${reportsOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <AdminCollapsiblePanel open={reportsOpen}>
                  {REPORTS_SUBLINKS.map((sub) => (
                    <NavLink
                      key={sub.to}
                      to={sub.to}
                      tabIndex={reportsOpen ? undefined : -1}
                      className={({ isActive }) =>
                        `block rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                          isActive
                            ? 'bg-[#F6DCE0] font-semibold text-[#B01634]'
                            : 'font-medium text-[#2A476E] hover:bg-[#F5E4E6] hover:text-[#B01634]'
                        }`
                      }
                    >
                      {sub.label}
                    </NavLink>
                  ))}
              </AdminCollapsiblePanel>
            </div>

            <NavLink
              to="/admin/settings"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 font-medium transition ${
                  isActive
                    ? 'bg-gradient-to-r from-[#8E1428] to-[#C2183B] text-white shadow-sm'
                    : 'text-[#1E3A5F] hover:bg-[#F5E4E6]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={isActive ? 'text-white' : 'text-[#B01634]'}>
                    <AdminIcon name="settings" className="h-4 w-4" />
                  </span>
                  <span>Settings</span>
                </>
              )}
            </NavLink>

          </nav>
        </div>

      </aside>

      {/* Main Right Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2.5 border-b border-[#EFE3E4] bg-[#FDF9F8] px-3 py-3 sm:gap-4 sm:px-6">
          {/* Menu toggle (below lg, where the sidebar is a drawer) */}
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label="Open menu"
            aria-controls="admin-sidebar"
            aria-expanded={navOpen}
            data-testid="admin-nav-toggle"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#EAE2E0] bg-white text-[#1E3A5F] hover:bg-[#F5E4E6] cursor-pointer lg:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>

          {/* Global Search Input: own full-width row on phones, inline from sm up. */}
          <div className="order-last flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-[#EAE2E0] bg-[#F4F1F0] px-3.5 py-2 sm:order-none sm:w-auto sm:flex-1 sm:max-w-xs lg:w-full lg:flex-none lg:max-w-md">
            <AdminIcon name="search" className="h-4 w-4 text-[#2A476E]" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-[#1E3A5F] placeholder:text-[#64748B] focus:outline-none"
            />
          </div>

          {/* Right Utilities */}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-4">
            <Link
              to="/"
              aria-label="View Store"
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5B8C2] bg-[#FCEEEF] px-2.5 py-2 text-xs font-semibold text-[#B01634] transition hover:bg-[#F8DCE0] sm:px-4"
            >
              <AdminIcon name="eye" className="h-4 w-4" />
              <span className="hidden sm:inline">View Store</span>
            </Link>

            <Link
              to="/admin/content/announcements"
              className="relative flex h-9 w-9 items-center justify-center rounded-full text-[#1E3A5F] hover:bg-[#F5E4E6]"
              aria-label="Notifications"
            >
              <AdminIcon name="bell" className="h-5 w-5" />
              <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#C81E45] text-[9px] font-bold text-white">
                5
              </span>
            </Link>

            <div className="flex min-w-0 items-center gap-2.5 pl-1">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#D84367] text-xs font-bold text-white">
                AS
              </div>
              <div className="hidden text-left sm:block">
                <p className="text-xs font-semibold leading-tight text-[#1E3A5F]">
                  {user?.name || 'Admin'}
                </p>
                <p className="text-[10px] text-[#64748B]">PARISUTRA</p>
              </div>
              <AdminIcon name="chevron-down" className="hidden h-3.5 w-3.5 text-[#64748B] sm:block" />
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="min-w-0 flex-1 overflow-x-hidden p-4 sm:p-6">
          <Outlet context={{ globalSearch, setGlobalSearch }} />
        </main>
      </div>
    </div>
  );
}
