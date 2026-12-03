import { Outlet } from 'react-router-dom';
import Header from './Header.jsx';
import TopBar from './TopBar.jsx';
import Footer from './Footer.jsx';
import TrustBar from '../TrustBar.jsx';
import CartDrawer from '../cart/CartDrawer.jsx';
import { StoreSettingsProvider } from '../../context/StoreSettingsContext.jsx';

export default function StoreLayout() {
  return (
    <StoreSettingsProvider>
      <div className="flex min-h-screen flex-col">
        <TopBar />
        <Header />
        <main className="flex-1">
          <Outlet />
        </main>
        <TrustBar />
        <Footer />
        <CartDrawer />
      </div>
    </StoreSettingsProvider>
  );
}
