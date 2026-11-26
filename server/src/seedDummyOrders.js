import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

import mongoose from 'mongoose';
import { Order } from './models/Order.js';
import { Product } from './models/Product.js';
import { User } from './models/User.js';
import { allocateOrderNumber } from './services/orderNumber.js';

async function seedDummyOrders() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI not set in environment.');
    process.exit(1);
  }

  console.log('Connecting to MongoDB...');
  await mongoose.connect(uri);
  console.log('Connected.');

  // Find Denish Ahalpara user, or fallback to first customer
  let user = await User.findOne({ email: 'ahalparadenish852@gmail.com' });
  if (!user) {
    user = await User.findOne({ role: 'customer' });
  }
  if (!user) {
    user = await User.findOne({});
  }

  const allProducts = await Product.find({ isActive: true }).lean();
  if (!allProducts.length) {
    console.error('No active products found in database to create orders.');
    await mongoose.disconnect();
    return;
  }

  console.log(`Found user: ${user?.name} (${user?.email})`);
  console.log(`Found ${allProducts.length} active products.`);

  const getProductItem = (index, qty) => {
    const p = allProducts[index % allProducts.length];
    const img = p.images?.find((i) => i.isMain)?.url || p.images?.[0]?.url || p.images?.[0] || '';
    return {
      product: p._id,
      title: p.title,
      image: typeof img === 'string' ? img : img?.url || '',
      unit: p.unit || 'meter',
      price: p.price,
      quantity: qty,
    };
  };

  const dummyOrdersData = [
    {
      status: 'delivered',
      paymentMethod: 'paid',
      paymentStatus: 'paid',
      daysAgo: 5,
      items: [getProductItem(0, 2), getProductItem(1, 1)],
      shipping: 0,
      notes: 'Delivered safely at front desk',
    },
    {
      status: 'shipped',
      paymentMethod: 'paid',
      paymentStatus: 'paid',
      daysAgo: 2,
      items: [getProductItem(2, 3), getProductItem(3, 1)],
      shipping: 0,
      notes: 'In transit via Bluedart - Tracking AWB 8492041284',
    },
    {
      status: 'processing',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      daysAgo: 1,
      items: [getProductItem(4, 2)],
      shipping: 50,
      notes: 'Items packed and awaiting courier pickup',
    },
    {
      status: 'pending',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      daysAgo: 0.2, // ~5 hours ago
      items: [getProductItem(5, 1), getProductItem(6, 2)],
      shipping: 0,
      notes: 'New order awaiting confirmation',
    },
    {
      status: 'cancelled',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      daysAgo: 4,
      cancelledDaysAgo: 4,
      cancelledBy: 'customer',
      items: [getProductItem(7, 1)],
      shipping: 50,
      notes: 'Customer requested cancellation',
    },
  ];

  const defaultAddress = {
    fullName: user?.name || 'Denish Ahalpara',
    phone: user?.phone || '+91 98765 43210',
    line1: '123, Shree Residency',
    line2: 'Bodakdev',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '380054',
  };

  const createdOrders = [];

  for (const data of dummyOrdersData) {
    const orderNumber = await allocateOrderNumber();
    const createdDate = new Date(Date.now() - data.daysAgo * 24 * 60 * 60 * 1000);
    const subtotal = data.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const total = subtotal + data.shipping;

    const orderDoc = new Order({
      orderNumber,
      user: user._id,
      customerName: user.name || 'Denish Ahalpara',
      customerEmail: user.email || 'ahalparadenish852@gmail.com',
      customerPhone: user.phone || '+91 98765 43210',
      items: data.items,
      subtotal,
      shipping: data.shipping,
      discount: 0,
      total,
      paymentMethod: data.paymentMethod,
      paymentStatus: data.paymentStatus,
      paidAt: data.paymentStatus === 'paid' ? createdDate : undefined,
      status: data.status,
      shippingAddress: defaultAddress,
      notes: data.notes,
      createdAt: createdDate,
      updatedAt: createdDate,
      cancelledAt: data.cancelledDaysAgo
        ? new Date(Date.now() - data.cancelledDaysAgo * 24 * 60 * 60 * 1000)
        : undefined,
      cancelledBy: data.cancelledBy,
    });

    await orderDoc.save();
    createdOrders.push(orderDoc);
    console.log(`Created order ${orderDoc.orderNumber} (${orderDoc.status}) - ₹${orderDoc.total} - ${data.items.map(i => i.title).join(', ')}`);
  }

  // Also check if user has saved addresses, if not add one
  if (user && (!user.addresses || user.addresses.length === 0)) {
    user.addresses = [
      {
        label: 'Home',
        fullName: user.name || 'Denish Ahalpara',
        phone: '+91 98765 43210',
        line1: '123, Shree Residency',
        line2: 'Bodakdev',
        city: 'Ahmedabad',
        state: 'Gujarat',
        pincode: '380054',
        isDefault: true,
      },
      {
        label: 'Office',
        fullName: user.name || 'Denish Ahalpara',
        phone: '+91 98765 43210',
        line1: 'A-502, Signature Tower',
        line2: 'Prahlad Nagar',
        city: 'Ahmedabad',
        state: 'Gujarat',
        pincode: '380015',
        isDefault: false,
      },
    ];
    await user.save();
    console.log('Added 2 default saved addresses to user profile.');
  }

  console.log(`\nSuccessfully created ${createdOrders.length} dummy orders!`);
  await mongoose.disconnect();
}

seedDummyOrders().catch((err) => {
  console.error('Error seeding dummy orders:', err);
  process.exit(1);
});
