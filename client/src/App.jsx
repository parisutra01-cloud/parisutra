import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import StoreLayout from './components/layout/StoreLayout.jsx';
import AdminLayout from './components/admin/AdminLayout.jsx';
import AccountLayout from './components/account/AccountLayout.jsx';
const HomePage = lazy(() => import('./pages/HomePage.jsx'));
const CategoryPage = lazy(() => import('./pages/CategoryPage.jsx'));
const NewArrivalsPage = lazy(() => import('./pages/NewArrivalsPage.jsx'));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage.jsx'));
const CartPage = lazy(() => import('./pages/CartPage.jsx'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage.jsx'));
const OrderSuccessPage = lazy(() => import('./pages/OrderSuccessPage.jsx'));
const TrackOrderPage = lazy(() => import('./pages/TrackOrderPage.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.jsx'));
const SearchPage = lazy(() => import('./pages/SearchPage.jsx'));
const ContactPage = lazy(() => import('./pages/ContactPage.jsx'));
const OurStoryPage = lazy(() => import('./pages/OurStoryPage.jsx'));
const PolicyPage = lazy(() => import('./pages/PolicyPage.jsx'));
const WholesalePage = lazy(() => import('./pages/WholesalePage.jsx'));
const AccountDashboardPage = lazy(() => import('./pages/account/AccountDashboardPage.jsx'));
const MyOrdersPage = lazy(() => import('./pages/account/MyOrdersPage.jsx'));
const OrderDetailPage = lazy(() => import('./pages/account/OrderDetailPage.jsx'));
const WishlistPage = lazy(() => import('./pages/account/WishlistPage.jsx'));
const AddressesPage = lazy(() => import('./pages/account/AddressesPage.jsx'));
const AccountSettingsPage = lazy(() => import('./pages/account/AccountSettingsPage.jsx'));
const NotificationsPage = lazy(() => import('./pages/account/NotificationsPage.jsx'));
const HelpPage = lazy(() => import('./pages/account/HelpPage.jsx'));
const LogoutPage = lazy(() => import('./pages/account/LogoutPage.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard.jsx'));
const AdminFeatureUnavailablePage = lazy(() => import('./pages/admin/AdminFeatureUnavailablePage.jsx'));
const AdminReviewManagementPage = lazy(() => import('./pages/admin/AdminReviewManagementPage.jsx'));
const AdminCouponsPage = lazy(() => import('./pages/admin/AdminCouponsPage.jsx'));
const AdminPaymentReconciliationPage = lazy(() => import('./pages/admin/AdminPaymentReconciliationPage.jsx'));
const AdminProductsPage = lazy(() => import('./pages/admin/AdminProductsPage.jsx'));
const AdminProductFormPage = lazy(() => import('./pages/admin/AdminProductFormPage.jsx'));
const AdminCategoriesPage = lazy(() => import('./pages/admin/products/AdminCategoriesPage.jsx'));
const AdminInventoryPage = lazy(() => import('./pages/admin/products/AdminInventoryPage.jsx'));
const AdminVariationsPage = lazy(() => import('./pages/admin/products/AdminVariationsPage.jsx'));
const AdminCustomerGroupsPage = lazy(() => import('./pages/admin/customers/AdminCustomerGroupsPage.jsx'));
const AdminSalesReportsPage = lazy(() => import('./pages/admin/reports/AdminSalesReportsPage.jsx'));
const AdminExportReportsPage = lazy(() => import('./pages/admin/reports/AdminExportReportsPage.jsx'));
const AdminInventoryReportsPage = lazy(() => import('./pages/admin/reports/AdminInventoryReportsPage.jsx'));
const AdminOrdersPage = lazy(() => import('./pages/admin/AdminOrdersPage.jsx'));
const AdminOrderDetailPage = lazy(() => import('./pages/admin/AdminOrderDetailPage.jsx'));
const AdminReturnsPage = lazy(() => import('./pages/admin/orders/AdminReturnsPage.jsx'));
const AdminContentHub = lazy(() => import('./pages/admin/cms/AdminContentHub.jsx'));
const AdminBannersPage = lazy(() => import('./pages/admin/cms/AdminBannersPage.jsx'));
const AdminDesignImagesPage = lazy(() => import('./pages/admin/cms/AdminDesignImagesPage.jsx'));
const AdminAnnouncementsPage = lazy(() => import('./pages/admin/cms/AdminAnnouncementsPage.jsx'));
const AdminFaqsPage = lazy(() => import('./pages/admin/cms/AdminFaqsPage.jsx'));
const AdminHomepagePage = lazy(() => import('./pages/admin/cms/AdminHomepagePage.jsx'));
const AdminBlogPage = lazy(() => import('./pages/admin/cms/AdminBlogPage.jsx'));
const AdminContactMessagesPage = lazy(() => import('./pages/admin/cms/AdminContactMessagesPage.jsx'));
const AdminWholesalePage = lazy(() => import('./pages/admin/AdminWholesalePage.jsx'));
const AdminWholesaleWorkspacePage = lazy(() => import('./pages/admin/wholesale/AdminWholesaleWorkspacePage.jsx'));
const AdminMediaPage = lazy(() => import('./pages/admin/AdminMediaPage.jsx'));
const AdminCustomersPage = lazy(() => import('./pages/admin/customers/AdminCustomersPage.jsx'));
const AdminStoreSettingsPage = lazy(() => import('./pages/admin/AdminStoreSettingsPage.jsx'));
const BlogListPage = lazy(() => import('./pages/BlogListPage.jsx'));
const BlogPostPage = lazy(() => import('./pages/BlogPostPage.jsx'));

export default function App() {
  return (
    <Suspense fallback={<div className="page-loading" role="status" aria-live="polite">Loading page…</div>}>
    <Routes>
      <Route element={<StoreLayout />}>
        <Route index element={<HomePage />} />
        <Route path="category/:slug" element={<CategoryPage />} />
        <Route path="new-arrivals" element={<NewArrivalsPage />} />
        <Route path="product/:slug" element={<ProductDetailPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="wishlist" element={<WishlistPage />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route path="order-success" element={<OrderSuccessPage />} />
        <Route path="track-order" element={<TrackOrderPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="contact" element={<ContactPage />} />
        <Route path="our-story" element={<OurStoryPage />} />
        <Route path="blog" element={<BlogListPage />} />
        <Route path="blog/:slug" element={<BlogPostPage />} />
        <Route path="policies/:slug" element={<PolicyPage />} />
        <Route path="wholesale" element={<WholesalePage />} />
        <Route path="*" element={<section className="mx-auto max-w-3xl px-6 py-20 text-center"><h1 className="font-serif text-4xl text-maroon">Page not found</h1><p className="mt-4">This page could not be found. Check the address or return to the shop.</p><a href="/" className="btn-primary mt-6 inline-block">Return to shop</a></section>} />

        <Route element={<AccountLayout />}>
          <Route path="account" element={<AccountDashboardPage />} />
          <Route path="account/orders" element={<MyOrdersPage />} />
          <Route path="account/orders/:id" element={<OrderDetailPage />} />
          <Route path="account/addresses" element={<AddressesPage />} />
          <Route path="account/settings" element={<AccountSettingsPage />} />
          <Route path="account/notifications" element={<NotificationsPage />} />
          <Route path="account/help" element={<HelpPage />} />
          <Route path="account/logout" element={<LogoutPage />} />
        </Route>
      </Route>

      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<AdminDashboard />} />
        <Route path="products" element={<AdminProductsPage />} />
        <Route path="products/new" element={<AdminProductFormPage />} />
        <Route path="products/:id/edit" element={<AdminProductFormPage />} />
        <Route path="products/categories" element={<AdminCategoriesPage />} />
        <Route path="products/variations" element={<AdminVariationsPage />} />
        <Route path="products/bulk-upload" element={<AdminProductsPage />} />
        <Route path="products/inventory" element={<AdminInventoryPage />} />
        <Route path="products/reviews" element={<AdminReviewManagementPage view="products" />} />
        <Route path="orders" element={<AdminOrdersPage key="all" />} />
        {/* Status views use the real order list with a fixed status (Phase 5F). */}
        <Route path="orders/pending" element={<AdminOrdersPage key="pending" presetStatus="pending" />} />
        <Route path="orders/processing" element={<AdminOrdersPage key="processing" presetStatus="processing" />} />
        <Route path="orders/shipped" element={<AdminOrdersPage key="shipped" presetStatus="shipped" />} />
        <Route path="orders/delivered" element={<AdminOrdersPage key="delivered" presetStatus="delivered" />} />
        <Route path="orders/cancelled" element={<AdminOrdersPage key="cancelled" presetStatus="cancelled" />} />
        <Route path="orders/returns" element={<AdminReturnsPage />} />
        <Route path="orders/:id" element={<AdminOrderDetailPage />} />
        <Route path="customers" element={<AdminCustomersPage />} />
        <Route path="customers/groups" element={<AdminCustomerGroupsPage />} />
        <Route path="customers/reviews" element={<AdminReviewManagementPage view="customers" />} />
        <Route path="customers/email-marketing" element={<AdminFeatureUnavailablePage feature="Email marketing" />} />
        <Route path="customers/loyalty" element={<AdminFeatureUnavailablePage feature="Customer loyalty" />} />
        <Route path="coupons" element={<AdminCouponsPage />} />
        <Route path="payments/reconciliation" element={<AdminPaymentReconciliationPage />} />
        <Route path="content" element={<AdminContentHub />} />
        <Route path="content/banners" element={<AdminBannersPage />} />
        <Route path="content/design-images" element={<AdminDesignImagesPage />} />
        <Route path="content/announcements" element={<AdminAnnouncementsPage />} />
        <Route path="content/faqs" element={<AdminFaqsPage />} />
        <Route path="content/homepage" element={<AdminHomepagePage />} />
        <Route path="content/blogs" element={<AdminBlogPage />} />
        <Route path="content/messages" element={<AdminContactMessagesPage />} />
        <Route path="wholesale" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/overview" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/enquiries" element={<AdminWholesalePage />} />
        <Route path="wholesale/customers" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/bulk-orders" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/price-lists" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/product-catalog" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/quotations" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/applications" element={<AdminWholesalePage />} />
        <Route path="wholesale/credit" element={<AdminWholesaleWorkspacePage />} />
        <Route path="wholesale/reports" element={<AdminWholesaleWorkspacePage />} />
        <Route path="media" element={<AdminMediaPage />} />
        <Route path="settings" element={<AdminStoreSettingsPage />} />
        <Route path="reports" element={<AdminFeatureUnavailablePage feature="Store reports" />} />
        <Route path="reports/sales" element={<AdminSalesReportsPage />} />
        <Route path="reports/products" element={<AdminFeatureUnavailablePage feature="Product reports" />} />
        <Route path="reports/customers" element={<AdminFeatureUnavailablePage feature="Customer reports" />} />
        <Route path="reports/marketing" element={<AdminFeatureUnavailablePage feature="Marketing reports" />} />
        <Route path="reports/inventory" element={<AdminInventoryReportsPage />} />
        <Route path="reports/export" element={<AdminExportReportsPage />} />
      </Route>
    </Routes>
    </Suspense>
  );
}
