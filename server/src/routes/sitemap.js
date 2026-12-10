import { asyncRouter } from '../utils/asyncRouter.js';
import { Product } from '../models/Product.js';
import { Category } from '../models/Category.js';
import { BlogPost } from '../models/BlogPost.js';

const router = asyncRouter();
const escapeXml = (value) => String(value).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

router.get('/sitemap.xml', async (_req, res) => {
  const origin = 'https://www.parisutra.com';
  const [products, categories, posts] = await Promise.all([
    Product.find({ isActive: true }).select('slug').lean(),
    Category.find({ isActive: true }).select('slug').lean(),
    BlogPost.find({ status: 'published' }).select('slug').lean(),
  ]);
  const paths = ['/', '/new-arrivals', '/contact', '/our-story', '/blog', '/wholesale',
    ...['privacy', 'terms', 'shipping', 'returns'].map((slug) => '/policies/' + slug),
    ...products.map((p) => '/product/' + encodeURIComponent(p.slug)),
    ...categories.map((c) => '/category/' + encodeURIComponent(c.slug)),
    ...posts.map((p) => '/blog/' + encodeURIComponent(p.slug)),
  ];
  res.type('application/xml').set('Cache-Control', 'public, max-age=0, s-maxage=300')
    .send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      paths.map((path) => '<url><loc>' + escapeXml(origin + path) + '</loc></url>').join('') + '</urlset>');
});
export default router;
