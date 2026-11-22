/**
 * DESTRUCTIVE development seed: deletes ALL orders, products and categories, then inserts sample data.
 * Local development databases only. Every run goes through assertDestructiveSeedAllowed()
 * (utils/seedSafety.js) before any connection is opened. See README "Seeding a local database".
 *
 * This module does not load .env or run anything when imported; only `node src/seed.js` does (bottom).
 */
import { assertDestructiveSeedAllowed } from './utils/seedSafety.js';
import { connectToVerifiedTarget, runSeedCli } from './utils/seedRuntime.js';
import { User } from './models/User.js';
import { Category } from './models/Category.js';
import { Product } from './models/Product.js';
import { Order } from './models/Order.js';
import { slugify } from './utils/slugify.js';
import { seedCms } from './seedCms.js';

const categories = [
  { name: 'Laces', slug: 'laces', sortOrder: 1 },
  { name: 'Latkans', slug: 'latkans', sortOrder: 2 },
  { name: 'Trims & Borders', slug: 'trims-borders', sortOrder: 3 },
  { name: 'Pom Pom Trims', slug: 'pom-pom-trims', sortOrder: 4 },
  { name: 'Gota Patti', slug: 'gota-patti', sortOrder: 5 },
  { name: 'Embellishments', slug: 'embellishments', sortOrder: 6 },
];

const sampleProducts = [
  {
    title: 'Red Bridal Fabric Latkan',
    categorySlug: 'latkans',
    price: 220,
    unit: 'Pair',
    material: ['Fabric'],
    colors: ['Red'],
    styles: ['Bridal'],
    isFeatured: true,
    isNewArrival: true,
    image: '/images/latkans/prod_1.jpg',
  },
  {
    title: 'Pearl Hanging Latkan',
    categorySlug: 'latkans',
    price: 180,
    unit: 'Pair',
    material: ['Pearl'],
    colors: ['Gold'],
    styles: ['Traditional'],
    image: '/images/latkans/prod_2.jpg',
  },
  {
    title: 'Multicolor Pom-Pom Latkan',
    categorySlug: 'latkans',
    price: 150,
    unit: 'Pair',
    material: ['Thread'],
    colors: ['Multicolor'],
    styles: ['Pom-Pom'],
    image: '/images/latkans/prod_3.jpg',
  },
  {
    title: 'Golden Bead Tassel Latkan',
    categorySlug: 'latkans',
    price: 280,
    unit: 'Pair',
    material: ['Beads'],
    colors: ['Gold'],
    styles: ['Tassel'],
    image: '/images/latkans/prod_4.jpg',
  },
  {
    title: 'Mirror Work Latkan',
    categorySlug: 'latkans',
    price: 240,
    unit: 'Pair',
    material: ['Mirror Work'],
    colors: ['Red'],
    styles: ['Traditional'],
    image: '/images/latkans/prod_5.jpg',
  },
  {
    title: 'Kundan Latkan',
    categorySlug: 'latkans',
    price: 350,
    unit: 'Pair',
    material: ['Metal'],
    colors: ['Gold'],
    styles: ['Designer'],
    image: '/images/latkans/prod_6.jpg',
  },
  {
    title: 'Thread Tassel Latkan',
    categorySlug: 'latkans',
    price: 160,
    unit: 'Pair',
    material: ['Thread'],
    colors: ['Pink'],
    styles: ['Tassel'],
    image: '/images/latkans/prod_7.jpg',
  },
  {
    title: 'Pearl Drop Latkan',
    categorySlug: 'latkans',
    price: 200,
    unit: 'Pair',
    material: ['Pearl'],
    colors: ['Cream'],
    styles: ['Contemporary'],
    image: '/images/latkans/prod_8.jpg',
  },
  {
    title: 'Maroon Velvet Latkan',
    categorySlug: 'latkans',
    price: 320,
    unit: 'Pair',
    material: ['Fabric'],
    colors: ['Red'],
    styles: ['Bridal'],
    image: '/images/latkans/prod_9.jpg',
  },
  {
    title: 'Shell & Bead Latkan',
    categorySlug: 'latkans',
    price: 210,
    unit: 'Pair',
    material: ['Beads'],
    colors: ['Multicolor'],
    styles: ['Contemporary'],
    image: '/images/latkans/prod_10.jpg',
  },
  {
    title: 'Designer Zari Latkan',
    categorySlug: 'latkans',
    price: 260,
    unit: 'Pair',
    material: ['Metal'],
    colors: ['Red'],
    styles: ['Designer'],
    image: '/images/latkans/prod_11.jpg',
  },
  {
    title: 'Zari Latkan',
    categorySlug: 'latkans',
    price: 200,
    unit: 'Pair',
    material: ['Metal'],
    colors: ['Gold'],
    styles: ['Traditional'],
    image: '/images/latkans/prod_12.jpg',
  },
  {
    title: 'Pearl Beaded Gold Lace',
    categorySlug: 'laces',
    price: 320,
    comparePrice: 399,
    unit: 'meter',
    material: ['Pearl', 'Thread'],
    colors: ['Gold'],
    styles: ['Traditional'],
    isFeatured: true,
    image: '/images/product-2.jpg',
  },
  {
    title: 'Floral Zari Border Trim',
    categorySlug: 'trims-borders',
    price: 350,
    unit: 'meter',
    material: ['Fabric', 'Thread'],
    colors: ['Gold', 'Red'],
    styles: ['Traditional'],
    image: '/images/product-3.jpg',
  },
  {
    title: 'Multicolour Ball Pom Pom Trim',
    categorySlug: 'pom-pom-trims',
    price: 180,
    unit: 'Meter',
    material: ['Cotton'],
    colors: ['Multicolour'],
    styles: ['Multicolour'],
    isNewArrival: true,
    image: '/images/pom-pom-trims/prod_1.jpg',
  },
  {
    title: 'Mini Rainbow Pom Pom Lace',
    categorySlug: 'pom-pom-trims',
    price: 120,
    unit: 'Meter',
    material: ['Thread'],
    colors: ['Multicolour'],
    styles: ['Plain'],
    image: '/images/pom-pom-trims/prod_2.jpg',
  },
  {
    title: 'Shell & Pom Pom Border',
    categorySlug: 'pom-pom-trims',
    price: 280,
    unit: 'Meter',
    material: ['Cotton'],
    colors: ['Red'],
    styles: ['With Shells'],
    image: '/images/pom-pom-trims/prod_3.jpg',
  },
  {
    title: 'Red & Gold Festive Pom Trim',
    categorySlug: 'pom-pom-trims',
    price: 200,
    unit: 'Meter',
    material: ['Silk'],
    colors: ['Red'],
    styles: ['With Beads'],
    image: '/images/pom-pom-trims/prod_4.jpg',
  },
  {
    title: 'Pastel Pom Pom Lace',
    categorySlug: 'pom-pom-trims',
    price: 150,
    unit: 'Meter',
    material: ['Cotton'],
    colors: ['Pink'],
    styles: ['Multicolour'],
    image: '/images/pom-pom-trims/prod_5.jpg',
  },
  {
    title: 'Black Gold Designer Pom Trim',
    categorySlug: 'pom-pom-trims',
    price: 260,
    unit: 'Meter',
    material: ['Velvet'],
    colors: ['Black'],
    styles: ['Designer'],
    image: '/images/pom-pom-trims/prod_6.jpg',
  },
  {
    title: 'Jumbo Multicolour Pom Poms',
    categorySlug: 'pom-pom-trims',
    price: 220,
    unit: 'Meter',
    material: ['Cotton'],
    colors: ['Multicolour'],
    styles: ['Multicolour'],
    image: '/images/pom-pom-trims/prod_7.jpg',
  },
  {
    title: 'Velvet Pom Pom Border',
    categorySlug: 'pom-pom-trims',
    price: 290,
    unit: 'Meter',
    material: ['Velvet'],
    colors: ['Maroon'],
    styles: ['Designer'],
    image: '/images/pom-pom-trims/prod_8.jpg',
  },
  {
    title: 'Metallic Gold Pom Pom Fringe',
    categorySlug: 'pom-pom-trims',
    price: 320,
    unit: 'Meter',
    material: ['Metallic'],
    colors: ['Gold'],
    styles: ['With Beads'],
    image: '/images/pom-pom-trims/prod_9.jpg',
  },
  {
    title: 'White Pearl Pom Pom Trim',
    categorySlug: 'pom-pom-trims',
    price: 240,
    unit: 'Meter',
    material: ['Net'],
    colors: ['White'],
    styles: ['With Beads'],
    image: '/images/pom-pom-trims/prod_10.jpg',
  },
  {
    title: 'Tassel Pom Pom Lace',
    categorySlug: 'pom-pom-trims',
    price: 300,
    unit: 'Meter',
    material: ['Silk'],
    colors: ['Multicolour'],
    styles: ['With Tassels'],
    image: '/images/pom-pom-trims/prod_11.jpg',
  },
  {
    title: 'Bridal Multicolour Pom Pom Border',
    categorySlug: 'pom-pom-trims',
    price: 350,
    unit: 'Meter',
    material: ['Silk'],
    colors: ['Red'],
    styles: ['Designer'],
    image: '/images/pom-pom-trims/prod_12.jpg',
  },
  {
    title: 'Designer Gold Latkan Trim',
    categorySlug: 'latkans',
    price: 420,
    unit: 'pair',
    material: ['Metal', 'Fabric'],
    colors: ['Gold'],
    styles: ['Designer'],
    image: '/images/product-5.jpg',
  },
  {
    title: 'Gota Patti Embroidered Lace',
    categorySlug: 'gota-patti',
    price: 280,
    unit: 'meter',
    material: ['Fabric'],
    colors: ['Gold'],
    styles: ['Traditional'],
    isFeatured: true,
    image: '/images/product-6.jpg',
  },
  {
    title: 'Mirror Work Gold Lace',
    categorySlug: 'laces',
    price: 380,
    unit: 'meter',
    material: ['Mirror Work', 'Thread'],
    colors: ['Gold'],
    styles: ['Bridal'],
    image: '/images/product-7.jpg',
  },
  {
    title: 'Red Bridal Beaded Latkan',
    categorySlug: 'latkans',
    price: 220,
    unit: 'pair',
    material: ['Fabric', 'Beads'],
    colors: ['Red'],
    styles: ['Bridal'],
    stock: 8,
    image: '/images/product-8.jpg',
  },
  {
    title: 'Gold Zari Floral Patch',
    categorySlug: 'embellishments',
    price: 320,
    unit: 'Piece',
    material: ['Zari'],
    colors: ['Gold'],
    styles: ['Traditional'],
    image: '/images/embellishments/prod_1.jpg',
  },
  {
    title: 'Pearl & Stone Appliqué',
    categorySlug: 'embellishments',
    price: 280,
    unit: 'Piece',
    material: ['Beads'],
    colors: ['Cream'],
    styles: ['Bridal'],
    image: '/images/embellishments/prod_2.jpg',
  },
  {
    title: 'Mirror Work Motif',
    categorySlug: 'embellishments',
    price: 350,
    unit: 'Piece',
    material: ['Silk Thread'],
    colors: ['Gold'],
    styles: ['Traditional'],
    image: '/images/embellishments/prod_3.jpg',
  },
  {
    title: 'Beaded Flower Patch',
    categorySlug: 'embellishments',
    price: 300,
    unit: 'Piece',
    material: ['Beads'],
    colors: ['Red'],
    styles: ['Contemporary'],
    image: '/images/embellishments/prod_4.jpg',
  },
  {
    title: 'Sequins Leaf Motif',
    categorySlug: 'embellishments',
    price: 220,
    unit: 'Piece',
    material: ['Sequins'],
    colors: ['Gold'],
    styles: ['Designer'],
    image: '/images/embellishments/prod_5.jpg',
  },
  {
    title: 'Kundan Stone Patch',
    categorySlug: 'embellishments',
    price: 420,
    unit: 'Piece',
    material: ['Kundan'],
    colors: ['Gold'],
    styles: ['Bridal'],
    image: '/images/embellishments/prod_6.jpg',
  },
  {
    title: '3D Fabric Flower',
    categorySlug: 'embellishments',
    price: 160,
    unit: 'Piece',
    material: ['Fabric'],
    colors: ['Pink'],
    styles: ['Contemporary'],
    image: '/images/embellishments/prod_7.jpg',
  },
  {
    title: 'Acrylic Mirror Appliqué',
    categorySlug: 'embellishments',
    price: 240,
    unit: 'Piece',
    material: ['Zari'],
    colors: ['Silver'],
    styles: ['Designer'],
    image: '/images/embellishments/prod_8.jpg',
  },
  {
    title: 'Pearl Hanging Motif',
    categorySlug: 'embellishments',
    price: 350,
    unit: 'Piece',
    material: ['Beads'],
    colors: ['Gold'],
    styles: ['Tassel'],
    image: '/images/embellishments/prod_9.jpg',
  },
  {
    title: 'Multicolour Embellished Patch',
    categorySlug: 'embellishments',
    price: 380,
    unit: 'Piece',
    material: ['Silk Thread'],
    colors: ['Multicolor'],
    styles: ['Traditional'],
    image: '/images/embellishments/prod_10.jpg',
  },
  {
    title: 'Zari Beaded Appliqué',
    categorySlug: 'embellishments',
    price: 260,
    unit: 'Piece',
    material: ['Zari'],
    colors: ['Gold'],
    styles: ['Traditional'],
    image: '/images/embellishments/prod_11.jpg',
  },
  {
    title: 'Crystal Stone Patch',
    categorySlug: 'embellishments',
    price: 450,
    unit: 'Piece',
    material: ['Kundan'],
    colors: ['Gold'],
    styles: ['Bridal'],
    image: '/images/embellishments/prod_12.jpg',
  },
  {
    title: 'Golden Zari Lace Trim',
    categorySlug: 'laces',
    price: 180,
    comparePrice: 250,
    unit: 'meter',
    material: ['Thread'],
    colors: ['Gold'],
    styles: ['Traditional'],
    sku: 'GT-1023',
    image: '/images/product-10.jpg',
  },
  {
    title: 'Beaded Tassel Latkan',
    categorySlug: 'latkans',
    price: 310,
    unit: 'pair',
    material: ['Beads', 'Thread'],
    colors: ['Rose Gold'],
    styles: ['Tassel'],
    image: '/images/product-11.jpg',
  },
  {
    title: 'Embroidered Gota Border',
    categorySlug: 'gota-patti',
    price: 240,
    unit: 'meter',
    material: ['Fabric'],
    colors: ['Antique Gold'],
    styles: ['Traditional'],
    image: '/images/product-12.jpg',
  },
];

/**
 * Runs the destructive seed. The safety check is the first statement, so every caller (the npm script,
 * `node src/seed.js`, or an import) goes through it before connecting, deleting or writing.
 * `deps` exists for tests (to prove nothing is touched when the check refuses).
 */
export async function runDestructiveSeed({ env = process.env, deps = {} } = {}) {
  const config = assertDestructiveSeedAllowed(env);
  const {
    connect = connectToVerifiedTarget,
    models = { Order, Product, Category, User },
    seedCmsContent = seedCms,
    log = console.log,
  } = deps;
  const { Order: OrderModel, Product: ProductModel, Category: CategoryModel, User: UserModel } = models;

  const connected = await connect(config);
  log(`Seeding local database "${connected.name}" on ${connected.host} (deleting all orders, products and categories)`);

  await Promise.all([OrderModel.deleteMany({}), ProductModel.deleteMany({}), CategoryModel.deleteMany({})]);

  const { adminEmail, adminPassword } = config;

  let admin = await UserModel.findOne({ email: adminEmail });
  if (!admin) {
    admin = await UserModel.create({
      name: 'ARC Admin',
      email: adminEmail,
      password: adminPassword,
      role: 'admin',
      phone: '+91 98765 43210',
    });
    log(`Created admin: ${adminEmail}`);
  } else {
    admin.role = 'admin';
    await admin.save();
    log(`Admin exists (role set to admin, password unchanged): ${adminEmail}`);
  }

  const categoryMap = {};
  for (const c of categories) {
    const doc = await CategoryModel.create(c);
    categoryMap[c.slug] = doc._id;
  }
  log('Categories seeded');

  const usedSlugs = new Set();
  for (const p of sampleProducts) {
    let slug = slugify(p.title);
    if (usedSlugs.has(slug)) {
      slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
    }
    usedSlugs.add(slug);

    await ProductModel.create({
      title: p.title,
      slug,
      sku: p.sku,
      category: categoryMap[p.categorySlug],
      shortDescription: `Premium ${p.title.toLowerCase()} from PARISUTRA.`,
      description: `<p>Handcrafted trim for ethnic wear, home décor, and boutique collections.</p>`,
      images: [{ url: p.image, isMain: true }],
      price: p.price,
      comparePrice: p.comparePrice,
      unit: (p.unit || 'meter').toLowerCase(),
      stock: p.stock ?? 42,
      material: p.material,
      colors: p.colors,
      styles: p.styles,
      rating: 4.6 + Math.random() * 0.3,
      reviewCount: Math.floor(20 + Math.random() * 80),
      isFeatured: Boolean(p.isFeatured),
      isNewArrival: Boolean(p.isNewArrival),
      isActive: true,
    });
  }
  log(`Products seeded: ${sampleProducts.length}`);
  await seedCmsContent();
  log('Done.');
}

// Runs only when this file is executed (`node src/seed.js`, `npm run seed`); importing it does nothing.
// The opt-in is read from the shell before .env is loaded (see utils/seedRuntime.js).
await runSeedCli(import.meta.url, runDestructiveSeed);
