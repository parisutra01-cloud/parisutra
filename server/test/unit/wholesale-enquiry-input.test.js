// Pure allow-list for wholesale enquiries. Imports only the helper — not the API, app.js, or provider modules.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnquiryStatus, pickCustomerEnquiry } from '../../src/utils/wholesaleEnquiryInput.js';

const OBJECT_ID = '507f1f77bcf86cd799439011';

const CUSTOMER = {
  companyName: 'Co',
  contactName: 'C',
  email: 'c@x.test',
  phone: '1',
  city: 'Surat',
  businessType: 'Boutique',
  productInterest: 'Lace',
  quantity: '100',
  message: 'Hello',
  productTitle: 'Zari Embroidered Lace',
};

describe('wholesale enquiry customer allow-list', () => {
  test('copies the allowed customer fields', () => {
    const picked = pickCustomerEnquiry(CUSTOMER);
    assert.deepEqual(picked, CUSTOMER);
  });

  test('drops protected fields and does not mutate the input', () => {
    const input = {
      ...CUSTOMER,
      status: 'closed',
      user: 'abc',
      _id: 'abc',
      createdAt: '2000-01-01',
      updatedAt: '2000-01-01',
      __v: 4,
      notes: 'internal',
    };
    const before = structuredClone(input);
    const picked = pickCustomerEnquiry(input);
    assert.deepEqual(input, before);
    assert.deepEqual(picked, CUSTOMER);
    assert.equal('status' in picked, false);
    assert.equal('user' in picked, false);
    assert.equal('_id' in picked, false);
    assert.equal('createdAt' in picked, false);
    assert.equal('updatedAt' in picked, false);
    assert.equal('__v' in picked, false);
  });

  test('omits a storefront id such as ws-1 and keeps productTitle', () => {
    const input = { ...CUSTOMER, productId: 'ws-1', productTitle: 'Zari Embroidered Lace' };
    const before = structuredClone(input);
    const picked = pickCustomerEnquiry(input);
    assert.deepEqual(input, before);
    assert.equal('productId' in picked, false);
    assert.equal(picked.productTitle, 'Zari Embroidered Lace');
  });

  test('keeps a valid ObjectId', () => {
    const picked = pickCustomerEnquiry({ ...CUSTOMER, productId: OBJECT_ID });
    assert.equal(picked.productId, OBJECT_ID);
    assert.equal(picked.productTitle, CUSTOMER.productTitle);
  });
});

describe('wholesale enquiry status', () => {
  test('accepts exactly the four schema values', () => {
    for (const status of ['new', 'contacted', 'quoted', 'closed']) {
      const body = { status, notes: 'ignore' };
      const before = structuredClone(body);
      assert.equal(parseEnquiryStatus(body), status);
      assert.deepEqual(body, before);
    }
  });

  test('rejects missing, blank, and invalid statuses', () => {
    assert.equal(parseEnquiryStatus({}), null);
    assert.equal(parseEnquiryStatus({ status: '' }), null);
    assert.equal(parseEnquiryStatus({ status: '   ' }), null);
    assert.equal(parseEnquiryStatus({ status: 'hacked' }), null);
    assert.equal(parseEnquiryStatus({ status: 'NEW' }), null);
    assert.equal(parseEnquiryStatus({ status: ' closed' }), null);
    assert.equal(parseEnquiryStatus(null), null);
  });
});
