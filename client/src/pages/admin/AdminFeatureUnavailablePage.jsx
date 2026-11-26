import { Link, useLocation } from 'react-router-dom';

/** Keep planned admin routes navigable without presenting hard-coded examples as live records. */
export default function AdminFeatureUnavailablePage({ feature }) {
  const location = useLocation();
  const label = feature || 'This feature';

  return (
    <section className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-amber-50 p-6 sm:p-8" data-testid="admin-feature-unavailable">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Not available</p>
      <h1 className="mt-2 font-serif text-2xl text-[#800020]">{label}</h1>
      <p className="mt-3 text-sm leading-6 text-neutral-700">
        This page is not connected to saved store records yet. It is disabled so sample data cannot be mistaken for live business information. No changes can be made here.
      </p>
      {location.pathname.startsWith('/admin/wholesale') && (
        <p className="mt-3 text-sm text-neutral-700">
          Real wholesale enquiries are available in <Link className="font-semibold text-[#800020] underline" to="/admin/wholesale/enquiries">Wholesale enquiries</Link>.
        </p>
      )}
      <Link to="/admin" className="mt-6 inline-flex rounded-lg bg-[#800020] px-4 py-2 text-sm font-semibold text-white hover:bg-[#650019]">
        Return to dashboard
      </Link>
    </section>
  );
}
