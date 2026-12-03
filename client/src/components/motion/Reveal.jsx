import { useInViewOnce } from '../../hooks/useInViewOnce.js';

/**
 * Lightweight entrance animation for storefront sections.
 * Variants: up (default), fade, left, scale.
 */
export default function Reveal({
  as: Tag = 'div',
  children,
  className = '',
  delay = 0,
  variant = 'up',
  once = true,
}) {
  const [ref, inView] = useInViewOnce();
  // once is reserved for API clarity; observer already disconnects after first show.
  void once;

  return (
    <Tag
      ref={ref}
      className={`reveal reveal-${variant} ${inView ? 'reveal-in' : ''} ${className}`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </Tag>
  );
}
